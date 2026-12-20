# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Orca v2 contributors
"""Moonraker history backfill against a fake Moonraker on localhost (no network)."""

import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlparse

import pytest

from conftest import FIXTURES
from orca2d import moonraker

PNG_SMALL, PNG_BIG = b"\x89PNG small", b"\x89PNG big 300x300"
T0 = 1795500000.0


def _meta(stem, **extra):
    return {"estimated_time": 6120, "filament_type": "PLA", "filament_total": 1000.0, "filament_weight_total": 3.0,
            "modified": T0 - 60, "uuid": stem, "slicer": "SnapmakerOrca", "thumbnails": [
                {"width": 48, "height": 48, "size": 10, "relative_path": f".thumbs/{stem}-48x48.png"},
                {"width": 300, "height": 300, "size": 17, "relative_path": f".thumbs/{stem}-300x300.png"}], **extra}


def _job(job_id, filename, status, exists=True, start=0, used=1000.0, meta=True):
    stem = filename.rsplit("/", 1)[-1][:-6]
    return {"job_id": job_id, "filename": filename, "status": status, "exists": exists,
            "start_time": T0 + start, "end_time": None if status == "in_progress" else T0 + start + 3600,
            "print_duration": 3500.0, "total_duration": 3600.0, "filament_used": used,
            "metadata": _meta(stem) if meta else {}}


class FakeMoonraker:
    """History + files served like Moonraker; ``requests`` records every path asked for."""

    def __init__(self, jobs, files):
        self.jobs, self.files, self.requests = jobs, files, []
        fake = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                url = urlparse(self.path)
                fake.requests.append((url.path, self.headers.get("X-Api-Key")))
                if url.path == "/server/history/list":
                    q = {k: v[0] for k, v in parse_qs(url.query).items()}
                    ordered = sorted(fake.jobs, key=lambda j: j["start_time"], reverse=q.get("order") != "asc")
                    start, limit = int(q.get("start", 0)), int(q.get("limit", 50))
                    body = json.dumps({"result": {"count": len(ordered), "jobs": ordered[start:start + limit]}}).encode()
                    return self._send(200, body)
                prefix = "/server/files/gcodes/"
                name = unquote(url.path[len(prefix):]) if url.path.startswith(prefix) else None
                if name in fake.files:
                    return self._send(200, fake.files[name])
                return self._send(404, b'{"error": "not found"}')

            def _send(self, code, body):
                self.send_response(code)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.base_url = f"http://127.0.0.1:{self.server.server_address[1]}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def downloads(self, name):
        return sum(1 for path, _ in self.requests if unquote(path) == "/server/files/gcodes/" + name)


@pytest.fixture
def fake(monkeypatch):
    monkeypatch.setattr(moonraker, "PAGE", 2)   # five jobs -> three pages
    gcode = (FIXTURES / "u1_bottom.gcode").read_bytes()
    jobs = [
        _job("000001", "Bracket_PLA_1h42m.gcode", "completed", start=0),
        _job("000002", "Bracket_PLA_1h42m.gcode", "cancelled", start=10000, used=250.0),
        _job("000003", "sub/Clip_PETG_12m30s.gcode", "error", start=20000),
        _job("000004", "Gone_PLA_2h.gcode", "completed", exists=False, start=30000),
        _job("000005", "Live.gcode", "in_progress", start=40000, meta=False),
    ]
    files = {"Bracket_PLA_1h42m.gcode": gcode, ".thumbs/Bracket_PLA_1h42m-300x300.png": PNG_BIG,
             ".thumbs/Bracket_PLA_1h42m-48x48.png": PNG_SMALL,
             "sub/Clip_PETG_12m30s.gcode": b"G28\nG1 X10\n",   # not an Orca G-code: recorded from history alone
             "sub/.thumbs/Clip_PETG_12m30s-300x300.png": PNG_BIG, "Live.gcode": gcode}
    server = FakeMoonraker(jobs, files)
    yield server
    server.server.shutdown()


def test_helpers():
    assert moonraker.title_for("sub/6 piece one plate_PLA_1h42m.gcode") == "6 piece one plate"
    assert moonraker.title_for("Funky Fyyran-Trug_PLA_4m56s.gcode") == "Funky Fyyran-Trug"
    assert moonraker.title_for("plain_name.gcode") == "plain_name"
    assert moonraker.normalize_base_url("192.168.0.5:7125/") == "http://192.168.0.5:7125"
    with pytest.raises(ValueError):
        moonraker.normalize_base_url("ftp://x")
    assert moonraker.map_state({"status": "klippy_shutdown", "end_time": 1}) == "interrupted"
    assert moonraker.map_state({"status": "something_new", "end_time": None}) == "printing"


