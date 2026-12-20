#!/bin/bash
# Assemble a runnable macOS app bundle from an incremental build, in a SEPARATE folder so a
# bundle packaged by build_release_macos.sh (build/<arch>/Snapmaker_Orca/) is never touched.
#
# It repeats the "Fix macOS app package" steps of build_release_macos.sh (copy the built .app,
# replace the Resources symlink with a real copy, add crashpad_handler/libsentry, ad-hoc sign)
# and adds orca2/dist/orca2 as Contents/Resources/orca2 when it exists. Files are APFS clones
# (cp -c), so the bundle costs almost no disk. It does not build, stage Snapmaker Control,
# run gettext or generate dSYMs.
#
# Usage: orca2/scripts/dev_package_macos.sh [arch] [config]    (defaults: uname -m, Release)
# Build first:  cmake --build build/<arch> --config Release --target Snapmaker_Orca
# Output:       build/<arch>/Snapmaker_Orca_LJI/Snapmaker Orca.app

set -euo pipefail

ARCH="${1:-$(uname -m)}"
BUILD_CONFIG="${2:-Release}"

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PROJECT_BUILD_DIR="$PROJECT_DIR/build/$ARCH"
DEPS="$PROJECT_DIR/deps/build/$ARCH/OrcaSlicer_dep"
OUT_DIR="$PROJECT_BUILD_DIR/Snapmaker_Orca_LJI"
APP="$OUT_DIR/Snapmaker Orca.app"
ORCA2_DIST="$PROJECT_DIR/orca2/dist/orca2"

# Clone when the filesystem supports it (APFS), plain copy otherwise.
clone() {
    cp -c "$@" 2>/dev/null || cp "$@"
}

APP_SOURCE_PATH="$PROJECT_BUILD_DIR/src/$BUILD_CONFIG/Snapmaker Orca.app"
if [ ! -d "$APP_SOURCE_PATH" ]; then
    APP_SOURCE_PATH="$PROJECT_BUILD_DIR/src/$BUILD_CONFIG/Snapmaker_Orca.app"
fi
if [ ! -d "$APP_SOURCE_PATH" ]; then
    echo "Error: cannot find built app bundle under $PROJECT_BUILD_DIR/src/$BUILD_CONFIG" >&2
    exit 1
fi

case "$APP" in
    "$PROJECT_BUILD_DIR/Snapmaker_Orca/"*) echo "Error: refusing to write into the release bundle folder" >&2; exit 1 ;;
esac

echo "Assembling $APP from $APP_SOURCE_PATH"
mkdir -p "$OUT_DIR"
rm -rf "$APP"
clone -pR "$APP_SOURCE_PATH" "$APP"

# Resources is a symlink to the source tree's resources/ in a build tree: replace it with a copy.
if [ -L "$APP/Contents/Resources" ]; then
    resources_path="$(readlink "$APP/Contents/Resources")"
    rm "$APP/Contents/Resources"
    clone -R "$resources_path" "$APP/Contents/Resources"
fi
find "$APP" -name '.DS_Store' -delete

# The optional Library/Device/Journal helper (frozen orca2d onedir + web UI).
if [ -d "$ORCA2_DIST" ]; then
    echo "Adding $ORCA2_DIST as Contents/Resources/orca2"
    rm -rf "$APP/Contents/Resources/orca2"
    clone -pR "$ORCA2_DIST" "$APP/Contents/Resources/orca2"
    ORCA2D_BIN="$APP/Contents/Resources/orca2/orca2d/orca2d"
    if [ -f "$ORCA2D_BIN" ] && ! codesign --verify "$ORCA2D_BIN" 2>/dev/null; then
        codesign --force --sign - "$ORCA2D_BIN"
    fi
else
    echo "Note: $ORCA2_DIST not found; the bundle has no orca2d helper (set ORCA2D_CMD to run one from source)."
fi

APP_MACOS_DIR="$APP/Contents/MacOS"
APP_FRAMEWORKS_DIR="$APP/Contents/Frameworks"
EXECUTABLE="$APP_MACOS_DIR/Snapmaker_Orca"

if [ -f "$DEPS/usr/local/bin/crashpad_handler" ]; then
    clone -f "$DEPS/usr/local/bin/crashpad_handler" "$APP_MACOS_DIR/crashpad_handler"
    codesign --force --sign - "$APP_MACOS_DIR/crashpad_handler" 2>/dev/null || true
fi
if [ -f "$DEPS/usr/local/lib/libsentry.dylib" ]; then
    mkdir -p "$APP_FRAMEWORKS_DIR"
    clone -f "$DEPS/usr/local/lib/libsentry.dylib" "$APP_FRAMEWORKS_DIR/libsentry.dylib"
    codesign --force --sign - "$APP_FRAMEWORKS_DIR/libsentry.dylib" 2>/dev/null || true
    install_name_tool -change "@rpath/libsentry.dylib" "@executable_path/../Frameworks/libsentry.dylib" "$EXECUTABLE" 2>/dev/null || true
fi

# Sign last, so the ad-hoc bundle seal covers everything above (including Resources/orca2).
codesign --force --sign - "$EXECUTABLE"

echo "Done: $APP"
