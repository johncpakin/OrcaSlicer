# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Orca v2 contributors
"""Filament inventory: spools, ledger, toolhead matching, per-job deduction. No network: the
Moonraker fetch layer is replaced by FakePrinter."""

import copy
import time
from urllib.parse import parse_qs, urlsplit

import pytest

from orca2d.inventory import PrinterUnreachable, candidates_for, delta_e, toolhead_grams

BASE = "http://192.168.0.222:7125"


def _config(**over):
    config = {
        "filament_vendor": ["Snapmaker"] * 4, "filament_type": ["PLA"] * 4,
        "filament_sub_type": ["Matte", "SnapSpeed", "Matte", "SnapSpeed"],
        "filament_color_rgba": ["68724DFF", "E2DEDBFF", "D84B2EFF", "080A0DFF"],
        "filament_sku": [34094, 900000, 34098, 900001], "filament_official": [True] * 4,
        "filament_exist": [True] * 4, "extruder_map_table": [0, 1, 2, 3] + [0] * 28,
        "extruders_used": [False] * 4}
    config.update(over)
    return config


class FakePrinter:
    """Answers the three GETs inventory.py makes, from mutable state."""

    def __init__(self):
        self.config = _config()
        self.stats = {"state": "standby", "filename": "", "filament_used": 0.0, "print_duration": 0.0}
        self.jobs, self.metadata, self.calls, self.down = [], {}, [], False
        self.tags = None   # per toolhead CARD_UID (list of bytes, 0 = no tag); None = firmware without filament_detect

    def __call__(self, base, path):
        assert base == BASE
        self.calls.append(path)
        if self.down:
            raise PrinterUnreachable("no route to host")
        url = urlsplit(path)
        query = parse_qs(url.query)
        if url.path == "/printer/objects/query":
            status = {"print_task_config": copy.deepcopy(self.config), "print_stats": dict(self.stats)}
            if self.tags is not None:
                weights = getattr(self, "weights", None) or [1000] * len(self.tags)
                status["filament_detect"] = {"info": [{"CARD_UID": uid, "WEIGHT": w} for uid, w in zip(self.tags, weights)]}
            return {"result": {"status": status}}
        if url.path == "/server/history/list":
            jobs = sorted(self.jobs, key=lambda j: -j["end_time"])[:int(query["limit"][0])]
            return {"result": {"count": len(self.jobs), "jobs": jobs}}
        if url.path == "/server/files/metadata":
            return {"result": self.metadata[query["filename"][0]]}
        raise AssertionError(path)

    def job(self, job_id, filename, status, meta, filament_used=None, ago=0.0):
        end = time.time() - ago
        self.jobs.append({"job_id": job_id, "filename": filename, "status": status, "start_time": end - 600,
                          "end_time": end, "filament_used": filament_used, "metadata": meta})


@pytest.fixture
def fake(app):
    printer = FakePrinter()
    app.state.inventory.fetch = printer
    return printer


def spool(client, **fields):
    body = {"brand": "Snapmaker", "material": "PLA", "sub_type": "Matte", "color_hex": "68724D", **fields}
    r = client.post("/api/v1/spools", json=body)
    assert r.status_code == 201, r.text
    return r.json()


def sync(client, **body):
    r = client.post("/api/v1/printers/sync", json={"base_url": BASE, "name": "U1", **body})
    assert r.status_code == 200, r.text
    return {t["toolhead"]: t for t in r.json()["items"]}


def put(client, spool_id, toolhead):
    """Say by hand which spool a toolhead holds (the only way for a filament without a tag)."""
    printer_id = client.get("/api/v1/toolheads").json()["items"][0]["printer_id"]
    r = client.post(f"/api/v1/spools/{spool_id}/load", json={"printer_id": printer_id, "toolhead": toolhead})
    assert r.status_code == 200, r.text
    return r.json()


# --- spools and ledger ----------------------------------------------------------------------------

