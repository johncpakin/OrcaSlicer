# Snapmaker Orca "Studio"

The slicer handles the middle of a print. This update adds the before and the after.

Snapmaker Orca gets three new tabs, in the order the work happens:

**Library → Prepare → Preview → Device → Journal**

- **[Library](#library)** keeps your models, and remembers which ones you have printed and how it went.
- **[Device](#device)** shows the printer while it works, and tracks how much filament is left on each spool.
- **[Journal](#journal)** records every slice and every print for you.

The tabs are off by default. Turn them on in **Preferences → Enable Library, Device and Journal tabs**, then
restart.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dark/01-library.webp">
  <img src="docs/screenshots/light/01-library.webp" alt="The Library: folders at the top, model cards below">
</picture>

[User guide](docs/USER_GUIDE.md) · [Build it](#build-on-macos-apple-silicon) · [What changed in Snapmaker Orca's own files](PATCHES.md)

## What's new

### Library

**Import a folder once and it stays in sync.** Point the Library at the folder your models are in. It brings in
every STL, 3MF, STEP and OBJ file, keeps your folder structure, and picks up new and changed files by itself.
Your own files are not moved or changed.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dark/02-library-collection.webp">
  <img src="docs/screenshots/light/02-library-collection.webp" alt="A folder opened in the Library, showing the folders inside it">
</picture>

**Everything about a model in one panel.** Click a model for a 3D preview you can turn, a check that it fits the
bed, every print you have made of it, and the settings of the last one you marked as good. It also tells you
which toolhead has a matching filament loaded, and how much is left.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dark/03-library-part.webp">
  <img src="docs/screenshots/light/03-library-part.webp" alt="A model opened beside the grid, with its 3D preview, last good settings and print history">
</picture>

**Straight onto the plate.** **Add to plate** puts a model in the project you already have open, with no file
dialog. **Print again** reprints it with the settings that worked last time.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dark/13-library-add-to-plate.webp">
  <img src="docs/screenshots/light/13-library-add-to-plate.webp" alt="The Add to plate menu: current plate, new project, or open the 3MF with its settings">
</picture>

### Device

**The whole printer on one page.** Camera, current job, all four toolheads, temperatures, bed level, recent
prints and manual controls.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dark/04-device.webp">
  <img src="docs/screenshots/light/04-device.webp" alt="The Device page during a print on a Snapmaker U1">
</picture>

**Spools that track themselves.** The U1 reads the RFID tag on each spool. The first time a tag is seen, the card
asks one question: new or used? After that, every print is subtracted from the spool that printed it. Take a
spool off, put it back later, and it carries on from where it was. Spools without a tag can be tracked too: you
tell the card what is loaded.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dark/09-toolhead-states.webp">
  <img src="docs/screenshots/light/09-toolhead-states.webp" alt="Four toolhead cards: a tracked spool, one running low, a new tag asking new or used, and an idle printer">
</picture>

*Sample spools. The amount turns amber when a spool is running low.*

**More than one printer.** Any Klipper printer that runs Moonraker can be added by its address. The Snapmaker U1
gets extra support for its toolheads, spool tags and camera.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dark/15-devices-all.webp">
  <img src="docs/screenshots/light/15-devices-all.webp" alt="Three printers side by side">
</picture>

*This picture uses the built-in sample printers. So far the page has been used with one real printer, a U1.*

**Commands are checked before they are sent.** The app looks at the printer's state, travel and temperature limits
first, and says why when it refuses. Commands that have not been confirmed on a real U1, such as loading and
unloading filament, are left out.

### Journal

**A print log you don't have to keep.** Each slice is recorded when it finishes. Prints come from the printer's own
history, so jobs started on the touchscreen, or finished while the app was closed, are included.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dark/06-journal.webp">
  <img src="docs/screenshots/light/06-journal.webp" alt="The Journal timeline, with totals for the last 30 days">
</picture>

**The full record of any print.** Actual time against the estimate, filament and cost, the settings used, and what
was loaded on each toolhead. Mark it **Pass**, **Partial** or **Fail**. A pass is what **Print again** uses next
time, and later prints of that model show which settings differ from it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dark/07-journal-print.webp">
  <img src="docs/screenshots/light/07-journal-print.webp" alt="One print opened in the Journal">
</picture>

**Grouped by part**, the same entries show how each model has gone over time.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dark/08-journal-by-part.webp">
  <img src="docs/screenshots/light/08-journal-by-part.webp" alt="The Journal grouped by part">
</picture>

### Light and dark

Every screen has both themes. The pictures on this page follow your GitHub theme.

## Good to know

- **Your data stays on your computer.** The three tabs talk only to the printers you add.
- **Slicing is untouched.** Nothing in the slicing engine changed. With the setting off, you get the stock tabs.
- **With the setting on**, this Device page takes the place of Snapmaker's in the tab strip. Snapmaker's own page
  comes back when you turn the setting off.
- **Tested on** macOS (Apple Silicon) with a Snapmaker U1. Windows and Linux have not been tested.

This is a community project, not an official Snapmaker release. It is a derivative of
[Snapmaker Orca](https://github.com/Snapmaker/OrcaSlicer) and is licensed under AGPL-3.0, the same as
Snapmaker Orca.

---

# For developers

How the Device page talks to a printer is described in [docs/HLSD/device.md](docs/HLSD/device.md).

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
