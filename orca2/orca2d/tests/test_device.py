# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Orca v2 contributors
"""Device status and control. No network: Moonraker is FakeMoonraker, fed with payloads captured
from a real Snapmaker U1 (fixtures/u1_device.json, read-only GETs) and a hand-made generic Klipper."""

import copy
import json
import time
from urllib.parse import parse_qs, unquote, urlsplit

import pytest

from orca2d.device import Pending
from orca2d.inventory import PrinterError, PrinterUnreachable

from conftest import FIXTURES, TOKEN

U1 = "http://u1.test:7125"
VORON = "http://voron.test:7125"


def u1_payload():
    return json.loads((FIXTURES / "u1_device.json").read_text())


def generic_payload(macros=()):
    status = {
        "webhooks": {"state": "ready", "state_message": "Printer is ready"},
        "print_stats": {"filename": "", "total_duration": 0.0, "print_duration": 0.0, "filament_used": 0.0,
                        "state": "standby", "message": "", "info": {"total_layer": None, "current_layer": None}},
        "virtual_sdcard": {"progress": 0.0, "is_active": False},
        "display_status": {"progress": 0.0, "message": None},
        "toolhead": {"homed_axes": "xyz", "position": [100.0, 100.0, 10.0, 0.0], "extruder": "extruder",
                     "axis_minimum": [0.0, 0.0, 0.0, 0.0], "axis_maximum": [350.0, 350.0, 340.0, 0.0]},
        "gcode_move": {"speed_factor": 1.0, "absolute_coordinates": True, "absolute_extrude": True},
        "heaters": {"available_heaters": ["heater_bed", "extruder"],
                    "available_sensors": ["heater_bed", "extruder", "temperature_sensor chamber"]},
        "heater_bed": {"temperature": 60.2, "target": 60.0, "power": 0.3},
        "extruder": {"temperature": 215.04, "target": 215.0, "power": 0.4, "can_extrude": True},
        "fan": {"speed": 0.5}, "heater_fan hotend_fan": {"speed": 1.0},
        "fan_generic exhaust_fan": {"speed": 0.0},
        "temperature_sensor chamber": {"temperature": 31.5},
        "bed_mesh": {"profile_name": "", "mesh_min": [0, 0], "mesh_max": [0, 0], "probed_matrix": [[]]},
    }
    objects = list(status) + ["configfile"] + [f"gcode_macro {m}" for m in macros]
    return {"objects": objects, "status": status,
            "settings": {"extruder": {"max_temp": 290.0, "min_extrude_temp": 170.0, "max_extrude_only_distance": 100.0,
                                      "nozzle_diameter": 0.4},
                         "heater_bed": {"max_temp": 120.0}},
            "printer_info": {"state": "ready", "hostname": "voron", "software_version": "v0.12.0-276"},
            "roots": [{"name": "gcodes"}, {"name": "config"}],
            "webcams": {"webcams": [{"name": "cam", "enabled": True, "snapshot_url": "/webcam/?action=snapshot",
                                     "stream_url": "/webcam/?action=stream"}]},
            "history": {"count": 0, "jobs": []},
            "totals": {"job_totals": {"total_jobs": 2, "total_time": 100.0, "total_print_time": 90.0,
                                      "total_filament_used": 1234.5, "longest_job": 60.0, "longest_print": 55.0}},
            "temperature_store": {"extruder": {"temperatures": [20.0] * 10, "targets": [0.0] * 10, "powers": [0.0] * 10}},
            "files": {"cube.gcode": {"estimated_time": 600}}}


class FakeMoonraker:
    """GET/POST answers from a payload dict; records every POST so tests can assert what was sent."""

    def __init__(self):
        self.printers = {U1: u1_payload(), VORON: generic_payload()}
        self.posts, self.gets, self.down, self.delay, self.reject, self.pending = [], [], set(), 0.0, None, False

    def __call__(self, base, path, timeout=None):
        self.gets.append(path)
        if base in self.down:
            time.sleep(self.delay)   # a dead printer answers only with a timeout
            raise PrinterUnreachable("no route to host")
        p = self.printers[base]
        url = urlsplit(path)
        query = parse_qs(url.query, keep_blank_values=True)
        route = url.path
        if route == "/printer/objects/list":
            return {"result": {"objects": p["objects"]}}
        if route == "/printer/objects/query":
            if "configfile" in query:
                return {"result": {"status": {"configfile": {"settings": p["settings"]}}}}
            return {"result": {"status": {k: copy.deepcopy(p["status"][k]) for k in query if k in p["status"]}}}
        if route == "/printer/info":
            return {"result": p["printer_info"]}
        if route == "/machine/system_info":
            if "system_info" not in p:
                raise PrinterError("HTTP 404")
            return {"result": p["system_info"]}
        if route == "/server/files/roots":
            return {"result": p["roots"]}
        if route == "/server/files/list":
            return {"result": p.get("camera", [])}
        if route == "/server/webcams/list":
            return {"result": p["webcams"]}
        if route == "/server/history/list":
            limit = int(query.get("limit", ["50"])[0])
            return {"result": {"count": p["history"]["count"], "jobs": p["history"]["jobs"][:limit]}}
        if route == "/server/history/totals":
            return {"result": p["totals"]}
        if route == "/server/temperature_store":
            return {"result": p["temperature_store"]}
        if route == "/server/files/metadata":
            name = query["filename"][0]
            if name not in p.get("files", {}):
                raise PrinterError("HTTP 404 for metadata")
            return {"result": p["files"][name]}
        raise AssertionError(path)

    def send(self, base, path, body=None, timeout=None):
        if base in self.down:
            raise PrinterUnreachable("no route to host")
        self.posts.append((path, (body or {}).get("script")))
        if self.reject:
            raise PrinterError(self.reject)
        if self.pending:
            raise Pending()
        return {"result": "ok"}

    def raw(self, base, path, timeout=None):
        self.gets.append(path)
        return b"\x89PNG fake", "image/png"

    def modified(self, base, path, timeout=None):
        """Last-Modified probe of a served file: its time in the camera listing, HTTP 404 when it is not there."""
        from orca2d.moonraker import iso
        self.__dict__.setdefault("probes", []).append(path)
        if base in self.down:
            raise PrinterUnreachable("no route to host")
        name = path.rsplit("/", 1)[-1]
        for f in self.printers[base].get("camera", []):
            if f["path"] == name:
                return iso(f["modified"])
        raise PrinterError(f"HTTP 404 for {path}")

    def status(self, base):
        return self.printers[base]["status"]