def test_spool_crud_and_cost(client):
    s = spool(client, price=25.0, initial_g=1000, color_hex="#d84b2e")
    assert s["remaining_g"] == 1000 and s["used_g"] == 0 and s["cost_per_g"] == 0.025
    assert s["color_hex"] == "D84B2E" and s["currency"] == "USD" and s["diameter_mm"] == 1.75
    assert spool(client, price=None)["cost_per_g"] is None
    part = spool(client, initial_g=1000, remaining_g=400)          # a part-used spool
    assert part["remaining_g"] == 400 and part["used_g"] == 600
    assert client.get(f"/api/v1/spools/{part['id']}/usage").json()["items"][0]["kind"] == "adjust"

    r = client.patch(f"/api/v1/spools/{s['id']}", json={"color_name": "Red", "price": 30})
    assert r.json()["color_name"] == "Red" and r.json()["cost_per_g"] == 0.03
    assert client.patch(f"/api/v1/spools/{s['id']}", json={"color_hex": "red"}).status_code == 400
    assert client.patch(f"/api/v1/spools/{s['id']}", json={"bogus": 1}).status_code == 400
    assert client.patch("/api/v1/spools/999", json={}).status_code == 404

    assert client.delete(f"/api/v1/spools/{s['id']}").status_code == 200
    ids = [x["id"] for x in client.get("/api/v1/spools").json()["items"]]
    assert s["id"] not in ids
    archived = client.get("/api/v1/spools?include_archived=1").json()["items"]
    assert any(x["id"] == s["id"] and x["archived"] for x in archived)
    assert client.delete(f"/api/v1/spools/{s['id']}?hard=1").status_code == 200
    assert client.get(f"/api/v1/spools/{s['id']}").status_code == 404


def test_weigh_writes_ledger_delta(client):
    s = spool(client)
    r = client.post(f"/api/v1/spools/{s['id']}/weigh", json={"remaining_g": 850})
    assert r.status_code == 200 and r.json()["remaining_g"] == 850 and r.json()["used_g"] == 150
    client.post(f"/api/v1/spools/{s['id']}/weigh", json={"remaining_g": 860})   # scale says a bit more
    rows = client.get(f"/api/v1/spools/{s['id']}/usage").json()["items"]
    assert [(r["kind"], r["grams"]) for r in rows] == [("weigh", -10), ("weigh", 150)]
    assert client.post(f"/api/v1/spools/{s['id']}/weigh", json={}).status_code == 400


def test_manual_load_unload(client, fake):
    sync(client)
    printer_id = client.get("/api/v1/toolheads").json()["items"][0]["printer_id"]
    a, b = spool(client, color_hex="FFFFFF"), spool(client, color_hex="0000FF")
    r = client.post(f"/api/v1/spools/{a['id']}/load", json={"printer_id": printer_id, "toolhead": 1})
    assert r.json()["printer_id"] == printer_id and r.json()["toolhead"] == 1
    client.post(f"/api/v1/spools/{b['id']}/load", json={"printer_id": printer_id, "toolhead": 1})
    assert client.get(f"/api/v1/spools/{a['id']}").json()["toolhead"] is None   # displaced
    assert client.post(f"/api/v1/spools/{b['id']}/unload").json()["printer_id"] is None
    assert client.post(f"/api/v1/spools/{a['id']}/load", json={"printer_id": 999, "toolhead": 0}).status_code == 404


# --- matching -------------------------------------------------------------------------------------

def test_colour_distance():
    assert delta_e("68724D", "68724D") == 0
    assert delta_e("68724D", "6A754F") < 12          # same olive, hand-typed
    assert delta_e("E2DEDB", "080A0D") > 12
    assert delta_e("D84B2E", "C0392B") < 12 < delta_e("D84B2E", "F39C12")


