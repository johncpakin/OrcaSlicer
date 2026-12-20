"""Engine-level tests: state machine, heaters, layer tracking, cancel-vs-error, history."""
import pytest

from moonsim.engine import Engine, Faults
from moonsim.gcode import parse_gcode, parse_duration

from conftest import make_gcode


def _load(engine: Engine, gcode: bytes, name="t.gcode"):
    engine.add_file(name, gcode, parse_gcode(gcode))
    return name


def _run_until(engine: Engine, pred, dt=1.0, max_steps=100000):
    for _ in range(max_steps):
        engine.tick(dt)
        if pred():
            return True
    return False


def test_parse_orca_header(gcode):
    info = parse_gcode(gcode)
    assert info.layer_count == 10
    assert info.estimated_time == 600
    assert info.filament_weight_total == 3.0
    assert info.filament_total == 1000.12
    assert info.first_layer_extr_temp == 215
    assert info.first_layer_bed_temp == 60
    assert info.slicer == "OrcaSlicer"
    assert info.layer_height == 0.2
    assert info.filament_type == "PLA"
    assert len(info.layer_byte_offsets) == 10


def test_parse_duration():
    assert parse_duration("10m 10s") == 610
    assert parse_duration("1h 2m 3s") == 3723
    assert parse_duration("2d 1h") == 2 * 86400 + 3600
    assert parse_duration("45s") == 45


def test_print_runs_to_completion(engine, gcode):
    name = _load(engine, gcode)
    engine.start_print(name)
    ps = engine.ps
    assert ps["state"] == "printing"
    assert ps["filename"] == name
    assert ps["info"]["total_layer"] == 10
    assert engine.vsd["is_active"] is True
    # heating phase: print_duration stays 0 while total_duration advances
    engine.tick(5.0)
    assert ps["print_duration"] == 0.0 and ps["total_duration"] == 5.0
    assert _run_until(engine, lambda: ps["state"] == "complete")
    assert engine.vsd["progress"] == 1.0
    assert ps["info"]["current_layer"] == 10
    assert ps["print_duration"] >= 600
    assert ps["total_duration"] > ps["print_duration"]
    assert engine.status["extruder"]["target"] == 0.0
    job = engine.history[-1]
    assert job.status == "completed" and job.end_time is not None
    assert job.filament_used > 0


def test_layers_advance_monotonically(engine, gcode):
    name = _load(engine, gcode)
    engine.start_print(name)
    seen = []
    while engine.ps["state"] == "printing":
        engine.tick(7.0)
        seen.append(engine.ps["info"]["current_layer"])
    assert seen == sorted(seen)
    assert max(seen) == 10


def test_heaters_track_targets(engine):
    engine.status["extruder"]["target"] = 200.0
    engine.status["heater_bed"]["target"] = 60.0
    _run_until(engine, lambda: engine.status["extruder"]["temperature"] >= 200.0 and engine.status["heater_bed"]["temperature"] >= 60.0, dt=1.0, max_steps=500)
    assert engine.status["extruder"]["temperature"] == 200.0
    assert engine.status["extruder"]["can_extrude"] is True
    engine.status["extruder"]["target"] = 0.0
    engine.tick(10.0)
    assert engine.status["extruder"]["temperature"] < 200.0


def test_pause_resume(engine, gcode):
    name = _load(engine, gcode)
    engine.start_print(name)
    _run_until(engine, lambda: engine.ps["print_duration"] > 10)
    engine.run_gcode("PAUSE")
    assert engine.ps["state"] == "paused"
    pd = engine.ps["print_duration"]
    engine.tick(30.0)
    assert engine.ps["print_duration"] == pd           # frozen while paused
    assert engine.ps["total_duration"] > pd            # wall clock keeps going
    engine.run_gcode("RESUME")
    assert engine.ps["state"] == "printing"
    assert _run_until(engine, lambda: engine.ps["state"] == "complete")


