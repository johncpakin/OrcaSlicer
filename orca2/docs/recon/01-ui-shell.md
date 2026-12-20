# Recon 01 — UI shell, tabs, web pages, JS↔C++ bridge

_Generated 2026-10-23 against Snapmaker/OrcaSlicer `main` @ 229efa64b8 (Snapmaker Orca 2.4.1). Line numbers drift; re-grep before relying on them._

**Headline:** the shell is a custom `Notebook` in `MainFrame`. Home and the Snapmaker Device tab are a **prebuilt Flutter Web app** (`resources/web/flutter_web/`, source NOT in repo) served by an external **gateway process** (`snapmaker_control_<os>_<arch>`) launched at startup. Pages call C++ via `window.wx.postMessage`; C++ replies via `window.postMessage`, dispatched by `SSWCP.cpp`.

## 1. Startup & top-level window

- `GUI_Run` → `new GUI_App()` → `wxEntry` (`GUI_Init.cpp:31,47,86-97`); `IMPLEMENT_APP` `GUI_App.cpp:1264`.
- `GUI_App` ctor: `init_app_config()`, `init_webview_runtime()` (Win), starts in-process `HttpServer` on `127.0.0.1:13629` (`:1295-1297`, `HttpServer.hpp:19`).
- `OnInit` (`:2390`) → `on_init_inner` (`:2467`): `load_language` → **`start_gateway_service()`** (2598) → fonts/theme → splash → `preset_bundle->load_presets` → **`new MainFrame()`** (2879) → `select_tab(0)` → Show → idle `post_init()` (`:1011`, loads CLI files, switches to 3D editor).
- `MainFrame` ctor (`MainFrame.cpp:239`): `m_recent_projects(18)`, `BBLTopbar` (custom title bar + menus, 2941-3100), `init_tabpanel()` (1136-1309) → `Notebook` (`Notebook.hpp`; `AddPage(page, text, bmp_active, bmp_inactive, select)`).
- `TabPosition` (`MainFrame.hpp:210-221`): Home 0, 3DEditor 1, Preview 2, Monitor 3, MultiDevice 4, Project 5, Calibration 6, Auxiliary 7, DebugTool 8. **Positional — Project/Calibration shift when MultiDevice is off** (admitted at `:1346-1347`).

| Tab | Class | Created | Tech |
|---|---|---|---|
| Home | `WebViewPanel` (`WebViewDialog.hpp:36`) | `MainFrame.cpp:1250,1256` | Webview → `gateway_web_url("home_page")` (Flutter) |
| Prepare | `Plater` | `:956` | Native wx + OpenGL |
| Preview | same `m_plater` | `:957` | Native |
| Device (Bambu) | `MonitorPanel` | `:1269-1271` | Native |
| Device (Snapmaker / other) | `PrinterWebView` | `:1273-1280`, `show_device()` `:1312-1383` | Webview (Flutter `device_control` or printer web UI) |
| Multi-device | `MultiMachinePage` | `:1282-1287` (if `enable_multi_machine`) | Native |
| Project | `ProjectPanel` | `:1289-1291` | Webview `resources/web/model/index.html` |
| Calibration | `CalibrationPanel` | `:1293-1295` | Native |

- Settings: `create_preset_tabs()` (`MainFrame.cpp:1474-1497`) — print/plate/object/part/layer tabs in `ParamsPanel` (reparented into Plater sidebar, `Plater.cpp:3312-3320`); filament/printer tabs in `ParamsDialog` popup.
- Tab switching: `select_tab` (`:3639`), `request_select_tab` (`:3673`) via `EVT_SELECT_TAB`.

## 2. Embedded web pages (`resources/web/`)

