> **SUPERSEDED 2026-10-24** — Orca v2 now builds on mainline OrcaSlicer. Current blueprint: `../../../OrcaV2/orca2/docs/BLUEPRINT.md`. This Rev 1 is kept as reference for the Snapmaker fork.

# Orca v2 — Blueprint

_Phase 1 output. Written 2026-10-24 against Snapmaker/OrcaSlicer `main` @ `229efa64b8` (Snapmaker Orca 2.4.1). No upstream code has been changed._

Companion docs:
- [BUILD.md](BUILD.md): how to build locally, with every problem hit
- [recon/01-ui-shell.md](recon/01-ui-shell.md): window, tabs, web pages, JS↔C++ bridge
- [recon/02-data-files-profiles.md](recon/02-data-files-profiles.md): 3MF, presets, G-code, journal hooks, printers, CLI
- [recon/03-settings-system.md](recon/03-settings-system.md): setting defs, Tab UI, search, diff, i18n

---

## 0. North star

The app should be one place to organize parts, design them (eventually by chatting with Claude, text-to-CAD), slice, print, and remember how every print went.

Orca's slicer, G-code and 3D viewport are treated as a **black-box core**. We build a shell around it and do not re-engineer it.

```
 ┌──────────────────────────── Orca v2 app window (wxWidgets MainFrame) ───────────────────────────┐
 │  [Home/Library] [Prepare] [Preview] [Device] [Journal] [Studio(AI)] …                           │
 │                                                                                                 │
 │   NEW: web panels (React/TS)          STOCK: native Plater + GLCanvas3D, Tabs, Flutter device   │
 │   ┌───────────────────────────┐       ┌──────────────────────────────────────────────────────┐  │
 │   │ Library · Journal · Studio│◄─────►│ C++ bridge (o2_* commands on the existing SSWCP     │  │
 │   │ Settings presentation     │ wx.   │ channel): open in plater, slice, jump to setting,   │  │
 │   └────────────┬──────────────┘ post  │ read/write presets via Tab::load_config, events     │  │
 │                │ HTTP/WS               └───────────────────────┬──────────────────────────────┘  │
 └────────────────┼───────────────────────────────────────────────┼────────────────────────────────┘
                  ▼                                               │ one-line hooks: slice done,
     ┌────────────────────────────┐   HTTP (localhost)            │ export done, project saved
     │ orca2d  (Rust sidecar)     │◄──────────────────────────────┘
     │ SQLite + content store     │
     │ library · versions · journal · watch folders · thumbnails · G-code config parser │
     │ MCP server (library, journal, slicer-CLI, printer)                               │
     └───────────┬────────────────┘
                 │ spawns headless           ┌─────────────────────────┐
                 ├──────────────────────────►│ Snapmaker_Orca --slice  │ (same binary, CLI mode)
                 │                           └─────────────────────────┘
                 └──────────────────────────►  CAD worker (build123d/CadQuery, later) → STEP/STL
```

---

## 1. What we found (summary)

