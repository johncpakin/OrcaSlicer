"""Printer profiles: which Klipper objects exist and their initial values.

Field names must match what Orca reads:
  MoonrakerPrinterAgent subscribes print_stats, virtual_sdcard, heater_bed, fan,
  toolhead, display_status, extruder*  (MoonrakerPrinterAgent.cpp:1700-1750)
  SnapmakerPrinterAgent queries print_task_config & filament_detect
  (SnapmakerPrinterAgent.cpp:114-205): parallel arrays filament_exist,
  filament_type, filament_sub_type, filament_color_rgba, filament_vendor and
  filament_detect.info[i] = {VENDOR, BED_TEMP, FIRST_LAYER_TEMP}.
"""
from __future__ import annotations

import copy


def _heater(ambient: float = 22.0) -> dict:
    return {"temperature": ambient, "target": 0.0, "power": 0.0}


def _extruder(ambient: float = 22.0) -> dict:
    h = _heater(ambient)
    h.update({"can_extrude": False, "pressure_advance": 0.04, "smooth_time": 0.04,
              "motion_queue": None})
    return h


BASE_OBJECTS = {
    "webhooks": {"state": "ready", "state_message": "Printer is ready"},
    "print_stats": {
        "filename": "", "total_duration": 0.0, "print_duration": 0.0,
        "filament_used": 0.0, "state": "standby", "message": "",
        "info": {"total_layer": None, "current_layer": None},
    },
    "virtual_sdcard": {"file_path": None, "progress": 0.0, "is_active": False,
                       "file_position": 0, "file_size": 0},
    "display_status": {"progress": 0.0, "message": None},
    "heater_bed": _heater(),
    "extruder": _extruder(),
    "fan": {"speed": 0.0, "rpm": None},
    "toolhead": {
        "homed_axes": "", "axis_minimum": [0, 0, 0, 0], "axis_maximum": [250, 250, 250, 0],
        "print_time": 0.0, "stalls": 0, "estimated_print_time": 0.0, "extruder": "extruder",
        "position": [0.0, 0.0, 0.0, 0.0], "max_velocity": 500.0, "max_accel": 10000.0,
        "minimum_cruise_ratio": 0.5, "square_corner_velocity": 5.0,
    },
    "gcode_move": {
        "speed_factor": 1.0, "speed": 1500.0, "extrude_factor": 1.0, "absolute_coordinates": True,
        "absolute_extrude": False, "homing_origin": [0, 0, 0, 0], "position": [0, 0, 0, 0],
        "gcode_position": [0, 0, 0, 0],
    },
    "idle_timeout": {"state": "Idle", "printing_time": 0.0},
    "heaters": {"available_heaters": ["heater_bed", "extruder"], "available_sensors": ["heater_bed", "extruder"]},
    "configfile": {"config": {}, "settings": {}, "save_config_pending": False, "warnings": []},
    "mcu": {"mcu_version": "v0.12.0-sim", "mcu_build_versions": "sim", "last_stats": {}},
    "system_stats": {"sysload": 0.1, "cputime": 1.0, "memavail": 1000000},
}


PROFILES: dict[str, dict] = {}


def _register(name: str, hostname: str, objects_extra: dict, info: dict) -> None:
    objs = copy.deepcopy(BASE_OBJECTS)
    for k, v in objects_extra.items():
        if k in objs and isinstance(v, dict):
            objs[k].update(v)
        else:
            objs[k] = v
    PROFILES[name] = {"hostname": hostname, "objects": objs, "info": info}


_register(
    "voron",
    "voron-sim",
    {
        "toolhead": {"axis_maximum": [350, 350, 340, 0]},
        "heaters": {"available_heaters": ["heater_bed", "extruder"],
                    "available_sensors": ["heater_bed", "extruder", "temperature_sensor chamber"]},
        "temperature_sensor chamber": {"temperature": 24.0, "measured_min_temp": 20.0, "measured_max_temp": 30.0},
        "fan_generic exhaust_fan": {"speed": 0.0, "rpm": None},
        "heater_fan hotend_fan": {"speed": 0.0, "rpm": None},
        "bed_mesh": {"profile_name": "default", "mesh_min": [0, 0], "mesh_max": [0, 0],
                     "probed_matrix": [], "mesh_matrix": [], "profiles": {}},
        "quad_gantry_level": {"applied": False},
        "configfile": {"settings": {"extruder": {"max_temp": 300.0, "min_extrude_temp": 170.0, "max_extrude_only_distance": 100.0},
                                    "heater_bed": {"max_temp": 120.0}}},
    },
    {"vendor": "generic", "model": "Voron 2.4 350", "toolheads": 1},
)

