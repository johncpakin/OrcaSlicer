#!/usr/bin/env bash
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RUN="$HERE/run"
if [ -f "$RUN/octoprint.pid" ]; then
  PID="$(cat "$RUN/octoprint.pid")"
  if kill -0 "$PID" 2>/dev/null; then
    kill "$PID" 2>/dev/null || true
    for _ in $(seq 1 20); do kill -0 "$PID" 2>/dev/null || break; sleep 0.5; done
    kill -9 "$PID" 2>/dev/null || true
    echo "octoprint stopped (pid $PID)"
  else
    echo "octoprint not running"
  fi
  rm -f "$RUN/octoprint.pid"
else
  echo "octoprint not running"
fi
