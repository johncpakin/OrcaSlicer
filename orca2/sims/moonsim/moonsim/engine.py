"""Virtual Klipper: status objects, print state machine, heaters, history, faults.

The engine is transport-agnostic. The server calls `tick(dt_sim)` at a fixed
real-time cadence (dt_sim = dt_real * time_scale), collects `drain_events()`
and fans them out to WebSocket clients as notify_* messages. Status deltas are
computed by the server per-subscription from `status` snapshots.

Klipper print_stats.state values: standby, printing, paused, complete,
cancelled, error.  Moonraker history status values: in_progress, completed,
cancelled, error, klippy_shutdown, klippy_disconnect, interrupted, server_exit.
Orca's map_moonraker_state folds error+cancelled into FAILED, so the engine
must keep the two distinct here (that's the thing we are testing).
"""
from __future__ import annotations

import copy
import re
import time
import uuid
from dataclasses import dataclass, field
from typing import Any, Optional

from .gcode import GcodeInfo
from .profiles import PROFILES

AMBIENT = 22.0
NOZZLE_RATE = 4.0   # degC per sim-second toward target
BED_RATE = 1.2
COOL_RATE = 0.6


@dataclass
class Faults:
    error_at_layer: Optional[int] = None      # print_stats.state -> error when current_layer reaches N
    error_at_progress: Optional[float] = None  # 0..1 alternative
    klippy_shutdown_at_layer: Optional[int] = None
    pause_at_layer: Optional[int] = None
    disconnect_at_layer: Optional[int] = None  # server closes websockets (sets request_disconnect)
    reject_uploads: bool = False               # /server/files/upload -> 500
    error_message: str = "Simulated fault: heater extruder not heating at expected rate"


@dataclass
class HistoryJob:
    job_id: str
    filename: str
    start_time: float
    status: str = "in_progress"
    end_time: Optional[float] = None
    print_duration: float = 0.0
    total_duration: float = 0.0
    filament_used: float = 0.0
    metadata: dict = field(default_factory=dict)
    exists: bool = True
    user: str = "No User"
    auxiliary_data: list = field(default_factory=list)

    def to_dict(self) -> dict:
        return {
            "job_id": self.job_id, "exists": self.exists, "end_time": self.end_time,
            "filament_used": round(self.filament_used, 3), "filename": self.filename,
            "metadata": self.metadata, "print_duration": round(self.print_duration, 3),
            "status": self.status, "start_time": self.start_time,
            "total_duration": round(self.total_duration, 3), "user": self.user,
            "auxiliary_data": self.auxiliary_data,
        }