def test_cancel_vs_error_are_distinct(gcode):
    e1 = Engine("voron")
    n = _load(e1, gcode)
    e1.start_print(n)
    _run_until(e1, lambda: e1.ps["print_duration"] > 60)
    e1.run_gcode("CANCEL_PRINT")
    assert e1.ps["state"] == "cancelled"
    assert e1.history[-1].status == "cancelled"
    assert e1.vsd["is_active"] is False

    e2 = Engine("voron", faults=Faults(error_at_layer=4))
    n = _load(e2, gcode)
    e2.start_print(n)
    assert _run_until(e2, lambda: e2.ps["state"] not in ("printing",))
    assert e2.ps["state"] == "error"
    assert e2.ps["info"]["current_layer"] == 4
    assert "Simulated fault" in e2.ps["message"]
    assert e2.history[-1].status == "error"
    assert e2.history[-1].end_time is not None


def test_klippy_shutdown_mid_print(gcode):
    e = Engine("voron", faults=Faults(klippy_shutdown_at_layer=3))
    n = _load(e, gcode)
    e.start_print(n)
    assert _run_until(e, lambda: e.klippy_state == "shutdown")
    assert e.status["webhooks"]["state"] == "shutdown"
    assert e.ps["state"] == "error"
    assert e.history[-1].status == "klippy_shutdown"
    methods = [m for m, _ in e.drain_events()]
    assert "notify_klippy_shutdown" in methods
    assert "notify_history_changed" in methods
    # cannot print while shut down, restart recovers
    try:
        e.start_print(n)
        assert False, "expected RuntimeError"
    except RuntimeError:
        pass
    e.firmware_restart()
    assert e.klippy_state == "ready" and e.ps["state"] == "standby"
    e.start_print(n)
    assert e.ps["state"] == "printing"


def test_history_events_and_list(engine, gcode):
    name = _load(engine, gcode)
    engine.drain_events()
    engine.start_print(name)
    ev = engine.drain_events()
    assert ev[0][0] == "notify_history_changed" and ev[0][1]["action"] == "added"
    assert ev[0][1]["job"]["status"] == "in_progress"
    _run_until(engine, lambda: engine.ps["state"] == "complete")
    ev = [p for m, p in engine.drain_events() if m == "notify_history_changed"]
    assert ev[-1]["action"] == "finished" and ev[-1]["job"]["status"] == "completed"
    lst = engine.history_list()
    assert lst["count"] == 1 and lst["jobs"][0]["filename"] == name
    assert lst["jobs"][0]["metadata"]["layer_count"] == 10
    totals = engine.history_totals()["job_totals"]
    assert totals["total_jobs"] == 1 and totals["total_print_time"] >= 600
    assert engine.history_get(lst["jobs"][0]["job_id"])["status"] == "completed"
    # since-filter
    assert engine.history_list(since=lst["jobs"][0]["start_time"] + 1)["count"] == 0


def test_gcode_temperature_commands(engine):
    engine.run_gcode("M104 S210\nM140 S55\nM106 S128\nG28")
    assert engine.status["extruder"]["target"] == 210
    assert engine.status["heater_bed"]["target"] == 55
    assert abs(engine.status["fan"]["speed"] - 0.502) < 0.01
    assert engine.status["toolhead"]["homed_axes"] == "xyz"
    engine.run_gcode("SET_HEATER_TEMPERATURE HEATER=heater_bed TARGET=70")
    assert engine.status["heater_bed"]["target"] == 70


def test_u1_filament_objects(u1_engine):
    st = u1_engine.status
    for name in ("extruder", "extruder1", "extruder2", "extruder3", "print_task_config", "filament_detect"):
        assert name in st
    ptc = st["print_task_config"]
    for key in ("filament_exist", "filament_type", "filament_sub_type", "filament_color_rgba", "filament_vendor"):
        assert len(ptc[key]) == 4
    assert ptc["filament_exist"] == [True, True, True, False]
    assert ptc["filament_sub_type"][1] == "SILK"
    assert len(ptc["filament_color_rgba"][0]) == 8
    info = st["filament_detect"]["info"]
    assert info[0]["VENDOR"] == "Snapmaker" and info[0]["BED_TEMP"] == 60 and info[0]["FIRST_LAYER_TEMP"] == 215
    assert info[3]["VENDOR"] == "NONE"
    u1_engine.set_u1_slot(3, True, "ABS", "", "222222FF", "Snapmaker")
    assert ptc["filament_exist"][3] is True and ptc["filament_type"][3] == "ABS"
    assert info[3]["FIRST_LAYER_TEMP"] == 240
    # per-tool heater addressing
    u1_engine.run_gcode("M104 T2 S230")
    assert st["extruder2"]["target"] == 230 and st["extruder"]["target"] == 0


