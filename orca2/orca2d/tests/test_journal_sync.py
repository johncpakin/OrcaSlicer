# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Orca v2 contributors
"""Automatic journal sync: incremental history reads, scheduling, upload placeholders vs printer jobs,
layer height in the journal list, timelapse linking. Fake Moonraker on localhost (no network)."""

import asyncio

import pytest

from conftest import FIXTURES
from orca2d import moonraker
from orca2d.gcode import layer_height_value
from orca2d.journal_sync import JournalSync
from test_backfill import T0, FakeMoonraker, _job


@pytest.fixture
def fake(monkeypatch):
    monkeypatch.setattr(moonraker, "PAGE", 2)
    gcode = (FIXTURES / "u1_bottom.gcode").read_bytes()
    jobs = [_job("000001", "Bracket_PLA_1h42m.gcode", "completed", start=0),
            _job("000002", "Bracket_PLA_1h42m.gcode", "cancelled", start=10000),
            _job("000003", "Clip_PLA_12m.gcode", "completed", exists=False, start=20000),
            _job("000004", "Clip_PLA_12m.gcode", "completed", exists=False, start=30000)]
    server = FakeMoonraker(jobs, {"Bracket_PLA_1h42m.gcode": gcode})
    yield server
    server.server.shutdown()


def history_calls(fake):
    return sum(1 for path, _ in fake.requests if path == "/server/history/list")


# --- layer height -------------------------------------------------------------------------------------------

def test_layer_height_value():
    assert layer_height_value("0.2") == 0.2
    assert layer_height_value('"0.20"') == 0.2
    assert layer_height_value(0.28) == 0.28
    assert layer_height_value("0.16,0.16") == 0.16
    for bad in (None, "", "abc", "0", "-0.2", "5", True):
        assert layer_height_value(bad) is None


def test_journal_list_reports_the_sliced_layer_height_not_the_preset_name(app, u1_gcode):
    journal = app.state.journal
    out = journal.ingest("slice", {"gcode_path": str(u1_gcode), "trigger": "slice"})
    item = journal.list()["items"][0]
    assert item["id"] == out["slice_id"]
    assert item["layer_height"] == 0.2                     # from the G-code's CONFIG_BLOCK
    # the preset keeps its name when the user edits layer_height: the list must not lean on the name
    journal.db.execute("UPDATE slice SET resolved_config_json=json_set(resolved_config_json, '$.layer_height', '0.28'), "
                       "print_settings_id='0.24mm Standard @Snapmaker U1 (0.4 nozzle)' WHERE id=?", (out["slice_id"],))
    item = journal.list()["items"][0]
    assert item["layer_height"] == 0.28 and item["print_settings_id"].startswith("0.24mm")


def test_metadata_only_slice_takes_layer_height_from_printer_metadata(app, fake):
    journal = app.state.journal
    fake.jobs[2]["metadata"]["layer_height"] = 0.2
    moonraker.backfill(journal, moonraker.Moonraker(fake.base_url))
    clip = [i for i in journal.list()["items"] if i["prints"] and i["prints"][0]["remote_job_id"] == "000003"][0]
    assert clip["layer_height"] == 0.2 and clip["prints"][0]["layer_height"] == 0.2


# --- slice vs print: Orca's upload placeholder ----------------------------------------------------------------