def test_untagged_filament_is_never_guessed(client, fake):
    olive = spool(client)                                   # Snapmaker PLA Matte 68724D, no sku
    th = sync(client)
    # the only spool that fits is offered, not loaded: nothing tells it from another olive spool
    assert (th[0]["status"], th[0]["spool_id"], th[0]["candidates"]) == ("ambiguous", None, [olive["id"]])
    assert th[1]["status"] == "unknown" and th[1]["reported"]["color_hex"] == "E2DEDB"
    assert th[1]["reported"] == {"vendor": "Snapmaker", "type": "PLA", "sub_type": "SnapSpeed",
                                 "color_hex": "E2DEDB", "sku": "900000", "exist": True, "tag_uid": None}
    white = spool(client, sub_type="SnapSpeed", color_hex="E2DEDB")
    assert client.get(f"/api/v1/spools/{white['id']}").json()["toolhead"] is None
    # the user says which spool it is; that holds across syncs
    put(client, olive["id"], 0)
    assert sync(client)[0]["spool_id"] == olive["id"] and sync(client)[0]["spool_id"] == olive["id"]
    # the filament leaves and one comes back: it may be another spool, so the question is open again
    fake.config["filament_exist"][0] = False
    assert sync(client)[0]["status"] == "empty"
    fake.config["filament_exist"][0] = True
    th = sync(client)
    assert (th[0]["status"], th[0]["spool_id"]) == ("ambiguous", None)


def test_another_untagged_filament_releases_the_hand_loaded_spool(client, fake):
    olive = spool(client)
    sync(client)
    put(client, olive["id"], 0)
    fake.config["filament_color_rgba"][0] = "D84B2EFF"      # the printer now says red is on T0
    th = sync(client)
    assert th[0]["spool_id"] is None
    assert client.get(f"/api/v1/spools/{olive['id']}").json()["printer_id"] is None


def test_ambiguous_with_identical_spools(client, fake):
    a, b = spool(client, color_hex="D84B2E"), spool(client, color_hex="D84B2E")
    th = sync(client)
    assert th[2]["status"] == "ambiguous" and sorted(th[2]["candidates"]) == sorted([a["id"], b["id"]])
    assert th[2]["spool_id"] is None
    printer_id = th[2]["printer_id"]
    client.post(f"/api/v1/spools/{b['id']}/load", json={"printer_id": printer_id, "toolhead": 2})
    th = sync(client)
    assert th[2]["status"] == "matched" and th[2]["spool_id"] == b["id"]


def test_empty_unloads(client, fake):
    olive = spool(client)
    sync(client)
    fake.config["filament_exist"][0] = False
    th = sync(client)
    assert th[0]["status"] == "empty" and th[0]["spool_id"] is None
    assert client.get(f"/api/v1/spools/{olive['id']}").json()["printer_id"] is None


def test_sku_wins_and_manual_pin(client, fake):
    plain = spool(client)                                    # would match T0 on attributes
    by_sku = spool(client, brand="Other", color_hex="000000", sku="34094")
    th = sync(client)
    assert th[0]["candidates"] == [by_sku["id"]]             # the product code decides which spools fit
    assert candidates_for({"exist": True, "type": "PLA", "sku": "34094"}, [
        {"id": 1, "sku": "34094", "material": "PETG", "brand": None, "sub_type": None, "color_hex": None}]) == [1]
    # a hand load holds until the printer reports a different filament
    printer_id = th[0]["printer_id"]
    client.post(f"/api/v1/spools/{plain['id']}/load", json={"printer_id": printer_id, "toolhead": 0})
    th = sync(client)
    assert th[0]["spool_id"] == plain["id"] and th[0]["status"] == "ambiguous"


# --- deduction ------------------------------------------------------------------------------------

def _two_filament_meta():
    return {"filament_weight": [10.0, 4.0], "filament_used_mm": [3300.0, 1320.0], "filament_total": 4620.0,
            "filament_weight_total": 14.0, "filament_type": "PLA;PLA"}