| Dir | Purpose | Host | Tech |
|---|---|---|---|
| `flutter_web/` (43 MB) | **Current Home, device control, pre-print/pre-upload** | `WebViewPanel`, `PrinterWebView`, `WebDeviceDialog`, `WebPreprintDialog`, `WebUrlDialog` | Compiled Flutter (CanvasKit, PostHog). `version.json` orca 2.3.40. Synced in by commits like `8aca1e04fe`. |
| `homepage/` | Legacy BBS/Orca home — **unused** (URL commented out `WebViewDialog.cpp:41`) | — | jQuery |
| `guide/` | Setup wizard, plugin download | `GuideFrame` (`WebGuideDialog.cpp`), `WebDownPluginDlg` | jQuery + swiper |
| `preset_bind/` | Preset binding | `WebPresetDialog` | jQuery |
| `login/` | Login error pages | `ZUserLogin` | jQuery |
| `model/` | Project tab (3MF info) | `ProjectPanel` | plain JS |
| `orca/` | `missing_connection.html` fallback | various | static |
| `include/ data/ image/` | shared jQuery, `globalapi.js`, i18n `text.js` | — | — |

**Serving:** `start_gateway_service` (`GUI_App.cpp:5683-5724`) launches `snapmaker_control_*` (`Utils/ConnectionProcessManager.cpp:92-100`). `GatewayService` polls `/api/health` (base_url + `pages` map, `GatewayProtocol.cpp:51-99`), opens JSON-RPC WebSocket `/ws` (`query.device.current`, `notify.account.changed`, `notify.device.*`). `gateway_web_url(key)` (`GUI_App.cpp:5954-5963`): keys `home_page`, `device_control`, `pre_paint_page`, `pre_paint_upload_page`; fallback `http://127.0.0.1:13629/web/orca/missing_connection.html`. `MainFrame::reload_gateway_pages()` (`:4049-4057`). In-process `HttpServer` refuses `/web/flutter_web/` (`HttpServer.cpp:1010-1011`), serves other `resources/web/*`, `/localfile/<path>`.

### Bridge

- `WebView::CreateWebView` (`Widgets/WebView.cpp:374-484`) → `AddScriptMessageHandler("wx")` ⇒ JS `window.wx.postMessage(str)` → `wxEVT_WEBVIEW_SCRIPT_MESSAGE_RECEIVED`. Mac installs handler via `CallAfter` (holds URL until ready).
- Reply: `WebView::RunScript(view, "window.postMessage(...)")`.
- UA `SM-Slicer/v<ver> (dark|light)`; `globalapi.js:337-344` `IsInSlicer()`, `SendWXMessage`.

**Protocol A — legacy BBS:** `{"sequence_id","command","data"}` → `GUI_App::handle_web_request` (`GUI_App.cpp:4241-~4440`): `get_recent_projects`, `homepage_newproject`, `homepage_openproject`, `homepage_open_recentfile`, `homepage_delete_recentfile`, `homepage_explore_recentfile`, `common_openurl`, … Dialog-local handlers in `WebGuideDialog`, `Project.cpp:246-272`.

**Protocol B — Snapmaker SSWCP (Flutter):** `{"header":{…},"payload":{"cmd":"sw_X","params":{…},"event_id":"…"?}}` → `SSWCP::handle_web_message` (`SSWCP.cpp:5658-5702`) → `create_sswcp_instance` (`:5633-5655`) by command family: machine find / connect / option (`sw_MachinePrintStart`, `sw_CameraStartMonitor`…), project (`sw_NewProject`, `sw_OpenProject`, `sw_GetRecentProjects`, `sw_OpenRecentFile`, `sw_DeleteRecentFiles`, `sw_SubscribeRecentFiles`), login/file, page state, base (`sw_SwitchTab`, `sw_OpenOrcaWebview`, `sw_OpenBrowser`, `sw_GetSoftwareInfo`, `sw_Log`). Reply `send_to_js()` (`:1096-1132`) `{"header","payload":{"code","message","data"}}`. Non-empty `event_id` ⇒ long-lived subscription (`add_infinite`).

