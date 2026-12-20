# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Orca v2 contributors
"""Live printer status and control for Moonraker/Klipper printers (the web UI's Device page).

Read side: every printer in the ``printer`` table with an http(s) host is queried with plain Moonraker
GETs (``/printer/objects/query``, ``/server/history/*``, ``/server/temperature_store``) and normalised
into the device contract (see docs/HLSD/device.md). Anything the printer does not report is ``None``.

Write side: ``act()`` turns one ``{action, ...params}`` request into exactly one Moonraker call, either
a standard endpoint (``/printer/print/pause`` ...) or a G-code script. The order of checks is fixed:
unknown action (400) -> does this printer support it (501) -> parameters (400) -> printer state (409)
-> send. Every attempt that names a known printer is written to the ``device_action`` audit table.

Vendor behaviour lives in profile classes: ``Klipper`` is the generic, standards-only behaviour, and a
vendor profile (``SnapmakerU1``) overrides only what it has verified on real hardware. A command that
has not been verified for a printer is never guessed: ``plan()`` raises ``Unsupported`` (HTTP 501).
"""

import concurrent.futures
import email.utils
import http.client
import json
import logging
import math
import posixpath
import re
import threading
import time
import urllib.error
import urllib.request
from urllib.parse import quote, urlencode, urljoin

from .db import utcnow
from .inventory import PrinterError, PrinterUnreachable, fetch_json
from .journal import NotFound
from .moonraker import iso, largest_thumbnail, normalize_base_url, title_for

log = logging.getLogger("orca2d.device")

STATUS_TIMEOUT = 2.5      # per GET while building a summary: one dead printer must not stall the list
ACTION_TIMEOUT = 8.0      # a quick command (pause, set_target, jog) answers well within this
LONG_TIMEOUT = 3.0        # homing/calibration: Moonraker answers only when done, so no answer yet = running
CAPS_TTL = 300.0          # objects list / configfile / file roots are re-read this often
CAMERA_LIST_TTL = 300.0   # the 'camera' file root (timelapses) is listed at most this often per printer
MONITOR_RENEW = 30.0      # while frames are being requested, the printer is asked to keep its camera running this often
MONITOR_IDLE = 90.0       # no frame requested for this long: the camera is told to stop
MONITOR_TTL = 2.0         # the frame time is probed this often while the camera is running
SNAPSHOT_TTL = 10.0       # the snapshot's Last-Modified is probed at most this often per printer
TEMP_POINTS = 600        # temperature series are averaged down to at most this many points
ACTIVE = ("printing", "paused")
ACTIONS = ("pause", "resume", "cancel", "set_target", "jog", "home", "extrude", "retract", "load", "unload",
           "pick", "park", "set_fan", "set_speed", "set_light", "set_defect_detection", "set_timelapse",
           "reprint", "run_calibration", "reconnect")
CALIBRATIONS = ("bed_mesh", "offsets", "vibration", "tilt", "nozzle_clean")
SENSITIVITIES = ("low", "medium", "high")
JOG_LIMIT = {"x": 100.0, "y": 100.0, "z": 50.0}
JOG_FEED = {"x": 6000, "y": 6000, "z": 600}
EXTRUDE_MAX = 50.0
EXTRUDE_FEED = 300        # mm/min (5 mm/s)
NOZZLE_MAX, BED_MAX = 300.0, 120.0
SPEED_RANGE = (0.1, 2.0)
IMAGE_EXT = (".png", ".jpg", ".jpeg")


class DeviceError(Exception):
    """An action/endpoint failure with the HTTP status it maps to."""

    status, error = 400, "bad request"

    def __init__(self, detail):
        super().__init__(detail)
        self.detail = detail


class BadRequest(DeviceError):
    status, error = 400, "bad request"


class Unsupported(DeviceError):
    status, error = 501, "not supported"


class Conflict(DeviceError):
    status, error = 409, "conflict"


class Rejected(DeviceError):
    status, error = 502, "printer rejected the command"


class Pending(Exception):
    """The command was sent and the printer has not answered yet (long-running G-code)."""


# --- transport (replaced in tests) ------------------------------------------------------------------

def post_json(base_url, path, body=None, timeout=ACTION_TIMEOUT):
    """POST to Moonraker. HTTP errors -> PrinterError with Moonraker's message, no route ->
    PrinterUnreachable, sent but no answer within ``timeout`` -> Pending."""
    data = json.dumps(body or {}).encode()
    request = urllib.request.Request(normalize_base_url(base_url) + path, data=data, method="POST",
                                     headers={"Content-Type": "application/json", "Accept": "application/json",
                                              "User-Agent": "orca2d"})
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        try:
            message = json.load(error)["error"]["message"]
        except Exception:  # noqa: BLE001 - any unparsable error body
            message = f"HTTP {error.code}"
        raise PrinterError(message) from None
    except TimeoutError:
        raise Pending() from None
    except (urllib.error.URLError, OSError) as error:
        raise PrinterUnreachable(f"{base_url}: {getattr(error, 'reason', error)}") from None


def fetch_bytes(base_url, path, timeout=10.0):
    """GET raw bytes -> (bytes, content_type)."""
    request = urllib.request.Request(normalize_base_url(base_url) + path, headers={"User-Agent": "orca2d"})
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return response.read(), response.headers.get_content_type()
    except urllib.error.HTTPError as error:
        raise PrinterError(f"HTTP {error.code} for {path}") from None
    except http.client.IncompleteRead:
        # the printer replaced the file while it was being read (the U1 rewrites its camera frame every 2 s)
        raise PrinterError(f"{path} changed while it was being read") from None
    except (urllib.error.URLError, OSError) as error:
        raise PrinterUnreachable(f"{base_url}: {getattr(error, 'reason', error)}") from None


def fetch_modified(base_url, path, timeout=STATUS_TIMEOUT):
    """Last-Modified of a file Moonraker serves, as ISO-8601 (None when the header is missing). A one-byte ranged
    GET: Moonraker's file handler answers 206 with the headers, so the image itself is not downloaded."""
    request = urllib.request.Request(normalize_base_url(base_url) + path,
                                     headers={"User-Agent": "orca2d", "Range": "bytes=0-0"})
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            stamp = response.headers.get("Last-Modified")
    except urllib.error.HTTPError as error:
        raise PrinterError(f"HTTP {error.code} for {path}") from None
    except (urllib.error.URLError, OSError) as error:
        raise PrinterUnreachable(f"{base_url}: {getattr(error, 'reason', error)}") from None
    try:
        return iso(email.utils.parsedate_to_datetime(stamp).timestamp()) if stamp else None
    except (TypeError, ValueError):
        return None


# --- small helpers -----------------------------------------------------------------------------------

def _num(value, digits=1):
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return round(number, digits) if math.isfinite(number) else None


def _short(obj):
    return obj.split(" ", 1)[1] if " " in obj else obj


def _human(name):
    text = name.replace("_", " ").strip()
    return text[:1].upper() + text[1:]


def extruder_index(name):
    return 0 if name == "extruder" else int(name[len("extruder"):])


def extruder_name(index):
    return "extruder" if index == 0 else f"extruder{index}"


def _number(params, key, low, high):
    value = params.get(key)
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise BadRequest(f"{key} must be a number")
    if not low <= value <= high:
        raise BadRequest(f"{key} must be between {low:g} and {high:g}, got {value:g}")
    return float(value)


def _bool(params, key):
    value = params.get(key)
    if not isinstance(value, bool):
        raise BadRequest(f"{key} must be true or false")
    return value


def _choice(params, key, choices):
    value = params.get(key)
    if not isinstance(value, str) or value.lower() not in choices:
        raise BadRequest(f"{key} must be one of {', '.join(choices)}")
    return value.lower()


def _fmt(value):
    return f"{value:.3f}".rstrip("0").rstrip(".")


class Plan:
    """One translated action: ``kind`` 'post' (endpoint + params) or 'gcode' (script); ``allowed``
    printer states; ``long`` for commands Moonraker only answers when they finish."""

    def __init__(self, kind, target, allowed, long=False, params=None, needs=None):
        self.kind, self.target, self.allowed, self.long, self.params = kind, target, allowed, long, params
        self.needs = needs   # (check(ctx) -> error message or None) run after the state guard

    def describe(self):
        if self.kind == "post":
            return f"POST {self.target}" + (f"?{urlencode(self.params)}" if self.params else "")
        return self.target


