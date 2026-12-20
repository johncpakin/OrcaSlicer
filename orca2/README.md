# Library, Device and Journal for Snapmaker Orca

Three optional tabs for Snapmaker Orca: a **Library** for your models, a **Device** page with automatic spool
tracking, and a **Journal** of every slice and print. They are off by default and are switched on in
Preferences.

- How to use it: [docs/USER_GUIDE.md](docs/USER_GUIDE.md)
- Every edit to an existing Snapmaker Orca file: [PATCHES.md](PATCHES.md)
- How the Device page talks to a printer: [docs/HLSD/device.md](docs/HLSD/device.md)

This is a derivative of [Snapmaker Orca](https://github.com/Snapmaker/OrcaSlicer) and is licensed under
AGPL-3.0, the same as Snapmaker Orca.

## What is where

| Path | What it is |
|---|---|
| `src/slic3r/GUI/Orca2/` | C++ host code: adds the tabs, starts the helper, reports slice and send events |
| `orca2/orca2d/` | The helper service (Python): database, Moonraker client, HTTP API, tests |
| `orca2/web/` | The screens (React and TypeScript) |
| `orca2/design-system/` | Design tokens and component styles the screens are built from |
| `orca2/scripts/` | Build and packaging scripts |
| `orca2/sims/` | Printer simulators for trying the Device page without a printer |

At run time Snapmaker Orca starts the helper as a separate process and shows its pages in native tabs. The
helper listens on the local machine only.

## Build on macOS (Apple Silicon)

This builds Snapmaker Orca from source with the three tabs included. Tested on macOS with Xcode installed.
Windows and Linux are not tested yet.

**You need** about 25 GB of free disk space and roughly 30 minutes for a first build.

### 1. Tools

```bash
brew install automake autoconf texinfo libtool ninja pkgconf gettext node uv
uv tool install "cmake==3.28.4"
export PATH="$HOME/.local/bin:$PATH"
```

Use CMake 3.28, not Homebrew's CMake 4: the dependency build does not configure with CMake 4.

### 2. Source

```bash
git clone https://github.com/johncpakin/OrcaSlicer.git
cd OrcaSlicer
git checkout feature/library-journal-inventory
```

### 3. The helper and the screens

```bash
orca2/scripts/build_helper.sh
```

This builds the web UI and packs the helper into one self-contained program at `orca2/dist/orca2/`. It needs a
network connection the first time, for npm and PyPI packages. Build it before the app, so the app build can
include it.

### 4. Dependencies, then the app

```bash
./build_release_macos.sh -dx -a arm64 -t 11.3     # dependencies, about 20 minutes, once
./build_release_macos.sh -sx -a arm64 -t 11.3     # the app, about 7 minutes
```

The second command is Snapmaker's own build script. It downloads Snapmaker Control, the closed-source part
that provides the Home page and the stock printer connection, directly from Snapmaker. This repository does
not contain or redistribute it.

### 5. Turn off crash reporting for your own build

Snapmaker Orca reports crashes to Snapmaker by default. A build you made yourself should not send reports to
them. Reconfigure with reporting off and repackage:

```bash
cmake -S . -B build/arm64 -DSLIC3R_SENTRY=OFF
cmake --build build/arm64 --config Release --target all
./build_release_macos.sh -sx -b -a arm64 -t 11.3
```

The app is at `build/arm64/Snapmaker_Orca/Snapmaker Orca.app`.

### 6. Run it

Start it with its own settings folder, so it does not touch an installed Snapmaker Orca:

```bash
"build/arm64/Snapmaker_Orca/Snapmaker Orca.app/Contents/MacOS/Snapmaker_Orca" --datadir ~/snapmaker-orca-lji
```

Then open **Preferences**, tick **Enable Library, Device and Journal tabs**, and restart the app the same way.
The [user guide](docs/USER_GUIDE.md) takes it from there.

The build is not signed with a developer certificate. If macOS refuses to open it from Finder, right-click the
app and choose **Open**.

## Tests

The helper's tests need no printer and no network. They run against responses captured from a Snapmaker U1 and
a generic Klipper printer.

```bash
cd orca2/orca2d
uv venv --python 3.12 .venv
uv pip install --python .venv/bin/python -r requirements-dev.txt
.venv/bin/python -m pytest -q
```

For the screens:

```bash
cd orca2
npm ci
npm run lint
npm run build
```

The C++ mapping of the helper's printer data into Snapmaker Orca's filament sync is covered by
`tests/slic3rutils/Orca2MachineInfo_test.cpp`, which is part of the `gateway_tests` target.

## Working on it

- **C++ change:** `cmake --build build/arm64 --config Release --target Snapmaker_Orca`, then
  `orca2/scripts/dev_package_macos.sh`, which assembles a separate test app at
  `build/arm64/Snapmaker_Orca_LJI/` without touching the packaged one.
- **Helper or screen change:** `orca2/scripts/build_helper.sh`, then `orca2/scripts/install_helper_macos.sh`
  with the test app closed. No C++ rebuild is needed.
- **No printer:** `orca2/sims/run.sh start` runs simulated printers, including a U1, that accept the same
  commands and refuse the same mistakes.
- Every line changed in an existing Snapmaker Orca file is wrapped in an `// ORCA2:` marker and listed in
  [PATCHES.md](PATCHES.md). `git grep -n "ORCA2:"` finds them all.
