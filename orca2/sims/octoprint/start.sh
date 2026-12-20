#!/usr/bin/env bash
# Start OctoPrint headless in the background (pid/log in ./run). Idempotent.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VENV="$HERE/venv"; BASEDIR="$HERE/basedir"; RUN="$HERE/run"
PORT="${OCTOPRINT_PORT:-5001}"
mkdir -p "$RUN"
[ -x "$VENV/bin/octoprint" ] || { echo "OctoPrint not installed; run $HERE/install.sh"; exit 1; }
if [ -f "$RUN/octoprint.pid" ] && kill -0 "$(cat "$RUN/octoprint.pid")" 2>/dev/null; then
  echo "octoprint already running (pid $(cat "$RUN/octoprint.pid")) on :$PORT"; exit 0
fi
nohup "$VENV/bin/octoprint" serve --basedir "$BASEDIR" --host 127.0.0.1 --port "$PORT" \
  > "$RUN/octoprint.log" 2>&1 &
echo $! > "$RUN/octoprint.pid"
for _ in $(seq 1 60); do
  if curl -fsS -H "X-Api-Key: $(grep -E '^\s*key:' "$BASEDIR/config.yaml" | head -1 | awk '{print $2}')" \
       "http://127.0.0.1:$PORT/api/version" >/dev/null 2>&1; then
    echo "octoprint up on http://127.0.0.1:$PORT (pid $(cat "$RUN/octoprint.pid"))"; exit 0
  fi
  sleep 1
done
echo "octoprint did not answer within 60s; see $RUN/octoprint.log"; exit 1