def test_backfill_records_history(app, fake):
    journal = app.state.journal
    progress = moonraker.backfill(journal, moonraker.Moonraker(fake.base_url, api_key="k"), name="U1")
    assert {k: progress[k] for k in ("total", "done", "added", "existing", "updated", "failed")} == \
        {"total": 5, "done": 5, "added": 5, "existing": 0, "updated": 0, "failed": 0}
    assert sum(1 for path, _ in fake.requests if path == "/server/history/list") == 3   # paged
    assert all(key == "k" for _, key in fake.requests)
    assert fake.downloads("Bracket_PLA_1h42m.gcode") == 1          # printed twice, fetched once
    assert [e["job_id"] for e in progress["errors"]] == ["000003"]  # unparseable G-code: a warning only
    assert "warning" in progress["errors"][0]

    prints = {p["remote_job_id"]: p for p in journal.db.query("SELECT * FROM print ORDER BY id")}
    assert [prints[j]["state"] for j in sorted(prints)] == ["complete", "cancelled", "error", "complete", "printing"]
    first, cancelled = prints["000001"], prints["000002"]
    assert first["slice_id"] == cancelled["slice_id"]
    sl = journal.get(first["slice_id"])
    assert sl["config_source"] == "gcode" and sl["config_key_count"] > 100 and sl["trigger"] == "upload"
    assert sl["created_at"] == moonraker.iso(T0 - 60)
    assert first["title"] == "Bracket" and first["remote_filename"] == "Bracket_PLA_1h42m.gcode"
    assert first["started_at"] == moonraker.iso(T0) and first["finished_at"] == moonraker.iso(T0 + 3600)
    assert first["print_duration_s"] == 3500.0 and first["filament_used_mm"] == 1000.0
    assert first["filament_used_g"] == 3.0 and cancelled["filament_used_g"] == 0.75
    assert journal.blobs.path_for(first["thumbnail_blob_sha256"]).read_bytes() == PNG_BIG   # largest one

    for job_id in ("000003", "000004"):   # bad / gone G-code: a stub slice from the metadata
        stub = journal.get(prints[job_id]["slice_id"])
        assert stub["config_source"] is None and stub["gcode_blob_sha256"] is None
        assert stub["est_time_s"] == 6120 and stub["filament_used_g"] == 3.0
    assert prints["000003"]["thumbnail_blob_sha256"] and prints["000004"]["thumbnail_blob_sha256"] is None
    assert prints["000003"]["title"] == "Clip" and prints["000003"]["upload_name"] == "Clip_PETG_12m30s.gcode"
    live = prints["000005"]   # still printing: recorded from history only, its G-code not touched
    assert live["finished_at"] is None and fake.downloads("Live.gcode") == 0
    assert journal.get(live["slice_id"])["gcode_blob_sha256"] is None

    printers = journal.printers()
    assert len(printers) == 1 and printers[0]["name"] == "U1" and printers[0]["print_count"] == 5
    assert printers[0]["host"] == fake.base_url


def test_backfill_is_idempotent(app, fake):
    journal = app.state.journal
    client = moonraker.Moonraker(fake.base_url)
    moonraker.backfill(journal, client)
    journal.update_print(journal.remote_print(1, "000001")["id"], {"outcome": "pass", "rating": 5})
    downloads = fake.downloads("Bracket_PLA_1h42m.gcode")
    fake.jobs[-1].update(status="completed", end_time=T0 + 44000, filament_used=500.0)   # the live job finished
    again = moonraker.backfill(journal, client)
    assert (again["added"], again["existing"], again["updated"], again["failed"]) == (0, 4, 1, 0)
    assert fake.downloads("Bracket_PLA_1h42m.gcode") == downloads   # finished jobs are not re-fetched
    assert journal.db.one("SELECT COUNT(*) AS n FROM print")["n"] == 5
    assert fake.downloads("Live.gcode") == 1   # fetched once the job had ended
    assert journal.db.one("SELECT COUNT(*) AS n FROM slice")["n"] == 3   # its stub replaced, not kept
    assert journal.db.one("SELECT COUNT(*) AS n FROM printer")["n"] == 1
    live = journal.remote_print(1, "000005")
    assert live["state"] == "complete" and live["finished_at"] == moonraker.iso(T0 + 44000)
    assert live["slice_id"] == journal.remote_print(1, "000001")["slice_id"]   # same bytes as Bracket: reused
    assert journal.remote_print(1, "000001")["rating"] == 5   # user's review kept


def test_backfill_api_and_journal_fields(client, fake):
    r = client.post("/api/v1/printers/backfill", json={"base_url": fake.base_url + "/", "name": "U1"})
    assert r.status_code == 202
    job = r.json()
    assert job["state"] == "running" and job["base_url"] == fake.base_url
    for _ in range(200):
        job = client.get(f"/api/v1/printers/backfill/{job['id']}").json()
        if job["state"] != "running":
            break
        time.sleep(0.05)
    assert job["state"] == "done" and job["added"] == 5 and job["printer_id"] == 1, job
    assert client.get("/api/v1/printers/backfill/99").status_code == 404
    assert client.post("/api/v1/printers/backfill", json={}).status_code == 400

    printers = client.get("/api/v1/printers").json()["items"]
    assert printers[0]["name"] == "U1" and printers[0]["print_count"] == 5

    items = client.get("/api/v1/journal").json()["items"]
    prints = {p["remote_job_id"]: p for s in items for p in s["prints"]}
    assert set(prints) == {"000001", "000002", "000003", "000004", "000005"}
    p = prints["000002"]
    for key in ("id", "state", "outcome", "rating", "printer_id", "started_at", "finished_at"):   # existing shape
        assert key in p
    assert p["state"] == "cancelled" and p["title"] == "Bracket" and p["remote_filename"] == "Bracket_PLA_1h42m.gcode"
    assert p["printer_id"] == 1 and p["printer_name"] == "U1" and p["source"] == "moonraker"
    assert p["print_duration_s"] == 3500.0 and p["filament_used_mm"] == 250.0 and p["filament_used_g"] == 0.75
    assert client.get(f"/api/v1/blobs/{p['thumbnail_blob_sha256']}?").content == PNG_BIG
    detail = client.get(f"/api/v1/journal/{items[-1]['id']}?config=0").json()
    assert detail["prints"][0]["metadata"]["filament_type"] == "PLA"