MOTION = ("idle", "paused")
# Probing Z, meshing or changing tools over a paused print would hit the part (or resume on the wrong tool)
IDLE_ONLY = ("idle",)
ANY_ONLINE = ("idle", "printing", "paused", "error")


# --- printer capabilities (cached per printer) ----------------------------------------------------

class Caps:
    """What a printer has: its Klipper objects, config settings, model, firmware, camera."""

    def __init__(self, objects, settings, system=None, info=None, webcams=(), camera_files=None, base_url="",
                 camera_root=None):
        self.objects = list(objects)
        self.object_set = set(objects)
        self.settings = {k.lower(): v for k, v in (settings or {}).items()}
        self.extruders = sorted((o for o in objects if re.fullmatch(r"extruder\d*", o)), key=extruder_index)
        self.profile = profile_for(self.object_set)
        product = ((system or {}).get("system_info") or {}).get("product_info") or {}
        self.model = product.get("machine_type") or self.profile.model
        self.firmware = product.get("firmware_version") or (info or {}).get("software_version")
        self.hostname = (info or {}).get("hostname")
        self.webcam = next((w for w in webcams or () if w.get("enabled", True)), None)
        self.camera_files = camera_files   # {filename: modified} of the 'camera' file root, None without one
        # the printer has a 'camera' file root (Devices.caps() no longer lists it: see Devices._camera_listing)
        self.camera_root = camera_files is not None if camera_root is None else bool(camera_root)
        self.base_url = base_url
        self.fetched = time.time()

    def has(self, obj):
        return obj in self.object_set

    def macro(self, name):
        return f"gcode_macro {name.lower()}" in self.settings or any(
            o.lower() == f"gcode_macro {name.lower()}" for o in self.objects)

    def setting(self, section, key, default=None):
        return (self.settings.get(section.lower()) or {}).get(key, default)

    def chamber(self):
        for obj in self.objects:
            if re.fullmatch(r"(temperature_sensor|heater_generic) (chamber|cavity)", obj):
                return obj
        return None

    def fans(self):
        """[(key, object, kind)] of every fan Klipper exposes."""
        out = []
        for obj in self.objects:
            kind = obj.split(" ", 1)[0]
            if obj == "fan":
                out.append(("fan", obj, "fan"))
            elif kind in ("fan_generic", "heater_fan", "controller_fan", "temperature_fan"):
                out.append((_short(obj), obj, kind))
        return out

    def light(self):
        """The single white-only ``[led]`` (SET_LED ... WHITE= is then unambiguous), else None."""
        leds = [o for o in self.objects if o.startswith("led ")]
        whites = [o for o in leds if self.setting(o, "white_pin") and not any(
            self.setting(o, f"{c}_pin") for c in ("red", "green", "blue"))]
        return _short(whites[0]) if len(leds) == 1 and whites else None


# --- vendor profiles -------------------------------------------------------------------------------