@pytest.fixture
def moon(app):
    fake = FakeMoonraker()
    devices = app.state.devices
    devices.fetch, devices.send, devices.fetch_raw = fake, fake.send, fake.raw
    devices.fetch_modified = fake.modified
    fake.rpcs = []
    devices.rpc = lambda base, method, params: fake.rpcs.append((base, method, params))
    journal = app.state.journal
    fake.ids = {U1: journal.printer_for_host(U1, "U1"), VORON: journal.printer_for_host(VORON, "Voron")}
    return fake


def act(client, moon, base, **body):
    return client.post(f"/api/v1/devices/{moon.ids[base]}/actions", json=body)


# --- read side --------------------------------------------------------------------------------------

def test_u1_summary(client, moon):
    items = {d["id"]: d for d in client.get("/api/v1/devices").json()["items"]}
    u1 = items[moon.ids[U1]]
    assert (u1["name"], u1["model"], u1["host"], u1["online"], u1["state"]) == ("U1", "Snapmaker U1", U1, True, "idle")
    assert u1["job"] is None
    assert u1["last_job"].pop("filename").startswith("6 piece one plate")
    assert u1["last_job"] == {"title": "6 piece one plate", "finished_at": "2026-12-07T03:23:49.519Z",
                              "duration_s": 23762.0, "outcome": "completed"}
    assert u1["bed"] == {"temp": 21.0, "target": 0.0} and u1["chamber"] == {"temp": 23.0}
    assert u1["camera"] == {"snapshot_url": f"/api/v1/devices/{moon.ids[U1]}/camera/snapshot", "stream_url": None,
                            "snapshot_at": "2026-12-07T19:23:51.300Z"}   # monitor.jpg's time in the camera root
    heads = u1["toolheads"]
    assert [t["label"] for t in heads] == ["T1", "T2", "T3", "T4"]
    assert [t["filament"]["color_hex"] for t in heads] == ["#68724D", "#6C5BB1", "#E2DEDB", "#080A0D"]
    assert not any(t["active"] for t in heads)   # toolhead.extruder=extruder2 but every tool is PARKED
    t1 = heads[0]
    assert (t1["index"], t1["temp"], t1["target"]) == (0, 23.0, 0.0)
    assert {k: t1["filament"][k] for k in ("type", "sub_type", "vendor", "color_name", "detected")} == \
        {"type": "PLA", "sub_type": "Matte", "vendor": "Snapmaker", "color_name": None, "detected": True}
    assert t1["filament"]["tag"] == {"manufacturer": "Polymaker", "weight_g": 1000.0, "nozzle_min": 190.0,
                                     "nozzle_max": 230.0, "bed_temp": 60.0, "dry_temp": 55.0, "dry_hours": 6.0}
    assert all(t["filament"]["tag"]["manufacturer"] == "Polymaker" for t in heads)
    # what Prepare's filament sync needs (read from the extruder objects and print_task_config)
    assert [(t["nozzle_diameter"], t["nozzle_volume_type"]) for t in heads] == [(0.4, "standard")] * 4
    assert [t["filament"]["official"] for t in heads] == [True] * 4
    assert t1["filament"]["color_multi"] == {"mode": 0, "colors": ["#68724D"]}


def test_u1_detail(client, moon):
    d = client.get(f"/api/v1/devices/{moon.ids[U1]}").json()
    assert d["toolheads"][0]["label"] == "T1" and d["state"] == "idle"
    assert d["position"] == {"x": 5.012, "y": 5.019, "z": 200.24} and d["homed"] == "" and d["speed_factor"] == 1.0
    fans = {f["key"]: f for f in d["fans"]}
    assert fans["fan"] == {"key": "fan", "label": "T1 part fan", "speed": 0.0, "controllable": True}
    assert fans["e2_fan"]["label"] == "T3 part fan" and fans["cavity_fan"]["label"] == "Chamber fan"
    assert fans["e0_nozzle_fan"] == {"key": "e0_nozzle_fan", "label": "T1 hotend fan", "speed": 0.0, "controllable": False}
    assert d["light"] == {"on": False} and d["purifier"] == {"attached": False}
    assert d["defect_detection"] == {"enabled": True, "checks": [
        {"key": "clean_bed", "enabled": True, "sensitivity": "low"}, {"key": "noodle", "enabled": True, "sensitivity": "low"},
        {"key": "residue", "enabled": False, "sensitivity": "low"}, {"key": "nozzle", "enabled": False, "sensitivity": "low"}]}
    assert d["timelapse"] == {"enabled": False} and d["exceptions"] == []
    assert d["totals"] == {"jobs": 59, "print_time_s": 358107.0, "filament_mm": 479632.0, "longest_s": 73982.0}
    assert d["firmware"] == "2.1.2"
    assert d["tool_actions"] == ["extrude", "retract", "pick"]


@pytest.mark.parametrize("base", [U1, VORON])
def test_tool_actions_match_plans(client, moon, base):
    """The toolhead menu offers exactly `tool_actions`: an action answers 501 if and only if it is not listed."""
    listed = client.get(f"/api/v1/devices/{moon.ids[base]}").json()["tool_actions"]
    for action in ("load", "unload", "extrude", "retract", "pick", "park"):
        extra = {"length": 5} if action in ("extrude", "retract") else {}
        status = act(client, moon, base, action=action, toolhead=0, **extra).status_code
        assert (status == 501) == (action not in listed), (action, status)


