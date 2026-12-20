#!/usr/bin/env bash
# Orca v2 printer simulators: start | stop | status | restart
#   U1 moonsim      http://127.0.0.1:7125   (Snapmaker U1 profile, 4 toolheads)
#   Voron moonsim   http://127.0.0.1:7126   (generic Klipper)
#   OctoPrint       http://127.0.0.1:5001   (native, Virtual Printer plugin; 5000 is taken by macOS AirPlay)
#
# Env overrides: U1_PORT VORON_PORT OCTOPRINT_PORT TIME_SCALE MOONSIM_API_KEY
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RUN="$HERE/.run"; mkdir -p "$RUN"
U1_PORT="${U1_PORT:-7125}"; VORON_PORT="${VORON_PORT:-7126}"; OCTOPRINT_PORT="${OCTOPRINT_PORT:-5001}"
TIME_SCALE="${TIME_SCALE:-60}"
KEY_ARGS=(); [ -n "${MOONSIM_API_KEY:-}" ] && KEY_ARGS=(--api-key "$MOONSIM_API_KEY")

moonsim_start() { # name profile port
  local name=$1 profile=$2 port=$3 pidf="$RUN/$1.pid"
  if [ -f "$pidf" ] && kill -0 "$(cat "$pidf")" 2>/dev/null; then echo "$name already running (pid $(cat "$pidf")) on :$port"; return; fi
  ( cd "$HERE/moonsim" && nohup uv run --quiet python -m moonsim --profile "$profile" --port "$port" --time-scale "$TIME_SCALE" ${KEY_ARGS[@]+"${KEY_ARGS[@]}"} \
      > "$RUN/$name.log" 2>&1 & echo $! > "$pidf" )
  for _ in $(seq 1 30); do curl -fsS "http://127.0.0.1:$port/server/info" ${MOONSIM_API_KEY:+-H "X-Api-Key: $MOONSIM_API_KEY"} >/dev/null 2>&1 && { echo "$name up on http://127.0.0.1:$port (pid $(cat "$pidf"), profile $profile, ${TIME_SCALE}x)"; return; }; sleep 0.3; done
  echo "$name failed to start; see $RUN/$name.log"; return 1
}

moonsim_stop() {
  local name=$1 pidf="$RUN/$1.pid"
  if [ -f "$pidf" ]; then
    local pid; pid="$(cat "$pidf")"
    # uv run spawns python as a child: kill the process group
    pkill -TERM -P "$pid" 2>/dev/null; kill -TERM "$pid" 2>/dev/null
    sleep 0.3; pkill -KILL -P "$pid" 2>/dev/null; kill -KILL "$pid" 2>/dev/null
    rm -f "$pidf"; echo "$name stopped"
  else echo "$name not running"; fi
}

status_one() { # name port path
  local name=$1 port=$2 path=$3 pidf="$RUN/$1.pid" pid="-"
  [ -f "$pidf" ] && pid="$(cat "$pidf")"
  if curl -fsS -m 2 "http://127.0.0.1:$port$path" ${MOONSIM_API_KEY:+-H "X-Api-Key: $MOONSIM_API_KEY"} >/dev/null 2>&1; then
    echo "  $name: UP   :$port (pid $pid)"
  else
    echo "  $name: DOWN :$port"
  fi
}

case "${1:-}" in
  start)
    moonsim_start u1 u1 "$U1_PORT"
    moonsim_start voron voron "$VORON_PORT"
    OCTOPRINT_PORT="$OCTOPRINT_PORT" "$HERE/octoprint/start.sh" || echo "(octoprint: run $HERE/octoprint/install.sh first)"
    ;;
  stop)
    moonsim_stop u1; moonsim_stop voron; "$HERE/octoprint/stop.sh"
    ;;
  restart) "$0" stop; "$0" start ;;
  status)
    status_one u1 "$U1_PORT" /server/info
    status_one voron "$VORON_PORT" /server/info
    if curl -fsS -m 2 -H "X-Api-Key: $(grep -E '^\s*key:' "$HERE/octoprint/basedir/config.yaml" 2>/dev/null | head -1 | awk '{print $2}')" "http://127.0.0.1:$OCTOPRINT_PORT/api/version" >/dev/null 2>&1; then
      echo "  octoprint: UP   :$OCTOPRINT_PORT (pid $(cat "$HERE/octoprint/run/octoprint.pid" 2>/dev/null || echo -))"
    else echo "  octoprint: DOWN :$OCTOPRINT_PORT"; fi
    for p in u1 voron; do
      port=$U1_PORT; [ "$p" = voron ] && port=$VORON_PORT
      curl -fsS -m 2 "http://127.0.0.1:$port/sim/state" 2>/dev/null | python3 -c "import sys,json; j=json.load(sys.stdin); ps=j['print_stats']; print('    %s: state=%s file=%s layer=%s/%s progress=%.0f%% klippy=%s' % (sys.argv[1], ps['state'], ps['filename'] or '-', ps['info']['current_layer'], ps['info']['total_layer'], 100*j['virtual_sdcard']['progress'], j['klippy_state']))" "$p" 2>/dev/null || true
    done
    ;;
  *) echo "usage: $0 {start|stop|restart|status}"; exit 2 ;;
esac
