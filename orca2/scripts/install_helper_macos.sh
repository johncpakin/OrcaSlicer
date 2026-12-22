#!/bin/bash
# Put a freshly built helper (orca2/dist/orca2, from build_helper.sh) into the existing test app bundle without
# re-assembling the app: only Contents/Resources/orca2 is replaced, then the bundle is ad-hoc signed again.
# Refuses while the test app is running (the running helper loads files from that folder).
#
# Usage: orca2/scripts/install_helper_macos.sh [arch]    (default: uname -m)
set -euo pipefail

ARCH="${1:-$(uname -m)}"
PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
APP="$PROJECT_DIR/build/$ARCH/Snapmaker_Orca_LJI/Snapmaker Orca.app"
DIST="$PROJECT_DIR/orca2/dist/orca2"
DEST="$APP/Contents/Resources/orca2"

[ -x "$DIST/orca2d/orca2d" ] || { echo "Error: $DIST/orca2d/orca2d missing (run orca2/scripts/build_helper.sh)" >&2; exit 1; }
[ -d "$APP" ] || { echo "Error: $APP missing (run orca2/scripts/dev_package_macos.sh)" >&2; exit 1; }
if pgrep -f "$APP/Contents/MacOS/" >/dev/null; then
    echo "Error: the test app is running. Save your project, quit it, then run this again." >&2
    exit 1
fi

rm -rf "$DEST.previous"
[ -d "$DEST" ] && mv "$DEST" "$DEST.previous"
cp -c -pR "$DIST" "$DEST" 2>/dev/null || cp -pR "$DIST" "$DEST"
codesign --verify "$DEST/orca2d/orca2d" 2>/dev/null || codesign --force --sign - "$DEST/orca2d/orca2d"
rm -rf "$DEST.previous"
codesign --force --sign - "$APP/Contents/MacOS/Snapmaker_Orca"
echo "Installed the helper into $APP"
