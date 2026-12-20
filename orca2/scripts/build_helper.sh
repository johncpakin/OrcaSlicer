#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Build the Library / Device / Journal helper: the web UI plus orca2d frozen into one PyInstaller
# onedir program (no Python, venv or network needed at run time), staged as
#
#   orca2/dist/orca2/orca2d/orca2d[.exe]   the executable, with its support files in orca2d/_internal/
#   orca2/dist/orca2/web/                  the built web UI (index.html + assets), served at /app/
#
# The host starts orca2d with no arguments; see orca2d/packaging/orca2d_helper.py for the environment it reads.
#
# Usage: orca2/scripts/build_helper.sh [--skip-web] [--skip-npm-ci]
# Needs: node + npm, uv (https://docs.astral.sh/uv/). Set ORCA2_PYTHON to pick the interpreter (default 3.12;
# uv finds or downloads it). Build-time network is used for npm and PyPI unless both caches already hold the pins.
set -euo pipefail

ORCA2="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIST="$ORCA2/dist"
OUT="$DIST/orca2"
WORK="$DIST/.build"          # venv + PyInstaller work files; under dist/, so gitignored
PYTHON="${ORCA2_PYTHON:-3.12}"
UV="${UV:-$(command -v uv || true)}"
SKIP_WEB=0 SKIP_NPM_CI=0
for arg in "$@"; do
  case "$arg" in
    --skip-web) SKIP_WEB=1 ;;
    --skip-npm-ci) SKIP_NPM_CI=1 ;;
    -h|--help) sed -n '2,15p' "$0"; exit 0 ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done
[ -n "$UV" ] || { echo "uv not found (set UV=/path/to/uv)" >&2; exit 1; }

case "$(uname -s)" in
  Darwin) PLATFORM=macos EXE=orca2d ;;
  Linux) PLATFORM=linux EXE=orca2d ;;
  MINGW*|MSYS*|CYGWIN*) PLATFORM=windows EXE=orca2d.exe ;;
  *) echo "unsupported platform: $(uname -s)" >&2; exit 1 ;;
esac
if [ "$PLATFORM" = windows ]; then VENV_PY="$WORK/venv/Scripts/python.exe"; else VENV_PY="$WORK/venv/bin/python"; fi

step() { printf '\n== %s\n' "$*"; }

# --- web UI ------------------------------------------------------------------------------------------
if [ "$SKIP_WEB" = 0 ]; then
  step "web UI"
  cd "$ORCA2"
  # playwright is a dev dependency for screenshot tools only; its browsers are not needed here
  [ "$SKIP_NPM_CI" = 1 ] || PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci --no-audit --no-fund
  npm run build
fi
[ -f "$ORCA2/web/dist/index.html" ] || { echo "web/dist/index.html missing (run without --skip-web)" >&2; exit 1; }

# --- frozen orca2d -----------------------------------------------------------------------------------
step "orca2d ($PLATFORM, python $PYTHON)"
mkdir -p "$WORK"
[ -x "$VENV_PY" ] || "$UV" venv --quiet --python "$PYTHON" "$WORK/venv"
"$UV" pip install --quiet --python "$VENV_PY" -r "$ORCA2/orca2d/packaging/requirements-build.txt"

# uvicorn, websockets and anyio pick protocol/backend modules at run time by name; collect them all.
# Migrations and the placeholder page are read from files next to the package, so ship them as data.
"$VENV_PY" -m PyInstaller --noconfirm --clean --log-level WARN \
  --onedir --console --name orca2d \
  --distpath "$WORK/out" --workpath "$WORK/pyi" --specpath "$WORK" \
  --paths "$ORCA2/orca2d" \
  --collect-submodules uvicorn --collect-submodules websockets --collect-submodules anyio \
  --hidden-import orca2d.selftest \
  --add-data "$ORCA2/orca2d/orca2d/migrations:orca2d/migrations" \
  --add-data "$ORCA2/orca2d/orca2d/static:orca2d/static" \
  --exclude-module tkinter --exclude-module pytest --exclude-module setuptools --exclude-module pip \
  "$ORCA2/orca2d/packaging/orca2d_helper.py"

# --- stage -------------------------------------------------------------------------------------------
step "stage $OUT"
rm -rf "$OUT"
mkdir -p "$OUT"
cp -R "$WORK/out/orca2d" "$OUT/orca2d"
mkdir -p "$OUT/web"
(cd "$ORCA2/web/dist" && find . -type f ! -name '*.map' -print0 | while IFS= read -r -d '' f; do
  mkdir -p "$OUT/web/$(dirname "$f")"; cp "$f" "$OUT/web/$f"; done)
rm -rf "$WORK/out" "$WORK/pyi"

if [ "$PLATFORM" = macos ]; then
  # PyInstaller ad-hoc signs what it collects on macOS; re-sign the bundle so every Mach-O carries a valid
  # signature after staging (arm64 refuses to run unsigned code). The app's own signing step replaces this.
  codesign --force --sign - "$OUT/orca2d/$EXE" >/dev/null
  codesign --verify --strict "$OUT/orca2d/$EXE"
fi

"$OUT/orca2d/$EXE" --selftest >/dev/null
du -sh "$OUT/orca2d" "$OUT/web"
echo "built $OUT/orca2d/$EXE"