def test_upload_placeholder_is_folded_into_the_printer_job(app, u1_gcode):
    journal = app.state.journal
    sl = journal.ingest("slice", {"gcode_path": str(u1_gcode), "trigger": "slice"})["slice_id"]
    placeholder = journal.ingest("upload", {"gcode_path": str(u1_gcode), "upload_name": "Part_PLA_1h.gcode",
                                            "phase": "finished", "ok": True})["print_id"]
    row = journal.db.one("SELECT * FROM print WHERE id=?", (placeholder,))
    assert row["state"] == "uploaded" and row["printer_id"] is None and row["started_at"] is None
    assert journal.reconcile_uploads() == 0                # nobody printed it yet: it stays (a sent slice)

    printer = journal.printer_for_host("http://127.0.0.1:1")
    later = journal.db.one("SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+1 minute') AS t")["t"]
    real, _ = journal.record_remote_print(printer, "000009", {
        "source": "moonraker", "state": "complete", "slice_id": sl, "upload_name": "Part_PLA_1h.gcode",
        "started_at": later, "finished_at": later})
    assert journal.reconcile_uploads() == 1
    assert journal.db.one("SELECT id FROM print WHERE id=?", (placeholder,)) is None
    assert [p["id"] for p in journal.get(sl)["prints"]] == [real]
    assert journal.db.one("SELECT COUNT(*) AS n FROM event WHERE print_id=?", (real,))["n"] >= 1   # events moved
    assert journal.reconcile_uploads() == 0


def test_placeholder_with_a_verdict_is_never_deleted(app, u1_gcode):
    journal = app.state.journal
    journal.ingest("slice", {"gcode_path": str(u1_gcode), "trigger": "slice"})
    pid = journal.ingest("upload", {"gcode_path": str(u1_gcode), "upload_name": "P.gcode", "ok": True})["print_id"]
    journal.update_print(pid, {"notes": "kept"})
    printer = journal.printer_for_host("http://127.0.0.1:1")
    journal.record_remote_print(printer, "1", {"source": "moonraker", "state": "complete", "upload_name": "P.gcode",
                                               "started_at": "2999-01-01T00:00:00.000Z"})
    assert journal.reconcile_uploads() == 0


# --- incremental history ---------------------------------------------------------------------------------------

def test_history_since_reads_only_newer_jobs_and_stops_paging(fake):
    client = moonraker.Moonraker(fake.base_url)
    assert [j["job_id"] for j in client.history()] == ["000001", "000002", "000003", "000004"]
    before = history_calls(fake)
    newer = client.history(since=T0 + 15000)
    assert [j["job_id"] for j in newer] == ["000003", "000004"]
    assert history_calls(fake) - before == 2       # page 1 (both newer), page 2 reaches past `since`: stop
    before = history_calls(fake)
    assert client.history(since=T0 + 30000) == []
    assert history_calls(fake) - before == 1       # nothing new: one page


def test_sync_is_incremental_and_picks_up_new_jobs(app, fake):
    journal = app.state.journal
    journal.printer_for_host(fake.base_url, "U1")
    sync = JournalSync(journal)
    first = sync.sync_now()
    assert first["added"] == 4 and first["printers"][0]["incremental"] is False
    assert sync.cursor(journal.printer_for_host(fake.base_url)) == pytest.approx(T0 + 30000 - 60, abs=1)

    calls = history_calls(fake)
    again = sync.sync_now()
    assert again["added"] == 0 and again["printers"][0]["incremental"] is True
    assert history_calls(fake) - calls == 1        # one page, not the whole history

    fake.jobs.append(_job("000005", "Clip_PLA_12m.gcode", "in_progress", exists=False, start=40000))
    assert sync.sync_now()["added"] == 1
    pid = journal.printer_for_host(fake.base_url)
    assert sync.cursor(pid) == pytest.approx(T0 + 40000 - 60, abs=1)   # an open job holds the cursor back
    fake.jobs[-1].update(status="completed", end_time=T0 + 43600)
    assert sync.sync_now()["updated"] == 1
    assert journal.remote_print(pid, "000005")["state"] == "complete"


def test_sync_reports_an_unreachable_printer(app):
    journal = app.state.journal
    journal.printer_for_host("http://127.0.0.1:9", "Off")
    sync = JournalSync(journal)
    sync.client_factory = lambda host: moonraker.Moonraker(host, timeout=2)
    status = asyncio.run(sync.run(force=True))
    assert status["state"] == "error" and status["error"] and status["last_ok_at"] is None


