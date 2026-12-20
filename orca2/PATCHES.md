# Edits to existing Snapmaker Orca files

The Library, Device and Journal feature lives in new files: `orca2/` (helper service and web UI) and
`src/slic3r/GUI/Orca2/` (host code). This file lists every edit made to a file that already existed.
Each one is wrapped in `// ORCA2: <why>` … `// /ORCA2` (`# ORCA2:` in CMake and shell), so
`git grep -n "ORCA2:"` finds them all.

Rules the edits follow:

- Everything is behind the app setting `enable_orca2` (Preferences → "Enable Library, Device and Journal
  tabs"). A missing key means off, so no default is added to `AppConfig` and `libslic3r` is untouched.
- With the setting off, each edit is either a declaration, an untaken branch, or a call that returns at once.
- No edits to Snapmaker Control, the `Gateway*` classes, `SSWCP.*` or `resources/web/flutter_web`.

Base: `Snapmaker/OrcaSlicer` `main` at `5e55489d18` (2.4.2).

| File | Where | What | Why |
|---|---|---|---|
| `src/slic3r/CMakeLists.txt` | after the GUI source list | `include(GUI/Orca2/Orca2.cmake)` | adds the new sources to the build |
| `localization/i18n/list.txt` | GUI section | lists `Orca2Page.cpp`, `Orca2Bridge.cpp` | their `_L` strings are extracted |
| `src/slic3r/GUI/GUI_App.cpp` | includes | `#include "Orca2/Orca2Service.hpp"` | declarations for the three calls below |
| `src/slic3r/GUI/GUI_App.cpp` | `on_init_inner`, after `start_gateway_service()` | `Orca2::Service::instance().start()` | starts the helper in the background; returns at once when off |
| `src/slic3r/GUI/GUI_App.cpp` | `shutdown`, after `stop_gateway_service()` | `stop()` unless the GUI is being recreated | stops the helper on exit; keeps it across a language change |
| `src/slic3r/GUI/GUI_App.cpp` | `OnExit`, after `stop_gateway_service()` | `stop()` | backstop; idempotent |
| `src/slic3r/GUI/Preferences.cpp` | `create_general_page` (two places) | checkbox bound to `enable_orca2`, added after "Multi-device Management" | the one setting; takes effect after restart |
| `src/slic3r/GUI/MainFrame.cpp` | includes | `#include "Orca2/Orca2Page.hpp"` | declarations for the two calls below |
| `src/slic3r/GUI/MainFrame.cpp` | `init_tabpanel`, after the Calibration tab | `Orca2::add_pages(m_tabpanel)` | appends the three tabs; adds nothing when off |
| `src/slic3r/GUI/MainFrame.cpp` | `EVT_SELECT_TAB` handler | when on, resolve a fixed tab position through `Orca2::resolve_tab_position` | fixed positions from `tpProject` up (SSWCP `m_tab_map`, the calibration jump in `Plater.cpp`) would otherwise land on the appended tabs; when off the original line runs |
| `CMakeLists.txt` | install rules | install `orca2/dist/orca2/` to `<resources>/orca2` if it exists | ships the helper on Windows and Linux |
| `build_release_macos.sh` | `build_slicer`, resources copy | copy `orca2/dist/orca2` into `Contents/Resources/orca2` if it exists and `lipo -archs` of the helper includes the bundle's architecture; otherwise a one-line skip message | ships the helper on macOS without putting a helper of the wrong architecture in a bundle |
| `build_release_macos.sh` | `build_slicer`, staging call | `SKIP_CONNECT_BUNDLE=1` skips `stage_connect_bundle.py` (the staging lines are re-indented inside the `if`) | opt-out for builds that must not fetch Snapmaker Control; default unchanged |
| `src/slic3r/GUI/Plater.cpp` | includes | `#include "Orca2/Orca2Events.hpp"` | declarations for the four calls below |
| `src/slic3r/GUI/Plater.cpp` | `priv::on_process_completed`, after `update_slice_result_valid_state` | `Orca2::Events::slice_finished(...)` on success | records a finished slice or G-code export in the Journal; one site, so an export of an already-sliced plate is not recorded twice |
| `src/slic3r/GUI/Plater.cpp` | `export_3mf`, in the branch that sets the project file name | `Orca2::Events::project_saved(path)` | attaches the saved project to its Journal entry; excludes backups and print-job 3mf files |
| `src/slic3r/GUI/Plater.cpp` | `send_gcode_legacy`, before `dialog->run()` | `Orca2::Events::upload_started(...)` | records that a send to the printer began |
| `src/slic3r/GUI/Plater.cpp` | `send_gcode_legacy`, inside `if (dialog->is_finish())` | `Orca2::Events::upload_finished(...)` | records that the send completed |
| `src/slic3r/GUI/GUI_App.cpp` | includes; `post_init`, deferred final tab selection | `#include "Orca2/Orca2Page.hpp"`; `Orca2::select_landing_page(mainframe)` | when on, the app opens on Library where it would have opened on Home; launching with a file or with Default Page set to Prepare is unchanged |
| `src/slic3r/GUI/Notebook.hpp` | includes; `ButtonsListCtrl`; `Notebook` (both `InsertPage`, `DoRemovePage`, new members) | `Notebook::SetTabOrder(rank)`, `ButtonsListCtrl::SetDisplayOrder(order)`, `if (m_tab_rank) UpdateTabOrder();` after a page is inserted or removed | lets the tab buttons be drawn in a different order from the page indices, so the Library/Device/Journal tabs can sit in workflow order while every fixed tab position in the existing code stays valid; nothing runs unless a rank function is installed |
| `src/slic3r/GUI/Notebook.cpp` | includes; `ButtonsListCtrl::RemovePage`; new functions at the end | detach the page's button by pointer when a display order is active (else the original line); implementation of the three functions above | once reordered, the n-th sizer item is no longer page n's button |
| `src/slic3r/GUI/Plater.cpp` | includes | `#include "Orca2/Orca2DeviceSync.hpp"`, `#include "Orca2/Orca2Page.hpp"` | declarations for the calls below |
| `src/slic3r/GUI/Plater.cpp` | `send_gcode_legacy`, inside `if (dialog->is_finish())` | `Orca2::select_device_page(mainframe)`, else the original `select_tab(tpMonitor)` | after a send, show the printer on the feature's Device tab; the built-in device page has no tab button when on |
| `src/slic3r/GUI/Plater.cpp` | `print_job_finished` | `Orca2::request_device_page(main_frame)`, else the original `request_select_tab(tpMonitor)` | same, for the print-job flow |
| `src/slic3r/GUI/Plater.cpp` | `Sidebar::show_sync_filament_dialog` (before the worker thread, in it, and in its `CallAfter`) | `Orca2::can_sync_from_device_page()`; when the connection service has no printer, `Orca2::fetch_sync_machine_info(...)` (GET `/api/v1/devices` on the helper, 3 s at most); then `Orca2::apply_sync_slots(...)` or `Orca2::clear_sync_slots()`, and `continue_sync_filament_dialog(got_machine_info \|\| orca2_info, machine_type)` | filament sync works with a U1 added on the Device tab when Snapmaker's connection has none; when off, `orca2_fallback` is false and the original call runs with the original arguments |
| `src/slic3r/GUI/Plater.cpp` | `Sidebar::continue_sync_filament_dialog`, both "Connect Now" answers | `if (Orca2::select_device_page(mainframe)) return;` before `dlg.navigateToTab(tpMonitor)` | "Connect Now" opens the Device tab |
| `src/slic3r/Utils/PrintHost.cpp` | includes; `PrintHostJobQueue::priv::perform_job` (background thread) | `Orca2::request_device_page(mainframe)`, else the original `request_select_tab(tpMonitor)` | after an upload to a physical printer with "switch to device tab", show the Device tab; the selection is queued to the UI thread |
| `tests/slic3rutils/CMakeLists.txt` | after `add_executable(gateway_tests ...)` | `target_sources(gateway_tests PRIVATE Orca2MachineInfo_test.cpp .../GUI/Orca2/Orca2MachineInfo.cpp)` | unit test of the helper-to-`ConnectMachineInfo` mapping, checked against `GatewayDevice::parse_machine_slots` |