def _setup_two(client, fake):
    red = spool(client, color_hex="D84B2E")          # reported on T2
    black = spool(client, sub_type="SnapSpeed", color_hex="080A0D")   # reported on T3
    sync(client)
    put(client, red["id"], 2)
    put(client, black["id"], 3)
    return red, black


def _print(client, fake, job_id, status, filament_used, ended_state):
    """Run one job through the live path: printing (map snapshot) -> ended."""
    fake.config["extruder_map_table"] = [2, 3] + [0] * 30   # slicer filament 0 -> T2, 1 -> T3
    fake.config["extruders_used"] = [False, False, True, True]
    fake.stats.update(state="printing", filename="part.gcode")
    sync(client)
    fake.config["extruder_map_table"] = [0] * 32             # firmware resets it after the job
    fake.job(job_id, "part.gcode", status, _two_filament_meta(), filament_used=filament_used)
    fake.stats.update(state=ended_state, filament_used=filament_used)
    sync(client)


def test_deduction_through_extruder_map(client, fake):
    red, black = _setup_two(client, fake)
    _print(client, fake, "000101", "completed", 4620.0, "complete")
    assert client.get(f"/api/v1/spools/{red['id']}").json()["remaining_g"] == 990
    assert client.get(f"/api/v1/spools/{black['id']}").json()["remaining_g"] == 996
    row = client.get(f"/api/v1/spools/{red['id']}/usage").json()["items"][0]
    assert row["kind"] == "print" and row["job_ref"] == "000101" and row["toolhead"] == 2
    assert row["estimated"] is False and row["print_id"] is None


def test_cancelled_job_is_scaled(client, fake):
    red, black = _setup_two(client, fake)
    _print(client, fake, "000102", "cancelled", 2310.0, "cancelled")   # half the planned length
    assert client.get(f"/api/v1/spools/{red['id']}").json()["remaining_g"] == 995
    assert client.get(f"/api/v1/spools/{black['id']}").json()["remaining_g"] == 998
    assert client.get(f"/api/v1/spools/{red['id']}/usage").json()["items"][0]["estimated"] is True


def test_no_double_deduction(client, fake):
    red, _ = _setup_two(client, fake)
    _print(client, fake, "000103", "completed", 4620.0, "complete")
    sync(client)
    client.app.state.db.execute("UPDATE printer_sync SET last_end_time=0")   # forget the cursor:
    sync(client)                                                             # only the ledger index guards now
    client.app.state.inventory.caught_up.clear()
    client.app.state.inventory.sync_all()
    assert client.get(f"/api/v1/spools/{red['id']}").json()["remaining_g"] == 990
    assert len(client.get(f"/api/v1/spools/{red['id']}/usage").json()["items"]) == 1


def test_catch_up_from_history_and_print_link(app, client, fake):
    red, black = _setup_two(client, fake)
    db = app.state.db
    printer_id = client.get("/api/v1/toolheads").json()["items"][0]["printer_id"]
    print_id = db.execute("INSERT INTO print(printer_id, remote_job_id, upload_name, state) "
                          "VALUES (?, '000200', 'offline.gcode', 'complete')", (printer_id,)).lastrowid
    # a job that ran while orca2d was closed (spools and cursor from an hour ago); the printer still
    # shows that file, so its current map is the job's
    hour_ago = time.time() - 3600
    db.execute("UPDATE spool SET created_at='2000-01-01T00:00:00.000Z'")
    db.execute("UPDATE printer_sync SET last_end_time=?", (hour_ago,))
    fake.config["extruder_map_table"] = [3, 2] + [0] * 30
    fake.stats.update(state="complete", filename="offline.gcode")
    fake.job("000200", "offline.gcode", "completed", _two_filament_meta(), filament_used=4620.0, ago=5)
    app.state.inventory.caught_up.clear()                  # as after a restart
    app.state.inventory.sync_all()
    assert client.get(f"/api/v1/spools/{black['id']}").json()["remaining_g"] == 990   # filament 0 -> T3
    assert client.get(f"/api/v1/spools/{red['id']}").json()["remaining_g"] == 996
    assert client.get(f"/api/v1/spools/{red['id']}/usage").json()["items"][0]["print_id"] == print_id


