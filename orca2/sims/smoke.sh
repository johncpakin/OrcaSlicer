#!/usr/bin/env bash
# End-to-end smoke: slice a model for the Snapmaker U1 with our built OrcaSlicer CLI,
# upload the real G-code to the U1 moonsim exactly as Orca's agent does
# (POST /server/files/upload + SDCARD_PRINT_FILE), watch it via the Moonraker
# WebSocket until print_stats.state leaves "printing", then check history.
# Then repeat through the OctoPrint-compat route (/api/files/local print=true)
# on the Voron sim, and cancel it with CANCEL_PRINT.
#
#   ./smoke.sh                 # uses sims started by ./run.sh start
#   MODEL=3DBenchy.drc ./smoke.sh
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
U1="http://127.0.0.1:${U1_PORT:-7125}"
VORON="http://127.0.0.1:${VORON_PORT:-7126}"
ORCA="${ORCA_BIN:-$REPO/build/arm64/OrcaSlicer/OrcaSlicer.app/Contents/MacOS/OrcaSlicer}"
P="$REPO/resources/profiles/Snapmaker"
MODEL="${MODEL:-OrcaToleranceTest.drc}"
OUT="${OUT:-${TMPDIR:-/tmp}/moonsim-smoke}"
mkdir -p "$OUT"

say() { printf '\n== %s\n' "$*"; }
need() { command -v "$1" >/dev/null || { echo "missing: $1"; exit 1; }; }
need curl; need python3

say "sims reachable?"
curl -fsS "$U1/server/info" >/dev/null || { echo "U1 sim not up at $U1 (run ./run.sh start)"; exit 1; }
curl -fsS "$VORON/server/info" >/dev/null || { echo "Voron sim not up at $VORON"; exit 1; }

say "slice $MODEL for U1 with OrcaSlicer CLI"
GCODE="$OUT/plate_1.gcode"
if [ -x "$ORCA" ]; then
  rm -f "$GCODE"
  ( cd "$OUT" && "$ORCA" \
      --load-settings "$P/machine/Snapmaker U1 (0.4 nozzle).json;$P/process/0.20 Standard @Snapmaker U1 (0.4 nozzle).json" \
      --load-filaments "$P/filament/Generic PLA @U1 0.4 nozzle.json" \
      --slice 0 --export-slicedata "$OUT/slicedata" --outputdir "$OUT" \
      "$REPO/resources/handy_models/$MODEL" > "$OUT/slice.log" 2>&1 ) || { tail -20 "$OUT/slice.log"; echo "slice failed"; exit 1; }
  [ -f "$GCODE" ] || GCODE="$(find "$OUT" -maxdepth 1 -name '*.gcode' -print0 | xargs -0 ls -t 2>/dev/null | head -1)"
else
  echo "OrcaSlicer binary not found at $ORCA; using synthetic G-code"
  "$HERE/moonsim/.venv/bin/python" - "$GCODE" <<'EOF'
import sys; sys.path.insert(0, __import__("os").path.dirname(__file__) + "/moonsim/tests")
from conftest import make_gcode
open(sys.argv[1], "wb").write(make_gcode(layers=25, est_s=900))
EOF
fi
echo "gcode: $GCODE ($(wc -c < "$GCODE") bytes)"
grep -m1 "total layer number" "$GCODE" || true
grep -m1 "estimated printing time" "$GCODE" || true

say "speed up both sims (600x)"
curl -fsS -X POST "$U1/sim/time_scale" -H 'Content-Type: application/json' -d '{"time_scale": 600}' >/dev/null
curl -fsS -X POST "$VORON/sim/time_scale" -H 'Content-Type: application/json' -d '{"time_scale": 600}' >/dev/null

say "U1: upload via /server/files/upload (agent path) + SDCARD_PRINT_FILE"
NAME="smoke_$(date +%s).gcode"
curl -fsS -X POST "$U1/server/files/upload" -F root=gcodes -F print=false -F "file=@$GCODE;filename=$NAME" | python3 -m json.tool
curl -fsS "$U1/server/files/metadata?filename=$NAME" | python3 -c "import sys,json; m=json.load(sys.stdin)['result']; print('metadata: layers=%s est=%ss filament=%sg slicer=%s %s' % (m['layer_count'], m['estimated_time'], m['filament_weight_total'], m['slicer'], m['slicer_version']))"
curl -fsS -X POST "$U1/printer/gcode/script" -H 'Content-Type: application/json' -d "{\"script\": \"SDCARD_PRINT_FILE FILENAME=$NAME\"}" >/dev/null