def test_generic_klipper(client, moon):
    d = client.get(f"/api/v1/devices/{moon.ids[VORON]}").json()
    assert (d["name"], d["model"], d["state"], d["firmware"]) == ("Voron", None, "idle", "v0.12.0-276")
    # stock Klipper: the diameter comes from the config, there is no volume type
    assert d["toolheads"] == [{"index": 0, "label": "T0", "temp": 215.0, "target": 215.0, "active": True,
                               "nozzle_diameter": 0.4, "nozzle_volume_type": None, "filament": None,
                               "spool": None, "spool_choices": []}]
    assert d["chamber"] == {"temp": 31.5} and d["bed"] == {"temp": 60.2, "target": 60.0}
    assert d["camera"] == {"snapshot_url": f"{VORON}/webcam/?action=snapshot", "stream_url": f"{VORON}/webcam/?action=stream",
                           "snapshot_at": None}
    assert [(f["key"], f["label"], f["controllable"]) for f in d["fans"]] == [
        ("fan", "Part fan", True), ("hotend_fan", "Hotend fan", False), ("exhaust_fan", "Exhaust fan", True)]
    assert (d["light"], d["purifier"], d["defect_detection"], d["timelapse"]) == (None, None, None, None)
    assert d["totals"]["jobs"] == 2 and d["last_job"] is None


def test_generic_toolhead_shows_loaded_spool(client, moon):
    spool = client.post("/api/v1/spools", json={"brand": "Prusament", "material": "PETG", "color_hex": "FF8800",
                                                "color_name": "Orange"}).json()
    client.post(f"/api/v1/spools/{spool['id']}/load", json={"printer_id": moon.ids[VORON], "toolhead": 0})
    head = client.get(f"/api/v1/devices/{moon.ids[VORON]}").json()["toolheads"][0]
    assert head["filament"] == {"type": "PETG", "sub_type": None, "vendor": "Prusament", "color_hex": "#FF8800",
                                "color_name": "Orange", "detected": None, "tag": None, "official": None, "color_multi": None}


def test_u1_sync_fields_edge_cases(client, moon):
    st = moon.status(U1)
    cfg = st["print_task_config"]
    cfg["filament_official"] = [False, "yes"]          # T3/T4 missing, T2 not a bool
    cfg["filament_color_multi"][0] = {"mode": 2, "colors": ["2d9e59", "#FFFFFFFF", 7, "nothex"]}
    cfg["filament_color_multi"][1] = None
    st["extruder1"].pop("nozzle_diameter")              # falls back to configfile (absent in the fixture: null)
    st["extruder1"]["nozzle_volume_type"] = None
    heads = client.get(f"/api/v1/devices/{moon.ids[U1]}").json()["toolheads"]
    assert [t["filament"]["official"] for t in heads] == [False, None, None, None]
    assert heads[0]["filament"]["color_multi"] == {"mode": 2, "colors": ["#2D9E59", "#FFFFFF"]}
    assert heads[1]["filament"]["color_multi"] is None
    assert (heads[1]["nozzle_diameter"], heads[1]["nozzle_volume_type"]) == (None, None)
    assert (heads[0]["nozzle_diameter"], heads[0]["nozzle_volume_type"]) == (0.4, "standard")


def test_printing_job(client, moon):
    st = moon.status(U1)
    st["print_stats"].update(state="printing", filename="Bracket_PLA_1h42m.gcode", total_duration=1000.0,
                             print_duration=900.0, info={"current_layer": 12, "total_layer": 80})
    st["display_status"]["progress"] = 0.25
    moon.printers[U1]["files"] = {"Bracket_PLA_1h42m.gcode": {"estimated_time": 4000, "thumbnails": [
        {"width": 48, "height": 48, "relative_path": ".thumbs/Bracket-48x48.png"},
        {"width": 300, "height": 300, "relative_path": ".thumbs/Bracket-300x300.png"}]}}
    before = time.time()
    job = client.get(f"/api/v1/devices/{moon.ids[U1]}").json()["job"]
    assert (job["filename"], job["title"], job["progress"], job["layer"]) == \
        ("Bracket_PLA_1h42m.gcode", "Bracket", 0.25, {"current": 12, "total": 80})
    assert (job["elapsed_s"], job["remaining_s"]) == (1000, 3000)
    assert job["thumbnail_url"] == f"/api/v1/devices/{moon.ids[U1]}/thumbnail?path=.thumbs/Bracket-300x300.png"
    from datetime import datetime
    eta = datetime.fromisoformat(job["eta"].replace("Z", "+00:00")).timestamp()
    assert before + 2999 <= eta <= time.time() + 3001
    img = client.get(job["thumbnail_url"])
    assert img.status_code == 200 and img.headers["content-type"] == "image/png"
    assert moon.gets[-1] == "/server/files/gcodes/.thumbs/Bracket-300x300.png"
    assert client.get(f"/api/v1/devices/{moon.ids[U1]}/thumbnail?path=../config/printer.cfg").status_code == 400


def test_offline_printer_does_not_stall_the_list(client, moon, app):
    moon.down.add(VORON)
    other = app.state.journal.printer_for_host("http://dead.test:7125", "Dead")
    moon.printers["http://dead.test:7125"] = generic_payload()
    moon.down.add("http://dead.test:7125")
    moon.delay = 0.4
    started = time.time()
    items = {d["id"]: d for d in client.get("/api/v1/devices").json()["items"]}
    assert time.time() - started < 0.75   # the two dead printers time out in parallel, not one after the other
    for pid in (moon.ids[VORON], other):
        assert (items[pid]["online"], items[pid]["state"], items[pid]["toolheads"], items[pid]["job"]) == (False, "offline", [], None)
    assert items[moon.ids[U1]]["online"] is True
    assert client.get(f"/api/v1/devices/{moon.ids[VORON]}").json()["speed_factor"] is None
    assert client.get(f"/api/v1/devices/{moon.ids[VORON]}/temperatures").status_code == 502


def test_printer_without_an_address_is_not_a_device(client, moon, app):
    # the journal records a printer it only knows from slicer events under its serial, with no address
    app.state.journal.db.execute("INSERT INTO printer (serial) VALUES (?)", ("192.0.2.7",))
    ids = [d["id"] for d in client.get("/api/v1/devices").json()["items"]]
    assert sorted(ids) == sorted(moon.ids.values())


