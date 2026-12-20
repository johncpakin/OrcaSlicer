# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Orca v2 contributors
"""One physical printer, one printer row: slicer events that name a printer by its address reuse the printer added
by that address, and Journal.merge_printers() folds an existing duplicate into the kept row (run by hand only)."""

import pytest

from orca2d.db import utcnow
from orca2d.journal import NotFound

U1 = "http://192.168.0.222:7125"


def _printers(db):
    return db.query("SELECT id, name, host, serial FROM printer ORDER BY id")


def test_slicer_events_reuse_the_printer_added_by_address(client, app):
    journal, db = app.state.journal, app.state.db
    pid = journal.printer_for_host(U1, "Snapmaker U1")
    for printer in ({"serial": "192.168.0.222"}, "192.168.0.222", {"serial": "192.168.0.222:7125", "name": "U1 (slicer)"},
                    {"dev_id": "192.168.0.222"}):
        r = client.post("/events/print_state", json={"state": "RUNNING", "printer": printer, "filename": "cube.gcode"}).json()
        assert db.one("SELECT printer_id FROM print WHERE id=?", (r["print_id"],))["printer_id"] == pid
    r = client.post("/events/device", json={"printer": {"serial": "192.168.0.222"}, "online": True}).json()
    assert r["printer_id"] == pid
    # the row added by address keeps its own name and host, and gets no serial (printer_for_host keys on that)
    assert _printers(db) == [{"id": pid, "name": "Snapmaker U1", "host": U1, "serial": None}]
    assert journal.printer_for_host(U1) == pid


def test_other_serials_still_get_their_own_row(client, app):
    journal, db = app.state.journal, app.state.db
    pid = journal.printer_for_host(U1, "Snapmaker U1")
    other = client.post("/events/device", json={"printer": {"serial": "01P00A", "name": "X1C"}, "online": True}).json()
    near = client.post("/events/device", json={"printer": {"serial": "192.168.0.223"}, "online": True}).json()
    port = client.post("/events/device", json={"printer": {"serial": "192.168.0.222:80"}, "online": True}).json()
    assert len({pid, other["printer_id"], near["printer_id"], port["printer_id"]}) == 4
    assert client.post("/events/device", json={"printer": {"serial": "01P00A"}, "online": False}).json()["printer_id"] == \
        other["printer_id"]
    # a serial-keyed row that already exists keeps winning (no change for databases that have one)
    assert len(_printers(db)) == 4


def _duplicate(app):
    """The owner's case: id keep = added by address, id drop = created by slicer events under the address as serial."""
    journal, db, inventory = app.state.journal, app.state.db, app.state.inventory
    keep = journal.printer_for_host(U1, "Snapmaker U1")
    drop = db.execute("INSERT INTO printer(serial) VALUES ('192.168.0.222')").lastrowid
    prints = [db.execute("INSERT INTO print(printer_id, upload_name, state) VALUES (?, ?, 'complete')", (drop, f"p{i}.gcode")).lastrowid
              for i in range(4)]
    db.execute("INSERT INTO print(printer_id, upload_name, state, source, remote_job_id) VALUES (?, 'b.gcode', 'complete', "
               "'moonraker', '00003B')", (keep,))
    spools = [inventory.create_spool({"material": "PLA", "initial_g": 1000})["id"] for _ in range(3)]
    inventory.load(spools[0], keep, 0)
    inventory.load(spools[1], drop, 0)   # same toolhead as spools[0] on the kept printer
    inventory.load(spools[2], drop, 1)
    db.execute("INSERT INTO spool_usage(spool_id, at, grams, kind, printer_id, toolhead) VALUES (?, ?, 5, 'print', ?, 1)",
               (spools[2], utcnow(), drop))
    db.execute("INSERT INTO device_action(at, printer_id, action, params_json, status, result) VALUES (?, ?, 'pause', '{}', 200, 'ok')",
               (utcnow(), drop))
    db.execute("INSERT INTO printer_sync(printer_id, updated_at) VALUES (?, ?)", (drop, utcnow()))
    return keep, drop, prints, spools


def test_merge_printers(app):
    journal, db = app.state.journal, app.state.db
    keep, drop, prints, spools = _duplicate(app)
    result = journal.merge_printers(keep, drop)
    assert result == {"kept": keep, "dropped": drop,
                      "moved": {"prints": 4, "spools": 1, "spool_usage": 1, "device_actions": 1}}
    assert _printers(db) == [{"id": keep, "name": "Snapmaker U1", "host": U1, "serial": None}]
    assert {r["printer_id"] for r in db.query(f"SELECT printer_id FROM print WHERE id IN ({','.join('?' * 4)})", prints)} == {keep}
    where = {s["id"]: (s["printer_id"], s["toolhead"]) for s in db.query("SELECT id, printer_id, toolhead FROM spool")}
    assert where == {spools[0]: (keep, 0), spools[1]: (None, None), spools[2]: (keep, 1)}   # the clash goes to the shelf
    assert db.one("SELECT printer_id FROM spool_usage")["printer_id"] == keep
    assert db.one("SELECT printer_id FROM device_action")["printer_id"] == keep
    assert not db.query("SELECT * FROM toolhead_state WHERE printer_id=?", (drop,))
    assert [r["printer_id"] for r in db.query("SELECT printer_id FROM printer_sync")] == [keep]
    # slicer events under the address now land on the kept row
    assert journal._printer_id({"serial": "192.168.0.222"}) == keep


def test_merge_printers_refuses_and_changes_nothing(app):
    journal, db = app.state.journal, app.state.db
    keep, drop, prints, spools = _duplicate(app)
    with pytest.raises(NotFound):
        journal.merge_printers(keep, 9999)
    with pytest.raises(ValueError):
        journal.merge_printers(keep, keep)
    db.execute("INSERT INTO print(printer_id, upload_name, state, source, remote_job_id) VALUES (?, 'b.gcode', 'complete', "
               "'moonraker', '00003B')", (drop,))
    before = db.query("SELECT id, printer_id FROM print ORDER BY id")
    with pytest.raises(ValueError, match="00003B"):
        journal.merge_printers(keep, drop)
    assert db.query("SELECT id, printer_id FROM print ORDER BY id") == before   # rolled back
    assert len(_printers(db)) == 2