| Area | Reality in Snapmaker Orca 2.4.1 |
|---|---|
| Window | `MainFrame` with a custom `Notebook`. Tabs: Home(web), Prepare, Preview (both the same `Plater`), Device (native Bambu monitor **or** web `PrinterWebView`), Multi-device, Project(web), Calibration. Tab enum is positional and fragile. |
| Home screen | **Prebuilt Flutter Web bundle** (`resources/web/flutter_web/`, 43 MB, *source not in repo*). It is served by **`snapmaker_control_*`**, a closed prebuilt **Dart AOT gateway sidecar** that the app launches at startup and that owns accounts, device discovery and Moonraker/MQTT. The old jQuery `homepage/` is dead code. |
| Bridge | `window.wx.postMessage(json)` → C++; C++ → `window.postMessage`. Two protocols: legacy BBS `{command}` (`GUI_App::handle_web_request`) and Snapmaker **SSWCP** `{header, payload:{cmd:"sw_*", params, event_id}}` (`SSWCP.cpp`, 5.8k lines) with subscriptions. |
| Local servers | In-process `HttpServer` on `127.0.0.1:13629` serves `resources/web/*` and `/localfile/`. The gateway runs its own HTTP+WS on a discovered port. |
| Settings | ~814 option defs (`PrintConfig.cpp`) with label/tooltip/min/max/mode/enum metadata, enumerable at runtime. **Page/group layout is hardcoded** in `Tab.cpp` (539 `append_single_option_line` calls). Search indexes the live Tab UI. Several print keys are not on any page. Enable/disable rules live in `ConfigManipulation.cpp`. |
| Profiles | System: `resources/profiles/<Vendor>.json` and subfolders. User: `<data_dir>/user/<folder>/{machine,process,filament}/*.json` + `.info`, stored **as diffs vs `inherits`**. Writer is `ConfigBase::save_to_json`. |
| Resolved config | Every G-code file ends with `; CONFIG_BLOCK_START … END` holding **every resolved key** and preset names, plus time and filament stats. Every 3MF holds `Metadata/project_settings.config` (full JSON) and `slice_info.config`. **This is the journal's capture point, with zero slicing changes.** |
| Events | `EVT_PROCESS_COMPLETED` success branch (`Plater.cpp ~15493`) = slice done. `on_export_finished` (`~15198`) is an **empty stub** that already receives the final path. |
| Print completion | No C++ "print finished" signal on the Snapmaker path. Status lives in the gateway (`notify.device.object.changed`) and Moonraker (`print_stats.state`). |
| Headless | A real CLI: `--slice`, `--load-settings`, `--load-filaments`, `--export-3mf`, `--outputdir`, `--arrange`, `--orient`. It needs **flattened** presets (no `inherits` resolution). |
| Upstream | Snapmaker last merged SoftFever/OrcaSlicer at a 2025-10-02 commit. Since then Snapmaker has 668 commits and SoftFever ~7,100. Plater.cpp alone has ~23k changed lines vs that base. **Merging SoftFever directly is impractical. Snapmaker is our real upstream**, and SoftFever fixes arrive through Snapmaker. |

---

## 2. Non-negotiables → engineering rules

| Rule | How we enforce it |
|---|---|
| 1. Don't touch slicing, G-code, viewport or setting semantics | `src/libslic3r/**` is **read-only** for us, except for an optional additive JSON-dump function. CI check: `git diff upstream/main -- src/libslic3r` must be empty or allowlisted. |
| 2. Feature parity | The classic Tabs stay built and reachable (a "Classic settings" toggle is always present). The new settings view is generated from `print_config_def` metadata, so it covers **every key, including ones the Tabs never placed**. A parity test asserts set(keys in new UI) ⊇ set(`Preset::*_options()`). |
| 3. Profile compatibility | We never hand-write preset JSON. All writes go through `Tab::load_config` → `Tab::save_preset` → `Preset::save`. The journal stores raw resolved configs separately, in its own DB. |
| 4. Easy upstream merges | All new code lives under `orca2/` (service, web) and `src/slic3r/Orca2/` (C++ glue). Each upstream-file edit is a ≤10-line block wrapped in `// ORCA2: <reason>` … `// /ORCA2` markers. A script lists every marker so each merge has a checklist. |
| 5. AGPL-3.0 | Headers stay untouched. New files carry an AGPL-3.0 header. `orca2d` is AGPL too, since it ships with the app. The closed `snapmaker_control` and Flutter bundle are **separate programs** we invoke and don't modify. |

---

## 3. Repository layout (proposed)

```
OrcaSlicer/                         ← Snapmaker fork, tracks origin/main
├── src/slic3r/Orca2/               ← NEW C++ glue (only C++ we own)
│   ├── Orca2Bridge.{hpp,cpp}       ← o2_* command family on the SSWCP channel
│   ├── Orca2Panel.{hpp,cpp}        ← generic WebView tab hosting our pages
│   ├── Orca2Hooks.{hpp,cpp}        ← on_slice_completed / on_export_finished / on_project_saved → POST to orca2d
│   ├── SettingsBridge.{hpp,cpp}    ← defs/values/setValue/diff via Tab::load_config
│   └── Orca2Service.{hpp,cpp}      ← spawn/health-check orca2d (pattern: ConnectionProcessManager)
├── orca2/
│   ├── docs/                       ← this blueprint, BUILD.md, recon/
│   ├── web/                        ← React + TypeScript + Vite app (library, journal, settings, studio)
│   │   └── dist/ → copied to resources/web/orca2/ at build
│   ├── service/                    ← orca2d (Rust: axum + rusqlite + notify + rmcp)
│   ├── schema/                     ← SQL migrations, option_explanations.json (plain-language side-car keyed by opt_key)
│   └── scripts/                    ← list ORCA2 markers, parity test, upstream-merge helper
└── (upstream files: ~8 small marked edits, see §5)
```