def test_klippy_shutdown_is_error(client, moon):
    moon.status(VORON)["webhooks"] = {"state": "shutdown", "state_message": "MCU 'mcu' shutdown: Timer too close"}
    d = client.get(f"/api/v1/devices/{moon.ids[VORON]}").json()
    assert d["state"] == "error"
    assert d["exceptions"] == [{"code": "klippy_shutdown", "message": "MCU 'mcu' shutdown: Timer too close"}]


def test_temperatures(client, moon):
    r = client.get(f"/api/v1/devices/{moon.ids[U1]}/temperatures?minutes=1").json()
    assert r["step_s"] == 1
    assert [(s["key"], s["label"]) for s in r["series"]] == [
        ("heater_bed", "Bed"), ("extruder", "T1"), ("extruder1", "T2"), ("extruder2", "T3"), ("extruder3", "T4"),
        ("temperature_sensor cavity", "Chamber")]
    bed = r["series"][0]
    assert len(bed["temps"]) == len(bed["targets"]) == 60 and r["series"][-1]["targets"] == []
    store = moon.printers[U1]["temperature_store"]
    store["extruder"] = {"temperatures": [float(i) for i in range(1500)], "targets": [200.0] * 1500}
    r = client.get(f"/api/v1/devices/{moon.ids[U1]}/temperatures").json()
    ext = next(s for s in r["series"] if s["key"] == "extruder")
    assert r["step_s"] == 3 and len(ext["temps"]) == 500 and ext["temps"][0] == 1.0 and ext["targets"][-1] == 200.0
    assert client.get(f"/api/v1/devices/{moon.ids[U1]}/temperatures?minutes=0").status_code == 400


def test_bed_mesh(client, moon):
    mesh = client.get(f"/api/v1/devices/{moon.ids[U1]}/bed_mesh").json()
    assert (mesh["profile"], mesh["min"], mesh["max"]) == ("default", [3.0, 3.0], [267.0, 267.0])
    assert len(mesh["points"]) == 11 and all(len(row) == 11 for row in mesh["points"])
    assert mesh["points"][0][0] == 0.4056
    assert client.get(f"/api/v1/devices/{moon.ids[VORON]}/bed_mesh").status_code == 404   # never probed


def test_calibration(client, moon):
    cal = client.get(f"/api/v1/devices/{moon.ids[U1]}/calibration").json()
    assert cal["vibration"] == {"x_hz": 54.0, "y_hz": 47.5, "type": "mzv"}
    assert cal["tilt"] == {"tolerance_mm": 0.025}
    assert [o["toolhead"] for o in cal["offsets"]] == [0, 1, 2, 3] and cal["offsets"][0]["x"] == 0.0826
    assert client.get(f"/api/v1/devices/{moon.ids[VORON]}/calibration").json() == \
        {"vibration": None, "tilt": None, "offsets": None}


def test_history(client, moon):
    h = client.get(f"/api/v1/devices/{moon.ids[U1]}/history?limit=2").json()
    assert h["total"] == 59 and len(h["items"]) == 2   # job_totals, not the page-sized count this firmware reports
    first = h["items"][0]
    assert {k: first[k] for k in ("job_id", "title", "status", "started_at", "print_duration_s", "filament_mm")} == {
        "job_id": "00003B", "title": "6 piece one plate", "status": "completed", "started_at": "2026-12-06T20:45:43.373Z",
        "print_duration_s": 23762.0, "filament_mm": 26354.0}
    assert first["thumbnail_url"] == \
        f"/api/v1/devices/{moon.ids[U1]}/thumbnail?path=.thumbs/6%20piece%20one%20plate_PLA_7h8m-300x300.png"
    assert (first["has_timelapse"], h["items"][1]["has_timelapse"]) == (True, False)
    assert client.get(f"/api/v1/devices/{moon.ids[VORON]}/history").json() == {"total": 2, "items": []}
    snap = client.get(f"/api/v1/devices/{moon.ids[U1]}/camera/snapshot")
    assert snap.status_code == 200 and moon.gets[-1] == "/server/files/camera/monitor.jpg"
    assert client.get(f"/api/v1/devices/{moon.ids[VORON]}/camera/snapshot").status_code == 404


def test_unknown_printer(client, moon):
    assert client.get("/api/v1/devices/999").status_code == 404
    assert client.post("/api/v1/devices/999/actions", json={"action": "pause"}).status_code == 404


# --- write side -------------------------------------------------------------------------------------

def _printing(moon, base):
    moon.status(base)["print_stats"].update(state="printing", filename="cube.gcode")


def _paused(moon, base):
    moon.status(base)["print_stats"].update(state="paused", filename="cube.gcode")


def _homed(moon, base, axes="xyz"):
    moon.status(base)["toolhead"]["homed_axes"] = axes


def _hot_u1_t2(moon, base):
    st = moon.status(base)
    st["toolhead"].update(extruder="extruder2", homed_axes="xyz")
    st["extruder2"].update(state="ACTIVE", temperature=220.0)


def _macros(moon, base):
    moon.printers[base] = generic_payload(macros=("LOAD_FILAMENT", "UNLOAD_FILAMENT"))


def _resonance(moon, base):
    moon.printers[base]["objects"].append("resonance_tester")


