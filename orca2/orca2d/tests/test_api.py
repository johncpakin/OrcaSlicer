# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Orca v2 contributors
import shutil

import pytest
from starlette.routing import Mount, Route, WebSocketRoute
from starlette.testclient import TestClient

from conftest import TOKEN


# --- auth, CORS, meta ---------------------------------------------------------------------------

def test_auth_required(app):
    with TestClient(app) as anon:
        assert anon.get("/health").status_code == 401
        assert anon.get("/health", headers={"Authorization": "Bearer nope"}).status_code == 401
        assert anon.get("/health", headers={"X-Orca2-Token": TOKEN}).status_code == 200
        assert anon.get(f"/health?token={TOKEN}").status_code == 200
        # query tokens only for GET (img/ws); a POST must use a header
        assert anon.post(f"/events/slice?token={TOKEN}", json={}).status_code == 401
        assert anon.get("/openapi.json").status_code == 200
        assert anon.get("/app/").status_code == 200


def test_cors_preflight_from_null_origin(app):
    with TestClient(app) as anon:
        r = anon.options("/api/v1/journal", headers={
            "Origin": "null", "Access-Control-Request-Method": "GET",
            "Access-Control-Request-Headers": "authorization"})
        assert r.status_code == 200
        assert r.headers["access-control-allow-origin"] == "*"
        r = anon.get("/health", headers={"Origin": "null", "Authorization": f"Bearer {TOKEN}"})
        assert r.headers["access-control-allow-origin"] == "*"
        assert anon.get("/health", headers={"Origin": "null"}).headers["access-control-allow-origin"] == "*"


def test_health(client):
    body = client.get("/health").json()
    from orca2d.db import migrations
    assert body["ok"] and body["schema_version"] == len(migrations()) and body["web_ui"] is False


def test_openapi_covers_routes(app, client):
    spec = client.get("/openapi.json").json()
    assert spec["openapi"].startswith("3.1")
    documented = {(path, method.upper()) for path, ops in spec["paths"].items() for method in ops}
    served = set()
    for route in app.routes:
        if isinstance(route, Mount) or route.path.startswith("/app"):
            continue
        path = route.path.replace(":int", "")
        if isinstance(route, WebSocketRoute):
            served.add((path, "GET"))
        elif isinstance(route, Route):
            served |= {(path, m) for m in route.methods if m != "HEAD"}
    assert served == documented


def test_websocket_events(client, u1_gcode):
    with client.websocket_connect(f"/events?token={TOKEN}") as ws:
        assert ws.receive_json()["kind"] == "hello"
        ws.send_text("ping")
        assert ws.receive_json()["kind"] == "pong"
        sid = client.post("/events/slice", json={"gcode_path": str(u1_gcode)}).json()["slice_id"]
        msg = ws.receive_json()
        assert (msg["kind"], msg["id"], msg["event"]) == ("journal.slice", sid, "slice")


def test_websocket_rejects_bad_token(app):
    from starlette.websockets import WebSocketDisconnect
    with TestClient(app) as anon, pytest.raises(WebSocketDisconnect):
        with anon.websocket_connect("/events?token=bad") as ws:
            ws.receive_json()


# --- journal ------------------------------------------------------------------------------------

def test_slice_event_from_gcode(client, u1_gcode):
    r = client.post("/events/slice", json={"gcode_path": str(u1_gcode), "plate_index": 0,
                                           "project_path": "/tmp/p.3mf"})
    assert r.status_code == 200, r.text
    sid = r.json()["slice_id"]
    detail = client.get(f"/api/v1/journal/{sid}").json()
    assert detail["config_source"] == "gcode"
    assert detail["printer_settings_id"] == "Snapmaker U1 (0.4 nozzle)"
    assert detail["filament_settings_ids"] == ["Generic PLA @U1 0.4 nozzle"]
    assert detail["est_time_s"] == 610 and detail["filament_used_g"] == 3.0
    assert detail["resolved_config"]["layer_height"] == "0.2"
    assert detail["config_key_count"] == len(detail["resolved_config"])
    assert detail["events"][0]["kind"] == "slice"
    # the G-code is in the blob store and served back
    blob = client.get(f"/api/v1/blobs/{detail['gcode_blob_sha256']}")
    assert blob.status_code == 200 and blob.content == u1_gcode.read_bytes()
    listing = client.get("/api/v1/journal").json()
    assert listing["total"] == 1 and "resolved_config_json" not in listing["items"][0]
    assert "resolved_config" not in client.get(f"/api/v1/journal/{sid}?config=0").json()