def test_job_older_than_spool_not_deducted(client, fake):
    fake.job("000050", "old.gcode", "completed", {"filament_weight": [50.0]}, filament_used=1000, ago=3600)
    red = spool(client, color_hex="68724D")               # matches T0
    sync(client)
    assert client.get(f"/api/v1/spools/{red['id']}").json()["remaining_g"] == 1000


def test_unreachable_is_502(client, fake):
    fake.down = True
    r = client.post("/api/v1/printers/sync", json={"base_url": BASE})
    assert r.status_code == 502 and r.json()["error"] == "printer unreachable"
    r = client.post("/api/v1/printers/sync", json={})
    assert r.status_code == 502


def test_toolhead_grams_fallbacks():
    # mm only, single toolhead: converted with PLA density, not split
    grams, est = toolhead_grams({"filament_used_mm": "1000", "filament_type": "PLA"}, None, True, None, None, 1)
    assert est and grams == {0: round(1000 * 3.14159265 * 0.875 ** 2 / 1000 * 1.24, 2)}
    # totals only on a 4-toolhead printer: split over the toolheads it used
    grams, est = toolhead_grams({"filament_weight_total": 10}, None, True, None, [True, False, True, False], 4)
    assert est and grams == {0: 5.0, 2: 5.0}
    # per-filament grams without a map: identity, estimated
    grams, est = toolhead_grams({"filament_weight": "3,0,7"}, None, True, None, None, 4)
    assert est and grams == {0: 3.0, 2: 7.0}


# --- owner feedback: decimal prices, part-used spools ----------------------------------------------

def test_price_is_stored_in_currency_units_not_cents(client):
    """13.5 means 13.50 of the currency: no cents scaling on the way in, out, or through an edit."""
    s = spool(client, price=13.5, initial_g=1000)
    assert s["price"] == 13.5 and s["cost_per_g"] == 0.0135
    assert client.app.state.db.one("SELECT price FROM spool WHERE id=?", (s["id"],))["price"] == 13.5
    edited = client.patch(f"/api/v1/spools/{s['id']}", json={"price": 21.99}).json()
    assert edited["price"] == 21.99 and client.get(f"/api/v1/spools/{s['id']}").json()["price"] == 21.99
    assert client.patch(f"/api/v1/spools/{s['id']}", json={"price": "18.39"}).json()["price"] == 18.39   # text is parsed
    assert client.patch(f"/api/v1/spools/{s['id']}", json={"price": None}).json()["price"] is None
    assert client.patch(f"/api/v1/spools/{s['id']}", json={"price": "13,"}).status_code == 400
    assert client.patch(f"/api/v1/spools/{s['id']}", json={"price": -1}).status_code == 400


def test_print_deducts_from_a_part_used_spool(client, fake):
    """A spool added half full starts at what is left, and a finished print comes off that."""
    fake.config.update(filament_sku=[0] * 4, filament_color_rgba=["68724DFF", "E2DEDBFF", "D84B2EFF", "080A0DFF"])
    half = spool(client, color_hex="D84B2E", initial_g=1000, remaining_g=500, price=20.0)
    assert half["remaining_g"] == 500 and half["cost_per_g"] == 0.02      # price is still per full spool
    black = spool(client, sub_type="SnapSpeed", color_hex="080A0D")
    sync(client)
    put(client, half["id"], 2)
    put(client, black["id"], 3)
    _print(client, fake, "000301", "completed", 4620.0, "complete")       # 10 g on T2, 4 g on T3
    assert client.get(f"/api/v1/spools/{half['id']}").json()["remaining_g"] == 490
    assert client.get(f"/api/v1/spools/{black['id']}").json()["remaining_g"] == 996
    kinds = [(u["kind"], u["grams"]) for u in client.get(f"/api/v1/spools/{half['id']}/usage").json()["items"]]
    assert sorted(kinds) == [("adjust", 500.0), ("print", 10.0)]