# (printer, setup, body, expected HTTP status, expected (path, script) sent or None)
CASES = [
    # print control: standard Moonraker endpoints, state-guarded
    (VORON, _printing, {"action": "pause"}, 200, ("/printer/print/pause", None)),
    (VORON, None, {"action": "pause"}, 409, None),
    (VORON, _paused, {"action": "resume"}, 200, ("/printer/print/resume", None)),
    (VORON, _printing, {"action": "resume"}, 409, None),
    (VORON, _paused, {"action": "cancel"}, 200, ("/printer/print/cancel", None)),
    (U1, _printing, {"action": "cancel"}, 200, ("/printer/print/cancel", None)),
    (U1, None, {"action": "cancel"}, 409, None),
    # heaters
    (U1, None, {"action": "set_target", "heater": "extruder1", "target": 200}, 200,
     ("/printer/gcode/script", "SET_HEATER_TEMPERATURE HEATER=extruder1 TARGET=200")),
    (U1, _printing, {"action": "set_target", "heater": "heater_bed", "target": 65.5}, 200,
     ("/printer/gcode/script", "SET_HEATER_TEMPERATURE HEATER=heater_bed TARGET=65.5")),
    (U1, None, {"action": "set_target", "heater": "heater_bed", "target": 110}, 400, None),   # U1 bed max_temp 100
    (VORON, None, {"action": "set_target", "heater": "extruder", "target": 295}, 400, None),  # configured max 290
    (VORON, None, {"action": "set_target", "heater": "extruder", "target": 290}, 200,
     ("/printer/gcode/script", "SET_HEATER_TEMPERATURE HEATER=extruder TARGET=290")),
    (U1, None, {"action": "set_target", "heater": "extruder9", "target": 100}, 400, None),
    (U1, None, {"action": "set_target", "heater": "extruder", "target": "hot"}, 400, None),
    (U1, None, {"action": "set_target", "heater": "extruder", "target": True}, 400, None),
    (U1, None, {"action": "set_target", "heater": "extruder", "target": -1}, 400, None),
    # jog / home
    (VORON, None, {"action": "jog", "axis": "x", "distance": 10}, 200, ("/printer/gcode/script", "G91\nG1 X10 F6000\nG90")),
    (VORON, None, {"action": "jog", "axis": "Z", "distance": -0.1}, 200, ("/printer/gcode/script", "G91\nG1 Z-0.1 F600\nG90")),
    (VORON, None, {"action": "jog", "axis": "x", "distance": 101}, 400, None),
    (VORON, None, {"action": "jog", "axis": "z", "distance": 0}, 400, None),
    (VORON, None, {"action": "jog", "axis": "e", "distance": 1}, 400, None),
    (VORON, None, {"action": "jog", "axis": "x", "distance": -100.5}, 400, None),
    (VORON, None, {"action": "jog", "axis": "z", "distance": -20}, 409, None),               # below axis_minimum
    (U1, None, {"action": "jog", "axis": "x", "distance": 10}, 409, None),                   # not homed
    (VORON, _printing, {"action": "jog", "axis": "x", "distance": 10}, 409, None),
    (VORON, _paused, {"action": "jog", "axis": "y", "distance": 5}, 200, ("/printer/gcode/script", "G91\nG1 Y5 F6000\nG90")),
    (U1, None, {"action": "home", "axes": "xy"}, 200, ("/printer/gcode/script", "G28 X Y")),
    (U1, None, {"action": "home", "axes": "z"}, 200, ("/printer/gcode/script", "G28 Z")),
    (VORON, None, {"action": "home", "axes": "all"}, 200, ("/printer/gcode/script", "G28")),
    (VORON, None, {"action": "home", "axes": "xyz"}, 400, None),
    (U1, _printing, {"action": "home", "axes": "all"}, 409, None),
    (U1, _paused, {"action": "home", "axes": "xy"}, 200, ("/printer/gcode/script", "G28 X Y")),
    (U1, _paused, {"action": "home", "axes": "z"}, 409, None),                               # nozzle would probe the part
    # extrude / retract
    (VORON, None, {"action": "extrude", "toolhead": 0, "length": 10}, 200, ("/printer/gcode/script", "M83\nG1 E10 F300\nM82")),
    (VORON, None, {"action": "retract", "toolhead": 0, "length": 2.5}, 200, ("/printer/gcode/script", "M83\nG1 E-2.5 F300\nM82")),
    (VORON, None, {"action": "extrude", "toolhead": 0, "length": 51}, 400, None),
    (VORON, None, {"action": "extrude", "toolhead": 1, "length": 5}, 400, None),
    (VORON, None, {"action": "extrude", "toolhead": 0, "length": 0}, 400, None),
    (U1, None, {"action": "extrude", "toolhead": 2, "length": 5}, 409, None),                # parked + cold
    (U1, _hot_u1_t2, {"action": "extrude", "toolhead": 2, "length": 5}, 200, ("/printer/gcode/script", "M83\nG1 E5 F300")),
    (U1, _hot_u1_t2, {"action": "extrude", "toolhead": 1, "length": 5}, 409, None),          # not the active toolhead
    # load / unload / pick / park
    (U1, None, {"action": "load", "toolhead": 0}, 501, None),
    (U1, None, {"action": "unload", "toolhead": 0}, 501, None),
    (VORON, None, {"action": "load", "toolhead": 0}, 501, None),                             # no LOAD_FILAMENT macro
    (VORON, _macros, {"action": "load", "toolhead": 0}, 200, ("/printer/gcode/script", "LOAD_FILAMENT")),
    (VORON, _macros, {"action": "unload", "toolhead": 0}, 200, ("/printer/gcode/script", "UNLOAD_FILAMENT")),
    (VORON, _macros, {"action": "unload", "toolhead": 3}, 400, None),
    (U1, lambda m, b: _homed(m, b, "xy"), {"action": "pick", "toolhead": 2}, 200, ("/printer/gcode/script", "T2")),
    (U1, None, {"action": "pick", "toolhead": 2}, 409, None),                                # XY not homed
    (U1, lambda m, b: _homed(m, b, "xy"), {"action": "pick", "toolhead": 4}, 400, None),
    (U1, lambda m, b: (_homed(m, b), _printing(m, b)), {"action": "pick", "toolhead": 1}, 409, None),
    (U1, lambda m, b: (_homed(m, b), _paused(m, b)), {"action": "pick", "toolhead": 1}, 409, None),
    (VORON, None, {"action": "pick", "toolhead": 0}, 501, None),
    (U1, None, {"action": "park", "toolhead": 0}, 501, None),
    (VORON, None, {"action": "park", "toolhead": 0}, 501, None),
    # fans / speed / light
    (U1, None, {"action": "set_fan", "key": "cavity_fan", "speed": 0.5}, 200,
     ("/printer/gcode/script", "SET_FAN_SPEED FAN=cavity_fan SPEED=0.5")),
    (U1, _printing, {"action": "set_fan", "key": "fan", "speed": 1}, 200, ("/printer/gcode/script", "M106 S255")),
    (VORON, None, {"action": "set_fan", "key": "fan", "speed": 0.3}, 200, ("/printer/gcode/script", "M106 S76")),
    (U1, None, {"action": "set_fan", "key": "e0_nozzle_fan", "speed": 0.5}, 400, None),
    (U1, None, {"action": "set_fan", "key": "nope", "speed": 0.5}, 400, None),
    (U1, None, {"action": "set_fan", "key": "fan", "speed": 1.5}, 400, None),
    (U1, _printing, {"action": "set_speed", "factor": 1.5}, 200, ("/printer/gcode/script", "M220 S150")),
    (U1, None, {"action": "set_speed", "factor": 5}, 400, None),
    (U1, None, {"action": "set_light", "on": True}, 200, ("/printer/gcode/script", "SET_LED LED=cavity_led WHITE=1")),
    (U1, None, {"action": "set_light", "on": False}, 200, ("/printer/gcode/script", "SET_LED LED=cavity_led WHITE=0")),
    (U1, None, {"action": "set_light", "on": "yes"}, 400, None),
    (VORON, None, {"action": "set_light", "on": True}, 501, None),
    # vendor features without a verified command
    (U1, None, {"action": "set_defect_detection", "enabled": False}, 501, None),
    (U1, None, {"action": "set_timelapse", "enabled": True}, 501, None),
    (VORON, None, {"action": "set_defect_detection", "enabled": False}, 501, None),
    # reprint
    (VORON, None, {"action": "reprint", "filename": "cube.gcode"}, 200, ("/printer/print/start?filename=cube.gcode", None)),
    (VORON, None, {"action": "reprint", "filename": "missing.gcode"}, 400, None),
    (VORON, None, {"action": "reprint", "filename": "../config/printer.cfg"}, 400, None),
    (VORON, _printing, {"action": "reprint", "filename": "cube.gcode"}, 409, None),
    # calibrations
    (U1, _homed, {"action": "run_calibration", "kind": "bed_mesh"}, 200, ("/printer/gcode/script", "AUTO_BED_MESH_CALIBRATE")),
    (U1, None, {"action": "run_calibration", "kind": "bed_mesh"}, 409, None),
    (U1, _homed, {"action": "run_calibration", "kind": "offsets"}, 501, None),
    (U1, _homed, {"action": "run_calibration", "kind": "vibration"}, 501, None),
    (U1, _homed, {"action": "run_calibration", "kind": "tilt"}, 501, None),
    (U1, _homed, {"action": "run_calibration", "kind": "nozzle_clean"}, 501, None),
    (VORON, None, {"action": "run_calibration", "kind": "bed_mesh"}, 200, ("/printer/gcode/script", "BED_MESH_CALIBRATE")),
    (VORON, None, {"action": "run_calibration", "kind": "vibration"}, 501, None),
    (VORON, _resonance, {"action": "run_calibration", "kind": "vibration"}, 200, ("/printer/gcode/script", "SHAPER_CALIBRATE")),
    (VORON, _printing, {"action": "run_calibration", "kind": "bed_mesh"}, 409, None),
    (VORON, _paused, {"action": "run_calibration", "kind": "bed_mesh"}, 409, None),
    (VORON, _paused, {"action": "load", "toolhead": 0}, 501, None),
    (VORON, lambda m, b: (_macros(m, b), _paused(m, b)), {"action": "load", "toolhead": 0}, 200,
     ("/printer/gcode/script", "LOAD_FILAMENT")),                                            # filament change at a pause
    (VORON, None, {"action": "run_calibration", "kind": "pid"}, 400, None),
    # misc
    (U1, None, {"action": "reconnect"}, 200, None),
    (U1, None, {"action": "explode"}, 400, None),
    (U1, None, {}, 400, None),
]


