"""Transport tests: HTTP routes Orca calls, WebSocket subscribe deltas, octoprint_compat, webcam, /sim."""
import asyncio
import json

from moonsim.engine import Engine
from moonsim.server import build_app

from conftest import make_gcode, next_notify, rpc, upload


async def test_server_info_and_objects(client):
    r = await client.get("/server/info")
    j = await r.json()
    assert j["result"]["klippy_state"] == "ready"
    assert "history" in j["result"]["components"]
    r = await client.get("/printer/objects/list")
    objs = (await r.json())["result"]["objects"]
    for o in ("print_stats", "virtual_sdcard", "heater_bed", "extruder", "fan", "toolhead", "display_status"):
        assert o in objs
    # the exact query MoonrakerPrinterAgent.cpp:1208 issues
    r = await client.get("/printer/objects/query?print_stats&virtual_sdcard&extruder&heater_bed&fan")
    st = (await r.json())["result"]["status"]
    assert set(st) == {"print_stats", "virtual_sdcard", "extruder", "heater_bed", "fan"}
    assert st["print_stats"]["state"] == "standby"
    # field filter form
    r = await client.get("/printer/objects/query?print_stats=state,filename")
    assert (await r.json())["result"]["status"]["print_stats"] == {"state": "standby", "filename": ""}
    r = await client.get("/printer/info")
    assert (await r.json())["result"]["hostname"] == "test-sim"
    r = await client.get("/machine/system_info")
    assert "system_info" in (await r.json())["result"]


async def test_upload_metadata_start_via_sdcard_print_file(client, engine, gcode):
    j = await upload(client, gcode, "bench.gcode")
    assert j["item"]["path"] == "bench.gcode" and j["print_started"] is False
    r = await client.get("/server/files/list?root=gcodes")
    assert [f["path"] for f in (await r.json())["result"]] == ["bench.gcode"]
    r = await client.get("/server/files/metadata?filename=bench.gcode")
    md = (await r.json())["result"]
    assert md["layer_count"] == 10 and md["estimated_time"] == 600 and md["slicer"] == "OrcaSlicer"
    r = await client.get("/server/files/roots")
    assert any(x["name"] == "gcodes" for x in (await r.json())["result"])
    # what MoonrakerPrinterAgent::start_local_print sends after upload (MoonrakerPrinterAgent.cpp:415)
    r = await client.post("/printer/gcode/script", json={"script": "SDCARD_PRINT_FILE FILENAME=bench.gcode"})
    assert r.status == 200 and (await r.json())["result"] == "ok"
    assert engine.ps["state"] == "printing" and engine.ps["filename"] == "bench.gcode"
    # pause/resume/cancel via gcode as Orca does (:2206-2222)
    await client.post("/printer/gcode/script?script=PAUSE")
    assert engine.ps["state"] == "paused"
    await client.post("/printer/gcode/script", data={"script": "RESUME"})
    assert engine.ps["state"] == "printing"
    await client.post("/printer/gcode/script", json={"script": "CANCEL_PRINT"})
    assert engine.ps["state"] == "cancelled"
    r = await client.get("/server/history/list")
    jobs = (await r.json())["result"]["jobs"]
    assert jobs[0]["status"] == "cancelled" and jobs[0]["filename"] == "bench.gcode"
    r = await client.delete("/server/files/gcodes/bench.gcode")
    assert r.status == 200
    r = await client.get("/server/files/metadata?filename=bench.gcode")
    assert r.status == 404


async def test_upload_print_true_and_printhost_print_start(client, engine, gcode):
    # PrintHost `Moonraker` path: POST /server/files/upload print=true
    j = await upload(client, gcode, "a.gcode", start=True)
    assert j["print_started"] is True and engine.ps["state"] == "printing"
    engine.cancel_print()
    # PrintHost also calls POST /printer/print/start {"filename": ...}
    r = await client.post("/printer/print/start", json={"filename": "a.gcode"})
    assert r.status == 200 and engine.ps["state"] == "printing"
    r = await client.post("/printer/print/pause"); assert engine.ps["state"] == "paused"
    r = await client.post("/printer/print/resume"); assert engine.ps["state"] == "printing"
    r = await client.post("/printer/print/cancel"); assert engine.ps["state"] == "cancelled"
    r = await client.post("/printer/print/start", json={"filename": "missing.gcode"})
    assert r.status == 400


async def test_api_key_enforced(aiohttp_client_factory):
    app = build_app(Engine("voron"), "k", 0, api_key="secret")
    c = await aiohttp_client_factory(app)
    assert (await c.get("/server/info")).status == 401
    assert (await c.get("/server/info", headers={"X-Api-Key": "secret"})).status == 200
    assert (await c.get("/sim/state")).status == 200           # admin is open
    assert (await c.get("/websocket")).status == 401
    ws = await c.ws_connect("/websocket", headers={"X-Api-Key": "secret"})
    assert "connection_id" in await rpc(ws, "server.connection.identify", {"client_name": "t", "version": "1", "type": "agent", "url": ""})
    await ws.close()