# --- RFID tags: one chip serial = one physical spool --------------------------------------------------

BLACK = dict(sub_type="SnapSpeed", color_hex="080A0D", sku="34062")
TAG_A, TAG_B = [48, 163, 213, 226], [96, 232, 4, 112]


def _black_only(fake, tag):
    """Toolhead 3 holds a black SnapSpeed spool with this tag; the other toolheads are empty."""
    fake.config["filament_exist"] = [False, False, False, tag is not None]
    fake.config["filament_sku"] = [0, 0, 0, 34062]
    fake.tags = [0, 0, 0, tag or 0]


def test_norm_uid():
    from orca2d.inventory import norm_uid
    assert norm_uid([48, 163, 213, 226]) == "30A3D5E2"
    assert norm_uid("30:a3:d5:e2") == "30A3D5E2"
    assert norm_uid(0) is None and norm_uid([0, 0, 0, 0]) is None and norm_uid(None) is None and norm_uid("zz") is None


def test_tag_is_learned_then_tells_two_identical_spools_apart(client, fake):
    first = spool(client, **BLACK)
    _black_only(fake, TAG_A)
    th = sync(client)
    assert (th[3]["status"], th[3]["spool_id"], th[3]["reported"]["tag_uid"]) == ("matched", first["id"], "30A3D5E2")
    assert client.get(f"/api/v1/spools/{first['id']}").json()["tag_uids"] == ["30A3D5E2"]     # learned on first sight

    # a second spool of the same product goes on: its tag is new, so it is NOT the first spool. Nobody catalogued
    # it: it starts a spool of its own, full (the tag's net weight), until the user says otherwise
    _black_only(fake, TAG_B)
    fake.weights = [0, 0, 0, 750]
    th = sync(client)
    assert th[3]["status"] == "matched" and th[3]["spool_id"] not in (None, first["id"])
    assert client.get(f"/api/v1/spools/{first['id']}").json()["printer_id"] is None           # the first one left
    second = client.get(f"/api/v1/spools/{th[3]['spool_id']}").json()
    assert (second["brand"], second["material"], second["sub_type"], second["color_hex"], second["sku"]) == (
        "Snapmaker", "PLA", "SnapSpeed", "080A0D", "34062")
    assert (second["initial_g"], second["remaining_g"], second["confirmed"], second["tag_uids"]) == (750, 750, False, ["60E80470"])
    assert first["confirmed"] is True
    sync(client)
    assert len(client.get("/api/v1/spools").json()["items"]) == 2                              # started once, not per sync
    second = client.patch(f"/api/v1/spools/{second['id']}", json={"confirmed": True, "initial_g": 1000}).json()
    assert second["confirmed"] is True

    # a print is charged to the spool that is on the printer, not to its twin
    fake.stats = {"state": "printing", "filename": "a.gcode", "filament_used": 0.0}
    fake.config["extruders_used"] = [False, False, False, True]
    sync(client)
    fake.stats["state"] = "complete"
    fake.job("j1", "a.gcode", "completed", {"filament_weight": [0, 0, 0, 40.0]})
    sync(client)
    assert client.get(f"/api/v1/spools/{second['id']}").json()["remaining_g"] == 960.0
    assert client.get(f"/api/v1/spools/{first['id']}").json()["remaining_g"] == 1000.0

    # swap back: the first spool is recognised by its tag, with its own balance
    _black_only(fake, TAG_A)
    th = sync(client)
    assert (th[3]["status"], th[3]["spool_id"]) == ("matched", first["id"])
    assert client.get(f"/api/v1/spools/{second['id']}").json()["printer_id"] is None