@pytest.mark.parametrize("base,setup,body,expected,sent", CASES,
                         ids=[f"{'u1' if c[0] == U1 else 'voron'}-{c[2].get('action')}-{c[3]}-{i}" for i, c in enumerate(CASES)])
def test_action(client, moon, app, base, setup, body, expected, sent):
    if setup:
        setup(moon, base)
    r = act(client, moon, base, **body)
    assert r.status_code == expected, r.text
    assert moon.posts == ([sent] if sent else [])
    if expected == 200:
        assert r.json() == {"ok": True}
    else:
        assert r.json()["error"] and r.json()["detail"]
    rows = app.state.devices.audit_log(moon.ids[base])
    assert len(rows) == (1 if body.get("action") in ("pause", "resume", "cancel", "set_target", "jog", "home", "extrude",
                                                    "retract", "load", "unload", "pick", "park", "set_fan", "set_speed",
                                                    "set_light", "set_defect_detection", "set_timelapse", "reprint",
                                                    "run_calibration", "reconnect") else 0)
    if rows:
        assert (rows[0]["action"], rows[0]["status"]) == (body["action"], expected)
        assert json.loads(rows[0]["params_json"]) == {k: v for k, v in body.items() if k != "action"}
        if sent:
            assert rows[0]["command"] == (sent[1] or f"POST {sent[0]}")


def test_rejected_and_long_commands(client, moon, app):
    moon.reject = "Must home axis first: 5.000 5.000 0.000 [0.000]"
    r = act(client, moon, VORON, action="set_fan", key="fan", speed=1)
    assert r.status_code == 502 and "Must home" in r.json()["detail"]
    moon.reject, moon.pending = None, True
    assert act(client, moon, U1, action="home", axes="all").status_code == 200   # still homing: accepted
    assert act(client, moon, U1, action="set_speed", factor=1).status_code == 502  # a quick command must answer
    moon.pending = False
    moon.down.add(U1)
    assert act(client, moon, U1, action="set_speed", factor=1).status_code == 502
    rows = app.state.devices.audit_log()
    assert [(r["action"], r["status"], r["result"]) for r in rows[:4]] == [
        ("set_speed", 502, "printer unreachable"), ("set_speed", 502, "printer rejected the command"),
        ("home", 200, "running"), ("set_fan", 502, "printer rejected the command")]


