# Building Orca v2 / Snapmaker Orca locally (macOS, Apple Silicon)

_Verified 2026-10-24 on macOS 26 (Darwin 25.6), Xcode 26.2, M-series (16 cores, 64 GB), repo `main` @ `229efa64b8` (Snapmaker Orca 2.4.1)._

## TL;DR

```bash
# one-time tools
brew install automake autoconf texinfo libtool ninja pkgconf gettext
uv tool install "cmake==3.28.4"            # match CI's cmake ~3.28; avoid Homebrew cmake 4.x
export PATH="$HOME/.local/bin:$PATH"

cd OrcaSlicer
./build_release_macos.sh -dx -a arm64 -t 11.3     # deps  (~20 min, 3.8 GB in deps/build)
./build_release_macos.sh -sx -a arm64 -t 11.3     # app   (~7 min clean, 13 GB in build/)

# dev builds: turn OFF Sentry (see Problem 2), then rebuild + repackage
cmake -S . -B build/arm64 -DSLIC3R_SENTRY=OFF
cmake --build build/arm64 --config Release --target all
./build_release_macos.sh -sx -b -a arm64 -t 11.3  # -b = no reconfigure; repackages the .app
```

Output: `build/arm64/Snapmaker_Orca/Snapmaker Orca.app` (356 MB, packaged with resources and dSYMs). The raw build is at `build/arm64/src/Release/Snapmaker_Orca.app`.

**Always run dev builds with an isolated data dir** so they don't touch your installed Snapmaker Orca's settings and profiles:

```bash
"build/arm64/Snapmaker_Orca/Snapmaker Orca.app/Contents/MacOS/Snapmaker_Orca" --datadir ~/orca2-dev-data
```

## Steps, timings, results

| Step | Command | Time | Result |
|---|---|---|---|
| Clone | `git clone https://github.com/Snapmaker/OrcaSlicer.git` | ~1 min | 14,760 files |
| Upstream remote | `git remote add softfever https://github.com/SoftFever/OrcaSlicer.git && git fetch softfever main` | ~1 min | merge-base 2025-10-02 (`737948be1f`) |
| Tools | brew + `uv tool install cmake==3.28.4` | ~2 min | — |
| Deps | `build_release_macos.sh -dx -a arm64 -t 11.3` | ~20 min | 193/193 steps OK (Boost, CGAL, OCCT, OpenVDB, wxWidgets 3.1 (Orca fork), CURL, OpenSSL, Sentry, …) |
| App | `build_release_macos.sh -sx -a arm64 -t 11.3` | 408 s | 696 ninja steps OK; bundle + profile_validator + dSYMs |
| Rebuild with Sentry OFF | `cmake … -DSLIC3R_SENTRY=OFF` + build | 316 s | OK |
| Headless slice | see below | 1 s | `plate_1.gcode`, 9m48s / 3.05 g, 586-key CONFIG_BLOCK |
| GUI launch | `--datadir <scratch>` | — | Window up, gateway sidecar spawned, data dir populated |

## Problems hit (and fixes)