def test_tagged_spool_follows_its_tag_to_another_toolhead(client, fake):
    black = spool(client, **BLACK)
    _black_only(fake, TAG_A)
    sync(client)
    fake.config["filament_exist"] = [True, False, False, False]
    fake.config["filament_sku"] = [34062, 0, 0, 0]
    fake.config["filament_sub_type"][0] = "SnapSpeed"
    fake.config["filament_color_rgba"][0] = "080A0DFF"
    fake.tags = [TAG_A, 0, 0, 0]
    th = sync(client)
    assert (th[0]["status"], th[0]["spool_id"], th[3]["status"]) == ("matched", black["id"], "empty")


def test_hand_load_binds_the_tag_and_tags_can_be_forgotten(client, fake):
    olive = spool(client)                               # does not match black at all
    _black_only(fake, TAG_A)
    th = sync(client)
    started = th[3]["spool_id"]                         # an unknown tag starts its own spool...
    assert th[3]["status"] == "matched" and started not in (None, olive["id"])
    r = client.post(f"/api/v1/spools/{olive['id']}/load", json={"printer_id": th[3]["printer_id"], "toolhead": 3})
    assert r.json()["tag_uids"] == ["30A3D5E2"]         # ...until the user says "this tag is this spool"
    assert client.get(f"/api/v1/spools/{started}").status_code == 404   # the untouched guess is not left behind
    _black_only(fake, None)
    sync(client)
    _black_only(fake, TAG_A)
    th = sync(client)
    assert (th[3]["status"], th[3]["spool_id"]) == ("matched", olive["id"])   # back on by its tag alone
    r = client.patch(f"/api/v1/spools/{olive['id']}", json={"tag_uids": []})
    assert r.json()["tag_uids"] == []
    assert client.patch(f"/api/v1/spools/{olive['id']}", json={"tag_uids": ["nope"]}).status_code == 400


def test_first_tag_read_keeps_a_hand_loaded_spool(client, fake):
    """Upgrading: toolhead rows have no tag yet. Reading one for the same filament must not drop the user's pin."""
    olive = spool(client)
    _black_only(fake, TAG_A)
    fake.tags = None                                    # old firmware / before this version: no tag in the report
    th = sync(client)
    client.post(f"/api/v1/spools/{olive['id']}/load", json={"printer_id": th[3]["printer_id"], "toolhead": 3})
    fake.tags = [0, 0, 0, TAG_A]
    th = sync(client)
    assert th[3]["spool_id"] == olive["id"]
    assert client.get(f"/api/v1/spools/{olive['id']}").json()["tag_uids"] == ["30A3D5E2"]


def test_untagged_filament_with_a_tag_reader_is_still_asked(client, fake):
    olive = spool(client)
    fake.tags = [0, 0, 0, 0]
    th = sync(client)
    assert (th[0]["status"], th[0]["spool_id"]) == ("ambiguous", None)
    put(client, olive["id"], 0)
    assert sync(client)[0]["spool_id"] == olive["id"]
    assert client.get(f"/api/v1/spools/{olive['id']}").json()["tag_uids"] == []


def test_weighing_a_started_spool_answers_the_question(client, fake):
    _black_only(fake, TAG_A)
    th = sync(client)
    started = th[3]["spool_id"]
    assert client.get(f"/api/v1/spools/{started}").json()["confirmed"] is False
    r = client.post(f"/api/v1/spools/{started}/weigh", json={"remaining_g": 400})
    assert (r.json()["remaining_g"], r.json()["confirmed"]) == (400, True)


def test_a_hand_unloaded_tagged_toolhead_is_left_alone(client, fake):
    _black_only(fake, TAG_A)
    started = sync(client)[3]["spool_id"]
    client.post(f"/api/v1/spools/{started}/unload")
    th = sync(client)
    assert th[3]["spool_id"] is None and len(client.get("/api/v1/spools").json()["items"]) == 1
