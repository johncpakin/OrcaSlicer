# Device: live printer status and control

The device module (`orca2d/orca2d/device.py`, routes in `device_api.py`) gives the web UI's Device page a live view of every printer orca2d knows and a narrow, guarded way to control it. It speaks plain Moonraker HTTP to Klipper printers. Generic Klipper/Moonraker machines work with standard objects and standard G-code. The Snapmaker U1, a four-toolhead toolchanger running a Klipper fork, gets a vendor profile on top.

## What it reads

Every row in the `printer` table is a device. A printer whose `host` is an `http(s)://` Moonraker URL is queried. Any other printer is listed as `online:false, state:'offline'`. `GET /devices` queries all printers in parallel with a short per-request timeout (2.5 s), so a printer that is switched off costs one timeout and does not delay the others.

Two kinds of data are fetched:

- **Capabilities**, cached per printer for five minutes and re-read on `reconnect`: `/printer/objects/list`, `configfile.settings` (heater `max_temp`, `min_extrude_temp`, LED pins, `input_shaper`, macro definitions), `/machine/system_info` (U1 `product_info`: model and firmware), `/printer/info`, `/server/webcams/list`, and whether Moonraker has a `camera` file root (`/server/files/roots`). The status read never lists files.
- **Live status**, fetched on every request: one `/printer/objects/query` covering the objects the printer's profile needs, the newest few `/server/history/list` jobs (for `last_job`), and the current job's `/server/files/metadata` (slicer estimate and thumbnails, cached per file name). For a proxied camera still it also probes the image's `Last-Modified` with a one-byte ranged GET, at most every 10 s per printer (`camera.snapshot_at`; a 404 means no frame and `snapshot_url` is null).

Normalisation is a set of pure functions (`summary_view`, `detail_view`, `temperatures_view`, `bed_mesh_view`, `calibration_view`, `history_item`). They take Moonraker payloads and return the contract, so they are tested with payloads captured from a real U1 and with a synthetic generic Klipper printer. Values the printer does not report are `null`.