---

## 4. Recommended architecture & tradeoffs

### 4.1 New UI: web frontend in our own panels (recommended) vs native wxWidgets

| | **Web (React/TS in WKWebView/WebView2/webkit2gtk)** | Native wxWidgets |
|---|---|---|
| Fit with codebase | Snapmaker already moved Home and Device to web. The webview stack, bridge, local HTTP server and dark/light UA flag already exist. | Matches Tabs/Plater, but wx custom widgets (cards, grids, virtualized lists, rich diffs) are slow to build and look dated. |
| Iteration speed | Vite hot reload in a browser against a mock bridge, **without rebuilding the 600+ target C++ app** | Every change is a C++ rebuild |
| AI / chat / markdown / 3D thumbnails | Native territory: streaming chat UI, three.js STL preview, markdown | Painful |
| Upstream merge cost | Near zero: lives in `orca2/web` | Grows with every panel |
| Costs | Two languages to debug. Webview quirks: macOS handler-install delay, focus/keyboard, IME. Startup of a few hundred ms per panel. Three engines to test. | Single toolchain, native feel |

**Recommendation: web.** Use React + TypeScript + Vite with a component library (shadcn/Radix + Tailwind), shipped as static files in `resources/web/orca2/`. They are served by the **existing** in-process `HttpServer` (`http://127.0.0.1:13629/web/orca2/…`), so we need no new server inside the app.

We do **not** fork, modify or redistribute the Flutter bundle. It is proprietary Snapmaker Control; see §10.1. In local dev builds it keeps running the Device tab. Distributed Orca v2 builds get our own Moonraker-based device panel for the U1 (Phase 4b), plus optional use of a user-installed official Snapmaker Control.

Native wx is used only where the core lives: the Plater, the viewport and the classic Tabs stay exactly as they are.

### 4.2 Library + journal data: Rust sidecar `orca2d` (recommended) vs inside the C++ app

| | **Rust sidecar** | C++ in-process (SQLite added to deps) |
|---|---|---|
| Upstream diff | ~0 lines | New dep in `deps/`, new code linked into `libslic3r_gui` |
| Build time | `cargo build` in seconds; independent release cadence | Tied to the slow app build |
| Runs without GUI | Yes: folder watching, imports, MCP server for Claude, CLI slicing | No |
| Crash isolation | Yes | A DB bug can take down the slicer |
| Precedent | Snapmaker already ships a sidecar (`snapmaker_control`) launched by `ConnectionProcessManager` | — |
| Costs | Process lifecycle, port discovery, a second language, cross-platform packaging and signing of one more binary | — |

**Recommendation: Rust `orca2d`.** Stack: axum (HTTP+WS), rusqlite (SQLite WAL), `notify` (watch folders), `zip`/`quick-xml` (3MF metadata without libslic3r), and the `rmcp` crate (MCP server). Data lives in `<data_dir>/orca2/` (`library.db` plus a content-addressed `blobs/<sha256>` store), next to Orca's own data dir.

The web panels call `orca2d` directly over HTTP for data, and call C++ over the bridge for app actions. C++ only *notifies* `orca2d`. It never queries it on a hot path.

### 4.3 How the pieces talk

| From → To | Channel | Examples |
|---|---|---|
| Web → C++ | `window.wx.postMessage` SSWCP envelope, `cmd: "o2_*"` | `o2_OpenInPlater{path}`, `o2_SliceCurrent`, `o2_JumpToSetting{key}`, `o2_GetDefs{type}`, `o2_SetValue{type,key,value}`, `o2_SubscribeAppEvents` |
| C++ → Web | `send_to_js` replies + `event_id` subscriptions | `slice_completed`, `preset_changed`, `tab_changed` |
| Web → orca2d | `fetch` / WebSocket `http://127.0.0.1:<port>` (port via `o2_GetServiceInfo`) | parts, versions, collections, journal, search, thumbnails |
| C++ → orca2d | one-shot HTTP POST from `Orca2Hooks` (libcurl is already a dep) | `POST /journal/slices {gcode_path, plate, project_path}`, `POST /journal/exports`, `POST /library/projects/saved` |
| orca2d → slicer | spawn the same binary in CLI mode | headless slicing for MCP / batch |
| orca2d → printer | Moonraker HTTP/WS directly (U1 is Klipper-based) | print state for "finished" journal marking |
| Claude → everything | MCP (stdio + streamable HTTP) served by orca2d | `library.search`, `journal.compare`, `slicer.slice`, `cad.generate`, `printer.send` |