def test_slice_event_full_config_fallback(client):
    cfg = {"layer_height": "0.2", "print_settings_id": "P", "printer_settings_id": "M",
           "filament_settings_id": '"F1";"F2"', "wall_loops": 3}
    sid = client.post("/events/slice", json={"full_config": cfg, "gcode_path": "/nonexistent.gcode"}).json()["slice_id"]
    d = client.get(f"/api/v1/journal/{sid}").json()
    assert d["config_source"] == "full_config"
    assert d["filament_settings_ids"] == ["F1", "F2"] and d["resolved_config"]["wall_loops"] == "3"
    assert d["events"][0]["error"].startswith("gcode_path not found")


def test_export_links_to_slice_then_upload_then_print(client, u1_gcode, tmp_path):
    sid = client.post("/events/slice", json={"full_config": {"layer_height": "0.2"}, "plate_index": 0}).json()["slice_id"]
    exported = tmp_path / "out" / "part.gcode"
    exported.parent.mkdir()
    shutil.copy(u1_gcode, exported)
    r = client.post("/events/export", json={"gcode_path": str(exported), "plate_index": 0}).json()
    assert r["slice_id"] == sid and r["linked"]
    d = client.get(f"/api/v1/journal/{sid}").json()
    assert d["trigger"] == "export" and d["config_source"] == "gcode" and d["est_time_s"] == 610

    printer = {"serial": "U1-SIM", "name": "U1 sim", "host": "127.0.0.1:7125", "agent": "moonraker"}
    up = client.post("/events/upload", json={"gcode_path": str(exported), "printer": printer, "phase": "finished",
                                             "ok": True}).json()
    assert up["slice_id"] == sid
    pid = up["print_id"]
    # repeated upload-finished for the same file is idempotent
    assert client.post("/events/upload", json={"gcode_path": str(exported), "printer": printer}).json()["print_id"] == pid

    st = client.post("/events/print_state", json={"state": "printing", "filename": "gcodes/part.gcode",
                                                  "printer": printer}).json()
    assert st["print_id"] == pid and st["state"] == "printing"
    st = client.post("/events/print_state", json={"state": "cancelled", "filename": "part.gcode",
                                                  "printer": printer}).json()
    assert st["print_id"] == pid and st["state"] == "cancelled"
    p = client.get(f"/api/v1/journal/{sid}").json()["prints"][0]
    assert p["state"] == "cancelled" and p["started_at"] and p["finished_at"] and p["printer_name"] == "U1 sim"

    r = client.patch(f"/api/v1/prints/{pid}", json={"outcome": "fail", "rating": 2, "notes": "stringing"})
    assert r.status_code == 200 and r.json()["outcome"] == "fail"
    assert client.patch(f"/api/v1/prints/{pid}", json={"rating": 9}).status_code == 400
    assert client.patch("/api/v1/prints/999", json={"notes": "x"}).status_code == 404

    unmapped = client.post("/events/print_state", json={"state": "warming_up", "printer": printer}).json()
    assert "unmapped" in unmapped["warning"]


def test_project_saved_and_device(client, tmp_path):
    sid = client.post("/events/slice", json={"full_config": {"a": "1"}}).json()["slice_id"]
    project = tmp_path / "proj.3mf"
    project.write_bytes(b"PK\x03\x04fake3mf")
    r = client.post("/events/project_saved", json={"project_path": str(project)}).json()
    assert r["slice_id"] == sid and r["project_blob_sha256"]
    assert client.post("/events/project_saved", json={}).status_code == 400
    r = client.post("/events/device", json={"printer": {"serial": "X1", "name": "X1C"}, "online": True}).json()
    assert r["printer_id"]


def test_bad_inputs(client, tmp_path):
    assert client.post("/events/slice", content=b"{nope", headers={"Content-Type": "application/json"}).status_code == 400
    assert client.post("/events/slice", json={"trigger": "weird"}).status_code == 400
    junk = tmp_path / "x.gcode"
    junk.write_text("G28\n")
    assert client.post("/events/export", json={"gcode_path": str(junk)}).status_code == 422
    assert client.get("/api/v1/journal/12345").status_code == 404
    assert client.get("/api/v1/journal/diff?a=1").status_code == 400
    assert client.get("/api/v1/blobs/notasha").status_code == 400