async def test_websocket_subscribe_and_deltas(client, engine, gcode):
    engine.time_scale = 30.0
    ws = await client.ws_connect("/websocket")
    ident = await rpc(ws, "server.connection.identify", {"client_name": "OrcaSlicer", "version": "x", "type": "agent", "url": "u"})
    assert ident["connection_id"] >= 1_000_000
    sub = await rpc(ws, "printer.objects.subscribe", {"objects": {"print_stats": None, "virtual_sdcard": None,
                                                                   "heater_bed": None, "extruder": None, "fan": None,
                                                                   "toolhead": None, "display_status": None}})
    assert sub["status"]["print_stats"]["state"] == "standby" and "eventtime" in sub
    await upload(client, gcode, "d.gcode")
    # upload emits notify_filelist_changed to all identified clients
    p = await next_notify(ws, "notify_filelist_changed")
    assert p[0]["item"]["path"] == "d.gcode"
    # send without the rpc() helper so no notification is swallowed before the reply
    await ws.send_str(json.dumps({"jsonrpc": "2.0", "method": "printer.gcode.script",
                                  "params": {"script": "SDCARD_PRINT_FILE FILENAME=d.gcode"}, "id": 99}))
    seen = {}
    for _ in range(8):
        m = json.loads((await asyncio.wait_for(ws.receive(), 5)).data)
        if m.get("id") == 99:
            assert m["result"] == "ok"
        elif m.get("method") == "notify_history_changed":
            seen["hist"] = m["params"][0]
        elif m.get("method") == "notify_status_update" and m["params"][0].get("print_stats", {}).get("state") == "printing":
            seen["delta"] = m["params"]
        if "hist" in seen and "delta" in seen:
            break
    assert seen["hist"]["action"] == "added"
    # the first delta carries the state change; later deltas carry only changed fields
    assert isinstance(seen["delta"][1], float)
    saw_partial = False
    for _ in range(12):
        d = await next_notify(ws, "notify_status_update", timeout=5)
        if "print_stats" in d[0] and "state" not in d[0]["print_stats"]:
            saw_partial = True  # a delta, not a full snapshot
        if any(k not in ("print_stats", "virtual_sdcard", "heater_bed", "extruder", "fan", "toolhead", "display_status") for k in d[0]):
            assert False, f"unsubscribed object leaked: {d[0].keys()}"
    assert saw_partial
    # fault injection over HTTP shows up as a delta + history event
    r = await client.post("/sim/fault", json={"action": "error", "message": "boom"})
    assert r.status == 200
    got = {}
    for _ in range(6):
        m = json.loads((await asyncio.wait_for(ws.receive(), 5)).data)
        got.setdefault(m.get("method"), []).append(m)
        if "notify_history_changed" in got and any(x["params"][0]["print_stats"].get("state") == "error"
                                                  for x in got.get("notify_status_update", []) if "print_stats" in x["params"][0]):
            break
    assert any(x["params"][0]["action"] == "finished" and x["params"][0]["job"]["status"] == "error" for x in got["notify_history_changed"])
    assert any(x["params"][0].get("print_stats", {}).get("state") == "error" for x in got["notify_status_update"])
    assert any(x["params"][0].get("print_stats", {}).get("message") == "boom" for x in got["notify_status_update"])
    await ws.close()


async def test_klippy_shutdown_and_disconnect_notifications(client, engine):
    ws = await client.ws_connect("/websocket")
    await rpc(ws, "printer.objects.subscribe", {"objects": {"print_stats": None, "webhooks": None}})
    await client.post("/sim/fault", json={"action": "klippy_shutdown"})
    msgs = []
    for _ in range(4):
        msgs.append(json.loads((await asyncio.wait_for(ws.receive(), 5)).data).get("method"))
        if "notify_klippy_shutdown" in msgs:
            break
    assert "notify_klippy_shutdown" in msgs
    r = await client.get("/server/info")
    assert (await r.json())["result"]["klippy_state"] == "shutdown"
    await client.post("/sim/fault", json={"action": "restart"})
    got = []
    for _ in range(4):
        got.append(json.loads((await asyncio.wait_for(ws.receive(), 5)).data).get("method"))
        if "notify_klippy_ready" in got:
            break
    assert "notify_klippy_ready" in got
    # forced disconnect closes the socket
    await client.post("/sim/fault", json={"action": "disconnect"})
    m = await asyncio.wait_for(ws.receive(), 5)
    assert m.type.name in ("CLOSE", "CLOSING", "CLOSED")


async def test_jsonrpc_over_http_and_errors(client):
    r = await client.post("/jsonrpc", json={"jsonrpc": "2.0", "method": "server.info", "id": 7})
    j = await r.json()
    assert j["id"] == 7 and j["result"]["moonraker_version"].startswith("v")
    r = await client.post("/jsonrpc", json={"jsonrpc": "2.0", "method": "nope.nope", "id": 8})
    assert (await r.json())["error"]["code"] == -32601
    r = await client.get("/server/history/job?uid=ZZZ")
    assert r.status == 404