_U1_FILAMENTS = [
    # (exists, type, sub_type, color_rgba, vendor)
    (True, "PLA", "", "FF4D4DFF", "Snapmaker"),
    (True, "PLA", "SILK", "FFD700FF", "Polymaker"),
    (True, "PETG", "", "3C8DFFFF", "Generic"),
    (False, "", "", "FFFFFFFF", ""),
]


def u1_tag(exist: bool, ftype: str, sub: str, rgba: str, vendor: str) -> dict:
    """One filament_detect.info entry, shaped like the U1 firmware's NFC read (2.1.2).
    TYPE/COLOR are kept alongside MAIN_TYPE/RGB_1 for older consumers of the sim."""
    if not exist:
        return {"VENDOR": "NONE"}
    pla = ftype == "PLA"
    return {"VERSION": 1, "VENDOR": vendor or "NONE", "MANUFACTURER": "Polymaker" if vendor == "Snapmaker" else vendor,
            "MAIN_TYPE": ftype, "SUB_TYPE": sub or "Basic", "TYPE": ftype, "COLOR": rgba,
            "RGB_1": int(rgba[:6], 16), "ALPHA": 255, "DIAMETER": 175, "WEIGHT": 1000,
            "HOTEND_MIN_TEMP": 190 if pla else 220, "HOTEND_MAX_TEMP": 230 if pla else 260,
            "BED_TEMP": 60 if pla else 70, "FIRST_LAYER_TEMP": 215 if pla else 240,
            "OTHER_LAYER_TEMP": 210 if pla else 235, "DRYING_TEMP": 55 if pla else 65, "DRYING_TIME": 6 if pla else 8,
            "OFFICIAL": vendor == "Snapmaker"}


def u1_filament_objects(slots=_U1_FILAMENTS) -> dict:
    return {
        "print_task_config": {
            "filament_exist": [s[0] for s in slots],
            "filament_type": [s[1] for s in slots],
            "filament_sub_type": [s[2] for s in slots],
            "filament_color_rgba": [s[3] for s in slots],
            "filament_vendor": [s[4] for s in slots],
            "filament_official": [s[4] == "Snapmaker" for s in slots],
            "filament_sku": [0, 0, 0, 0], "filament_soft": [False] * 4,
            "extruder_map_table": [0, 1, 2, 3] + [0] * 28, "extruders_used": [False] * 4,
            "time_lapse_camera": False, "auto_bed_leveling": False,
        },
        "filament_detect": {"info": [u1_tag(*s) for s in slots], "state": [0, 0, 0, 0]},
        **{f"filament_motion_sensor e{i}_filament": {"filament_detected": s[0], "enabled": True}
           for i, s in enumerate(slots)},
        **{f"filament_feed {side}": {f"extruder{i}": {"module_exist": True, "filament_detected": slots[i][0],
                                                     "disable_auto": False, "channel_state": "load_finish" if slots[i][0] else "unload_finish",
                                                     "channel_error": "ok"} for i in idx}
           for side, idx in (("left", (0, 1)), ("right", (2, 3)))},
    }


def _u1_extruder(index: int) -> dict:
    e = _extruder()
    e.update({"extruder_index": index, "nozzle_diameter": 0.4, "state": "PARKED", "park_pin": True,
              "active_pin": False, "extruder_offset": [round(0.08 - 0.05 * index, 4), round(-0.02 + 0.015 * index, 4),
                                                      round(-0.015 * index, 4)]})
    return e


def _u1_mesh() -> list[list[float]]:
    # a gently warped 270 mm plate: 0.07..0.49 mm, high corners, saddle in the middle (like the real one)
    return [[round(0.17 + 0.0032 * ((x - 5) ** 2 + (y - 5) ** 2) + 0.004 * (x - y), 6) for x in range(11)] for y in range(11)]