class Klipper:
    """Generic Klipper + Moonraker: standard objects and standard G-code only."""

    name, model = "klipper", None

    @staticmethod
    def matches(objects):
        return True

    # -- read side

    def query_objects(self, caps):
        wanted = ["webhooks", "print_stats", "virtual_sdcard", "display_status", "toolhead", "gcode_move",
                  "heaters", "heater_bed", *caps.extruders, *[o for _, o, _ in caps.fans()]]
        if caps.chamber():
            wanted.append(caps.chamber())
        if caps.light():
            wanted.append(f"led {caps.light()}")
        return [o for o in dict.fromkeys(wanted) if caps.has(o)]

    def toolhead_label(self, index, count):
        return f"T{index + 1}" if count > 1 else "T0"

    def is_active(self, caps, status, name):
        return (status.get("toolhead") or {}).get("extruder") == name

    def filament(self, caps, status, index):
        return None

    def fan_label(self, caps, key, kind):
        if key == "fan":
            return "Part fan"
        return _human(key)

    def series_label(self, caps, key):
        if key == "heater_bed":
            return "Bed"
        if re.fullmatch(r"extruder\d*", key):
            return self.toolhead_label(extruder_index(key), len(caps.extruders)) if len(caps.extruders) > 1 else "Nozzle"
        if key == caps.chamber():
            return "Chamber"
        return _human(_short(key))

    def purifier(self, caps, status):
        return None

    def defect_detection(self, caps, status):
        return None

    def timelapse(self, caps, status):
        return None

    def exceptions(self, caps, status):
        return []

    def tilt(self, caps, status):
        return None

    def offsets(self, caps, status):
        return None

    def camera_monitor(self):
        """JSON-RPC params that make the printer refresh its still image ({"start": …, "stop": …}), or None."""
        return None

    def snapshot_path(self, caps):
        """Moonraker path of a still image orca2d proxies, when the printer has one and no webcam."""
        return None

    # -- write side

    def plan(self, action, params, ctx):
        handler = getattr(self, f"plan_{action}")
        return handler(params, ctx)

    def plan_pause(self, params, ctx):
        return Plan("post", "/printer/print/pause", ("printing",))

    def plan_resume(self, params, ctx):
        return Plan("post", "/printer/print/resume", ("paused",))

    def plan_cancel(self, params, ctx):
        return Plan("post", "/printer/print/cancel", ACTIVE)

    def plan_set_target(self, params, ctx):
        heater = params.get("heater")
        heaters = ((ctx.status.get("heaters") or {}).get("available_heaters")) or \
            [h for h in ("heater_bed", *ctx.caps.extruders) if ctx.caps.has(h)]
        if not isinstance(heater, str) or heater not in heaters:
            raise BadRequest(f"heater must be one of {', '.join(heaters)}")
        limit = NOZZLE_MAX if re.fullmatch(r"extruder\d*", heater) else BED_MAX
        configured = _num(ctx.caps.setting(heater, "max_temp"), 3)
        if configured is not None:
            limit = min(limit, configured)
        target = _number(params, "target", 0, limit)
        return Plan("gcode", f"SET_HEATER_TEMPERATURE HEATER={heater} TARGET={_fmt(target)}", ANY_ONLINE)

    def plan_jog(self, params, ctx):
        axis = _choice(params, "axis", ("x", "y", "z"))
        limit = JOG_LIMIT[axis]
        distance = _number(params, "distance", -limit, limit)
        if distance == 0:
            raise BadRequest("distance must not be 0")
        toolhead = ctx.status.get("toolhead") or {}
        i = "xyz".index(axis)
        position, low, high = (toolhead.get("position") or [None] * 3)[i], \
            (toolhead.get("axis_minimum") or [None] * 3)[i], (toolhead.get("axis_maximum") or [None] * 3)[i]

        def check(ctx):
            if axis not in (toolhead.get("homed_axes") or ""):
                return f"{axis.upper()} is not homed"
            if None not in (position, low, high) and not low <= position + distance <= high:
                return f"the move would leave the {axis.upper()} travel range ({low:g}..{high:g})"
            return None
        restore = "G90" if (ctx.status.get("gcode_move") or {}).get("absolute_coordinates", True) else "G91"
        script = f"G91\nG1 {axis.upper()}{_fmt(distance)} F{JOG_FEED[axis]}\n{restore}"
        return Plan("gcode", script, MOTION, needs=check)

    def plan_home(self, params, ctx):
        axes = _choice(params, "axes", ("xy", "z", "all"))
        return Plan("gcode", {"xy": "G28 X Y", "z": "G28 Z", "all": "G28"}[axes],
                    MOTION if axes == "xy" else IDLE_ONLY, long=True)

    def _toolhead(self, params, ctx):
        index = params.get("toolhead")
        if isinstance(index, bool) or not isinstance(index, int) or not 0 <= index < len(ctx.caps.extruders):
            raise BadRequest(f"toolhead must be an integer 0..{len(ctx.caps.extruders) - 1}")
        return index

    def _extrude(self, params, ctx, sign):
        index = self._toolhead(params, ctx)
        limit = min(EXTRUDE_MAX, _num(ctx.caps.setting(extruder_name(index), "max_extrude_only_distance"), 3) or EXTRUDE_MAX)
        length = _number(params, "length", 0, limit)
        if length == 0:
            raise BadRequest("length must be greater than 0")
        name = extruder_name(index)

        def check(ctx):
            if not self.is_active(ctx.caps, ctx.status, name):
                return f"toolhead {index} is not the active toolhead"
            heater = ctx.status.get(name) or {}
            minimum = _num(ctx.caps.setting(name, "min_extrude_temp"), 1) or 170.0
            if (_num(heater.get("temperature")) or 0) < minimum:
                return f"nozzle is below the minimum extrusion temperature ({minimum:g} °C)"
            return None
        restore = "\nM82" if (ctx.status.get("gcode_move") or {}).get("absolute_extrude") else ""
        return Plan("gcode", f"M83\nG1 E{_fmt(sign * length)} F{EXTRUDE_FEED}{restore}", MOTION, needs=check)

    def plan_extrude(self, params, ctx):
        return self._extrude(params, ctx, 1)

    def plan_retract(self, params, ctx):
        return self._extrude(params, ctx, -1)

    def _filament_macro(self, params, ctx, macro):
        if len(ctx.caps.extruders) != 1 or not ctx.caps.macro(macro):
            raise Unsupported(f"no verified {macro.lower()} command for this printer")
        self._toolhead(params, ctx)
        return Plan("gcode", macro, MOTION, long=True)

    def tool_actions(self, caps):
        """The toolhead actions this printer has a verified command for, so the UI offers no action that would
        answer 501. Must agree with the plan_<action> methods (test_tool_actions_match_plans)."""
        actions = ["extrude", "retract"]
        if len(caps.extruders) == 1:
            actions += [a for a, macro in (("load", "LOAD_FILAMENT"), ("unload", "UNLOAD_FILAMENT")) if caps.macro(macro)]
        return actions

    def plan_load(self, params, ctx):
        return self._filament_macro(params, ctx, "LOAD_FILAMENT")

    def plan_unload(self, params, ctx):
        return self._filament_macro(params, ctx, "UNLOAD_FILAMENT")

    def plan_pick(self, params, ctx):
        raise Unsupported("toolhead pick is not verified for this printer")

    def plan_park(self, params, ctx):
        raise Unsupported("toolhead park is not verified for this printer")

    def plan_set_fan(self, params, ctx):
        fans = {key: (obj, kind) for key, obj, kind in ctx.caps.fans()}
        key = params.get("key")
        if key not in fans:
            raise BadRequest(f"key must be one of {', '.join(fans) or '(no fans)'}")
        obj, kind = fans[key]
        if kind not in ("fan", "fan_generic"):
            raise BadRequest(f"fan {key} is controlled by the printer")
        speed = _number(params, "speed", 0, 1)
        script = f"M106 S{round(speed * 255)}" if kind == "fan" else f"SET_FAN_SPEED FAN={key} SPEED={_fmt(speed)}"
        return Plan("gcode", script, ANY_ONLINE)

    def plan_set_speed(self, params, ctx):
        factor = _number(params, "factor", *SPEED_RANGE)
        return Plan("gcode", f"M220 S{round(factor * 100)}", ANY_ONLINE)

    def plan_set_light(self, params, ctx):
        led = ctx.caps.light()
        if led is None:
            raise Unsupported("no controllable light identified on this printer")
        on = _bool(params, "on")
        return Plan("gcode", f"SET_LED LED={led} WHITE={1 if on else 0}", ANY_ONLINE)

    def plan_set_defect_detection(self, params, ctx):
        raise Unsupported("this printer has no defect detection")

    def plan_set_timelapse(self, params, ctx):
        raise Unsupported("timelapse control is not verified for this printer")

    def plan_reprint(self, params, ctx):
        filename = params.get("filename")
        if not isinstance(filename, str) or not filename.strip() or filename.startswith("/") \
                or ".." in filename.split("/") or not filename.lower().endswith((".gcode", ".gco", ".g")):
            raise BadRequest("filename must be a G-code file path relative to the gcodes root")
        try:
            ctx.fetch(ctx.base_url, "/server/files/metadata?" + urlencode({"filename": filename}))
        except PrinterUnreachable:
            raise
        except PrinterError:
            raise BadRequest(f"no G-code named {filename!r} on the printer") from None
        return Plan("post", "/printer/print/start", ("idle",), params={"filename": filename})

    def calibration_command(self, kind, ctx):
        """(script, required homed axes) for a calibration, or raise Unsupported."""
        if kind == "bed_mesh" and ctx.caps.has("bed_mesh"):
            return "BED_MESH_CALIBRATE", "xyz"
        if kind == "vibration" and ctx.caps.has("resonance_tester"):
            return "SHAPER_CALIBRATE", "xyz"
        if kind == "tilt" and ctx.caps.has("screws_tilt_adjust"):
            return "SCREWS_TILT_CALCULATE", "xyz"
        raise Unsupported(f"{kind} calibration is not verified for this printer")

    def plan_run_calibration(self, params, ctx):
        kind = _choice(params, "kind", CALIBRATIONS)
        script, homed = self.calibration_command(kind, ctx)

        def check(ctx):
            have = (ctx.status.get("toolhead") or {}).get("homed_axes") or ""
            missing = [a for a in homed if a not in have]
            return f"home {''.join(missing).upper()} first" if missing else None
        return Plan("gcode", script, IDLE_ONLY, long=True, needs=check)

    def plan_reconnect(self, params, ctx):
        return Plan("local", "(orca2d) re-read printer capabilities", ANY_ONLINE + ("offline",))