def test_reconnect_rereads_capabilities(client, moon):
    client.get("/api/v1/devices")
    moon.gets.clear()
    client.get("/api/v1/devices")
    assert "/printer/objects/list" not in moon.gets   # cached
    assert act(client, moon, U1, action="reconnect").status_code == 200
    assert "/printer/objects/list" in moon.gets and moon.posts == []


def test_device_status_events(client, moon, app):
    devices = app.state.devices
    assert {s["id"] for s in devices.poll()} == set(moon.ids.values())
    assert devices.poll() == []                                    # nothing changed
    moon.status(U1)["extruder"]["temperature"] = 80.0              # temperatures alone are not news
    assert devices.poll() == []
    _printing(moon, VORON)
    assert [s["id"] for s in devices.poll()] == [moon.ids[VORON]]
    with client.websocket_connect(f"/events?token={TOKEN}") as ws:
        assert ws.receive_json()["kind"] == "hello"
        assert act(client, moon, VORON, action="pause").status_code == 200
        moon.status(VORON)["print_stats"]["state"] = "paused"      # (the fake does not change state on its own)
        assert act(client, moon, VORON, action="resume").status_code == 200
        msg = ws.receive_json()
        assert (msg["kind"], msg["id"], msg["device"]["state"]) == ("device.status", moon.ids[VORON], "paused")


def test_poller_publishes_device_status(tmp_path, monkeypatch):
    """create_app(poll_printers=True) runs the device refresh in the inventory poller's cycle."""
    from starlette.testclient import TestClient
    from orca2d.app import create_app
    application = create_app(tmp_path / "data", TOKEN, poll_printers=True, poll_interval=0.05)
    fake = FakeMoonraker()
    application.state.devices.fetch, application.state.devices.send = fake, fake.send
    application.state.inventory.fetch = lambda base, path, **kw: (_ for _ in ()).throw(PrinterUnreachable("off"))
    application.state.journal.printer_for_host(VORON, "Voron")
    with TestClient(application) as c, c.websocket_connect(f"/events?token={TOKEN}") as ws:
        assert ws.receive_json()["kind"] == "hello"
        msg = ws.receive_json()
        assert msg["kind"] == "device.status" and msg["device"]["name"] == "Voron"


def test_unquoted_thumbnail_path_round_trip(client, moon):
    url = client.get(f"/api/v1/devices/{moon.ids[U1]}/history").json()["items"][0]["thumbnail_url"]
    assert client.get(url).status_code == 200
    assert unquote(moon.gets[-1]) == "/server/files/gcodes/.thumbs/6 piece one plate_PLA_7h8m-300x300.png"


# --- printer menu: camera freshness, camera-root listing cache, removing a printer ---------------------------------

def test_snapshot_at_is_probed_at_most_every_ten_seconds(client, moon, app):
    for _ in range(3):
        u1 = next(d for d in client.get("/api/v1/devices").json()["items"] if d["id"] == moon.ids[U1])
    assert u1["camera"]["snapshot_at"] == "2026-12-07T19:23:51.300Z"
    assert moon.probes == ["/server/files/camera/monitor.jpg"]          # cached: one probe for three summaries
    assert "/server/files/list" not in moon.gets                        # the status poll never lists files
    devices = app.state.devices
    devices._snap[moon.ids[U1]] = (*devices._snap[moon.ids[U1]][:1], 0.0, devices._snap[moon.ids[U1]][2])   # expire
    moon.printers[U1]["camera"] = [f for f in moon.printers[U1]["camera"] if f["path"] != "monitor.jpg"]
    u1 = next(d for d in client.get("/api/v1/devices").json()["items"] if d["id"] == moon.ids[U1])
    assert u1["camera"] == {"snapshot_url": None, "stream_url": None, "snapshot_at": None}   # 404: no frame


def test_camera_root_is_listed_once_per_window(client, moon, app):
    lists = lambda: sum(1 for p in moon.gets if p.startswith("/server/files/list"))  # noqa: E731
    for _ in range(3):
        client.get("/api/v1/devices")
        assert client.get(f"/api/v1/devices/{moon.ids[U1]}/history").status_code == 200
        client.get(f"/api/v1/devices/{moon.ids[U1]}")
    assert lists() == 1
    assert client.get(f"/api/v1/devices/{moon.ids[U1]}/history?refresh=1").status_code == 200
    assert lists() == 2
    # a job that ended after the cached listing (its timelapse is new) lists once more, then the cache holds again
    app.state.devices._camera[moon.ids[U1]] = (0.0, app.state.devices._camera[moon.ids[U1]][1])
    client.get(f"/api/v1/devices/{moon.ids[U1]}/history")
    client.get(f"/api/v1/devices/{moon.ids[U1]}/history")
    assert lists() == 3


def _spool(app, printer_id, toolhead):
    spool = app.state.inventory.create_spool({"brand": "Polymaker", "material": "PLA", "initial_g": 1000})
    return app.state.inventory.load(spool["id"], printer_id, toolhead)["id"]