# --- scheduling ---------------------------------------------------------------------------------------------

class Clock:
    def __init__(self):
        self.t = 1000.0

    def __call__(self):
        return self.t


def test_run_respects_max_age_and_force(app, fake):
    journal = app.state.journal
    journal.printer_for_host(fake.base_url, "U1")
    clock = Clock()
    sync = JournalSync(journal, clock=clock)
    runs = []
    real = sync.sync_now
    sync.sync_now = lambda: runs.append(1) or real()

    async def go():
        s = await sync.run(max_age=300)
        assert s["state"] == "idle" and s["added"] == 4 and s["age_s"] == 0
        clock.t += 120
        await sync.run(max_age=300)               # fresh: skipped
        assert len(runs) == 1
        await sync.run(force=True)                # forced: runs
        assert len(runs) == 2
        clock.t += 301
        await sync.run(max_age=300)               # stale: runs
        assert len(runs) == 3
        assert sync.status()["age_s"] == 0
    asyncio.run(go())


def test_loop_syncs_at_start_then_every_interval(app, fake):
    journal = app.state.journal
    journal.printer_for_host(fake.base_url, "U1")
    sync = JournalSync(journal, interval=0.05)
    runs = []
    real = sync.sync_now
    sync.sync_now = lambda: runs.append(1) or real()

    async def go():
        task = asyncio.create_task(sync.loop(startup_delay=0))
        await asyncio.sleep(0.4)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
    asyncio.run(go())
    assert len(runs) >= 2


def test_sync_api(client, fake, app):
    app.state.journal.printer_for_host(fake.base_url, "U1")
    status = client.get("/api/v1/journal/sync").json()
    assert status["state"] == "idle" and status["last_ok_at"] is None and status["interval_s"] == 3600
    assert client.post("/api/v1/journal/sync", json={"max_age_s": 300}).status_code == 202


# --- timelapses ---------------------------------------------------------------------------------------------

def test_match_timelapse():
    files = {"Bracket_PLA_1h42m_20261210120000.mp4": T0 + 3700, "Bracket_PLA_1h42m_20261201120000.mp4": T0 - 99999,
             "Other_PLA_1h_20261210120000.mp4": T0 + 3700, "monitor.jpg": T0}
    assert moonraker.match_timelapse("Bracket_PLA_1h42m.gcode", T0, T0 + 3600, files) == "Bracket_PLA_1h42m_20261210120000.mp4"
    assert moonraker.match_timelapse("Bracket_PLA_1h42m.gcode", T0 + 900000, T0 + 903600, files) is None
    assert moonraker.match_timelapse("Missing.gcode", T0, T0 + 3600, files) is None
    assert moonraker.match_timelapse("Bracket_PLA_1h42m.gcode", T0, T0 + 3600, {}) is None


def test_backfill_links_timelapses(app, fake):
    journal = app.state.journal
    import time
    client = moonraker.Moonraker(fake.base_url)
    # only prints of the last 30 days are matched: move the fake history to now
    shift = time.time() - T0 - 50000
    for job in fake.jobs:
        job["start_time"] += shift
        job["end_time"] = job["end_time"] and job["end_time"] + shift
    client.camera_files = lambda: {"Bracket_PLA_1h42m_20261210120000.mp4": T0 + shift + 3650}
    progress = moonraker.backfill(journal, client)
    assert progress["timelapses"] == 1
    pid = journal.printer_for_host(fake.base_url)
    first = journal.remote_print(pid, "000001")
    assert first["timelapse_file"] == "Bracket_PLA_1h42m_20261210120000.mp4"
    assert journal.timelapse_of(first["id"]) == (fake.base_url, "Bracket_PLA_1h42m_20261210120000.mp4")
    listed = [p for i in journal.list()["items"] for p in i["prints"] if p["id"] == first["id"]][0]
    assert listed["timelapse_file"] == "Bracket_PLA_1h42m_20261210120000.mp4"