class SnapmakerU1(Klipper):
    """Snapmaker U1 (Klipper fork, 4-toolhead toolchanger). Verified against firmware 2.1.2:
    objects, macro bodies (configfile) and the vendor start G-code the slicer emits."""

    name, model = "snapmaker_u1", "Snapmaker U1"
    CHECKS = ("clean_bed", "noodle", "residue", "nozzle")

    @staticmethod
    def matches(objects):
        return "print_task_config" in objects and "filament_detect" in objects

    def query_objects(self, caps):
        extra = ["print_task_config", "filament_detect", "defect_detection", "timelapse", "exception_manager",
                 "purifier", "auto_screws_tilt_adjust", "filament_feed left", "filament_feed right",
                 *[o for o in caps.objects if o.startswith("filament_motion_sensor ")]]
        return [o for o in dict.fromkeys(super().query_objects(caps) + extra) if caps.has(o)]

    def is_active(self, caps, status, name):
        # toolhead.extruder keeps the last tool even when every tool sits in its dock (state PARKED)
        return super().is_active(caps, status, name) and (status.get(name) or {}).get("state") != "PARKED"

    def filament(self, caps, status, index):
        config = status.get("print_task_config") or {}

        def at(key):
            values = config.get(key) or []
            return values[index] if index < len(values) else None
        if not at("filament_exist"):
            return None
        rgba = str(at("filament_color_rgba") or "")
        detected = (status.get(f"filament_motion_sensor e{index}_filament") or {}).get("filament_detected")
        if detected is None:
            for side in ("left", "right"):
                channel = (status.get(f"filament_feed {side}") or {}).get(f"extruder{index}")
                if channel and "filament_detected" in channel:
                    detected = channel["filament_detected"]
        info = ((status.get("filament_detect") or {}).get("info") or [])
        tag = info[index] if index < len(info) else None
        has_tag = isinstance(tag, dict) and tag.get("MAIN_TYPE") and str(tag.get("VENDOR", "NONE")).upper() != "NONE"
        multi, official = at("filament_color_multi"), at("filament_official")
        return {
            "type": at("filament_type") or None, "sub_type": at("filament_sub_type") or None,
            "vendor": at("filament_vendor") or None,
            "color_hex": f"#{rgba[:6].upper()}" if re.fullmatch(r"[0-9A-Fa-f]{6}([0-9A-Fa-f]{2})?", rgba) else None,
            "color_name": None, "detected": detected,
            "official": official if isinstance(official, bool) else None,
            # multi-colour spools: mode as the printer reports it, colours as #RRGGBB
            "color_multi": {"mode": multi.get("mode") if isinstance(multi.get("mode"), int) else None,
                            "colors": [f"#{c.lstrip('#')[:6].upper()}" for c in multi.get("colors") or []
                                       if isinstance(c, str) and re.fullmatch(r"#?[0-9A-Fa-f]{6}([0-9A-Fa-f]{2})?", c)]}
            if isinstance(multi, dict) else None,
            "tag": {"manufacturer": tag.get("MANUFACTURER") or None, "weight_g": _num(tag.get("WEIGHT")),
                    "nozzle_min": _num(tag.get("HOTEND_MIN_TEMP")), "nozzle_max": _num(tag.get("HOTEND_MAX_TEMP")),
                    "bed_temp": _num(tag.get("BED_TEMP")), "dry_temp": _num(tag.get("DRYING_TEMP")),
                    "dry_hours": _num(tag.get("DRYING_TIME"))} if has_tag else None,
            # no tag: the slicer's generic preset for this material says what the tag would have
            "preset": None if has_tag else generic_preset(at("filament_type"), at("filament_sub_type")),
        }

    def fan_label(self, caps, key, kind):
        match = re.fullmatch(r"e(\d)_(fan|nozzle_fan)", key)
        if key == "fan" or match:
            tool = int(match.group(1)) if match else 0
            return f"T{tool + 1} {'part' if key == 'fan' or match.group(2) == 'fan' else 'hotend'} fan"
        return {"cavity_fan": "Chamber fan", "power_fan": "Power supply fan"}.get(key, _human(key))

    def purifier(self, caps, status):
        purifier = status.get("purifier")
        return None if purifier is None else {"attached": bool(purifier.get("power_detected"))}

    def defect_detection(self, caps, status):
        dd = status.get("defect_detection")
        if dd is None:
            return None
        checks = [{"key": key, "enabled": bool(dd[key].get("enable")),
                   "sensitivity": dd[key].get("sensitivity") if dd[key].get("sensitivity") in SENSITIVITIES else "medium"}
                  for key in self.CHECKS if isinstance(dd.get(key), dict)]
        return {"enabled": bool(dd.get("main_enable")), "checks": checks}

    def timelapse(self, caps, status):
        config, timelapse = status.get("print_task_config") or {}, status.get("timelapse")
        if "time_lapse_camera" in config:
            return {"enabled": bool(config["time_lapse_camera"])}
        return None if timelapse is None else {"enabled": bool(timelapse.get("is_active"))}

    def exceptions(self, caps, status):
        out = []
        for item in (status.get("exception_manager") or {}).get("exceptions") or ():
            if isinstance(item, dict):
                code = item.get("code", item.get("id", item.get("error_code", "")))
                message = item.get("message") or item.get("msg") or json.dumps(item, sort_keys=True)
                out.append({"code": str(code), "message": str(message)})
            else:
                out.append({"code": str(item), "message": str(item)})
        return out

    def tilt(self, caps, status):
        tolerance = _num((status.get("auto_screws_tilt_adjust") or {}).get("adjust_tolerance"), 4)
        if tolerance is None:
            tolerance = _num(caps.setting("auto_screws_tilt_adjust", "adjust_tolerance"), 4)
        return None if tolerance is None else {"tolerance_mm": tolerance}

    def offsets(self, caps, status):
        out = []
        for name in caps.extruders:
            offset = (status.get(name) or {}).get("extruder_offset") or [None, None, None]
            out.append({"toolhead": extruder_index(name), **{a: _num(v, 4) for a, v in zip("xyz", offset)}})
        return out

    def camera_monitor(self):
        # The firmware refreshes monitor.jpg (about every 2 s) only after camera.start_monitor, which Snapmaker's own
        # client sends when its camera view is opened. Verified on a U1 over the WebSocket transport.
        return {"start": {"domain": "lan", "interval": 2, "expect_pw": False}, "stop": {"domain": "lan"}}

    def snapshot_path(self, caps):
        # Snapmaker writes the latest camera frame to monitor.jpg in its 'camera' file root. Without a listing
        # (the status poll never lists files) the Last-Modified probe tells whether it exists: 404 = no frame.
        if "monitor.jpg" in caps.camera_files if caps.camera_files is not None else caps.camera_root:
            return "/server/files/camera/monitor.jpg"
        return None

    # -- write side: only what the vendor's own G-code/macros show

    def tool_actions(self, caps):
        return ["extrude", "retract", "pick"]

    def plan_pick(self, params, ctx):
        index = self._toolhead(params, ctx)

        def check(ctx):
            homed = (ctx.status.get("toolhead") or {}).get("homed_axes") or ""
            return None if "x" in homed and "y" in homed else "home X and Y first"
        # T<n> is the toolchange the U1 start/toolchange G-code itself uses (after G28 X Y)
        return Plan("gcode", f"T{index}", IDLE_ONLY, long=True, needs=check)

    def plan_park(self, params, ctx):
        raise Unsupported("the U1 has no verified park command (PARK_EXTRUDER* take undocumented parameters)")

    def plan_load(self, params, ctx):
        raise Unsupported("U1 filament load runs a multi-step vendor feed flow (AUTO_FEEDING/FEED_AUTO) "
                          "whose parameters are not verified")

    def plan_unload(self, params, ctx):
        raise Unsupported("U1 filament unload (INNER_FILAMENT_UNLOAD) heats to 250 °C and cuts filament; "
                          "its parameters are not verified")

    def plan_set_defect_detection(self, params, ctx):
        raise Unsupported("DEFECT_DETECTION_CONFIG parameters are not verified on the U1")

    def plan_set_timelapse(self, params, ctx):
        raise Unsupported("the U1 timelapse switch is a per-job print setting with no verified command")

    def calibration_command(self, kind, ctx):
        if kind == "bed_mesh":
            # vendor macro: heat bed to 55 °C, G0 Z2, wait, BED_MESH_CALIBRATE (body read from configfile)
            if ctx.caps.macro("AUTO_BED_MESH_CALIBRATE"):
                return "AUTO_BED_MESH_CALIBRATE", "xyz"
            return super().calibration_command(kind, ctx)
        raise Unsupported({
            "offsets": "U1 XYZ offset calibration is a staged vendor flow (plate detection, nozzle cleaning) not verified",
            "vibration": "U1 resonance calibration needs the tool with the accelerometer picked; vendor flow not verified",
            "tilt": "U1 AUTO_SCREWS_TILT_ADJUST is an interactive vendor flow not verified",
            "nozzle_clean": "U1 nozzle cleaning macros take undocumented parameters",
        }[kind])


PROFILES = (SnapmakerU1, Klipper)


def profile_for(objects):
    return next(cls for cls in PROFILES if cls.matches(objects))()


# --- normalisation (pure: payloads in, contract out) -----------------------------------------------

def device_state(status):
    """Klippy + print_stats -> printing | paused | idle | error. A finished job's print_stats 'error'
    does not stick to the printer (it is reported in exceptions and last_job instead)."""
    klippy = (status.get("webhooks") or {}).get("state", "ready")
    if klippy != "ready":
        return "error"
    state = (status.get("print_stats") or {}).get("state")
    return state if state in ACTIVE else "idle"


def _progress(status):
    for value in ((status.get("display_status") or {}).get("progress"), (status.get("virtual_sdcard") or {}).get("progress")):
        number = _num(value, 4)
        if number:
            return max(0.0, min(1.0, number))
    return 0.0


def job_view(printer_id, status, metadata, now):
    stats = status.get("print_stats") or {}
    if stats.get("state") not in ACTIVE:
        return None
    filename = stats.get("filename") or ""
    progress = _progress(status)
    elapsed = _num(stats.get("total_duration"), 0) or 0.0
    printing = _num(stats.get("print_duration"), 0) or 0.0
    estimate = _num((metadata or {}).get("estimated_time"), 0)
    remaining = None
    if estimate:
        remaining = max(0.0, estimate * (1.0 - progress)) if progress else max(0.0, estimate - printing)
    elif progress > 0 and printing > 0:
        remaining = printing / progress - printing
    info = stats.get("info") or {}
    total = info.get("total_layer") or (metadata or {}).get("layer_count")
    layer = {"current": int(info.get("current_layer") or 0), "total": int(total)} if total else None
    thumb = largest_thumbnail(metadata)
    return {
        "filename": filename, "title": title_for(filename), "progress": round(progress, 4), "layer": layer,
        "started_at": iso(now - elapsed) if elapsed else None, "elapsed_s": int(elapsed),
        "remaining_s": int(remaining) if remaining is not None else None,
        "eta": iso(now + remaining) if remaining is not None else None,
        "thumbnail_url": thumbnail_url(printer_id, filename, thumb["relative_path"]) if thumb else None,
    }