def test_remove_printer(client, moon, app):
    pid = moon.ids[U1]
    journal = app.state.journal
    print_id = journal.db.execute("INSERT INTO print(printer_id, upload_name, state) VALUES (?, 'cube.gcode', 'complete')",
                                  (pid,)).lastrowid
    loaded = _spool(app, pid, 1)
    other = _spool(app, moon.ids[VORON], 0)
    assert pid in [d["id"] for d in client.get("/api/v1/devices").json()["items"]]
    with client.websocket_connect(f"/events?token={TOKEN}") as ws:
        assert ws.receive_json()["kind"] == "hello"
        r = client.delete(f"/api/v1/devices/{pid}")
        assert r.status_code == 200
        assert r.json() == {"ok": True, "id": pid, "name": "U1", "unloaded_spools": [loaded]}
        kinds = [ws.receive_json() for _ in range(2)]
        assert [(m["kind"], m["id"]) for m in kinds] == [("inventory.spool", loaded), ("device.status", pid)]
        assert kinds[1]["removed"] is True and kinds[1]["device"] is None
    assert pid not in [d["id"] for d in client.get("/api/v1/devices").json()["items"]]
    row = journal.db.one("SELECT * FROM printer WHERE id=?", (pid,))
    assert (row["name"], row["host"], row["online"]) == ("U1", None, 0)                 # the row stays, address cleared
    assert journal.db.one("SELECT printer_id FROM print WHERE id=?", (print_id,))["printer_id"] == pid   # history kept
    assert app.state.inventory.get_spool(loaded)["printer_id"] is None                  # unloaded
    assert app.state.inventory.get_spool(other)["printer_id"] == moon.ids[VORON]        # other printers untouched
    assert not journal.db.query("SELECT * FROM toolhead_state WHERE printer_id=?", (pid,))
    assert moon.posts == []                                                             # nothing sent to the printer
    assert client.get(f"/api/v1/devices/{pid}/history").status_code == 502             # no address any more
    assert client.delete("/api/v1/devices/9999").status_code == 404


def test_frame_requests_keep_the_u1_camera_running(client, moon, app, monkeypatch):
    import orca2d.device as device
    monkeypatch.setattr(device, "MONITOR_IDLE", 0.3)
    u1, voron = moon.ids[U1], moon.ids[VORON]
    for _ in range(3):   # three frames in a row: asked to start once, not three times
        assert client.get(f"/api/v1/devices/{u1}/camera/snapshot").status_code == 200
    deadline = time.time() + 2
    while not moon.rpcs and time.time() < deadline:
        time.sleep(0.02)
    assert moon.rpcs == [(U1, "camera.start_monitor", {"domain": "lan", "interval": 2, "expect_pw": False})]
    deadline = time.time() + 3   # nobody asks for a frame any more: the camera is told to stop
    while len(moon.rpcs) < 2 and time.time() < deadline:
        time.sleep(0.05)
    assert moon.rpcs[1] == (U1, "camera.stop_monitor", {"domain": "lan"})
    assert all(base == U1 for base, _, _ in moon.rpcs) and voron   # a generic printer is never sent camera commands


def test_open_device_page_starts_the_u1_camera_when_the_frame_is_gone(client, moon, app):
    """The U1 removes monitor.jpg on restart. With no frame the page shows no camera and never asks for one, so
    the device page itself (GET detail) has to start the camera; the list poll alone must not."""
    u1 = moon.ids[U1]
    moon.printers[U1]["camera"] = [f for f in moon.printers[U1]["camera"] if f["path"] != "monitor.jpg"]
    client.get("/api/v1/devices")
    time.sleep(0.1)
    assert moon.rpcs == []
    assert client.get(f"/api/v1/devices/{u1}").json()["camera"]["snapshot_url"] is None
    deadline = time.time() + 2
    while not moon.rpcs and time.time() < deadline:
        time.sleep(0.02)
    assert moon.rpcs == [(U1, "camera.start_monitor", {"domain": "lan", "interval": 2, "expect_pw": False})]
    client.get(f"/api/v1/devices/{moon.ids[VORON]}")
    time.sleep(0.1)
    assert len(moon.rpcs) == 1   # a generic printer is never sent camera commands
    # the printer writes the frame; the next probe finds it and the page gets its snapshot URL
    moon.printers[U1]["camera"].append({"path": "monitor.jpg", "modified": time.time(), "size": 1})
    app.state.devices._snap.clear()
    assert client.get(f"/api/v1/devices/{u1}").json()["camera"]["snapshot_url"]


def test_untagged_toolhead_gets_a_preset_and_the_spools_it_could_be(client, moon, app):
    """No tag: the card shows the generic preset for the material and offers the untagged shelf spools of that
    material, nearest colour first; a tracked spool reports its maker and whether it has a tag."""
    from orca2d.device import generic_preset
    assert generic_preset("pla") == {"nozzle_min": 190.0, "nozzle_max": 240.0, "bed_temp": 65.0}
    assert generic_preset("PETG", "HF")["nozzle_min"] == 220.0 and generic_preset("PETG", "Matte")["nozzle_min"] == 230.0
    assert generic_preset("Unobtainium") is None and generic_preset(None) is None
    u1 = moon.ids[U1]
    info = moon.printers[U1]["status"]["filament_detect"]["info"]
    info[0] = {**info[0], "VENDOR": "NONE", "MAIN_TYPE": "NONE", "CARD_UID": 0}
    inv = app.state.inventory
    far = inv.create_spool({"brand": "Elegoo", "material": "PLA", "color_hex": "FFFFFF", "color_name": "White"})
    near = inv.create_spool({"brand": None, "material": "PLA", "color_hex": "68724D", "remaining_g": 400})
    inv.create_spool({"material": "PETG", "color_hex": "68724D"})                       # another material: not offered
    t1 = client.get(f"/api/v1/devices/{u1}").json()["toolheads"][0]
    assert t1["filament"]["tag"] is None and t1["filament"]["preset"] == {"nozzle_min": 190.0, "nozzle_max": 240.0, "bed_temp": 65.0}
    assert t1["spool"] is None and [c["id"] for c in t1["spool_choices"]] == [near["id"], far["id"]]
    assert t1["spool_choices"][0] == {"id": near["id"], "brand": None, "sub_type": None, "color_name": None,
                                      "color_hex": "#68724D", "remaining_g": 400.0}
    inv.update_spool(near["id"], {"brand": "Elegoo"})
    inv.load(near["id"], u1, 0)
    t1 = client.get(f"/api/v1/devices/{u1}").json()["toolheads"][0]
    assert t1["spool"] == {"id": near["id"], "remaining_g": 400.0, "initial_g": 1000.0, "confirmed": True,
                           "brand": "Elegoo", "tagged": False}
    assert t1["spool_choices"] == []
    t2 = client.get(f"/api/v1/devices/{u1}").json()["toolheads"][1]
    assert t2["filament"]["preset"] is None and t2["spool_choices"] == []               # tagged: nothing to pick