_U1_SETTINGS = {
    "printer": {"kinematics": "corexy", "max_velocity": 500.0, "max_accel": 10000.0, "max_physical_extruder_num": 4},
    "heater_bed": {"max_temp": 100.0, "min_temp": 0.0},
    **{name: {"max_temp": 300.0, "min_temp": 0.0, "min_extrude_temp": 170.0, "max_extrude_only_distance": 200.0}
       for name in ("extruder", "extruder1", "extruder2", "extruder3")},
    "input_shaper": {"shaper_type": "mzv", "shaper_type_x": "mzv", "shaper_freq_x": 54.0,
                     "shaper_type_y": "mzv", "shaper_freq_y": 47.5},
    "led cavity_led": {"white_pin": "PA10", "initial_white": 0.0},
    "auto_screws_tilt_adjust": {"adjust_tolerance": 0.025, "screw_adjust_threshold": 0.05},
    "fan_generic cavity_fan": {"max_power": 1.0},
    "gcode_macro auto_bed_mesh_calibrate": {
        "description": "G-Code macro",
        "gcode": "\n{% set bed_temp = params.TEMP|default(55)|float %}\n{% set pause_time = params.PAUSE_TIME|default(120000)|int %}\n"
                 "G90\nM140 S{bed_temp}\nG0 Z2\nM190 S{bed_temp}\nG4 P{pause_time}\nBED_MESH_CALIBRATE"},
}

_register(
    "u1",
    "snapmaker-u1-sim",
    {
        "toolhead": {"axis_minimum": [0, 0, -6, 0], "axis_maximum": [271, 335, 275, 0], "extruder": "extruder"},
        "extruder": _u1_extruder(0), "extruder1": _u1_extruder(1), "extruder2": _u1_extruder(2), "extruder3": _u1_extruder(3),
        "heaters": {"available_heaters": ["heater_bed", "extruder", "extruder1", "extruder2", "extruder3"],
                    "available_sensors": ["heater_bed", "temperature_sensor cavity", "extruder", "extruder1", "extruder2", "extruder3"]},
        "temperature_sensor cavity": {"temperature": 23.0, "measured_min_temp": 17.0, "measured_max_temp": 41.0},
        "fan_generic cavity_fan": {"speed": 0.0, "rpm": 0.0},
        **{f"fan_generic e{i}_fan": {"speed": 0.0, "rpm": 0.0} for i in (1, 2, 3)},
        **{f"heater_fan e{i}_nozzle_fan": {"speed": 0.0, "rpm": 0.0} for i in range(4)},
        "led cavity_led": {"color_data": [[0.0, 0.0, 0.0, 0.0]]},
        "purifier": {"power_detected": False, "mode": 0, "exhaust_fan": {"speed": 0.0}, "inner_fan": {"speed": 0.0}},
        "bed_mesh": {"profile_name": "default", "mesh_min": [3.0, 3.0], "mesh_max": [267.0, 267.0],
                     "probed_matrix": _u1_mesh(), "mesh_matrix": _u1_mesh(), "profiles": {}},
        "defect_detection": {"main_enable": True, "clean_bed": {"enable": True, "check_window": 3, "sensitivity": "low"},
                             "noodle": {"enable": True, "check_window": 10, "sensitivity": "low"},
                             "residue": {"enable": False, "check_window": 10, "sensitivity": "low"},
                             "nozzle": {"enable": False, "sensitivity": "low"}},
        "timelapse": {"is_active": False},
        "exception_manager": {"exceptions": []},
        "auto_screws_tilt_adjust": {"probe_step": "adjust_idle", "adjust_tolerance": 0.025, "screw_adjust_threshold": 0.05},
        "extruder_offset_calibration": {"calibration_step": "idle"},
        "machine_state_manager": {"main_state": 0, "action_code": 0},
        "resonance_tester": {"state": "idle"},
        "gcode_macro AUTO_BED_MESH_CALIBRATE": {},
        "configfile": {"settings": _U1_SETTINGS},
        **u1_filament_objects(),
    },
    {"vendor": "Snapmaker", "model": "U1", "toolheads": 4, "webcam": False, "camera_root": True,
     "product_info": {"machine_type": "Snapmaker U1", "device_name": "U1", "firmware_version": "2.1.2-sim",
                      "nozzle_diameter": [0.4] * 4}},
)

PROFILES["generic"] = PROFILES["voron"]