def test_u1_device_objects(u1_engine):
    st = u1_engine.status
    for name in ("bed_mesh", "defect_detection", "purifier", "exception_manager", "timelapse", "led cavity_led",
                 "temperature_sensor cavity", "fan_generic cavity_fan", "filament_motion_sensor e3_filament",
                 "filament_feed left", "filament_feed right", "auto_screws_tilt_adjust"):
        assert name in st
    assert len(st["bed_mesh"]["probed_matrix"]) == 11 and all(len(r) == 11 for r in st["bed_mesh"]["probed_matrix"])
    assert st["filament_detect"]["info"][1]["MAIN_TYPE"] == "PLA" and st["filament_detect"]["info"][3] == {"VENDOR": "NONE"}
    assert st["configfile"]["settings"]["input_shaper"]["shaper_freq_x"] == 54.0
    assert "gcode_macro AUTO_BED_MESH_CALIBRATE" in u1_engine.objects_list()


def test_control_gcode(u1_engine):
    e, th = u1_engine, u1_engine.status["toolhead"]
    with pytest.raises(RuntimeError, match="Must home"):
        e.run_gcode("G91\nG1 X10 F6000\nG90")
    with pytest.raises(RuntimeError, match="Must home X and Y"):
        e.run_gcode("T2")
    e.run_gcode("G28 X Y")
    assert th["homed_axes"] == "xy"
    e.run_gcode("G28 Z")
    assert th["homed_axes"] == "xyz"
    e.run_gcode("G90\nG1 X100 Y100 Z10\nG91\nG1 X10 F6000\nG90")
    assert th["position"][:3] == [110.0, 100.0, 10.0] and e.status["gcode_move"]["absolute_coordinates"] is True
    with pytest.raises(RuntimeError, match="out of range"):
        e.run_gcode("G1 Z-20")
    e.run_gcode("T2")
    assert th["extruder"] == "extruder2" and e.status["extruder2"]["state"] == "ACTIVE" and e.status["extruder"]["state"] == "PARKED"
    with pytest.raises(RuntimeError, match="Extrude below minimum temp"):
        e.run_gcode("M83\nG1 E5 F300")
    e.status["extruder2"]["temperature"] = 220.0
    e.run_gcode("M83\nG1 E5 F300")
    e.run_gcode("SET_FAN_SPEED FAN=cavity_fan SPEED=0.5\nSET_LED LED=cavity_led WHITE=1")
    assert e.status["fan_generic cavity_fan"]["speed"] == 0.5 and e.status["led cavity_led"]["color_data"] == [[0, 0, 0, 1]]
    before = [list(r) for r in e.status["bed_mesh"]["probed_matrix"]]
    e.run_gcode("AUTO_BED_MESH_CALIBRATE")
    assert e.status["bed_mesh"]["probed_matrix"] != before and len(e.status["bed_mesh"]["probed_matrix"]) == 11


def test_temperature_store(u1_engine):
    u1_engine.run_gcode("M140 S60")
    u1_engine.tick(5.0)
    store = u1_engine.temperature_store()
    assert set(store) == {"heater_bed", "temperature_sensor cavity", "extruder", "extruder1", "extruder2", "extruder3"}
    assert len(store["heater_bed"]["temperatures"]) == 5 and store["heater_bed"]["targets"][-1] == 60.0
    assert "targets" not in store["temperature_sensor cavity"]
    u1_engine.tick(2000.0)
    assert len(u1_engine.temperature_store()["extruder"]["temperatures"]) == 1200