def thumbnail_url(printer_id, filename, relative):
    path = posixpath.join(posixpath.dirname(filename or ""), relative)
    return f"/api/v1/devices/{printer_id}/thumbnail?" + urlencode({"path": path}, quote_via=quote, safe="/")


def last_job_view(jobs):
    for job in jobs or ():
        if job.get("status") != "in_progress":
            return {"title": title_for(job.get("filename")), "filename": job.get("filename"), "finished_at": iso(job.get("end_time")),
                    "duration_s": _num(job.get("print_duration"), 0), "outcome": job.get("status") or None}
    return None


# Nozzle range and bed temperature of Snapmaker Orca's "Generic <material> @U1" filament presets (0.4 nozzle), for a
# filament without a tag: (material, sub type or None) -> (nozzle min, nozzle max, bed). The presets carry no drying data.
GENERIC_PRESETS = {
    ("PLA", None): (190, 240, 65), ("PLA-CF", None): (190, 240, 65), ("PVA", None): (190, 240, 65),
    ("PETG", None): (230, 270, 80), ("PETG", "HF"): (220, 270, 80), ("PETG-CF", None): (240, 270, 80),
    ("PETG-GF", None): (240, 270, 80), ("PCTG", None): (240, 270, 100),
    ("ABS", None): (240, 280, 90), ("ASA", None): (240, 280, 90), ("TPU", None): (200, 250, 35),
    ("PA", None): (240, 280, 100), ("PA-CF", None): (260, 300, 100), ("PC", None): (260, 290, 100),
    ("BVOH", None): (200, 250, 65),
}


def generic_preset(material, sub_type=None):
    """{"nozzle_min", "nozzle_max", "bed_temp"} of the generic preset for a material, None when there is none."""
    material = str(material or "").strip().upper()
    sub = str(sub_type or "").strip().upper() or None
    hit = GENERIC_PRESETS.get((material, sub)) or GENERIC_PRESETS.get((material, None))
    return {"nozzle_min": float(hit[0]), "nozzle_max": float(hit[1]), "bed_temp": float(hit[2])} if hit else None


def camera_view(printer_id, caps, snapshot=(True, None)):
    """``snapshot`` = (found, last-modified ISO) of the proxied still frame, from Devices._snapshot()."""
    if caps.webcam:
        resolve = lambda url: urljoin(caps.base_url + "/", url) if url else None  # noqa: E731
        return {"snapshot_url": resolve(caps.webcam.get("snapshot_url")), "stream_url": resolve(caps.webcam.get("stream_url")),
                "snapshot_at": None}
    found, at = snapshot
    if caps.profile.snapshot_path(caps) and found:
        return {"snapshot_url": f"/api/v1/devices/{printer_id}/camera/snapshot", "stream_url": None, "snapshot_at": at}
    return {"snapshot_url": None, "stream_url": None, "snapshot_at": None}


def toolheads_view(caps, status, spools=None, shelf=()):
    """``spools``: {toolhead: spool row} loaded on this printer. ``shelf``: untagged spools that are loaded nowhere,
    offered as "which spool is this?" on a toolhead whose filament has no tag and no spool yet."""
    out, count = [], len(caps.extruders)
    for name in caps.extruders:
        index, heater = extruder_index(name), status.get(name) or {}
        filament = caps.profile.filament(caps, status, index)
        spool = (spools or {}).get(index)
        if filament is None and spool and caps.profile.name == Klipper.name:
            filament = {"type": spool.get("material"), "sub_type": spool.get("sub_type"), "vendor": spool.get("brand"),
                        "color_hex": f"#{spool['color_hex']}" if spool.get("color_hex") else None,
                        "color_name": spool.get("color_name"), "detected": None, "tag": None,
                        "official": None, "color_multi": None}
        elif filament is not None and spool:
            filament["color_name"] = spool.get("color_name")
        out.append({"index": index, "label": caps.profile.toolhead_label(index, count),
                    "temp": _num(heater.get("temperature")), "target": _num(heater.get("target")),
                    "active": caps.profile.is_active(caps, status, name),
                    # the U1 reports both on the extruder object; stock Klipper only has the configured diameter
                    "nozzle_diameter": _num(heater["nozzle_diameter"] if heater.get("nozzle_diameter") is not None
                                            else caps.setting(name, "nozzle_diameter"), 3),
                    "nozzle_volume_type": heater.get("nozzle_volume_type") if isinstance(heater.get("nozzle_volume_type"), str) else None,
                    "filament": filament,
                    # the tracked spool on this toolhead: what is left on it, and whether the user has still to say if it
                    # was new when tracking started (confirmed false)
                    "spool": {"id": spool["id"], "remaining_g": spool["remaining_g"], "initial_g": spool["initial_g"],
                              "confirmed": bool(spool["confirmed"]), "brand": spool.get("brand"),
                              "tagged": bool(spool.get("tagged"))} if spool and spool.get("id") is not None else None,
                    "spool_choices": _choices(filament, shelf) if filament and not spool and not filament.get("tag") else []})
    return out


def _choices(filament, shelf):
    """Shelf spools of the filament's material, nearest colour first."""
    from .inventory import delta_e
    material, colour = str(filament.get("type") or "").lower(), str(filament.get("color_hex") or "").lstrip("#")

    def distance(row):
        try:
            return delta_e(row["color_hex"], colour) if row.get("color_hex") and colour else 1e9
        except ValueError:
            return 1e9
    rows = sorted((r for r in shelf if str(r.get("material") or "").lower() == material), key=lambda r: (distance(r), r["id"]))
    return [{"id": r["id"], "brand": r.get("brand"), "sub_type": r.get("sub_type"), "color_name": r.get("color_name"),
             "color_hex": f"#{r['color_hex']}" if r.get("color_hex") else None, "remaining_g": r["remaining_g"]} for r in rows]


def summary_view(printer, caps, status, jobs, metadata, now=None, spools=None, snapshot=(True, None), shelf=()):
    now = time.time() if now is None else now
    pid = printer["id"]
    bed = status.get("heater_bed")
    chamber = status.get(caps.chamber()) if caps.chamber() else None
    return {
        "id": pid, "name": printer.get("name") or caps.hostname or printer.get("host") or f"Printer {pid}",
        "model": caps.model, "host": printer.get("host"), "online": True,
        "state": device_state(status), "job": job_view(pid, status, metadata, now), "last_job": last_job_view(jobs),
        "bed": {"temp": _num(bed.get("temperature")), "target": _num(bed.get("target"))} if bed else None,
        "chamber": {"temp": _num(chamber.get("temperature"))} if chamber else None,
        "toolheads": toolheads_view(caps, status, spools, shelf), "camera": camera_view(pid, caps, snapshot),
    }


def offline_view(printer, caps=None):
    pid = printer["id"]
    return {"id": pid, "name": printer.get("name") or printer.get("host") or f"Printer {pid}",
            "model": caps.model if caps else None, "host": printer.get("host"),
            "online": False, "state": "offline", "job": None, "last_job": None, "bed": None, "chamber": None,
            "toolheads": [], "camera": {"snapshot_url": None, "stream_url": None, "snapshot_at": None}}


def exceptions_view(caps, status):
    out = []
    webhooks = status.get("webhooks") or {}
    if webhooks.get("state", "ready") != "ready":
        out.append({"code": f"klippy_{webhooks.get('state')}", "message": webhooks.get("state_message") or ""})
    stats = status.get("print_stats") or {}
    if stats.get("state") == "error" and stats.get("message"):
        out.append({"code": "print_error", "message": stats["message"]})
    exc = stats.get("exception")
    if isinstance(exc, dict) and exc:
        out.append({"code": str(exc.get("code", "print_exception")), "message": str(exc.get("message") or json.dumps(exc))})
    return out + caps.profile.exceptions(caps, status)