---

## 5. Seams: exact upstream edits (target ≤ 10, each marked `// ORCA2`)

| # | File | Edit | Purpose |
|---|---|---|---|
| 1 | `src/slic3r/CMakeLists.txt` | `include(Orca2/Orca2.cmake)` (one line; our file lists our sources) | build our glue |
| 2 | `src/slic3r/GUI/WebViewDialog.cpp:~40` + `MainFrame::reload_gateway_pages` | Home URL → `…/web/orca2/index.html#/home` when `orca2_shell=1` in AppConfig, else stock | new Home + Library; instant fallback to stock |
| 3 | `src/slic3r/GUI/MainFrame.cpp` `init_tabpanel()` + `show_device()` | `Orca2::add_tabs(m_tabpanel)` after Calibration (appended, found by pointer) | Journal and Studio tabs |
| 4 | `src/slic3r/GUI/SSWCP.cpp` `create_sswcp_instance` | `if (Orca2::is_o2_cmd(cmd)) return Orca2::make_instance(...)` | route `o2_*` commands to our file |
| 5 | `src/slic3r/GUI/Plater.cpp` `on_process_completed` success branch | `Orca2::Hooks::on_slice_completed(...)` | journal: slice |
| 6 | `src/slic3r/GUI/Plater.cpp` `on_export_finished` stub | `Orca2::Hooks::on_export_finished(evt.GetString())` | journal: final G-code path |
| 7 | `src/slic3r/GUI/Plater.cpp` after `store_bbs_3mf` in `export_3mf` | `Orca2::Hooks::on_project_saved(path)` | library: project versions |
| 8 | `src/slic3r/GUI/GUI_App.cpp` `on_init_inner` (near `start_gateway_service`) | `Orca2::Service::start()` | launch orca2d |
| 9 | `src/slic3r/GUI/ParamsPanel.cpp` header | "Explain / Compare / Search all" button opening our settings panel | settings presentation entry |
| 10 | `src/slic3r/GUI/Tab.hpp` / `Search.hpp` | `friend class Orca2::SettingsBridge;` | read page layout and searcher without changing behavior |

Printer send hooks (`PrintHost.cpp:332`, U1 `WebPreprintDialog`) are deferred. Print **outcome** is captured by `orca2d` watching Moonraker, so no extra C++ is needed.

---

## 6. Data model (orca2d SQLite, v1)

```sql
part(id, name, description, created_at, updated_at, cover_blob, archived)
part_version(id, part_id, version_no, kind  -- 'design'|'imported'|'ai_generated'
             , blob_sha256, file_name, format -- stl|3mf|step|obj
             , parent_version_id, source_path, notes, created_at,
             gen_prompt, gen_code)          -- text-to-CAD provenance (later)
tag(id, name), part_tag(part_id, tag_id)
collection(id, name, parent_id), collection_part(collection_id, part_id)
watch_folder(id, path, recursive, last_scan_at)
thumbnail(blob_sha256, size, png_blob_sha256)

slice(id, created_at, project_path, project_blob_sha256, plate_index,
      gcode_blob_sha256, orca_version, printer_settings_id, print_settings_id,
      filament_settings_ids_json, est_time_s, filament_used_g, filament_used_m,
      resolved_config_json,          -- parsed CONFIG_BLOCK, full
      config_hash)                   -- dedupe identical configs
slice_part(slice_id, part_version_id)        -- which library parts were on the plate
print(id, slice_id, printer_id, started_at, finished_at,
      state  -- sent|printing|complete|cancelled|error
      , outcome -- pass|fail|partial|null (user)
      , rating, notes)
print_photo(print_id, blob_sha256, caption, taken_at)
printer(id, name, host, kind, serial)
```