Examples: `sw_SwitchTab {target:"3DEditor"}` → `SSWCP.cpp:1183-1201` → `m_tab_map` (`:5545-5555`) → `request_select_tab`. `sw_OpenRecentFile {path}` → `:4002-4022` → `GUI_App::request_open_project` (`:4462-4480`).

## 3. Current home screen

- Recents: `MainFrame::FileHistory` (`MainFrame.hpp:153-171`, wxFileHistory + thumbnails deque, 18 entries). Persisted `[recent_projects]` in AppConfig (`AppConfig.cpp:1191-1216`). Thumbnails via `bbs_3mf_get_thumbnail` (TBB, `:~3845-3857`).
- `add_to_recent_projects` (`MainFrame.cpp:3786-3805`) → AppConfig + legacy push + **`recent_file_notify(json)`** (`GUI_App.cpp:7481-7490`) to `sw_SubscribeRecentFiles` subscribers.
- Item JSON (`:3871-3901`): `project_name`, `path`, `time`, `image` (data-URI PNG).
- `WebViewPanel::OnNavigationRequest` catches `file://` → `plater()->load_files`.
- Page visibility notify: `page_state_notify_webview(..., "active"|"inactive")` (`MainFrame.cpp:1187-1225`).

## 4. Webview backends

Windows `wxWebViewEdge` (WebView2, bootstrapper `:57-90`); macOS `wxWebViewWebKit` (WKWebView); Linux webkit2gtk. `FakeWebView` fallback, devtools enabled. No custom scheme for app pages.

## 5. Snapmaker-specific code

`SSWCP.*` (5.8k lines), `Utils/Gateway{Service,Protocol,Device,Account}.*`, `ConnectionProcessManager.*`, `flutter_web/`, `web/orca/`, `WebPreprintDialog`, `WebDeviceDialog`, `WebUrlDialog`, `SMPhysicalPrinterDialog`, `PrinterCloudAuthDialog`, `filamentsync/`, `Fltviews` registry (`GUI_App.hpp:860-928`), U1 branches in Plater. Account via gateway `GET /api/account`. Inherited & live: `MonitorPanel`, `MultiMachinePage`, `CalibrationPanel`, `Notebook`/`BBLTopbar`. Sources are listed explicitly in `src/slic3r/CMakeLists.txt` → every new file needs a CMake edit.

## 6. Seams

1. **Replace Home with zero C++ logic:** change the URL at `WebViewDialog.cpp:40` (+ guard `reload_gateway_pages`) to `http://127.0.0.1:13629/web/<ours>/index.html`. New page inherits the bridge: `sw_GetRecentProjects`, `sw_SubscribeRecentFiles`, `sw_OpenRecentFile`, `sw_NewProject`, `sw_OpenProject`, `sw_SwitchTab`, `sw_SubscribePageStateChange`.
2. **New top-level tabs:** one `m_tabpanel->AddPage(...)` after Calibration in `init_tabpanel()` (`MainFrame.cpp:1295`) and again in `show_device(true)` (re-adds pages, after `:1348`). Append at the end; locate by `FindPage(ptr)`, never by `TabPosition`. Webview panel: `WebView::CreateWebView` + route script messages (pattern `WebUrlDialog.cpp:145`). Optionally register in `SSWCP::m_tab_map`.
3. **New native commands** without growing `SSWCP.cpp`: own `SSWCP_Instance` subclass in a new file; one `else if` in `create_sswcp_instance`, or intercept in own panel handler. Reuse `send_to_js()` and `event_id` subscriptions.
4. **Journal hooks:** `MainFrame::add_to_recent_projects` (`:3786`), SSWCP `sw_MachinePrintStart`, Plater slicing events (see recon 02).
5. **Settings:** `ParamsPanel` / `ParamsDialog` via `create_preset_tabs()`; read/write through `preset_bundle` + tabs (see recon 03).
6. **Avoid:** `TabPosition` numbers for new tabs; inserting before Prepare/Preview (share `m_plater`); editing `flutter_web/` (vendored, overwritten by sync commits).