def detail_view(summary, caps, status, totals):
    toolhead, gcode_move = status.get("toolhead") or {}, status.get("gcode_move") or {}
    position = toolhead.get("position")
    fans = [{"key": key, "label": caps.profile.fan_label(caps, key, kind),
             "speed": max(0.0, min(1.0, _num((status.get(obj) or {}).get("speed"), 3) or 0.0)),
             "controllable": kind in ("fan", "fan_generic")} for key, obj, kind in caps.fans()]
    led = caps.light()
    color = ((status.get(f"led {led}") or {}).get("color_data") or [[]]) if led else None
    job_totals = (totals or {}).get("job_totals")
    return {
        **summary,
        "position": {a: _num(v, 3) for a, v in zip("xyz", position)} if position and len(position) >= 3 else None,
        "homed": toolhead.get("homed_axes") or "",
        "speed_factor": _num(gcode_move.get("speed_factor"), 3),
        "fans": fans,
        "light": {"on": any((_num(c, 3) or 0) > 0 for c in (color[0] if color else []))} if led else None,
        "purifier": caps.profile.purifier(caps, status),
        "defect_detection": caps.profile.defect_detection(caps, status),
        "timelapse": caps.profile.timelapse(caps, status),
        "exceptions": exceptions_view(caps, status),
        "totals": {"jobs": int(job_totals.get("total_jobs") or 0), "print_time_s": _num(job_totals.get("total_print_time"), 0),
                   "filament_mm": _num(job_totals.get("total_filament_used"), 0),
                   "longest_s": _num(job_totals.get("longest_print"), 0)} if job_totals else None,
        "firmware": caps.firmware,
        "tool_actions": caps.profile.tool_actions(caps),
    }


def temperatures_view(caps, store, minutes):
    """Moonraker keeps one sample per second; trim to the window and average down to TEMP_POINTS."""
    window = int(minutes) * 60
    n = max((len((v or {}).get("temperatures") or []) for v in store.values()), default=0)
    n = min(n, window)
    bucket = max(1, math.ceil(n / TEMP_POINTS))

    def squeeze(values):
        values = [v for v in (values or [])][-n:] if n else []
        out = []
        for i in range(0, len(values), bucket):
            chunk = [v for v in values[i:i + bucket] if isinstance(v, (int, float))]
            out.append(round(sum(chunk) / len(chunk), 1) if chunk else None)
        return out
    order = lambda key: (key != "heater_bed", not re.fullmatch(r"extruder\d*", key), key)  # noqa: E731
    series = [{"key": key, "label": caps.profile.series_label(caps, key), "temps": squeeze(data.get("temperatures")),
               "targets": squeeze(data.get("targets")) if "targets" in data else []}
              for key, data in sorted(store.items(), key=lambda kv: order(kv[0])) if isinstance(data, dict)]
    return {"step_s": bucket, "series": series}


def bed_mesh_view(mesh):
    points = (mesh or {}).get("probed_matrix") or []
    if not points or not any(points):
        return None
    return {"profile": mesh.get("profile_name") or "", "min": [_num(v, 3) for v in mesh.get("mesh_min") or (None, None)],
            "max": [_num(v, 3) for v in mesh.get("mesh_max") or (None, None)],
            "points": [[_num(v, 4) for v in row] for row in points]}


def calibration_view(caps, status, settings):
    shaper = {k: v for k, v in (settings.get("input_shaper") or {}).items()}
    x, y = _num(shaper.get("shaper_freq_x"), 2), _num(shaper.get("shaper_freq_y"), 2)
    tx, ty = shaper.get("shaper_type_x") or shaper.get("shaper_type"), shaper.get("shaper_type_y") or shaper.get("shaper_type")
    kind = tx if tx == ty else "/".join(t for t in (tx, ty) if t) or None
    return {"vibration": {"x_hz": x, "y_hz": y, "type": kind} if x is not None and y is not None else None,
            "tilt": caps.profile.tilt(caps, status), "offsets": caps.profile.offsets(caps, status)}


def has_timelapse(job, camera_files):
    """U1 timelapses are '<gcode stem>_<YYYYmmddHHMMSS>.mp4' in the camera root, written when the job ends."""
    if camera_files is None:
        return None
    stem = posixpath.basename(job.get("filename") or "")
    stem = stem[:-6] if stem.lower().endswith(".gcode") else stem
    start, end = job.get("start_time") or 0, job.get("end_time") or time.time()
    pattern = re.compile(re.escape(stem) + r"_\d{14}\.mp4")
    return any(pattern.fullmatch(name or "") and start <= (modified or 0) <= end + 3600
               for name, modified in camera_files.items())


def history_item(printer_id, job, camera_files):
    thumb = largest_thumbnail(job.get("metadata"))
    return {"job_id": str(job.get("job_id")), "title": title_for(job.get("filename")), "filename": job.get("filename"), "status": job.get("status"),
            "started_at": iso(job.get("start_time")), "print_duration_s": _num(job.get("print_duration"), 0),
            "filament_mm": _num(job.get("filament_used"), 0),
            "thumbnail_url": thumbnail_url(printer_id, job.get("filename"), thumb["relative_path"])
            if thumb and job.get("exists") else None,
            "has_timelapse": has_timelapse(job, camera_files)}


def fingerprint(summary):
    """What makes a device.status event worth sending: not temperatures, which move every second."""
    job = summary.get("job") or {}
    return (summary["online"], summary["state"], job.get("filename"), round((job.get("progress") or 0) * 100),
            (job.get("layer") or {}).get("current"), tuple((t["active"], (t["filament"] or {}).get("color_hex"))
                                                         for t in summary["toolheads"]),
            (summary.get("last_job") or {}).get("finished_at"))


# --- the service -----------------------------------------------------------------------------------

class _Ctx:
    def __init__(self, caps, status, base_url, fetch):
        self.caps, self.status, self.base_url, self.fetch = caps, status, base_url, fetch


def ws_rpc(base_url, method, params, timeout=6.0):
    """One JSON-RPC call over Moonraker's WebSocket. Some vendor methods (the U1's camera.*) are registered for the
    WebSocket and MQTT transports only, so POST /server/jsonrpc answers "Method not found" for them."""
    from websockets.sync.client import connect
    url = base_url.replace("http://", "ws://", 1).replace("https://", "wss://", 1).rstrip("/") + "/websocket"
    with connect(url, open_timeout=timeout, close_timeout=1) as ws:
        ws.send(json.dumps({"jsonrpc": "2.0", "method": method, "params": params, "id": 1}))
        deadline = time.time() + timeout
        while time.time() < deadline:
            message = json.loads(ws.recv(timeout=max(0.1, deadline - time.time())))
            if message.get("id") == 1:
                if "error" in message:
                    raise PrinterError(f"{method}: {message['error'].get('message')}")
                return message.get("result")
    raise PrinterUnreachable(f"{method}: no answer")