def test_repeated_slice_of_same_gcode_reuses_row(client, u1_gcode, x1c_gcode):
    first = client.post("/events/slice", json={"gcode_path": str(u1_gcode), "plate_index": 0}).json()
    again = client.post("/events/slice", json={"gcode_path": str(u1_gcode), "plate_index": 0}).json()
    assert again["slice_id"] == first["slice_id"] and again["duplicate"] is True
    # another plate, or different bytes on the same plate, is a new slice
    other_plate = client.post("/events/slice", json={"gcode_path": str(u1_gcode), "plate_index": 1}).json()
    assert other_plate["slice_id"] != first["slice_id"] and "duplicate" not in other_plate
    changed = client.post("/events/slice", json={"gcode_path": str(x1c_gcode), "plate_index": 0}).json()
    assert changed["slice_id"] not in (first["slice_id"], other_plate["slice_id"])
    # only the newest row of the plate counts: going back to the first G-code is a new row again
    back = client.post("/events/slice", json={"gcode_path": str(u1_gcode), "plate_index": 0}).json()
    assert back["slice_id"] not in (first["slice_id"], changed["slice_id"])
    rows = client.get("/api/v1/journal").json()
    items = rows["items"] if isinstance(rows, dict) else rows
    assert len(items) == 4


def test_config_diff_endpoint(client, u1_gcode, x1c_gcode):
    a = client.post("/events/slice", json={"gcode_path": str(u1_gcode)}).json()["slice_id"]
    b = client.post("/events/slice", json={"gcode_path": str(x1c_gcode)}).json()["slice_id"]
    d = client.get(f"/api/v1/journal/diff?a={a}&b={b}").json()
    assert d["a"] == a and d["b"] == b and d["counts"]["changed"] > 10
    same = client.get(f"/api/v1/journal/diff?a={a}&b={a}").json()
    assert same["counts"]["changed"] == 0


# --- library ------------------------------------------------------------------------------------

@pytest.fixture
def stl(tmp_path):
    p = tmp_path / "bracket.stl"
    p.write_bytes(b"solid bracket\nendsolid bracket\n")
    return p


def test_parts_crud(client, stl, tmp_path):
    r = client.post("/api/v1/parts", json={"path": str(stl), "tags": ["bracket", "PETG"], "description": "wall"})
    assert r.status_code == 201, r.text
    part = r.json()
    pid = part["id"]
    assert part["name"] == "bracket" and part["tags"] == ["bracket", "PETG"]
    v1 = part["versions"][0]
    assert v1["version_no"] == 1 and v1["kind"] == "imported" and v1["format"] == "stl"
    assert client.get(f"/api/v1/blobs/{v1['blob_sha256']}").content == stl.read_bytes()

    dup = client.post("/api/v1/parts", json={"path": str(stl)})
    assert dup.status_code == 200 and dup.json()["existing"] and dup.json()["id"] == pid

    v2_file = tmp_path / "bracket_v2.stl"
    v2_file.write_bytes(b"solid bracket2\nendsolid bracket2\n")
    v2 = client.post(f"/api/v1/parts/{pid}/versions", json={"path": str(v2_file), "notes": "thicker"}).json()
    assert v2["version_no"] == 2 and v2["parent_version_id"] == v1["id"] and v2["kind"] == "edited"

    assert client.put(f"/api/v1/parts/{pid}/tags", json={"tags": ["wall", "bracket"]}).json()["tags"] == ["bracket", "wall"]
    tags = {t["name"]: t["part_count"] for t in client.get("/api/v1/tags").json()["items"]}
    assert tags["wall"] == 1 and tags["PETG"] == 0

    col = client.post("/api/v1/collections", json={"name": "Shop"})
    assert col.status_code == 201
    cid = col.json()["id"]
    assert client.post(f"/api/v1/collections/{cid}/parts/{pid}").status_code == 200
    assert client.get(f"/api/v1/parts?collection_id={cid}").json()["total"] == 1
    assert client.get("/api/v1/collections").json()["items"][0]["part_count"] == 1

    assert client.get("/api/v1/parts?q=thicker").json()["total"] == 1   # version notes are searchable
    assert client.get("/api/v1/parts?tag=wall").json()["total"] == 1
    assert client.get("/api/v1/parts?q=nomatch").json()["total"] == 0

    upd = client.patch(f"/api/v1/parts/{pid}", json={"name": "Pipe bracket"}).json()
    assert upd["name"] == "Pipe bracket" and len(upd["versions"]) == 2 and upd["collections"][0]["name"] == "Shop"

    # starring a part persists and does not count as an edit (it keeps its place in "Recently updated")
    assert upd["favorite"] is False
    fav = client.patch(f"/api/v1/parts/{pid}", json={"favorite": True}).json()
    assert fav["favorite"] is True and fav["updated_at"] == upd["updated_at"]
    assert client.get("/api/v1/parts").json()["items"][0]["favorite"] is True
    assert client.patch(f"/api/v1/parts/{pid}", json={"favorite": False}).json()["favorite"] is False

    assert client.delete(f"/api/v1/parts/{pid}").json() == {"archived": True}
    assert client.get("/api/v1/parts").json()["total"] == 0
    assert client.get("/api/v1/parts?include_archived=1").json()["total"] == 1
    assert client.delete(f"/api/v1/collections/{cid}/parts/{pid}").status_code == 200
    assert client.delete(f"/api/v1/collections/{cid}/parts/{pid}").status_code == 404
    assert client.delete(f"/api/v1/parts/{pid}?hard=1").json() == {"deleted": True}
    assert client.get(f"/api/v1/parts/{pid}").status_code == 404