- **State.** If Klippy is not `ready` (shutdown, error, startup), the state is `error`. Otherwise `print_stats.state` gives `printing` or `paused`, and everything else is `idle`. A previous job's `error` does not stick to the printer: it appears in `exceptions` and `last_job` instead, so a failed print does not lock out every motion command until the next job.
- **Job.** Progress comes from `display_status.progress` (the slicer's M73) and falls back to `virtual_sdcard.progress`. Remaining time uses the slicer estimate scaled by progress, or the file-progress extrapolation when there is no estimate. `elapsed_s` and `started_at` use `total_duration`, the wall time including pauses.
- **Toolheads.** There is one per `extruderN` object. Labels are `T1`… on multi-tool printers and `T0` on single-tool ones. A filament loaded through orca2d's spool inventory supplies `color_name`, and on a generic printer it supplies the whole `filament` block.
- **Images.** Thumbnails and the U1 camera still are returned as orca2d URLs (`/api/v1/devices/{id}/thumbnail?path=…`, `/camera/snapshot`). orca2d proxies them from Moonraker, so the browser needs only the orca2d session token (`?token=`) and never talks to the printer. The thumbnail proxy serves only `.png`/`.jpg` paths under the gcodes root. A generic printer's Moonraker webcam is returned as its own absolute URLs.
- **History.** `/history` reads the printer's own Moonraker history. `status` and `last_job.outcome` keep Moonraker's vocabulary (`completed`, `cancelled`, `error`, `klippy_shutdown`, …). The firmware on the U1 reports `count` as the size of the returned page, so `total` is the larger of `count` and `history/totals.job_totals.total_jobs`. `has_timelapse` needs the `camera` file root's listing, which is cached per printer for five minutes; it is listed again on `?refresh=1`, on `reconnect`, or when a job on the page ended after the cached listing was taken.
- **Temperatures.** `/temperatures` trims Moonraker's one-sample-per-second `temperature_store` to the requested window and averages it down to at most 600 points. `step_s` is the resulting spacing in seconds. Moonraker keeps about 20 minutes, so a 60-minute request returns what exists.

## Contract

All endpoints are under `/api/v1` and are documented in `openapi.py`. Temperatures are in °C, durations in seconds, timestamps are ISO-8601 UTC, and progress runs from 0 to 1.

| Endpoint | Returns |
|---|---|
| `GET /devices` | `{items: DeviceSummary[]}` |
| `GET /devices/{id}` | the summary plus `position`, `homed`, `speed_factor`, `fans`, `light`, `purifier`, `defect_detection`, `timelapse`, `exceptions`, `totals`, `firmware`, `tool_actions`. `tool_actions` lists the toolhead actions (`load`, `unload`, `extrude`, `retract`, `pick`, `park`) the printer's profile has a verified command for, so the toolhead menu offers nothing that would answer 501. An offline printer returns the summary with these fields empty (`speed_factor: null`). |
| `GET /devices/{id}/temperatures?minutes=60` | `{step_s, series:[{key, label, temps, targets}]}`. `targets` is `[]` for sensors. |
| `GET /devices/{id}/bed_mesh` | `{profile, min, max, points}`, or 404 when nothing has been probed |
| `GET /devices/{id}/calibration` | `{vibration, tilt, offsets}`, read fresh from `configfile` |
| `GET /devices/{id}/history?limit=10[&refresh=1]` | `{total, items:[{job_id, title, status, started_at, print_duration_s, filament_mm, thumbnail_url, has_timelapse}]}` |
| `GET /devices/{id}/thumbnail?path=`, `GET /devices/{id}/camera/snapshot` | image bytes, proxied |
| `POST /devices/{id}/actions` | `{ok:true}` |
| `DELETE /devices/{id}` | `{ok:true, id, name, unloaded_spools:[spool id]}`, or 404 for an unknown printer. See *Removing a printer*. |

Reads of an unreachable printer return 502, except the list and the detail, which report it as offline.

`DeviceSummary` is `{id, name, model, host, online, state, job, last_job, bed, chamber, toolheads, camera}`, and `camera` is `{snapshot_url, stream_url, snapshot_at}`. `snapshot_at` is the ISO time the proxied still was last written (null for a webcam or when unknown); the UI calls the camera live only with a `stream_url` or a still written within the last ~10 s, otherwise it shows the frame's age and re-fetches the image only when `snapshot_at` changes. `Toolhead` is `{index, label, temp, target, active, filament}`, and `filament` is `{type, sub_type, vendor, color_hex, color_name, detected, tag}`. `tag` is the spool's NFC data as the printer read it. The TypeScript mirror is `web/src/pages/device/types.ts`.

`device.status` is published on the `/events` WebSocket with `{id, device: DeviceSummary}` whenever a printer's online flag, state, job file, whole-percent progress, layer, toolhead selection or loaded colours, or last finished job changes. Temperatures alone do not trigger an event. Events come from the existing inventory poller: each cycle runs the inventory sync and then the device refresh. The poller is off unless `create_app(poll_printers=True)`, which the shipped server sets and tests do not. A successful action also triggers an immediate refresh of that printer.

### Removing a printer

`DELETE /devices/{id}` stops treating a printer as a device. In one transaction its Moonraker address (`host`) is cleared, so it is no longer listed, polled or synced; spools marked as loaded on it go back on the shelf; its cached `toolhead_state` and `printer_sync` rows are dropped. The `printer` row itself, its name, its journal history and its print records are kept. Nothing is sent to the printer. orca2d then publishes `inventory.spool` (`event: unloaded`) for each spool and `device.status` with `{id, device: null, removed: true}`, so open screens re-read the list. Adding the same address again creates a new printer row; `Journal.merge_printers(keep_id, drop_id)` can fold the two together by hand.

### One printer, one row

Slicer events can name a Snapmaker/Moonraker printer by its address as the serial (`192.168.0.222`). When no row has that serial, the journal reuses the printer whose `host` is `http(s)://<serial>[:port]` instead of creating a serial-only duplicate; it only fills that row's empty columns. Duplicates created before this rule stay until `Journal.merge_printers(keep_id, drop_id)` is run by hand: it moves prints, spools, spool usage, toolhead and sync state and the action log to `keep_id` and deletes `drop_id`, in one transaction, and refuses (changing nothing) when both rows hold the same backfilled printer job.

## Control and its safety model

An action is `{action, ...params}`. `act()` makes exactly one Moonraker call per action, and the checks run in a fixed order:

1. **Unknown action**: 400.
2. **Supported on this printer?** The printer's profile translates the action. If no command for it has been verified on that printer, the result is **501** with the reason. orca2d never falls back to a plausible-looking G-code: a wrong command on a toolchanger can drive a tool into the dock or the bed.
3. **Parameters**: 400. Types are strict: a boolean is not a number, and a numeric string is not a number. Ranges are enforced as follows. A nozzle target is 0–300 °C and a bed target is 0–120 °C, each further capped by the heater's configured `max_temp` (the U1 bed stops at 100). Heater names must come from `heaters.available_heaters`, and fan keys from the printer's own fans; heater-controlled fans are refused. A jog is at most 100 mm on X/Y and 50 mm on Z, and not zero. An extrude or retract is longer than 0 and at most 50 mm (and within `max_extrude_only_distance`). A speed factor is 0.1–2.0. A reprint file name must be a relative G-code path that Moonraker has metadata for.
4. **Printer state**: 409.
   - `pause` is allowed only while printing, `resume` only while paused, and `cancel` while printing or paused.
   - `reprint` is allowed only when idle.
   - Jog, extrude/retract, load/unload and XY homing are allowed when idle or paused. Paused covers a mid-print filament change or nozzle check.
   - `home` Z or all, tool `pick`/`park`, and every calibration are allowed only when idle. Over a paused print these would probe into the part, or resume the print on a different tool.
   - Some actions also check the machine itself: the jogged axis must be homed and the move must stay inside `axis_minimum`/`axis_maximum`; extrusion needs the toolhead to be the active one and at least `min_extrude_temp`; a U1 tool change needs X and Y homed; calibrations need all axes homed.
5. **Send.** Moonraker answers `/printer/gcode/script` only when the script finishes, so homing, tool changes and calibrations use a short wait. If the printer has not answered in that time, the command is still running and the action counts as accepted. A quick command that does not answer, or a Klipper error such as "Must home axis first", is reported as 502 with Klipper's message.

Every action that names an existing printer is appended to the `device_action` table (migration `0005`). The row holds the time, printer, action, parameters, the HTTP status returned, the result (`ok`, `running`, or the error kind), the detail, and the exact command that was sent or would have been sent. Refusals are audited too, so the table shows both what was asked and what reached the machine.

### Commands

| Action | Generic Klipper | Snapmaker U1 |
|---|---|---|
| pause / resume / cancel | `POST /printer/print/pause` / `resume` / `cancel` | same |
| set_target | `SET_HEATER_TEMPERATURE HEATER=<h> TARGET=<t>` | same |
| jog | `G91` / `G1 <A><d> F<6000 XY, 600 Z>` / restore `G90` (or `G91`) | same |
| home | `G28 X Y`, `G28 Z`, `G28` | same (the vendor start G-code uses these) |
| extrude / retract | `M83` / `G1 E±<l> F300` (then `M82` if extrusion was absolute) | same, active tool only |
| load / unload | `LOAD_FILAMENT` / `UNLOAD_FILAMENT`, only on a single-tool printer that defines these macros; otherwise 501 | 501: the vendor feed flow (`AUTO_FEEDING` → `FEED_AUTO`, `INNER_FILAMENT_UNLOAD` heating to 250 °C and cutting) takes undocumented parameters |
| pick | 501 | `T<n>`, the toolchange the U1's own start and toolchange G-code use |
| park | 501 | 501: `PARK_EXTRUDER*` have no help text or documented parameters |
| set_fan | `M106 S<0-255>` for `[fan]`, `SET_FAN_SPEED FAN=<name> SPEED=<s>` for `fan_generic` | same (`M106` is the part-fan command in the vendor start G-code) |
| set_speed | `M220 S<percent>` | same |
| set_light | `SET_LED LED=<name> WHITE=<0/1>` when the printer has exactly one white-only `[led]`; otherwise 501 | `SET_LED LED=cavity_led WHITE=…` |
| set_defect_detection, set_timelapse | 501 | 501: `DEFECT_DETECTION_CONFIG` parameters are unverified, and timelapse is a per-job print setting |
| reprint | `POST /printer/print/start?filename=…` | same |
| run_calibration bed_mesh | `BED_MESH_CALIBRATE` | `AUTO_BED_MESH_CALIBRATE` (vendor macro: heat bed to 55 °C, `G0 Z2`, wait, `BED_MESH_CALIBRATE`) |
| run_calibration vibration | `SHAPER_CALIBRATE` when `resonance_tester` exists | 501 (accelerometer is on T1; vendor flow unverified) |
| run_calibration tilt | `SCREWS_TILT_CALCULATE` when `screws_tilt_adjust` exists | 501 (interactive `AUTO_SCREWS_TILT_ADJUST`) |
| run_calibration offsets, nozzle_clean | 501 | 501 (staged vendor flows) |
| reconnect | orca2d drops its cached capabilities and re-reads them (GETs only) | same |

## Vendor isolation

`Klipper` is the base profile and holds only standard behaviour. A vendor profile subclasses it and overrides only what it has verified. `profile_for()` picks the first profile whose `matches()` accepts the printer's object list; the U1 is recognised by `print_task_config` together with `filament_detect`. The read side delegates to profile hooks: `query_objects`, `filament`, `is_active`, `fan_label`, `purifier`, `defect_detection`, `timelapse`, `exceptions`, `tilt`, `offsets`, and `snapshot_path`. The write side delegates to `plan_<action>`. A plan is a `Plan`: a Moonraker endpoint or a G-code script, the printer states that allow it, whether it is long-running, and any extra machine check. Adding a printer family means adding a profile class. Shared code never branches on a vendor name.

U1-specific readings:

- Filament comes from `print_task_config` (colour `RRGGBBAA` becomes `#RRGGBB`).
- The tag comes from `filament_detect.info[i]` and is shown only when the NFC read has `MAIN_TYPE` and a vendor.
- Presence comes from `filament_motion_sensor eN_filament`, or from `filament_feed`.
- A tool is active only when `toolhead.extruder` names it and its `state` is not `PARKED`. The firmware keeps the last tool's name in `toolhead.extruder` even while every tool sits in the dock.
- The snapshot is `monitor.jpg` in the `camera` file root, the last frame the firmware wrote (the U1 registers no Moonraker webcam). `stream_url` is null.
- `has_timelapse` is true when the camera root holds `<gcode stem>_<YYYYmmddHHMMSS>.mp4` written during the job or within an hour after it.

## Testing

`tests/test_device.py` runs with no network. `FakeMoonraker` serves `tests/fixtures/u1_device.json`, which holds trimmed, read-only payloads from a U1 running firmware 2.1.2, and a hand-made generic printer. It records every POST. The tests cover normalisation for both printers, offline and slow printers, job maths, history, temperatures, mesh and calibration shaping. A table covers every action's validation, state guard, 501 path and the exact endpoint or G-code emitted, along with the audit rows and `device.status` events.

`sims/moonsim`'s `u1` profile serves the same objects and accepts these commands with Klipper's own refusals (unhomed moves, cold extrusion, out-of-range moves, tool change before XY homing), so the whole contract can be run end to end against it (`sims/run.sh start`).