async def test_webcams_and_snapshot(client):
    r = await client.get("/server/webcams/list")
    cam = (await r.json())["result"]["webcams"][0]
    assert cam["snapshot_url"].endswith("/webcam/?action=snapshot")
    assert cam["stream_url"].endswith("/webcam/?action=stream")
    r = await client.get("/webcam/?action=snapshot")
    assert r.status == 200 and r.content_type in ("image/png", "image/jpeg")
    body = await r.read()
    assert body[:4] in (b"\x89PNG", b"\xff\xd8\xff\xe0", b"\xff\xd8\xff\xdb")
    # stream yields at least one multipart frame
    r = await client.get("/webcam/?action=stream")
    assert r.content_type == "multipart/x-mixed-replace"
    chunk = await r.content.read(64)
    assert chunk.startswith(b"--moonsimframe")
    r.close()


async def test_octoprint_compat(client, engine, gcode):
    from aiohttp import FormData
    r = await client.get("/api/version")
    j = await r.json()
    assert j["text"].startswith("OctoPrint") and "api" in j   # OctoPrint::validate_version_text
    fd = FormData()
    fd.add_field("print", "true"); fd.add_field("path", "")
    fd.add_field("file", gcode, filename="oc.gcode", content_type="application/octet-stream")
    r = await client.post("/api/files/local", data=fd)
    assert r.status == 201 and (await r.json())["done"] is True
    assert engine.ps["state"] == "printing"
    r = await client.get("/api/job")
    j = await r.json()
    assert j["state"] == "Printing" and j["job"]["file"]["name"] == "oc.gcode"
    r = await client.get("/api/printer")
    j = await r.json()
    assert j["state"]["flags"]["printing"] is True and "tool0" in j["temperature"]


async def test_u1_query_matches_snapmaker_agent(u1_client):
    # SnapmakerPrinterAgent.cpp:114
    r = await u1_client.get("/printer/objects/query?print_task_config&filament_detect")
    st = (await r.json())["result"]["status"]
    ptc = st["print_task_config"]
    assert ptc["filament_exist"] == [True, True, True, False]
    assert ptc["filament_type"][0] == "PLA" and ptc["filament_vendor"][0] == "Snapmaker"
    assert st["filament_detect"]["info"][0]["FIRST_LAYER_TEMP"] == 215
    r = await u1_client.post("/sim/u1/slot", json={"slot": 3, "exist": True, "type": "TPU", "color_rgba": "00FF00FF", "vendor": "Generic"})
    assert r.status == 200
    r = await u1_client.get("/printer/objects/query?print_task_config")
    assert (await r.json())["result"]["status"]["print_task_config"]["filament_type"][3] == "TPU"
    r = await u1_client.get("/printer/objects/list")
    objs = (await r.json())["result"]["objects"]
    assert {"extruder", "extruder1", "extruder2", "extruder3"} <= set(objs)


async def test_sim_state_and_reject_uploads(client, gcode):
    r = await client.post("/sim/fault", json={"set": {"reject_uploads": True}})
    assert r.status == 200
    from aiohttp import FormData
    fd = FormData(); fd.add_field("file", gcode, filename="x.gcode")
    r = await client.post("/server/files/upload", data=fd)
    assert r.status == 500
    await client.post("/sim/fault", json={"set": {"reject_uploads": False}})
    r = await client.get("/sim/state")
    j = await r.json()
    assert j["profile"] == "voron" and j["faults"]["reject_uploads"] is False


async def test_u1_camera_root_and_temperature_store(u1_client):
    roots = (await (await u1_client.get("/server/files/roots")).json())["result"]
    assert "camera" in [r["name"] for r in roots]
    files = (await (await u1_client.get("/server/files/list?root=camera")).json())["result"]
    assert [f["path"] for f in files] == ["monitor.jpg"]
    r = await u1_client.get("/server/files/camera/monitor.jpg")
    assert r.status == 200 and r.content_type in ("image/png", "image/jpeg")
    assert (await (await u1_client.get("/server/webcams/list")).json())["result"]["webcams"] == []
    info = (await (await u1_client.get("/machine/system_info")).json())["result"]["system_info"]
    assert info["product_info"]["machine_type"] == "Snapmaker U1"
    assert isinstance((await (await u1_client.get("/server/temperature_store")).json())["result"], dict)
    r = await u1_client.post("/printer/gcode/script", json={"script": "G1 X10"})
    assert r.status == 400 and "Must home" in (await r.json())["error"]["message"]


async def test_u1_octoprint_printer_lists_only_heaters(u1_client):
    t = (await (await u1_client.get("/api/printer")).json())["temperature"]
    assert sorted(t) == ["bed", "tool0", "tool1", "tool2", "tool3"]