def test_parts_validation(client, tmp_path):
    assert client.post("/api/v1/parts", json={}).status_code == 400
    bad = tmp_path / "notes.txt"
    bad.write_text("x")
    assert client.post("/api/v1/parts", json={"path": str(bad)}).status_code == 400
    assert client.post("/api/v1/parts", json={"path": str(tmp_path / "missing.stl")}).status_code == 400
    assert client.get("/api/v1/parts/77").status_code == 404
    assert client.post("/api/v1/collections", json={"name": ""}).status_code == 400


def test_slice_links_part_versions(client, stl, u1_gcode):
    part = client.post("/api/v1/parts", json={"path": str(stl)}).json()
    vid = part["versions"][0]["id"]
    sid = client.post("/events/slice", json={"gcode_path": str(u1_gcode), "part_version_ids": [vid]}).json()["slice_id"]
    assert client.get(f"/api/v1/journal/{sid}").json()["parts"][0]["part_id"] == part["id"]
    assert client.get(f"/api/v1/parts/{part['id']}").json()["slices"][0]["id"] == sid


def test_static_app_serving(tmp_path):
    from orca2d.app import create_app
    web = tmp_path / "dist"
    (web / "assets").mkdir(parents=True)
    (web / "index.html").write_text("<!doctype html><div id=root></div>")
    (web / "assets" / "main.js").write_text("export const x = 1;")
    application = create_app(tmp_path / "data", TOKEN, web_dir=web)
    with TestClient(application) as anon:
        page = anon.get("/app/")
        assert "id=root" in page.text
        assert page.headers["content-security-policy"] == "frame-src 'self'; object-src 'none'"
        fallback = anon.get("/app/journal/12")
        assert "id=root" in fallback.text                               # SPA fallback
        assert "frame-src 'self'" in fallback.headers["content-security-policy"]
        js = anon.get("/app/assets/main.js")
        assert js.status_code == 200 and "javascript" in js.headers["content-type"]
        assert "content-security-policy" not in js.headers             # documents only
        assert anon.get("/app/assets/missing.js").status_code == 404
        assert anon.get("/app/%2e%2e/%2e%2e/data/db/orca2.sqlite").status_code == 404
    application.state.db.close()