say "U1: follow via WebSocket (printer.objects.subscribe deltas) until done"
"$HERE/moonsim/.venv/bin/python" - "$U1" "$NAME" <<'EOF'
import asyncio, json, sys, time
import aiohttp
base, name = sys.argv[1], sys.argv[2]
async def main():
    async with aiohttp.ClientSession() as s, s.ws_connect(base.replace("http", "ws") + "/websocket") as ws:
        await ws.send_json({"jsonrpc": "2.0", "method": "server.connection.identify",
                            "params": {"client_name": "smoke", "version": "1", "type": "agent", "url": ""}, "id": 1})
        await ws.send_json({"jsonrpc": "2.0", "method": "printer.objects.subscribe",
                            "params": {"objects": {"print_stats": None, "virtual_sdcard": None, "extruder": None, "heater_bed": None}}, "id": 2})
        state, last, t0, hist = "printing", 0, time.time(), []
        while True:
            m = json.loads((await asyncio.wait_for(ws.receive(), 120)).data)
            if m.get("id") == 2:
                st = m["result"]["status"]; print("  subscribed: state=%s file=%s" % (st["print_stats"]["state"], st["print_stats"]["filename"]))
            elif m.get("method") == "notify_status_update":
                d = m["params"][0]; ps = d.get("print_stats", {})
                if "state" in ps: state = ps["state"]; print("  state ->", state)
                lay = ps.get("info", {}).get("current_layer")
                if lay is not None and lay - last >= 10:
                    last = lay; print("  layer %d  progress %.0f%%  nozzle %.0f" % (lay, 100 * d.get("virtual_sdcard", {}).get("progress", 0), d.get("extruder", {}).get("temperature", 0)))
            elif m.get("method") == "notify_history_changed":
                p = m["params"][0]; hist.append(p); print("  history:", p["action"], p["job"]["status"])
                if p["action"] == "finished": break
        print("  final state=%s after %.1fs wall; history=%s" % (state, time.time() - t0, [h["job"]["status"] for h in hist]))
        assert state == "complete", state
        assert hist[-1]["job"]["filename"] == name
asyncio.run(main())
EOF
curl -fsS "$U1/server/history/list?limit=1" | python3 -c "import sys,json; j=json.load(sys.stdin)['result']['jobs'][0]; print('history: %s status=%s print_duration=%.0fs layers=%s' % (j['filename'], j['status'], j['print_duration'], j['metadata']['layer_count']))"

say "U1: filament objects SnapmakerPrinterAgent reads"
curl -fsS "$U1/printer/objects/query?print_task_config&filament_detect" | python3 -c "import sys,json; s=json.load(sys.stdin)['result']['status']; p=s['print_task_config']; print('  slots:', list(zip(p['filament_exist'], p['filament_type'], p['filament_sub_type'], p['filament_color_rgba'], p['filament_vendor'])))"

say "Voron: OctoPrint-compat upload with print=true, then CANCEL_PRINT (at 10x so it is still printing)"
curl -fsS -X POST "$VORON/sim/time_scale" -H 'Content-Type: application/json' -d '{"time_scale": 10}' >/dev/null
curl -fsS "$VORON/api/version"; echo
curl -fsS -X POST "$VORON/api/files/local" -F print=true -F path= -F "file=@$GCODE;filename=$NAME" >/dev/null
sleep 2
curl -fsS "$VORON/api/job" | python3 -c "import sys,json; j=json.load(sys.stdin); print('  /api/job:', j['state'], j['job']['file']['name'], '%.0f%%' % j['progress']['completion'])"
curl -fsS -X POST "$VORON/printer/gcode/script" -H 'Content-Type: application/json' -d '{"script": "CANCEL_PRINT"}' >/dev/null
curl -fsS "$VORON/server/history/list?limit=1" | python3 -c "import sys,json; j=json.load(sys.stdin)['result']['jobs'][0]; print('  history: status=%s (cancelled, not error)' % j['status']); assert j['status']=='cancelled'"

say "Voron: error-at-layer fault (60x)"
curl -fsS -X POST "$VORON/sim/time_scale" -H 'Content-Type: application/json' -d '{"time_scale": 60}' >/dev/null
curl -fsS -X POST "$VORON/sim/fault" -H 'Content-Type: application/json' -d '{"set": {"error_at_layer": 5}}' >/dev/null
curl -fsS -X POST "$VORON/printer/print/start" -H 'Content-Type: application/json' -d "{\"filename\": \"$NAME\"}" >/dev/null
for _ in $(seq 1 60); do
  S=$(curl -fsS "$VORON/printer/objects/query?print_stats=state" | python3 -c "import sys,json; print(json.load(sys.stdin)['result']['status']['print_stats']['state'])")
  [ "$S" != "printing" ] && break; sleep 0.5
done
curl -fsS "$VORON/printer/objects/query?print_stats" | python3 -c "import sys,json; p=json.load(sys.stdin)['result']['status']['print_stats']; print('  state=%s layer=%s msg=%r' % (p['state'], p['info']['current_layer'], p['message'])); assert p['state']=='error'"
curl -fsS "$VORON/server/history/list?limit=1" | python3 -c "import sys,json; j=json.load(sys.stdin)['result']['jobs'][0]; print('  history: status=%s' % j['status']); assert j['status']=='error'"

say "restore 60x"
curl -fsS -X POST "$U1/sim/time_scale" -H 'Content-Type: application/json' -d '{"time_scale": 60}' >/dev/null
curl -fsS -X POST "$VORON/sim/time_scale" -H 'Content-Type: application/json' -d '{"time_scale": 60}' >/dev/null
say "SMOKE OK"