"Why did this print come out like this?" works as follows. Pick a print, then `diff(resolved_config_json, last print with outcome=pass on the same part/printer)`. The diff is grouped by our settings taxonomy and explained with `option_explanations.json`. This mirrors Orca's own `deep_diff` semantics. Values are compared as serialized strings, the same way Orca serializes them.

Part ↔ slice linking: `ModelObject::input_file` plus a hash of the loaded file give the provenance. Parts opened *from the library* carry their `part_version_id` through `o2_OpenInPlater`.

---

## 7. Settings experience (same settings, better presentation)

1. **Metadata source:** `SettingsBridge::get_defs` walks `print_config_def.options` ∩ `Preset::{print,filament,printer}_options()`. It returns key, type, label, full_label, tooltip, sidetext, min/max, mode, enums (including Snapmaker `_u1`/`_ex` variants), default, and the stock page/group from the Tab layout.
2. **Layout:** stock pages/groups by default. Our own taxonomy ("I want stronger parts", "faster", "better surfaces") is a *view* on top. Keys the Tabs never placed appear under "Other (not shown in classic UI)".
3. **Writes:** only `setValue` → clone the edited config → `Tab::load_config`. This runs `ConfigManipulation` (enable/disable plus its confirmation dialogs) exactly as stock. Validation mirrors `Field.cpp`.
4. **Explanations:** `orca2/schema/option_explanations.json`, keyed by `opt_key`. It is seeded from `doc/print_settings/**.md` (filenames already match the Tab wiki paths) and Claude-assisted rewriting, then human-reviewed. Setting definitions are never edited.
5. **Compare:** "vs system preset" (Orca's own diff), "vs last good print" (journal), and "vs any past print". Each row has "apply this value" (→ `setValue`) and "show in classic UI" (→ `Sidebar::jump_to_option`).
6. **Search:** across every key, label, tooltip and explanation, in English and the active language. Unlike stock, it does not depend on the Tab having placed the option.

---

## 8. Text-to-CAD & AI (end goal; design it in now, build it later)

**Flow:** Chat in the Studio tab → Claude (Agent SDK) with the orca2d MCP tools → `cad.generate(prompt)` writes **build123d** Python → a sandboxed CAD worker runs it and returns STEP + STL + render → preview in a three.js viewer → refine through chat → `library.save` (a new `part_version` with `kind=ai_generated`, `gen_prompt`, `gen_code`) → `slicer.open` (GUI) or `slicer.slice` (headless CLI with a flattened preset) → `printer.send` → the journal records it.

Why build123d/CadQuery: it is OCCT-based like Orca's STEP import (OCCT is already in our deps), produces real B-rep STEP rather than just meshes, and LLMs write it well. OpenSCAD is a simpler fallback.

MCP tool surface (v1):
- `library.search` / `get` / `add` / `tag`
- `journal.list` / `get` / `compare` / `annotate`
- `settings.describe(key)`, `settings.diff(a, b)`
- `slicer.slice(part_version, printer, process, filament)` → G-code + stats
- `slicer.open_in_gui`
- `printer.status` / `send`
- `cad.generate` / `cad.refine`

Later: an embedded terminal for Claude Code pointed at the same MCP server, and a marketplace for skills, parametric templates and profiles. These are out of scope now, but the data model already carries provenance fields for them.

---

## 9. Roadmap

| Phase | Deliverable | Upstream edits |
|---|---|---|
| **1 (done)** | Local build, structure map, this blueprint | 0 |
| 2: Skeleton | `orca2/web` (Vite+React, mock bridge), `orca2d` (health, SQLite, migrations), `src/slic3r/Orca2/` glue, edits #1, #4, #8. "Hello" `o2_Ping` round-trip in the real app. Script listing ORCA2 markers. | 3 |
| 3: Library | Home → Library (#2): import folders (STL/3MF/STEP), thumbnails (3MF embedded PNGs first; three.js render for STL/STEP), tags, collections, search, open in plater, design versions | +1 |
| 4: Journal | Hooks #5–#7, CONFIG_BLOCK parser, journal tab (#3), Moonraker watcher for print state, pass/fail, photos, notes, compare-to-last-good | +4 |
| 4b: Device | Our own Moonraker device panel for the U1: upload, start, pause, status, camera. Built on in-tree AGPL `MoonRaker.cpp` / the Moonraker API. It removes the dependency on proprietary Snapmaker Control for distributed builds. | +1 |
| 5: Settings | SettingsBridge (#9, #10), metadata-driven panel, explanations side-car, diff vs journal, parity test | +2 |
| 6: AI | MCP server in orca2d, Studio tab chat, build123d worker, text-to-CAD → library → slice → print | 0 |
| 7: Later | Claude Code terminal, marketplace | — |

---

## 10. Risks & open questions

1. **⚠ Proprietary Snapmaker component that we cannot redistribute. This is the biggest strategic finding.**
   - **What it is:** the gateway sidecar and the Flutter Home/Device/pre-print web UI both ship as **Snapmaker Control** (`github.com/Snapmaker/snapmaker_control`, binary releases only). `build_release_macos.sh` downloads a hash-pinned release (`.github/connect-bundle.lock.json`, currently v1.8.3) and overwrites `resources/web/flutter_web/` and `resources/snapmaker_control_*`.
   - **What its license says:**
     - It is **proprietary, not AGPL**.
     - Redistribution by anyone other than Snapmaker or its authorized distributors is prohibited.
     - It may be used only "in connection with Snapmaker Orca and genuine Snapmaker products".
     - Reverse engineering is prohibited.
     - It may not be used "to build a competing product".
   - **Consequences for Orca v2:**
     1. We **must not bundle** `snapmaker_control` or `flutter_web` in any Orca v2 build we distribute.
     2. Our Home/Library must not depend on it. The blueprint already assumes this.
     3. U1 device control and printing needs an AGPL path of our own. The U1 is Klipper/Moonraker, and `Utils/MoonRaker.cpp` (AGPL, already in tree) plus Moonraker's documented HTTP/WS API cover upload, start, status and camera.
     4. Optionally, at runtime we can detect an **officially installed** Snapmaker Control and launch the user's own copy for features we haven't replaced. The user obtains it through Snapmaker's official channel, so we never redistribute it.
     5. **We will not reverse-engineer** its protocols. The existing in-tree C++ client (`GatewayService`, `SSWCP`) is AGPL and fine to read and use.
   - *Get a real legal read before any public release. This is not legal advice.*
   - For local personal builds, the build script's download is ordinary use through an official channel.
2. **Fragile tab indices** (`TabPosition`). Always append new tabs and locate them by pointer.
3. **`ConfigManipulation` dialogs.** Setting some values pops native confirmation dialogs. The web settings UI must tolerate a modal wx dialog appearing over it.
4. **The CLI needs flattened presets.** orca2d must resolve `inherits` chains itself, or ask the GUI for `full_config()` through the bridge.
5. **Branding/identity.** Same `SLIC3R_APP_KEY` (`Snapmaker_Orca`) means a shared data dir with stock Snapmaker Orca. That is good for profile sharing, but two instances writing the same conf could race. Decide whether Orca v2 shares the data dir (recommended for rule 3) or uses its own with symlinked `user/` profiles.
6. **SoftFever fixes** reach us only through Snapmaker. Cherry-picking directly from SoftFever is possible but costly.
7. **Webview engines** differ: Safari/WebKit on macOS and Linux, Chromium/Edge on Windows. Target ES2020 and test all three.
8. **Telemetry.** Sentry crash and log reporting to Snapmaker's project is on by default, with a `machine_id` tag. PostHog is also in the Flutter bundle. Orca v2 needs its own decision: our own DSN, opt-in, or off. Dev builds use `-DSLIC3R_SENTRY=OFF`.
9. **The CLI is fragile.** It segfaults on 3MFs without embedded settings and on U1 process profiles containing `wipe_tower_filament` (see BUILD.md). orca2d's headless path must sanitize its inputs: flatten, strip BOMs, drop known-bad keys, and add a watchdog on exit code 139. Report both bugs upstream.
10. **`/localfile/<any path>`** on the in-process HTTP server (127.0.0.1:13629) serves arbitrary local files to anything that can reach localhost. This is pre-existing upstream behavior. orca2d must not copy that pattern: it should bind to 127.0.0.1, use a per-session token, and keep a path allowlist.