def test_orca_event_shapes(client, u1_gcode):
    """Payloads exactly as orca2/plugin/orca2.py builds them from Orca's lifecycle contexts."""
    sid = client.post("/events/slice", json={"trigger": "slice", "gcode_path": str(u1_gcode), "plate_index": 0,
                                             "model_name": "OrcaToleranceTest"}).json()["slice_id"]
    # UploadStarted/Finished: only the file name of the sliced G-code
    started = client.post("/events/upload", json={"phase": "started", "upload_name": u1_gcode.name, "ok": True}).json()
    assert "print_id" not in started
    up = client.post("/events/upload", json={"phase": "finished", "upload_name": u1_gcode.name, "ok": True}).json()
    assert up["slice_id"] == sid
    failed = client.post("/events/upload", json={"phase": "finished", "upload_name": "x.gcode", "ok": False,
                                                 "error": "timeout"}).json()
    assert "upload failed" in failed["warning"]
    # PrintJobFinished (BBL send) then PrintStateChanged(name=dev_id, msg=status) without a file name
    job = client.post("/events/upload", json={"phase": "finished", "upload_name": "OrcaToleranceTest", "ok": True,
                                              "printer": {"serial": "01P00A"}, "remote_job_id": "42"}).json()
    for status, want in (("PREPARE", "printing"), ("RUNNING", "printing"), ("PAUSE", "printing"), ("FINISH", "complete")):
        r = client.post("/events/print_state", json={"state": status, "printer": {"serial": "01P00A"}}).json()
        assert (r["print_id"], r["state"]) == (job["print_id"], want)
    assert "unmapped" in client.post("/events/print_state", json={"state": "IDLE", "printer": {"serial": "01P00A"}}).json()["warning"]
    r = client.post("/events/device", json={"printer": {"serial": "01P00A"}, "online": False}).json()
    assert r["printer_id"]


def test_parts_upload(client, stl):
    r = client.post("/api/v1/parts/upload?filename=wall%20bracket.stl", content=stl.read_bytes())
    assert r.status_code == 201
    part = r.json()
    assert part["name"] == "wall bracket" and part["existing"] is False
    assert client.post("/api/v1/parts/upload?filename=copy.stl", content=stl.read_bytes()).json()["existing"] is True
    assert client.post("/api/v1/parts/upload?filename=notes.txt", content=b"x").status_code == 400


def test_import_folder(client, stl, tmp_path):
    import time
    root = tmp_path / "Models"
    (root / "Toys" / "Dragons").mkdir(parents=True)
    (root / ".hidden").mkdir()
    for i, target in enumerate([root / "top.stl", root / "Toys" / "car.stl", root / "Toys" / "Dragons" / "red.stl",
                                root / ".hidden" / "skip.stl"]):
        target.write_bytes(stl.read_bytes() + bytes([i]))
    (root / "Toys" / "same.stl").write_bytes((root / "top.stl").read_bytes())   # same bytes as top.stl
    (root / "readme.txt").write_text("x")
    job = client.post("/api/v1/import", json={"path": str(root)})
    assert job.status_code == 202
    for _ in range(100):
        status = client.get(f"/api/v1/import/{job.json()['id']}").json()
        if status["state"] != "running":
            break
        time.sleep(0.05)
    assert (status["state"], status["total"], status["added"], status["existing"], status["failed"]) == ("done", 4, 3, 1, 0)
    cols = {c["name"]: c for c in client.get("/api/v1/collections").json()["items"]}
    assert cols["Models"]["parent_id"] is None and cols["Toys"]["parent_id"] == cols["Models"]["id"]
    assert cols["Dragons"]["parent_id"] == cols["Toys"]["id"] and cols["Dragons"]["part_count"] == 1
    parts = {p["name"]: p for p in client.get("/api/v1/parts").json()["items"]}
    assert parts["red"]["collection_id"] == cols["Dragons"]["id"]
    assert client.post("/api/v1/import", json={"path": str(root / "nope")}).status_code == 400
    again = client.post("/api/v1/parts/upload?filename=x.stl&folder=Models/Toys", content=stl.read_bytes() + b"zz")
    assert again.status_code == 201 and len(client.get("/api/v1/collections").json()["items"]) == 3


def test_print_verdict_with_defects(client, u1_gcode):
    client.post("/events/slice", json={"gcode_path": str(u1_gcode)})
    pid = client.post("/events/upload", json={"gcode_path": str(u1_gcode), "printer": {"name": "U1", "serial": "S1"}}).json()["print_id"]
    r = client.patch(f"/api/v1/prints/{pid}", json={"outcome": "fail", "defects": ["warping", "stringing"], "notes": "corner lifted"})
    assert r.status_code == 200 and r.json()["defects"] == ["warping", "stringing"]
    listed = [p for s in client.get("/api/v1/journal").json()["items"] for p in s["prints"] if p["id"] == pid][0]
    assert listed["outcome"] == "fail" and listed["defects"] == ["warping", "stringing"] and listed["notes"] == "corner lifted"
    assert client.patch(f"/api/v1/prints/{pid}", json={"defects": "warping"}).status_code == 400