1. **CMake version.** CI pins CMake ~3.28. Homebrew ships 4.x, which drops `cmake_minimum_required(VERSION <3.5)` compatibility, and `deps/CMakeLists.txt` declares `3.2`. *Fix:* `uv tool install cmake==3.28.4` (3.28.6 isn't on PyPI) and put `~/.local/bin` first on `PATH`.
2. **Sentry is on by default.** `SLIC3R_SENTRY` defaults ON on macOS/Windows (`CMakeLists.txt:127-131`). Every run, **including CLI runs and dev builds**, starts `crashpad_handler`, which reports to Snapmaker's Sentry project with a `machine_id` tag. Its handler also intercepts crashes, so macOS writes no `.ips` report. *Fix for dev:* `-DSLIC3R_SENTRY=OFF`. For Orca v2 releases we'll need our own crash-reporting decision: our own DSN, or off.
3. **CLI segfaults on 3MFs without embedded settings.** The sample projects in `resources/handy_models/*.3mf` carry no `project_settings.config`. The CLI then dereferences `config.option<…>("printer_settings_id")` without a null check (`src/Snapmaker_Orca.cpp` ~line 1465). **The official Snapmaker Orca 2.4.0 crashes identically**, so this is an upstream bug, not our build. Workaround: slice STL/STEP with `--load-settings` and `--load-filaments`, or use 3MFs saved by the GUI.
4. **`--allow-newer-file` is a bare flag.** `--allow-newer-file 1` treats `1` as an input file ("No such file: 1"). Its purpose is to get past `Version Check: File Version 2.1.0.0-alpha not supported by current cli version 01.10.01.50`, which happens because the CLI's internal `SLIC3R_VERSION` is a BBS-style `01.10.01.50`.
5. **CLI crashes on Snapmaker's own U1 process profiles.** Every `…@Snapmaker U1 … .json` process profile has `"wipe_tower_filament": "0"`. Loading it through `--load-settings` segfaults in config loading/normalization. The key is a print `coInt`, with legacy handling at `PrintConfig.cpp:~7632`. I found the cause by bisecting keys, not with a debugger. *Workaround:* drop that key from flattened process JSON (its default is already `0`). Worth reporting upstream.
6. **The CLI doesn't resolve `inherits`.** Pass flattened presets. Prototype: `orca2/scripts/flatten_preset.py`.
7. **Profiles have UTF-8 BOMs.** Some `resources/profiles/Snapmaker/**/*.json` start with a BOM. Strict JSON parsers (Python `json`, serde) need BOM stripping (`utf-8-sig`).
8. **lldb hangs at `run`.** Developer mode is disabled (`DevToolsSecurity -status`), so the debugger waits on an authorization prompt that never appears in a non-interactive shell. *Fix (manual, once):* `sudo DevToolsSecurity -enable`.
11. **The build modifies tracked files.** `build_release_macos.sh` runs `scripts/packaging/stage_connect_bundle.py`. That downloads the hash-pinned **Snapmaker Control** release (`.github/connect-bundle.lock.json`, v1.8.3) from `github.com/Snapmaker/snapmaker_control` and overwrites `resources/web/flutter_web/` (it shows as 19 modified/deleted files in `git status`). It also drops `resources/snapmaker_control_macos_{arm64,x64}` (untracked). **Never commit these.** They are proprietary and not redistributable; see BLUEPRINT §10.1. To clean up: `git checkout -- resources/web/flutter_web`.
9. **Ninja Multi-Config leaves empty Debug/RelWithDebInfo app folders** (8 KB). Ignore them; Release is the real one.
10. **Build warnings:** ~1,100 in deps and many in the app, all benign for now.

## Verified headless slice (the future MCP / orca2d path)

```bash
P=resources/profiles; O=/tmp/o2
python3 -I orca2/scripts/flatten_preset.py $P Snapmaker machine  "Snapmaker U1 (0.4 nozzle)"                  > $O/m.json
python3 -I orca2/scripts/flatten_preset.py $P Snapmaker process  "0.20mm Standard @Snapmaker U1 (0.4 nozzle)" > $O/p.json
python3 -I orca2/scripts/flatten_preset.py $P Snapmaker filament "Generic PLA"                                > $O/f.json
python3 -c "import json;j=json.load(open('$O/p.json'));j.pop('wipe_tower_filament',None);json.dump(j,open('$O/p.json','w'))"
"build/arm64/Snapmaker_Orca/Snapmaker Orca.app/Contents/MacOS/Snapmaker_Orca" --datadir $O/data \
  --load-settings "$O/m.json;$O/p.json" --load-filaments "$O/f.json" \
  --arrange 1 --orient 0 --slice 0 --outputdir $O/out resources/handy_models/OrcaToleranceTest.stl
# → $O/out/plate_1.gcode with ; CONFIG_BLOCK_START … END (586 keys), est. time, filament grams
```

## Disk usage

`deps/build` 3.8 GB, `build/` 13 GB. Keep about 25 GB free. `build/` can be deleted and rebuilt from deps in ~7 min.

## Incremental dev loop

```bash
export PATH="$HOME/.local/bin:$PATH"
cmake --build build/arm64 --config Release --target Snapmaker_Orca   # C++ change: a few minutes
./build_release_macos.sh -sx -b -a arm64                              # repackage bundle (copies resources/)
```

Web UI work (`orca2/web`) needs no C++ rebuild. Run Vite against the mock bridge, or copy `dist/` into the bundle's `Contents/Resources/web/orca2/`.
