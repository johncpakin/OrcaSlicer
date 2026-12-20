#!/usr/bin/env bash
# Install OctoPrint natively into a local uv venv and configure it headless
# (API key, Virtual Printer plugin, wizard bypass). No Docker.
#
#   ./install.sh            # install pinned version into ./venv, write ./basedir/config.yaml
#   OCTOPRINT_VERSION=1.11.2 ./install.sh
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VENV="$HERE/venv"
BASEDIR="$HERE/basedir"
OCTOPRINT_VERSION="${OCTOPRINT_VERSION:-1.11.2}"
PYTHON_VERSION="${OCTOPRINT_PYTHON:-3.12}"
API_KEY="${OCTOPRINT_API_KEY:-ORCA2SIMOCTOPRINTKEY0000000000000}"
PORT="${OCTOPRINT_PORT:-5001}"
USER_NAME="${OCTOPRINT_USER:-orca}"
USER_PASS="${OCTOPRINT_PASS:-orca}"

command -v uv >/dev/null || { echo "uv not found (brew install uv)"; exit 1; }

if [ ! -x "$VENV/bin/octoprint" ]; then
  echo "== creating venv (python $PYTHON_VERSION) and installing OctoPrint==$OCTOPRINT_VERSION"
  uv venv --python "$PYTHON_VERSION" "$VENV"
  uv pip install --python "$VENV/bin/python" "OctoPrint==$OCTOPRINT_VERSION"
fi

mkdir -p "$BASEDIR"
if [ ! -f "$BASEDIR/config.yaml" ]; then
  echo "== writing $BASEDIR/config.yaml"
  sed -e "s|__API_KEY__|$API_KEY|g" -e "s|__PORT__|$PORT|g" "$HERE/config.template.yaml" > "$BASEDIR/config.yaml"
fi

# Access control cannot be disabled in OctoPrint >= 1.5; create the admin user so the
# wizard never shows and the API key maps to an admin.
if ! "$VENV/bin/octoprint" --basedir "$BASEDIR" user list 2>/dev/null | grep -q "^$USER_NAME\b\|'$USER_NAME'\|\"$USER_NAME\"\| $USER_NAME "; then
  echo "== creating admin user $USER_NAME"
  "$VENV/bin/octoprint" --basedir "$BASEDIR" user add --password "$USER_PASS" --admin "$USER_NAME" || true
fi

# OctoPrint 1.11 no longer honours the global api.key; bind the key to the admin user instead.
if grep -q "^  apikey: null" "$BASEDIR/users.yaml" 2>/dev/null; then
  echo "== binding API key to user $USER_NAME"
  sed -i '' "s|^  apikey: null|  apikey: $API_KEY|" "$BASEDIR/users.yaml"
fi

echo "== done. OctoPrint $OCTOPRINT_VERSION in $VENV, basedir $BASEDIR"
echo "   API key: $API_KEY   port: $PORT   user: $USER_NAME/$USER_PASS"
echo "   start with: $HERE/start.sh"