class Devices:
    def __init__(self, db, fetch=fetch_json, send=post_json, fetch_raw=fetch_bytes, fetch_modified=fetch_modified, rpc=ws_rpc):
        self.db = db
        self.rpc = rpc                                                    # replaced in tests
        self._monitor = {}   # per printer: [last start request, last frame request, stop timer]
        self.fetch, self.send, self.fetch_raw = fetch, send, fetch_raw   # replaced in tests
        self.fetch_modified = fetch_modified                              # replaced in tests
        self._caps, self._meta, self._seen = {}, {}, {}
        self._camera, self._snap = {}, {}   # per printer: (at, camera-root listing), (path, at, (found, modified))
        self._lock = threading.Lock()

    # -- lookups

    def printers(self):
        """Printers that can be reached: those with a Moonraker address. The journal also keeps address-less rows for
        printers it only knows from slicer events (often the same machine under its serial); those are not devices."""
        return self.db.query("SELECT * FROM printer WHERE host LIKE 'http://%' OR host LIKE 'https://%' ORDER BY id")

    def printer(self, printer_id):
        row = self.db.one("SELECT * FROM printer WHERE id=?", (int(printer_id),))
        if row is None:
            raise NotFound(f"printer {printer_id}")
        return row

    @staticmethod
    def base_url(printer):
        host = printer.get("host") or ""
        if not host.startswith(("http://", "https://")):
            raise PrinterUnreachable(f"printer {printer['id']} has no Moonraker address")
        return host

    def _get(self, base, path, params=None, timeout=STATUS_TIMEOUT):
        return self.fetch(base, path + ("?" + urlencode(params) if params else ""), timeout=timeout)

    def _result(self, base, path, params=None, timeout=STATUS_TIMEOUT):
        return (self._get(base, path, params, timeout) or {}).get("result")

    def _optional(self, base, path, params=None, default=None):
        try:
            return self._result(base, path, params)
        except PrinterUnreachable:
            raise
        except PrinterError:
            return default

    def caps(self, printer, refresh=False):
        base = self.base_url(printer)
        cached = self._caps.get(printer["id"])
        if cached and not refresh and cached.base_url == base and time.time() - cached.fetched < CAPS_TTL:
            return cached
        objects = (self._result(base, "/printer/objects/list") or {}).get("objects") or []
        settings = ((self._optional(base, "/printer/objects/query", {"configfile": "settings"}) or {})
                    .get("status", {}).get("configfile", {}).get("settings")) or {}
        roots = [r.get("name") for r in self._optional(base, "/server/files/roots", default=[]) or []]
        # no listing here: the status poll never lists files (history lists the camera root, cached)
        caps = Caps(objects, settings, system=self._optional(base, "/machine/system_info"),
                    info=self._optional(base, "/printer/info"),
                    webcams=(self._optional(base, "/server/webcams/list") or {}).get("webcams") or [],
                    camera_files=None, base_url=base, camera_root="camera" in roots)
        with self._lock:
            self._caps[printer["id"]] = caps
        return caps

    def _camera_files(self, base):
        """{filename: modified} of Moonraker's 'camera' file root (U1 snapshots and timelapses)."""
        listing = self._optional(base, "/server/files/list", {"root": "camera"}, default=[]) or []
        return {f.get("path"): f.get("modified") for f in listing if isinstance(f, dict)}

    def status(self, printer, caps, objects=None):
        query = "&".join(quote(o) for o in (objects or caps.profile.query_objects(caps)))
        return (self._get(self.base_url(printer), "/printer/objects/query?" + query).get("result") or {}).get("status") or {}

    def _metadata(self, printer, status):
        filename = (status.get("print_stats") or {}).get("filename")
        if not filename or (status.get("print_stats") or {}).get("state") not in ACTIVE:
            return None
        key = (printer["id"], filename)
        if key not in self._meta:
            self._meta[key] = self._optional(self.base_url(printer), "/server/files/metadata", {"filename": filename}) or {}
        return self._meta[key]

    def _spools(self, printer_id):
        rows = self.db.query("SELECT id, toolhead, brand, material, sub_type, color_hex, color_name, remaining_g, initial_g, "
                             "confirmed, EXISTS (SELECT 1 FROM spool_tag t WHERE t.spool_id = spool.id) AS tagged FROM spool "
                             "WHERE printer_id=? AND archived=0", (printer_id,))
        return {row["toolhead"]: row for row in rows}

    def _shelf(self):
        """Untagged spools that are loaded nowhere: what a toolhead without a tag can be told it holds."""
        return self.db.query("SELECT id, brand, material, sub_type, color_hex, color_name, remaining_g FROM spool s "
                             "WHERE printer_id IS NULL AND archived=0 AND NOT EXISTS (SELECT 1 FROM spool_tag t WHERE t.spool_id = s.id)")

    def _mark(self, printer_id, online):
        if online:
            self.db.execute("UPDATE printer SET online=1, last_seen=? WHERE id=?", (utcnow(), printer_id))
        else:
            self.db.execute("UPDATE printer SET online=0 WHERE id=?", (printer_id,))

    # -- read side

    def _summary(self, printer, with_status=False):
        try:
            caps = self.caps(printer)
            status = self.status(printer, caps)
            jobs = (self._optional(self.base_url(printer), "/server/history/list", {"limit": 3, "order": "desc"}) or {}).get("jobs")
            summary = summary_view(printer, caps, status, jobs, self._metadata(printer, status),
                                   spools=self._spools(printer["id"]), snapshot=self._snapshot(printer, caps), shelf=self._shelf())
            self._mark(printer["id"], True)
        except PrinterError as error:   # unreachable, or answering garbage: both read as offline
            log.debug("printer %s offline: %s", printer["id"], error)
            if printer.get("online") != 0 and (printer.get("host") or "").startswith("http"):
                self._mark(printer["id"], False)
            caps = self._caps.get(printer["id"])
            summary, status = offline_view(printer, caps), None
        return (summary, caps, status) if with_status else summary

    def list(self):
        printers = self.printers()
        if not printers:
            return []
        with concurrent.futures.ThreadPoolExecutor(max_workers=min(8, len(printers))) as pool:
            return list(pool.map(self._summary, printers))

    def detail(self, printer_id):
        printer = self.printer(printer_id)
        summary, caps, status = self._summary(printer, with_status=True)
        if status is None:
            return {**summary, "position": None, "homed": "", "speed_factor": None, "fans": [], "light": None,
                    "purifier": None, "defect_detection": None, "timelapse": None, "exceptions": [], "totals": None,
                    "firmware": caps.firmware if caps else None, "tool_actions": []}
        if not caps.webcam and caps.profile.snapshot_path(caps) and not self._snapshot(printer, caps)[0]:
            # The frame file is gone (the U1 removes monitor.jpg on restart), so the page shows no camera and never
            # requests a frame, and only a frame request starts the camera. An open device page starts it instead;
            # the next probe (MONITOR_TTL) then finds the frame.
            self._keep_camera_running(printer, caps)
        totals = self._optional(self.base_url(printer), "/server/history/totals")
        return detail_view(summary, caps, status, totals)

    def _online(self, printer_id):
        printer = self.printer(printer_id)
        caps = self.caps(printer)
        return printer, caps

    def temperatures(self, printer_id, minutes=60):
        if not 1 <= int(minutes) <= 24 * 60:
            raise BadRequest("minutes must be between 1 and 1440")
        printer, caps = self._online(printer_id)
        store = self._result(self.base_url(printer), "/server/temperature_store", {"include_monitors": "false"}) or {}
        return temperatures_view(caps, store, minutes)

    def bed_mesh(self, printer_id):
        printer, caps = self._online(printer_id)
        if not caps.has("bed_mesh"):
            raise NotFound("this printer has no bed mesh")
        mesh = bed_mesh_view(self.status(printer, caps, ["bed_mesh"]).get("bed_mesh"))
        if mesh is None:
            raise NotFound("no bed mesh has been probed")
        return mesh

    def calibration(self, printer_id):
        printer = self.printer(printer_id)
        caps = self.caps(printer, refresh=True)   # a calibration may just have rewritten the config
        objects = [o for o in ("auto_screws_tilt_adjust", *caps.extruders) if caps.has(o)]
        return calibration_view(caps, self.status(printer, caps, objects), caps.settings)

    def history(self, printer_id, limit=10, refresh=False):
        if not 1 <= int(limit) <= 100:
            raise BadRequest("limit must be between 1 and 100")
        printer = self.printer(printer_id)
        caps = self.caps(printer)
        result = self._result(self.base_url(printer), "/server/history/list", {"limit": int(limit), "order": "desc"}) or {}
        ended = max((job.get("end_time") or 0 for job in result.get("jobs") or []), default=0)
        camera_files = self._camera_listing(printer, refresh, newer_than=ended) if caps.camera_root else None
        # Snapmaker's Moonraker reports count = jobs on this page, so the totals carry the real number
        totals = (self._optional(self.base_url(printer), "/server/history/totals") or {}).get("job_totals") or {}
        return {"total": max(int(result.get("count") or 0), int(totals.get("total_jobs") or 0)),
                "items": [history_item(printer["id"], job, camera_files) for job in result.get("jobs") or []]}

    def thumbnail(self, printer_id, path):
        parts = [p for p in str(path or "").split("/") if p]
        if not parts or ".." in parts or not parts[-1].lower().endswith(IMAGE_EXT):
            raise BadRequest("path must be a .png/.jpg under the gcodes root")
        printer = self.printer(printer_id)
        return self.fetch_raw(self.base_url(printer), "/server/files/gcodes/" + quote("/".join(parts)))

    def snapshot(self, printer_id):
        printer, caps = self._online(printer_id)
        path = caps.profile.snapshot_path(caps)
        if path is None:
            raise NotFound("this printer has no snapshot image")
        self._keep_camera_running(printer, caps)
        return self.fetch_raw(self.base_url(printer), path)

    # -- live camera: the U1 only refreshes monitor.jpg while a client has asked it to (camera.start_monitor)

    def _keep_camera_running(self, printer, caps):
        """Called for every frame request. Asks the printer to keep refreshing its frame, at most every MONITOR_RENEW
        seconds and never blocking the request; MONITOR_IDLE seconds after the last frame request it is told to stop."""
        monitor = caps.profile.camera_monitor()
        if monitor is None or self.rpc is None:
            return
        pid, base, now = printer["id"], self.base_url(printer), time.time()
        with self._lock:
            state = self._monitor.setdefault(pid, [0.0, 0.0, None])
            state[1] = now
            start = now - state[0] >= MONITOR_RENEW
            if start:
                state[0] = now
            if state[2] is not None:
                state[2].cancel()
            state[2] = threading.Timer(MONITOR_IDLE, self._stop_camera, (pid, base, monitor))
            state[2].daemon = True
            state[2].start()
        if start:
            threading.Thread(target=self._camera_rpc, args=(pid, base, "camera.start_monitor", monitor["start"]), daemon=True).start()

    def _stop_camera(self, pid, base, monitor):
        with self._lock:
            state = self._monitor.get(pid)
            if state is None or time.time() - state[1] < MONITOR_IDLE - 1:
                return
            self._monitor.pop(pid, None)
        self._camera_rpc(pid, base, "camera.stop_monitor", monitor["stop"])

    def _camera_rpc(self, pid, base, method, params):
        try:
            self.rpc(base, method, params)
        except Exception as error:   # the camera is a convenience: never let it break a request or the poller
            log.warning("printer %s %s failed: %s: %s", pid, method, type(error).__name__, error)
            with self._lock:
                if method == "camera.start_monitor" and pid in self._monitor:
                    self._monitor[pid][0] = 0.0   # retry on the next frame request

    # -- events

    def poll(self, printer_ids=None):
        """Summaries of printers (all, or ``printer_ids``) whose state/progress changed since the last poll."""
        summaries = self.list() if printer_ids is None else [self._summary(self.printer(i)) for i in printer_ids]
        changed = []
        for summary in summaries:
            key = fingerprint(summary)
            if self._seen.get(summary["id"]) != key:
                self._seen[summary["id"]] = key
                changed.append(summary)
        return changed

    # -- write side

    def act(self, printer_id, body):
        printer = self.printer(printer_id)
        action = body.get("action") if isinstance(body, dict) else None
        params = {k: v for k, v in (body or {}).items() if k != "action"}
        if action not in ACTIONS:
            raise BadRequest(f"unknown action {action!r}")
        plan, status_code, result, detail = None, 200, "ok", None
        try:
            if action == "reconnect":
                self._caps.pop(printer["id"], None)
                self._camera.pop(printer["id"], None)
                self._snap.pop(printer["id"], None)
                self._meta = {k: v for k, v in self._meta.items() if k[0] != printer["id"]}
                self.caps(printer, refresh=True)
                self._mark(printer["id"], True)
                plan = Klipper().plan_reconnect(params, None)
                return {"ok": True}
            caps = self.caps(printer)
            status = self.status(printer, caps)
            ctx = _Ctx(caps, status, self.base_url(printer), lambda base, path: self._get(base, path))
            plan = caps.profile.plan(action, params, ctx)
            state = device_state(status)
            if state not in plan.allowed:
                raise Conflict(f"{action} is not allowed while the printer is {state}")
            problem = plan.needs(ctx) if plan.needs else None
            if problem:
                raise Conflict(problem)
            try:
                if plan.kind == "post":
                    self.send(self.base_url(printer), plan.target + ("?" + urlencode(plan.params) if plan.params else ""),
                              None, timeout=LONG_TIMEOUT if plan.long else ACTION_TIMEOUT)
                else:
                    self.send(self.base_url(printer), "/printer/gcode/script", {"script": plan.target},
                              timeout=LONG_TIMEOUT if plan.long else ACTION_TIMEOUT)
            except Pending:
                if not plan.long:
                    raise Rejected("the printer did not answer in time") from None
                result = "running"
            except PrinterUnreachable:
                raise
            except PrinterError as error:
                raise Rejected(str(error)) from None
            return {"ok": True}
        except DeviceError as error:
            status_code, result, detail = error.status, error.error, error.detail
            raise
        except PrinterError as error:
            status_code, result, detail = 502, "printer unreachable" if isinstance(error, PrinterUnreachable) \
                else "printer error", str(error)
            raise
        finally:
            self._audit(printer["id"], action, params, status_code, result, detail, plan.describe() if plan else None)

    def _audit(self, printer_id, action, params, status, result, detail, command):
        self.db.execute("INSERT INTO device_action(at, printer_id, action, params_json, status, result, detail, command) "
                        "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                        (utcnow(), printer_id, str(action), json.dumps(params, sort_keys=True, default=str),
                         status, result, detail, command))

    def audit_log(self, printer_id=None, limit=50):
        where, args = ("WHERE printer_id=?", (printer_id,)) if printer_id is not None else ("", ())
        return self.db.query(f"SELECT * FROM device_action {where} ORDER BY id DESC LIMIT ?", (*args, int(limit)))

    # -- camera freshness, camera-root listing cache, removing a printer (added for the printer menu) ---------------

    def _snapshot(self, printer, caps):
        """(found, last-modified ISO or None) of the still frame orca2d proxies. Probed with a one-byte GET at most
        every SNAPSHOT_TTL seconds per printer; a 404 means the printer has no frame (no snapshot_url)."""
        path = None if caps.webcam else caps.profile.snapshot_path(caps)
        if path is None:
            return True, None
        pid, now = printer["id"], time.time()
        hit = self._snap.get(pid)
        watched = self._monitor.get(pid)
        ttl = MONITOR_TTL if watched and now - watched[1] < MONITOR_IDLE else SNAPSHOT_TTL
        if hit and hit[0] == path and now - hit[1] < ttl:
            return hit[2]
        try:
            value = True, self.fetch_modified(self.base_url(printer), path, timeout=STATUS_TIMEOUT)
        except PrinterUnreachable:
            value = True, None
        except PrinterError as error:
            value = "HTTP 404" not in str(error), None
        self._snap[pid] = (path, now, value)
        return value

    def _camera_listing(self, printer, refresh=False, newer_than=0):
        """The 'camera' file root of one printer ({filename: modified}), listed at most every CAMERA_LIST_TTL seconds,
        or again when ``refresh`` or a job ended after the cached listing (its timelapse is written at the end)."""
        pid, now = printer["id"], time.time()
        hit = self._camera.get(pid)
        if hit and not refresh and now - hit[0] < CAMERA_LIST_TTL and (newer_than or 0) <= hit[0]:
            return hit[1]
        files = self._camera_files(self.base_url(printer))
        self._camera[pid] = (now, files)
        return files

    def remove(self, printer_id):
        """Stop treating a printer as a device: clear its Moonraker address (so it is no longer listed or polled),
        unload any spools marked as loaded on it and drop its cached toolhead/sync state. Its journal history and
        print records stay. Nothing is sent to the printer."""
        printer = self.printer(printer_id)
        pid = printer["id"]
        with self.db.transaction() as conn:
            unloaded = [row["id"] for row in conn.execute("SELECT id FROM spool WHERE printer_id=? ORDER BY id", (pid,))]
            conn.execute("UPDATE spool SET printer_id=NULL, toolhead=NULL, updated_at=? WHERE printer_id=?", (utcnow(), pid))
            conn.execute("DELETE FROM toolhead_state WHERE printer_id=?", (pid,))
            conn.execute("DELETE FROM printer_sync WHERE printer_id=?", (pid,))
            conn.execute("UPDATE printer SET host=NULL, online=0 WHERE id=?", (pid,))
        with self._lock:
            for cache in (self._caps, self._seen, self._camera, self._snap):
                cache.pop(pid, None)
            self._meta = {k: v for k, v in self._meta.items() if k[0] != pid}
        return {"ok": True, "id": pid, "name": printer.get("name"), "unloaded_spools": unloaded}