class Engine:
    def __init__(self, profile: str = "voron", time_scale: float = 1.0, faults: Faults | None = None):
        if profile not in PROFILES:
            raise ValueError(f"unknown profile {profile!r}; known: {sorted(PROFILES)}")
        self.profile_name = profile
        self.profile = PROFILES[profile]
        self.status: dict[str, Any] = copy.deepcopy(self.profile["objects"])
        self.time_scale = time_scale
        self.faults = faults or Faults()
        self.sim_time = 0.0            # Klipper "eventtime" (monotonic, sim seconds)
        self.wall_start = time.time()
        self.history: list[HistoryJob] = []
        self.history_seq = 0
        self.events: list[tuple[str, Any]] = []   # (notify method, params)
        self.files: dict[str, dict] = {}          # filename -> {data, info, modified}
        self.current: dict | None = None          # active print context
        self.klippy_state = "ready"
        self.request_disconnect = False
        self.gcode_log: list[str] = []
        self.pending_macros: list[str] = []
        self.temp_store: dict[str, dict[str, list[float]]] = {}
        self._temp_clock = 0.0

    # ------------------------------------------------------------ helpers
    def _emit(self, method: str, params: Any) -> None:
        self.events.append((method, params))

    def drain_events(self) -> list[tuple[str, Any]]:
        ev, self.events = self.events, []
        return ev

    def eventtime(self) -> float:
        return round(self.sim_time, 4)

    def objects_list(self) -> list[str]:
        return sorted(self.status.keys())

    def query(self, objects: dict[str, list[str] | None]) -> dict:
        out = {}
        for name, fields in objects.items():
            if name not in self.status:
                continue
            obj = self.status[name]
            if fields:
                out[name] = {f: copy.deepcopy(obj[f]) for f in fields if f in obj}
            else:
                out[name] = copy.deepcopy(obj)
        return out

    def snapshot(self) -> dict:
        return copy.deepcopy(self.status)

    # ------------------------------------------------------------ files
    def add_file(self, filename: str, data: bytes, info: GcodeInfo) -> dict:
        item = {"data": data, "info": info, "modified": time.time(), "size": len(data)}
        self.files[filename] = item
        self._emit("notify_filelist_changed", {
            "action": "create_file",
            "item": {"path": filename, "root": "gcodes", "size": len(data), "modified": item["modified"]},
            "source_item": None,
        })
        return item

    def delete_file(self, filename: str) -> bool:
        item = self.files.pop(filename, None)
        if item is None:
            return False
        self._emit("notify_filelist_changed", {
            "action": "delete_file",
            "item": {"path": filename, "root": "gcodes", "size": item["size"], "modified": item["modified"]},
            "source_item": None,
        })
        return True

    def file_metadata(self, filename: str) -> dict | None:
        item = self.files.get(filename)
        if item is None:
            return None
        md = item["info"].metadata()
        md.update({"filename": filename, "modified": item["modified"], "size": item["size"],
                   "print_start_time": None, "job_id": None, "uuid": str(uuid.uuid5(uuid.NAMESPACE_URL, filename))})
        return md

    # ------------------------------------------------------------ printing
    @property
    def ps(self) -> dict:
        return self.status["print_stats"]

    @property
    def vsd(self) -> dict:
        return self.status["virtual_sdcard"]

    def _set_state(self, state: str, message: str = "") -> None:
        self.ps["state"] = state
        self.ps["message"] = message
        self.status["idle_timeout"]["state"] = "Printing" if state in ("printing", "paused") else "Idle"

    def start_print(self, filename: str) -> None:
        if filename not in self.files:
            raise KeyError(f"File not found: {filename}")
        if self.klippy_state != "ready":
            raise RuntimeError("Printer is not ready")
        if self.ps["state"] in ("printing", "paused"):
            raise RuntimeError("SD busy")
        info: GcodeInfo = self.files[filename]["info"]
        est = info.estimated_time or 60.0
        self.current = {
            "filename": filename, "info": info, "est": est,
            "heat_phase": True, "error_fired": False,
        }
        self.ps.update({"filename": filename, "total_duration": 0.0, "print_duration": 0.0,
                        "filament_used": 0.0, "info": {"total_layer": info.layer_count or None, "current_layer": 0}})
        self.vsd.update({"file_path": f"/sim/gcodes/{filename}", "progress": 0.0, "is_active": True,
                         "file_position": info.gcode_start_byte, "file_size": info.size})
        self.status["display_status"].update({"progress": 0.0, "message": None})
        self.status["toolhead"]["homed_axes"] = "xyz"
        self.status["extruder"]["target"] = info.first_layer_extr_temp or 210.0
        self.status["heater_bed"]["target"] = info.first_layer_bed_temp or 60.0
        self._set_state("printing")
        # history entry
        self.history_seq += 1
        job = HistoryJob(job_id=f"{self.history_seq:06X}", filename=filename, start_time=time.time(),
                         metadata=self.file_metadata(filename) or {})
        self.history.append(job)
        self.current["job"] = job
        self._emit("notify_history_changed", {"action": "added", "job": job.to_dict()})

    def _finish(self, state: str, hist_status: str, message: str = "") -> None:
        job: HistoryJob | None = self.current.get("job") if self.current else None
        self._set_state(state, message)
        self.vsd.update({"is_active": False, "file_path": None, "file_position": 0, "file_size": 0, "progress": 0.0 if state != "complete" else 1.0})
        self.status["display_status"]["progress"] = self.vsd["progress"]
        for h in self._heater_names():
            self.status[h]["target"] = 0.0
        self.status["fan"]["speed"] = 0.0
        if job is not None:
            job.status = hist_status
            job.end_time = time.time()
            job.print_duration = self.ps["print_duration"]
            job.total_duration = self.ps["total_duration"]
            job.filament_used = self.ps["filament_used"]
            self._emit("notify_history_changed", {"action": "finished", "job": job.to_dict()})
        self.current = None

    def pause_print(self) -> None:
        if self.ps["state"] == "printing":
            self._set_state("paused")

    def resume_print(self) -> None:
        if self.ps["state"] == "paused":
            self._set_state("printing")

    def cancel_print(self) -> None:
        if self.ps["state"] in ("printing", "paused"):
            self._finish("cancelled", "cancelled")

    def fail_print(self, message: str | None = None) -> None:
        if self.ps["state"] in ("printing", "paused"):
            self._finish("error", "error", message or self.faults.error_message)

    def klippy_shutdown(self, message: str = "Simulated shutdown: MCU 'mcu' shutdown: Timer too close") -> None:
        self.klippy_state = "shutdown"
        self.status["webhooks"].update({"state": "shutdown", "state_message": message})
        if self.ps["state"] in ("printing", "paused"):
            self._finish("error", "klippy_shutdown", message)
        self._emit("notify_klippy_shutdown", [])

    def klippy_disconnect(self) -> None:
        self.klippy_state = "disconnected"
        self.status["webhooks"].update({"state": "disconnected", "state_message": "Klippy disconnected"})
        if self.ps["state"] in ("printing", "paused"):
            self._finish("error", "klippy_disconnect", "Klippy disconnected")
        self._emit("notify_klippy_disconnected", [])

    def firmware_restart(self) -> None:
        self.klippy_state = "ready"
        self.status["webhooks"].update({"state": "ready", "state_message": "Printer is ready"})
        self.status["toolhead"]["homed_axes"] = ""
        self._set_state("standby")
        self._emit("notify_klippy_ready", [])

    def emergency_stop(self) -> None:
        self.klippy_shutdown("Shutdown due to M112 command")

    # ------------------------------------------------------------ gcode
    def run_gcode(self, script: str) -> None:
        """Handle the handful of commands Orca sends; everything else is accepted silently."""
        for raw in script.replace("\r", "").split("\n"):
            line = raw.strip()
            if not line or line.startswith(";"):
                continue
            self.gcode_log.append(line)
            parts = line.split()
            cmd = parts[0].upper()
            args = {p[0].upper(): p[1:] for p in parts[1:] if p}
            kw = {k.upper(): v for k, v in (p.split("=", 1) for p in parts[1:] if "=" in p)}
            if cmd == "SDCARD_PRINT_FILE":
                self.start_print(kw.get("FILENAME", "").strip('"'))
            elif cmd == "PAUSE":
                self.pause_print()
            elif cmd == "RESUME":
                self.resume_print()
            elif cmd == "CANCEL_PRINT":
                self.cancel_print()
            elif cmd == "M112":
                self.emergency_stop()
            elif cmd == "FIRMWARE_RESTART":
                self.firmware_restart()
            elif cmd == "G28":
                axes = "".join(a for a in "XYZ" if a in args).lower() or "xyz"
                homed = set(self.status["toolhead"]["homed_axes"]) | set(axes)
                self.status["toolhead"]["homed_axes"] = "".join(a for a in "xyz" if a in homed)
            elif cmd in ("G90", "G91"):
                self.status["gcode_move"]["absolute_coordinates"] = cmd == "G90"
            elif cmd in ("M82", "M83"):
                self.status["gcode_move"]["absolute_extrude"] = cmd == "M82"
            elif cmd == "SET_FAN_SPEED":
                fan = self.status.get(f"fan_generic {kw.get('FAN', '')}")
                if fan is None:
                    raise RuntimeError(f"Unknown fan {kw.get('FAN')}")
                fan["speed"] = max(0.0, min(1.0, float(kw.get("SPEED", 0))))
            elif cmd == "SET_LED":
                led = self.status.get(f"led {kw.get('LED', '')}")
                if led is None:
                    raise RuntimeError(f"Unknown LED '{kw.get('LED')}'")
                led["color_data"] = [[float(kw.get(c, 0)) for c in ("RED", "GREEN", "BLUE", "WHITE")]]
            elif cmd in ("BED_MESH_CALIBRATE", "AUTO_BED_MESH_CALIBRATE"):
                self._probe_mesh()
            elif re.fullmatch(r"T\d+", cmd) and "state" in self._heater_for_tool(int(cmd[1:])):   # U1 toolchanger
                self._pick_tool(int(cmd[1:]))
            elif cmd in ("M104", "M109"):
                t = int(args.get("T", "0") or 0)
                self._heater_for_tool(t)["target"] = float(args.get("S", 0) or 0)
            elif cmd in ("M140", "M190"):
                self.status["heater_bed"]["target"] = float(args.get("S", 0) or 0)
            elif cmd == "SET_HEATER_TEMPERATURE":
                h = kw.get("HEATER", "extruder")
                if h in self.status:
                    self.status[h]["target"] = float(kw.get("TARGET", 0) or 0)
            elif cmd == "M106":
                self.status["fan"]["speed"] = round(min(255.0, float(args.get("S", 255) or 0)) / 255.0, 3)
            elif cmd == "M107":
                self.status["fan"]["speed"] = 0.0
            elif cmd == "M220":
                self.status["gcode_move"]["speed_factor"] = float(args.get("S", 100) or 100) / 100.0
            elif cmd == "M221":
                self.status["gcode_move"]["extrude_factor"] = float(args.get("S", 100) or 100) / 100.0
            elif cmd in ("G0", "G1"):
                self._move(args)
            elif cmd == "SET_GCODE_OFFSET" or cmd.startswith("M"):
                pass
            elif cmd == "SIM_ERROR":  # test hook: raise a klippy error like an unknown command would
                raise RuntimeError(kw.get("MSG", "Simulated gcode error"))
            else:
                # Klipper rejects unknown commands with an error; be lenient for macros Orca may send.
                self.pending_macros.append(cmd)
        self._emit("notify_gcode_response", [f"// {script.strip()[:60]}"])

    def _move(self, args: dict) -> None:
        """G0/G1 outside a print: Klipper's homing and cold-extrusion checks, G90/G91, M82/M83."""
        th, gm = self.status["toolhead"], self.status["gcode_move"]
        pos = th["position"]
        for i, ax in enumerate("XYZ"):
            if ax in args and ax.lower() not in th["homed_axes"]:
                raise RuntimeError(f"Must home axis first: {pos[0]:.3f} {pos[1]:.3f} {pos[2]:.3f} [{pos[3]:.3f}]")
        if "E" in args:
            heater = self.status.get(th.get("extruder") or "extruder") or {}
            if heater.get("temperature", 0) < 170.0:
                raise RuntimeError("Extrude below minimum temp\nSee the 'min_extrude_temp' config option for details")
        for i, ax in enumerate("XYZE"):
            if ax not in args:
                continue
            value = float(args[ax])
            relative = not gm["absolute_extrude"] if ax == "E" else not gm["absolute_coordinates"]
            target = pos[i] + value if relative else value
            if ax != "E" and not th["axis_minimum"][i] <= target <= th["axis_maximum"][i]:
                raise RuntimeError(f"Move out of range: {target:.3f} on {ax}")
            pos[i] = round(target, 4)
        gm["position"] = list(pos)
        gm["gcode_position"] = list(pos)

    def _pick_tool(self, index: int) -> None:
        th = self.status["toolhead"]
        if "x" not in th["homed_axes"] or "y" not in th["homed_axes"]:
            raise RuntimeError("Must home X and Y before a tool change")
        name = "extruder" if index == 0 else f"extruder{index}"
        for other in self._heater_names():
            if "state" in self.status[other]:
                self.status[other]["state"] = "ACTIVE" if other == name else "PARKED"
        th["extruder"] = name

    def _probe_mesh(self) -> None:
        mesh = self.status.get("bed_mesh")
        if mesh is None:
            raise RuntimeError("Unknown command:BED_MESH_CALIBRATE")
        if self.status["toolhead"]["homed_axes"] != "xyz":
            raise RuntimeError("Must home axis first")
        rows = len(mesh["probed_matrix"]) if mesh["probed_matrix"] and mesh["probed_matrix"][0] else 5
        bump = (self.history_seq % 7) * 0.003
        mesh["probed_matrix"] = [[round(0.1 + 0.004 * ((x - rows // 2) ** 2 + (y - rows // 2) ** 2) + bump, 6)
                                  for x in range(rows)] for y in range(rows)]
        mesh["mesh_matrix"] = [list(r) for r in mesh["probed_matrix"]]
        if mesh["mesh_max"] == [0, 0]:
            th = self.status["toolhead"]
            mesh["mesh_min"], mesh["mesh_max"] = [10.0, 10.0], [th["axis_maximum"][0] - 10.0, th["axis_maximum"][1] - 10.0]
        mesh["profile_name"] = "default"

    def temperature_store(self) -> dict:
        return {k: {kk: list(vv) for kk, vv in v.items()} for k, v in self.temp_store.items()}

    def _record_temps(self, dt: float) -> None:
        """Moonraker's temperature store: one sample per (sim) second per heater/sensor, last 1200 kept."""
        self._temp_clock += dt
        samples = int(self._temp_clock)
        if samples <= 0:
            return
        self._temp_clock -= samples
        sensors = self.status.get("heaters", {}).get("available_sensors") or []
        for name in sensors:
            obj = self.status.get(name)
            if obj is None:
                continue
            entry = self.temp_store.setdefault(name, {"temperatures": []} if "target" not in obj
                                               else {"temperatures": [], "targets": [], "powers": []})
            for key, field_ in (("temperatures", "temperature"), ("targets", "target"), ("powers", "power")):
                if key in entry:
                    entry[key].extend([round(float(obj.get(field_, 0.0)), 2)] * min(samples, 1200))
                    del entry[key][:-1200]

    def _heater_for_tool(self, t: int) -> dict:
        name = "extruder" if t == 0 else f"extruder{t}"
        return self.status.get(name, self.status["extruder"])

    def _heater_names(self) -> list[str]:
        return [k for k in self.status if k == "heater_bed" or re.fullmatch(r"extruder\d*", k)]

    # ------------------------------------------------------------ tick
    def tick(self, dt: float) -> None:
        self.sim_time += dt
        self._tick_heaters(dt)
        self._record_temps(dt)
        if self.current and self.ps["state"] == "printing":
            self._tick_print(dt)
        elif self.current and self.ps["state"] == "paused":
            self.ps["total_duration"] += dt

    def _tick_heaters(self, dt: float) -> None:
        for name in self._heater_names():
            h = self.status[name]
            rate = BED_RATE if name == "heater_bed" else NOZZLE_RATE
            target = h["target"] if h["target"] > 0 else AMBIENT
            cur = h["temperature"]
            if cur < target:
                cur = min(target, cur + rate * dt)
                h["power"] = 1.0 if h["target"] > 0 else 0.0
            elif cur > target:
                cur = max(target, cur - COOL_RATE * dt)
                h["power"] = 0.0
            else:
                h["power"] = 0.3 if h["target"] > 0 else 0.0
            h["temperature"] = round(cur, 2)
            if name != "heater_bed":
                h["can_extrude"] = cur >= 170.0

    def _heated(self) -> bool:
        for name in self._heater_names():
            h = self.status[name]
            if h["target"] > 0 and abs(h["temperature"] - h["target"]) > 1.5:
                return False
        return True

    def _tick_print(self, dt: float) -> None:
        cur = self.current
        info: GcodeInfo = cur["info"]
        self.ps["total_duration"] += dt
        if cur["heat_phase"]:
            if not self._heated():
                return
            cur["heat_phase"] = False
            self.status["fan"]["speed"] = 1.0
        self.ps["print_duration"] += dt
        progress = min(1.0, self.ps["print_duration"] / cur["est"])
        self.vsd["progress"] = round(progress, 4)
        self.status["display_status"]["progress"] = self.vsd["progress"]
        self.vsd["file_position"] = int(info.gcode_start_byte + progress * (info.gcode_end_byte - info.gcode_start_byte))
        self.ps["filament_used"] = round(progress * (info.filament_total or 1000.0), 2)
        total_layers = info.layer_count or 0
        layer = int(progress * total_layers) if total_layers else 0
        if total_layers:
            layer = min(total_layers, max(1, layer + (1 if progress > 0 else 0)))
        self.ps["info"]["current_layer"] = layer
        z = (info.first_layer_height or 0.2) + max(0, layer - 1) * (info.layer_height or 0.2)
        self.status["toolhead"]["position"][2] = round(z, 3)
        self.status["toolhead"]["print_time"] = round(self.ps["print_duration"], 3)
        # faults
        f = self.faults
        if f.pause_at_layer is not None and layer >= f.pause_at_layer:
            f.pause_at_layer = None
            self.pause_print()
            return
        if f.disconnect_at_layer is not None and layer >= f.disconnect_at_layer:
            f.disconnect_at_layer = None
            self.request_disconnect = True
        if f.klippy_shutdown_at_layer is not None and layer >= f.klippy_shutdown_at_layer:
            f.klippy_shutdown_at_layer = None
            self.klippy_shutdown()
            return
        if (f.error_at_layer is not None and layer >= f.error_at_layer) or \
           (f.error_at_progress is not None and progress >= f.error_at_progress):
            f.error_at_layer = None
            f.error_at_progress = None
            self.fail_print()
            return
        if progress >= 1.0:
            self.ps["info"]["current_layer"] = total_layers or layer
            self.ps["print_duration"] = round(cur["est"], 3)  # do not overshoot at coarse time-scales
            self._finish("complete", "completed")

    # ------------------------------------------------------------ history api
    def history_list(self, limit: int = 50, start: int = 0, since: float | None = None,
                     before: float | None = None, order: str = "desc") -> dict:
        jobs = [j for j in self.history if (since is None or j.start_time >= since)
                and (before is None or j.start_time <= before)]
        if order == "desc":
            jobs = list(reversed(jobs))
        return {"count": len(jobs), "jobs": [j.to_dict() for j in jobs[start:start + limit]]}

    def history_totals(self) -> dict:
        done = [j for j in self.history if j.status != "in_progress"]
        return {"job_totals": {
            "total_jobs": len(done),
            "total_time": round(sum(j.total_duration for j in done), 3),
            "total_print_time": round(sum(j.print_duration for j in done), 3),
            "total_filament_used": round(sum(j.filament_used for j in done), 3),
            "longest_job": round(max((j.total_duration for j in done), default=0.0), 3),
            "longest_print": round(max((j.print_duration for j in done), default=0.0), 3),
        }}

    def history_get(self, uid: str) -> dict | None:
        for j in self.history:
            if j.job_id == uid:
                return j.to_dict()
        return None

    def history_delete(self, uid: str | None = None, all_: bool = False) -> list[str]:
        if all_:
            ids = [j.job_id for j in self.history if j.status != "in_progress"]
            self.history = [j for j in self.history if j.status == "in_progress"]
            return ids
        before = len(self.history)
        self.history = [j for j in self.history if j.job_id != uid]
        return [uid] if len(self.history) < before else []

    # ------------------------------------------------------------ U1
    def set_u1_slot(self, idx: int, exist: bool, ftype: str = "", sub: str = "", rgba: str = "FFFFFFFF", vendor: str = "") -> None:
        ptc = self.status.get("print_task_config")
        if ptc is None:
            raise RuntimeError("profile has no print_task_config")
        ptc["filament_exist"][idx] = exist
        ptc["filament_type"][idx] = ftype
        ptc["filament_sub_type"][idx] = sub
        ptc["filament_color_rgba"][idx] = rgba
        ptc["filament_vendor"][idx] = vendor
        fd = self.status["filament_detect"]["info"]
        fd[idx] = ({"VENDOR": vendor or "NONE", "TYPE": ftype, "BED_TEMP": 60 if ftype == "PLA" else 70,
                    "FIRST_LAYER_TEMP": 215 if ftype == "PLA" else 240, "COLOR": rgba}
                   if exist else {"VENDOR": "NONE"})

    def sim_state(self) -> dict:
        return {
            "profile": self.profile_name, "time_scale": self.time_scale, "sim_time": self.eventtime(),
            "klippy_state": self.klippy_state, "print_stats": copy.deepcopy(self.ps),
            "virtual_sdcard": copy.deepcopy(self.vsd), "faults": self.faults.__dict__.copy(),
            "files": sorted(self.files), "history_count": len(self.history), "gcode_log_tail": self.gcode_log[-10:],
        }
