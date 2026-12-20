# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Orca v2 contributors
"""Filament inventory: spools, a usage ledger, toolhead matching and per-print deduction.

Read-only toward the printer: only Moonraker GETs (objects/query, history/list, files/metadata).

- A spool's ``remaining_g`` moves only together with a ``spool_usage`` row (print, weigh, adjust), so
  ``remaining_g == initial_g - SUM(grams)`` always holds and the ledger explains the number.
- The Snapmaker U1 reports each toolhead's filament (RFID) in ``print_task_config``. A report is
  matched to spools; a unique match is loaded automatically. A hand load/unload "pins" the toolhead
  so auto-matching does not fight the user until the printer reports a different filament.
- A tagged spool is one physical spool: ``filament_detect`` gives the chip serial (CARD_UID) of the tag on each
  toolhead, kept in ``spool_tag``. A known serial is that spool and nothing else, so two spools of the same
  product keep separate balances; an unknown serial never auto-matches a spool that already has a tag.
  A tag nobody has seen before starts its own spool on the spot (``confirmed`` = 0 until the user says whether it
  was new or how much was left), so tracking needs no cataloguing step.
- A filament without a tag is never guessed: nothing tells two untagged spools apart, so when one appears on a
  toolhead the user says which spool it is (a new one, or one already known) and that hand load holds until the
  filament leaves the toolhead or the printer reports a different one.
- Deduction is per finished job and physical toolhead, from the slicer's per-filament grams mapped
  through ``extruder_map_table`` (filament index -> toolhead) captured while the job was printing.
  Moonraker's job history is the source of truth, which also catches up prints that ran while orca2d
  was closed; ``(printer, toolhead, job_ref)`` is unique so no job is charged twice.
"""

import json
import logging
import math
import re
import threading
import time
import urllib.error
import urllib.parse
from datetime import datetime, timezone

from .db import utcnow
from .journal import NotFound
from .moonraker import Moonraker, normalize_base_url

log = logging.getLogger("orca2d.inventory")

DENSITY = {"PETG": 1.27, "PLA": 1.24, "ABS": 1.04, "ASA": 1.07, "TPU": 1.21, "PA": 1.14, "PC": 1.20}
DEFAULT_DENSITY = 1.24
# CIE76 distance below which two colours count as "the same filament colour". ~2.3 is a just-noticeable
# difference; hand-entered hex codes (vendor page, photo) routinely land 5-10 away from the RFID value,
# while neighbouring catalogue colours (white vs ivory, black vs charcoal) sit ~15+ apart.
COLOR_DELTA_E = 12.0
ACTIVE_STATES = ("printing", "paused")
ENDED_STATES = ("complete", "cancelled", "error")
SPOOL_FIELDS = ("brand", "material", "sub_type", "color_name", "color_hex", "diameter_mm", "initial_g",
                "remaining_g", "price", "currency", "vendor", "purchased_at", "sku", "notes", "archived", "confirmed")
NUMERIC = {"diameter_mm", "initial_g", "remaining_g", "price"}


class PrinterError(Exception):
    """The printer answered, but not with what we asked for (HTTP error, unexpected JSON)."""


class PrinterUnreachable(PrinterError):
    """No answer: printer off, wrong address, timeout."""


# --- Moonraker access ------------------------------------------------------------------------------

def fetch_json(base_url, path, timeout=5.0, api_key=None):
    """GET base_url+path (path may carry its query) -> decoded JSON, with errors sorted into
    unreachable (retry later) vs. answered-but-unusable. Short timeout: this runs every poll."""
    try:
        return Moonraker(base_url, api_key=api_key, timeout=timeout).get_json(path)
    except urllib.error.HTTPError as error:
        raise PrinterError(f"HTTP {error.code} for {path}") from None
    except (urllib.error.URLError, OSError) as error:
        raise PrinterUnreachable(f"{base_url}: {getattr(error, 'reason', error)}") from None
    except ValueError as error:
        raise PrinterError(f"invalid JSON from {path}: {error}") from None


# --- small pure helpers ---------------------------------------------------------------------------

def _floats(value):
    """Per-filament numbers arrive as a list, a scalar, or a ',' / ';' separated string."""
    if value is None or value == "":
        return []
    if isinstance(value, (int, float)):
        return [float(value)]
    items = value if isinstance(value, list) else re.split(r"[;,]", str(value))
    out = []
    for item in items:
        try:
            out.append(float(item))
        except (TypeError, ValueError):
            out.append(0.0)
    return out


def _strs(value):
    if value is None:
        return []
    items = value if isinstance(value, list) else re.split(r"[;,]", str(value))
    return [str(v).strip() for v in items]


def density(material):
    material = (material or "").upper()
    for key, value in DENSITY.items():   # PETG before PLA/PC: longest-prefix-ish lookup
        if material.startswith(key):
            return value
    return DEFAULT_DENSITY


def mm_to_g(mm, diameter=1.75, material=None):
    return float(mm) * math.pi * (float(diameter or 1.75) / 2) ** 2 / 1000.0 * density(material)


def norm_hex(value):
    if value in (None, ""):
        return None
    text = str(value).strip().lstrip("#").upper()
    if len(text) == 8:
        text = text[:6]   # RRGGBBAA from the printer
    if not re.fullmatch(r"[0-9A-F]{6}", text):
        raise ValueError(f"color_hex must be 6 hex digits, got {value!r}")
    return text


def _lab(hex6):
    def lin(c):
        c /= 255.0
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    r, g, b = (lin(int(hex6[i:i + 2], 16)) for i in (0, 2, 4))
    x = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047
    y = 0.2126 * r + 0.7152 * g + 0.0722 * b
    z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883
    f = [t ** (1 / 3) if t > 0.008856 else 7.787 * t + 16 / 116 for t in (x, y, z)]
    return 116 * f[1] - 16, 500 * (f[0] - f[1]), 200 * (f[1] - f[2])


def delta_e(hex_a, hex_b):
    """CIE76 colour distance between two RRGGBB strings."""
    return math.dist(_lab(hex_a), _lab(hex_b))


def _epoch(iso):
    return datetime.fromisoformat(iso.replace("Z", "+00:00")).timestamp()


def _iso(epoch):
    if not epoch:
        return utcnow()
    return datetime.fromtimestamp(epoch, timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def norm_uid(value):
    """A tag's chip serial as upper-case hex, None without one. The U1 gives a list of bytes, 0 for no tag."""
    if isinstance(value, (list, tuple)):
        try:
            data = bytes(int(b) for b in value)
        except (TypeError, ValueError):
            return None
        return data.hex().upper() if any(data) else None
    if isinstance(value, str):
        text = re.sub(r"[\s:-]", "", value).upper()
        return text if re.fullmatch(r"(?:[0-9A-F]{2}){4,10}", text) and text.strip("0") else None
    return None


def _same(a, b):
    return not a or not b or str(a).strip().lower() == str(b).strip().lower()


def candidates_for(reported, spools):
    """Ids of spools that could be the filament the printer reports. The spool that owns the reported tag wins
    outright, then an exact sku; otherwise material must match, and brand / sub type / colour must match where
    both sides know them."""
    if not reported or not reported.get("exist"):
        return []
    uid = reported.get("tag_uid")
    if uid:
        owner = [s["id"] for s in spools if uid in (s.get("tags") or ())]
        if owner:
            return owner
        spools = [s for s in spools if not s.get("tags")]   # a new tag is not a spool that has another one
    sku = reported.get("sku")
    if sku:
        by_sku = [s["id"] for s in spools if s["sku"] and s["sku"] == sku]
        if by_sku:
            return by_sku
    out = []
    for s in spools:
        if s["sku"] and sku and s["sku"] != sku:
            continue
        if not reported.get("type") or (s["material"] or "").lower() != reported["type"].lower():
            continue
        if not (_same(s["brand"], reported.get("vendor")) and _same(s["sub_type"], reported.get("sub_type"))):
            continue
        if s["color_hex"] and reported.get("color_hex") and delta_e(s["color_hex"], reported["color_hex"]) > COLOR_DELTA_E:
            continue
        out.append(s["id"])
    return out


def toolhead_grams(meta, filament_used, completed, mapping, used, n_toolheads):
    """Grams per physical toolhead for one job -> ({toolhead: grams}, estimated)."""
    meta = meta or {}
    weights, mms = _floats(meta.get("filament_weight")), _floats(meta.get("filament_used_mm"))
    types, diams = _strs(meta.get("filament_type")), _floats(meta.get("filament_diameter")) or [1.75]
    pick = lambda seq, i, default: seq[i] if i < len(seq) and seq[i] else (seq[0] if seq and seq[0] else default)  # noqa: E731
    estimated = False
    per_filament = {i: w for i, w in enumerate(weights) if w > 0}
    if not per_filament and any(m > 0 for m in mms):
        per_filament = {i: mm_to_g(m, pick(diams, i, 1.75), pick(types, i, None)) for i, m in enumerate(mms) if m > 0}
        estimated = True
    by_toolhead = {}
    if per_filament:
        for i, grams in per_filament.items():
            toolhead = 0
            if n_toolheads > 1:
                mapped = mapping is not None and i < len(mapping)
                toolhead = int(mapping[i]) if mapped else i
                if not mapped or not 0 <= toolhead < n_toolheads:
                    toolhead, estimated = toolhead % n_toolheads, True
            by_toolhead[toolhead] = by_toolhead.get(toolhead, 0.0) + grams
    else:
        total = _floats(meta.get("filament_weight_total"))
        if total and total[0] > 0:
            total = total[0]
            estimated = n_toolheads > 1
        else:
            mm = (_floats(meta.get("filament_total")) or [filament_used or 0])[0]
            total, estimated = mm_to_g(mm, diams[0], pick(types, 0, None)), True
        targets = [0] if n_toolheads == 1 else [i for i, u in enumerate(used or []) if u and i < n_toolheads]
        if not targets or total <= 0:
            return {}, True
        by_toolhead = {t: total / len(targets) for t in targets}
    if not completed:
        planned_mm = (_floats(meta.get("filament_total")) or [sum(mms)])[0]
        if planned_mm > 0 and filament_used is not None:
            factor = max(0.0, min(1.0, float(filament_used) / planned_mm))
        elif filament_used:
            factor = min(1.0, mm_to_g(filament_used, diams[0], pick(types, 0, None)) / sum(by_toolhead.values()))
        else:
            factor = 0.0
        by_toolhead = {t: g * factor for t, g in by_toolhead.items()}
        estimated = True
    return {t: round(g, 2) for t, g in by_toolhead.items() if g > 0}, estimated


# --- the store ------------------------------------------------------------------------------------

class Inventory:
    def __init__(self, db, journal, fetch=fetch_json):
        self.db, self.journal = db, journal
        self.fetch = fetch            # fetch(base_url, path) -> JSON; replaced in tests
        self.sync_lock = threading.Lock()
        self.caught_up = set()        # printer ids whose history was read since this process started
        self._events, self._events_lock = [], threading.Lock()

    def _emit(self, kind, **data):
        with self._events_lock:
            self._events.append((kind, data))

    def drain_events(self):
        """Events produced by the last calls, for the app to publish on the hub."""
        with self._events_lock:
            events, self._events = self._events, []
        return events

    # -- spools

    def _spool_row(self, spool_id):
        row = self.db.one("SELECT * FROM spool WHERE id=?", (int(spool_id),))
        if row is None:
            raise NotFound(f"spool {spool_id}")
        return row

    def get_spool(self, spool_id):
        row = self._spool_row(spool_id)
        row["archived"] = bool(row["archived"])
        row["confirmed"] = bool(row["confirmed"])
        row["used_g"] = round(row["initial_g"] - row["remaining_g"], 2)
        row["cost_per_g"] = round(row["price"] / row["initial_g"], 5) if row["price"] is not None and row["initial_g"] else None
        row["tag_uids"] = [r["uid"] for r in self.db.query("SELECT uid FROM spool_tag WHERE spool_id=? ORDER BY created_at, uid",
                                                           (row["id"],))]
        return row

    def list_spools(self, include_archived=False):
        ids = self.db.query("SELECT id FROM spool" + ("" if include_archived else " WHERE archived=0")
                            + " ORDER BY archived, printer_id IS NULL, printer_id, toolhead, id")
        return [self.get_spool(r["id"]) for r in ids]

    @staticmethod
    def _clean(body):
        unknown = set(body) - set(SPOOL_FIELDS) - {"id", "used_g", "cost_per_g", "printer_id", "toolhead",
                                                  "created_at", "updated_at", "tag_uids"}
        if unknown:
            raise ValueError(f"unknown spool fields: {', '.join(sorted(unknown))}")
        values = {k: body[k] for k in SPOOL_FIELDS if k in body}
        for key in NUMERIC & set(values):
            if values[key] is not None or key != "price":
                values[key] = float(values[key])
                if values[key] < 0:
                    raise ValueError(f"{key} must not be negative")
        if "color_hex" in values:
            values["color_hex"] = norm_hex(values["color_hex"])
        if values.get("sku") is not None:
            values["sku"] = str(values["sku"]).strip() or None
        for key in ("archived", "confirmed"):
            if key in values:
                values[key] = int(bool(values[key]))
        for key in ("material", "currency", "notes"):
            if key in values and values[key] is None:
                raise ValueError(f"{key} must not be null")
        return values

    def create_spool(self, body):
        values = self._clean(body or {})
        values.setdefault("initial_g", 1000.0)
        if not values["initial_g"]:
            raise ValueError("initial_g must be positive")
        remaining = values.pop("remaining_g", None)
        remaining = values["initial_g"] if remaining is None else remaining
        now = utcnow()
        values.update(remaining_g=values["initial_g"], created_at=now, updated_at=now)
        with self.db.transaction() as conn:
            cur = conn.execute(f"INSERT INTO spool({', '.join(values)}) VALUES ({', '.join('?' * len(values))})",
                               tuple(values.values()))
            spool_id = cur.lastrowid
            if remaining != values["initial_g"]:   # a part-used spool: the opening balance is a ledger row
                self._ledger(conn, spool_id, values["initial_g"] - remaining, "adjust", note="opening balance")
        self._emit("inventory.spool", id=spool_id, event="created")
        self.rematch_all()
        return self.get_spool(spool_id)

    def update_spool(self, spool_id, body):
        row = self._spool_row(spool_id)
        values = self._clean(body or {})
        target = values.pop("remaining_g", None)
        tags = None
        if isinstance(body, dict) and "tag_uids" in body:
            tags = [norm_uid(u) for u in body["tag_uids"] or []]
            if None in tags:
                raise ValueError("tag_uids must be hex chip serials")
        with self.db.transaction() as conn:
            if tags is not None:
                conn.execute("DELETE FROM spool_tag WHERE spool_id=?", (row["id"],))
                for uid in tags:
                    self._bind(conn, row["id"], uid)
            if "initial_g" in values:   # keep remaining = initial - ledger: a new net weight shifts both
                if not values["initial_g"]:
                    raise ValueError("initial_g must be positive")
                values["remaining_g"] = row["remaining_g"] + values["initial_g"] - row["initial_g"]
            if values:
                values["updated_at"] = utcnow()
                conn.execute(f"UPDATE spool SET {', '.join(f'{k}=?' for k in values)} WHERE id=?",
                             (*values.values(), row["id"]))
            if values.get("archived"):
                self._unload(conn, row["id"])
            if target is not None:
                current = conn.execute("SELECT remaining_g FROM spool WHERE id=?", (row["id"],)).fetchone()[0]
                if abs(current - target) > 1e-9:
                    self._ledger(conn, row["id"], current - target, "adjust", note="edited")
        self._emit("inventory.spool", id=row["id"], event="updated")
        self.rematch_all()
        return self.get_spool(row["id"])

    def delete_spool(self, spool_id, hard=False):
        row = self._spool_row(spool_id)
        with self.db.transaction() as conn:
            if hard:
                conn.execute("DELETE FROM spool WHERE id=?", (row["id"],))
            else:
                self._unload(conn, row["id"])
                conn.execute("UPDATE spool SET archived=1, updated_at=? WHERE id=?", (utcnow(), row["id"]))
        self._emit("inventory.spool", id=row["id"], event="deleted" if hard else "archived")
        self.rematch_all()
        return {"ok": True, "id": row["id"], "hard": bool(hard)}

    def _ledger(self, conn, spool_id, grams, kind, print_id=None, printer_id=None, toolhead=None, job_ref=None,
                estimated=False, note="", at=None):
        """Insert a ledger row and move the balance with it. False when the job was already charged."""
        cur = conn.execute(
            "INSERT OR IGNORE INTO spool_usage(spool_id, at, grams, kind, print_id, printer_id, toolhead, job_ref, "
            "estimated, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (spool_id, at or utcnow(), round(grams, 2), kind, print_id, printer_id, toolhead, job_ref,
             int(bool(estimated)), note))
        if cur.rowcount == 0:
            return False
        conn.execute("UPDATE spool SET remaining_g=round(remaining_g-?, 2), updated_at=? WHERE id=?",
                     (round(grams, 2), utcnow(), spool_id))
        return True

    def weigh(self, spool_id, remaining_g):
        row = self._spool_row(spool_id)
        target = float(remaining_g)
        if target < 0:
            raise ValueError("remaining_g must not be negative")
        with self.db.transaction() as conn:
            self._ledger(conn, row["id"], row["remaining_g"] - target, "weigh",
                         note=f"weighed {target:g} g (was {row['remaining_g']:g} g)")
            conn.execute("UPDATE spool SET confirmed=1 WHERE id=?", (row["id"],))   # the user has said what is on it
        self._emit("inventory.spool", id=row["id"], event="weighed")
        return self.get_spool(row["id"])

    def usage(self, spool_id):
        self._spool_row(spool_id)
        rows = self.db.query("SELECT * FROM spool_usage WHERE spool_id=? ORDER BY at DESC, id DESC", (int(spool_id),))
        for row in rows:
            row["estimated"] = bool(row["estimated"])
        return rows

    # -- load / unload

    def _unload(self, conn, spool_id):
        conn.execute("UPDATE spool SET printer_id=NULL, toolhead=NULL, updated_at=? WHERE id=? AND printer_id IS NOT NULL",
                     (utcnow(), spool_id))

    def _place(self, conn, spool_id, printer_id, toolhead):
        conn.execute("UPDATE spool SET printer_id=NULL, toolhead=NULL, updated_at=? WHERE printer_id=? AND toolhead=?",
                     (utcnow(), printer_id, toolhead))
        conn.execute("UPDATE spool SET printer_id=?, toolhead=?, updated_at=? WHERE id=?",
                     (printer_id, toolhead, utcnow(), spool_id))

    def _pin(self, conn, printer_id, toolhead):
        conn.execute("INSERT INTO toolhead_state(printer_id, toolhead, pinned, updated_at) VALUES (?, ?, 1, ?) "
                     "ON CONFLICT(printer_id, toolhead) DO UPDATE SET pinned=1", (printer_id, toolhead, utcnow()))

    def _bind(self, conn, spool_id, uid):
        """This tag is this spool (and no other spool's any more)."""
        conn.execute("INSERT INTO spool_tag(uid, spool_id, created_at) VALUES (?, ?, ?) "
                     "ON CONFLICT(uid) DO UPDATE SET spool_id=excluded.spool_id", (uid, spool_id, utcnow()))

    def _start_spool(self, conn, reported, weight_g, printer_id, toolhead):
        """A spool for a tagged filament seen for the first time, loaded where its tag was read. -> its id."""
        sku = reported.get("sku")
        if sku and sku.isdigit() and int(sku) >= 900000:   # 9xxxxx looks like a generic code shared by different spools
            sku = None
        initial = float(weight_g) if weight_g and weight_g > 0 else 1000.0
        now = utcnow()
        cur = conn.execute(
            "INSERT INTO spool(brand, material, sub_type, color_hex, sku, initial_g, remaining_g, confirmed, created_at, "
            "updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)",
            (reported.get("vendor"), reported["type"], reported.get("sub_type"), reported.get("color_hex"), sku,
             initial, initial, now, now))
        self._place(conn, cur.lastrowid, printer_id, toolhead)
        self._bind(conn, cur.lastrowid, reported["tag_uid"])
        log.info("started spool %d for tag %s on printer %d toolhead %d", cur.lastrowid, reported["tag_uid"], printer_id, toolhead)
        return cur.lastrowid

    def load(self, spool_id, printer_id, toolhead):
        row = self._spool_row(spool_id)
        if row["archived"]:
            raise ValueError("cannot load an archived spool")
        printer_id, toolhead, dropped = int(printer_id), int(toolhead), None
        if toolhead < 0:
            raise ValueError("toolhead must be >= 0")
        if self.db.one("SELECT id FROM printer WHERE id=?", (printer_id,)) is None:
            raise NotFound(f"printer {printer_id}")
        with self.db.transaction() as conn:
            if row["printer_id"] is not None:
                self._pin(conn, row["printer_id"], row["toolhead"])   # its old toolhead was changed by hand too
            self._place(conn, row["id"], printer_id, toolhead)
            self._pin(conn, printer_id, toolhead)
            seen = conn.execute("SELECT tag_uid FROM toolhead_state WHERE printer_id=? AND toolhead=? AND exist=1",
                                (printer_id, toolhead)).fetchone()
            if seen and seen[0]:   # loaded by hand onto a tagged filament: the user says this tag is this spool
                guess = conn.execute("SELECT s.id FROM spool_tag t JOIN spool s ON s.id = t.spool_id WHERE t.uid=? AND s.id<>? "
                                     "AND s.confirmed=0 AND NOT EXISTS (SELECT 1 FROM spool_usage u WHERE u.spool_id = s.id)",
                                     (seen[0], row["id"])).fetchone()
                self._bind(conn, row["id"], seen[0])
                if guess:   # the spool started for this tag was never used or confirmed: it was this one all along
                    conn.execute("DELETE FROM spool WHERE id=?", (guess[0],))
                    dropped = guess[0]
        self._emit("inventory.spool", id=row["id"], event="loaded")
        if dropped:
            self._emit("inventory.spool", id=dropped, event="deleted")
        self.rematch(printer_id)
        if row["printer_id"] not in (None, printer_id):
            self.rematch(row["printer_id"])
        return self.get_spool(row["id"])

    def unload(self, spool_id):
        row = self._spool_row(spool_id)
        if row["printer_id"] is not None:
            with self.db.transaction() as conn:
                self._unload(conn, row["id"])
                self._pin(conn, row["printer_id"], row["toolhead"])
            self._emit("inventory.spool", id=row["id"], event="unloaded")
            self.rematch(row["printer_id"])
        return self.get_spool(row["id"])

    # -- toolheads and matching

    def toolheads(self, printer_id=None):
        rows = self.db.query(
            "SELECT t.*, p.name AS printer_name, s.id AS spool_id FROM toolhead_state t "
            "JOIN printer p ON p.id = t.printer_id "
            "LEFT JOIN spool s ON s.printer_id = t.printer_id AND s.toolhead = t.toolhead "
            + ("WHERE t.printer_id=? " if printer_id is not None else "") + "ORDER BY t.printer_id, t.toolhead",
            (printer_id,) if printer_id is not None else ())
        return [{"printer_id": r["printer_id"], "printer_name": r["printer_name"], "toolhead": r["toolhead"],
                 "reported": None if r["exist"] is None else {
                     "vendor": r["vendor"], "type": r["type"], "sub_type": r["sub_type"],
                     "color_hex": r["color_hex"], "sku": r["sku"], "exist": bool(r["exist"]),
                     "tag_uid": r["tag_uid"]},
                 "spool_id": r["spool_id"], "status": r["status"], "candidates": json.loads(r["candidates_json"])}
                for r in rows]

    def rematch_all(self):
        for row in self.db.query("SELECT DISTINCT printer_id FROM toolhead_state"):
            self.rematch(row["printer_id"])

    def rematch(self, printer_id):
        """Re-derive every toolhead's status from the stored report; auto-load unique matches."""
        states = self.db.query("SELECT * FROM toolhead_state WHERE printer_id=?", (printer_id,))
        states.sort(key=lambda s: (s["exist"] != 0, s["toolhead"]))   # free empties first: a moved spool can follow
        for state in states:
            with self.db.transaction() as conn:
                spools = [dict(zip(("id", "material", "brand", "sub_type", "color_hex", "sku", "printer_id", "toolhead"), r))
                          for r in conn.execute("SELECT id, material, brand, sub_type, color_hex, sku, "
                                                "printer_id, toolhead FROM spool WHERE archived=0")]
                tags = {}
                for uid, spool_id in conn.execute("SELECT uid, spool_id FROM spool_tag"):
                    tags.setdefault(spool_id, set()).add(uid)
                for s in spools:
                    s["tags"] = tags.get(s["id"], set())
                th = state["toolhead"]
                loaded = next((s["id"] for s in spools if s["printer_id"] == printer_id and s["toolhead"] == th), None)
                reported = None if state["exist"] is None else {
                    "exist": bool(state["exist"]), "vendor": state["vendor"], "type": state["type"],
                    "sub_type": state["sub_type"], "color_hex": state["color_hex"], "sku": state["sku"],
                    "tag_uid": state["tag_uid"]}
                candidates, new_loaded, started = [], loaded, None
                if reported is None:
                    status = "matched" if loaded else "unknown"
                elif not reported["exist"]:
                    status, new_loaded = "empty", None
                    if loaded:
                        self._unload(conn, loaded)
                else:
                    uid = reported["tag_uid"]
                    owner = next((s["id"] for s in spools if uid and uid in s["tags"]), None)
                    matches = candidates_for(reported, spools)
                    if loaded and loaded not in matches and not state["pinned"] and (owner or tags.get(loaded)):
                        # the tags say another spool is here now: the one that was loaded has left this toolhead
                        self._unload(conn, loaded)
                        new_loaded = None
                    shelf = {s["id"] for s in spools if s["printer_id"] is None}
                    free = [i for i in matches if i in shelf]
                    if loaded in matches:
                        status = "matched"
                    elif owner and not state["pinned"]:   # its tag is here, so the spool is, wherever it was last seen
                        status, new_loaded = "matched", owner
                        self._place(conn, owner, printer_id, th)
                    elif uid and len(free) == 1 and not state["pinned"]:   # without a tag the user is asked instead
                        status, new_loaded = "matched", free[0]
                        self._place(conn, free[0], printer_id, th)
                    elif matches:
                        status, candidates = "ambiguous", free or matches
                    elif uid and not state["pinned"] and reported.get("type"):
                        # a tag nobody has seen: a spool of its own from now on, full until the user says otherwise
                        new_loaded = self._start_spool(conn, reported, state["tag_weight_g"], printer_id, th)
                        status, owner, started = "matched", new_loaded, new_loaded
                    else:
                        status = "unknown"
                    learn = new_loaded if status == "matched" or state["pinned"] else None
                    if uid and learn and not owner and not tags.get(learn):
                        self._bind(conn, learn, uid)   # first time this spool's tag is seen: remember it
                        self._emit("inventory.spool", id=learn, event="tagged", tag_uid=uid)
                cand_json = json.dumps(candidates)
                if (status, cand_json) != (state["status"], state["candidates_json"]):
                    conn.execute("UPDATE toolhead_state SET status=?, candidates_json=?, updated_at=? "
                                 "WHERE printer_id=? AND toolhead=?", (status, cand_json, utcnow(), printer_id, th))
            if new_loaded != loaded or (status, cand_json) != (state["status"], state["candidates_json"]):
                self._emit("inventory.toolhead", printer_id=printer_id, toolhead=th, status=status, spool_id=new_loaded)
            if new_loaded != loaded:
                if loaded:
                    self._emit("inventory.spool", id=loaded, event="unloaded", auto=True)
                if started:
                    self._emit("inventory.spool", id=started, event="created", auto=True)
                if new_loaded:
                    self._emit("inventory.spool", id=new_loaded, event="loaded", auto=True)
                    log.info("auto-loaded spool %d on printer %d toolhead %d", new_loaded, printer_id, th)

    # -- printers and sync

    def printer_for_url(self, base_url, name=None):
        """Find-or-create a printer by its normalized Moonraker URL (the same row the backfill uses)."""
        printer_id = self.journal.printer_for_host(normalize_base_url(base_url), name)
        return self.db.one("SELECT * FROM printer WHERE id=?", (printer_id,))

    def moonraker_printers(self):
        return self.db.query("SELECT * FROM printer WHERE host LIKE 'http://%' OR host LIKE 'https://%' ORDER BY id")

    def sync_all(self):
        """One sync of every Moonraker printer; unreachable ones are skipped. -> (items, failures)."""
        failures = []
        for printer in self.moonraker_printers():
            try:
                self.sync_printer(printer)
            except PrinterError as error:
                failures.append({"printer_id": printer["id"], "detail": str(error)})
                log.debug("sync of printer %s failed: %s", printer["id"], error)
        return self.toolheads(), failures

    def sync_printer(self, printer, force_history=False):
        with self.sync_lock:
            return self._sync(printer, force_history)

    def _sync(self, printer, force_history):
        pid, base = printer["id"], printer["host"]
        status = (self.fetch(base, "/printer/objects/query?print_task_config&print_stats&filament_detect").get("result") or {}).get("status") or {}
        config, stats = status.get("print_task_config"), status.get("print_stats") or {}
        detect = (status.get("filament_detect") or {}).get("info")
        detect = detect if isinstance(detect, list) else []
        sync = self.db.one("SELECT * FROM printer_sync WHERE printer_id=?", (pid,))
        if sync is None:
            created = self.db.one("SELECT MIN(created_at) AS t FROM spool WHERE archived=0")["t"]
            sync = {"printer_id": pid, "last_end_time": _epoch(created) if created else time.time()}
            self.db.execute("INSERT INTO printer_sync(printer_id, last_end_time, updated_at) VALUES (?, ?, ?)",
                            (pid, sync["last_end_time"], utcnow()))
            sync = self.db.one("SELECT * FROM printer_sync WHERE printer_id=?", (pid,))
        state, filename = stats.get("state"), stats.get("filename")
        n = len(config["filament_type"]) if config and config.get("filament_type") else 1

        # 1. snapshot the filament -> toolhead map while a job prints (it is what the job really used)
        if state in ACTIVE_STATES and config:
            sync.update(job_filename=filename, map_json=json.dumps(config.get("extruder_map_table")),
                        used_json=json.dumps(config.get("extruders_used")))

        # 2. charge finished jobs (before matching: a swap right after the print must not take the bill)
        ended = sync["last_state"] in ACTIVE_STATES and state in ENDED_STATES
        stored_state = state
        if force_history or ended or pid not in self.caught_up:
            try:
                handled = self._catch_up(printer, sync, config, stats, n)
                self.caught_up.add(pid)
                if ended and filename not in handled:
                    stored_state = sync["last_state"]   # history lags the state change: look again next sync
            except PrinterUnreachable:
                raise
            except PrinterError as error:   # no [history] component: charge the job print_stats just ended
                log.info("printer %d history unavailable (%s); using print_stats", pid, error)
                self.caught_up.add(pid)
                if ended:
                    self._charge_from_stats(printer, sync, config, stats, n)

        # 3. remember what each toolhead reports, then match
        with self.db.transaction() as conn:
            now = utcnow()
            for th in range(n):
                rep = self._reported(config, th)
                info = detect[th] if th < len(detect) and isinstance(detect[th], dict) else {}
                uid = norm_uid(info.get("CARD_UID")) if rep["exist"] else None
                weight = info.get("WEIGHT") if uid and isinstance(info.get("WEIGHT"), (int, float)) and info.get("WEIGHT") > 0 else None
                old = conn.execute("SELECT exist, vendor, type, sub_type, color_hex, sku, tag_uid FROM toolhead_state "
                                   "WHERE printer_id=? AND toolhead=?", (pid, th)).fetchone()
                values = (rep["exist"], rep["vendor"], rep["type"], rep["sub_type"], rep["color_hex"], rep["sku"], uid)
                if old is None:
                    conn.execute("INSERT INTO toolhead_state(printer_id, toolhead, exist, vendor, type, sub_type, "
                                 "color_hex, sku, tag_uid, tag_weight_g, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                                 (pid, th, *values, weight, now))
                elif tuple(old) != values:
                    # a different filament: the user's pin no longer applies. A tag first read on the same filament
                    # (old rows have none) is not a change.
                    same = tuple(old)[:6] == values[:6] and old[6] is None
                    if not same and rep["exist"] and not uid:
                        # another untagged filament on this toolhead: the spool that was loaded by hand is not it
                        conn.execute("UPDATE spool SET printer_id=NULL, toolhead=NULL, updated_at=? WHERE printer_id=? AND "
                                     "toolhead=? AND NOT EXISTS (SELECT 1 FROM spool_tag t WHERE t.spool_id = spool.id)",
                                     (now, pid, th))
                    conn.execute("UPDATE toolhead_state SET exist=?, vendor=?, type=?, sub_type=?, color_hex=?, sku=?, "
                                 "tag_uid=?, tag_weight_g=?, pinned=CASE WHEN ? THEN pinned ELSE 0 END, updated_at=? "
                                 "WHERE printer_id=? AND toolhead=?", (*values, weight, int(same), now, pid, th))
            conn.execute("DELETE FROM toolhead_state WHERE printer_id=? AND toolhead>=?", (pid, n))
            conn.execute("UPDATE printer_sync SET last_end_time=?, last_job_id=?, last_state=?, last_filename=?, "
                         "job_filename=?, map_json=?, used_json=?, updated_at=? WHERE printer_id=?",
                         (sync["last_end_time"], sync["last_job_id"], stored_state, filename, sync["job_filename"],
                          sync["map_json"], sync["used_json"], now, pid))
            conn.execute("UPDATE printer SET online=1, last_seen=? WHERE id=?", (now, pid))
        self.rematch(pid)
        return self.toolheads(pid)

    @staticmethod
    def _reported(config, th):
        if not config:
            return dict.fromkeys(("exist", "vendor", "type", "sub_type", "color_hex", "sku"))

        def at(key):
            seq = config.get(key)
            return seq[th] if isinstance(seq, list) and th < len(seq) else None
        try:
            color = norm_hex(at("filament_color_rgba"))
        except ValueError:
            color = None
        sku = at("filament_sku")
        exist = at("filament_exist")
        return {"exist": int(bool(exist)) if exist is not None else 1, "vendor": at("filament_vendor") or None,
                "type": at("filament_type") or None, "sub_type": at("filament_sub_type") or None,
                "color_hex": color, "sku": str(sku) if sku not in (None, "", 0, "0") else None}

    def _mapping_for(self, sync, config, stats, job_filename, newest):
        """The filament -> toolhead map for a job: the snapshot taken while it printed, else the printer's
        current map if it still shows that file, else None (identity, estimated)."""
        if config is None:
            return [0], [True]
        if newest and sync.get("map_json") and sync.get("job_filename") == job_filename:
            return json.loads(sync["map_json"]), json.loads(sync.get("used_json") or "null")
        if stats.get("filename") == job_filename and config.get("extruder_map_table"):
            return config.get("extruder_map_table"), config.get("extruders_used")
        return None, config.get("extruders_used") if stats.get("filename") == job_filename else None

    def _catch_up(self, printer, sync, config, stats, n):
        since = sync["last_end_time"] or 0
        # newest 50, filtered on end_time here: Moonraker's ?since= compares start_time, which would drop
        # a job that started before the cursor (e.g. the spool was catalogued mid-print) but ended after it
        jobs = (self.fetch(printer["host"], "/server/history/list?limit=50&order=desc")
                .get("result") or {}).get("jobs") or []
        finished = [j for j in jobs if j.get("status") != "in_progress" and (j.get("end_time") or 0) > since]
        finished.sort(key=lambda j: j.get("end_time") or 0)
        handled = []
        for k, job in enumerate(finished):
            mapping, used = self._mapping_for(sync, config, stats, job.get("filename"), k == len(finished) - 1)
            self._charge(printer, n, job_ref=str(job.get("job_id")), filename=job.get("filename"),
                         completed=job.get("status") == "completed", end_time=job.get("end_time"),
                         filament_used=job.get("filament_used"), meta=job.get("metadata"),
                         mapping=mapping, used=used, status=job.get("status"))
            sync["last_end_time"], sync["last_job_id"] = job.get("end_time"), str(job.get("job_id"))
            handled.append(job.get("filename"))
        return handled

    def _charge_from_stats(self, printer, sync, config, stats, n):
        name = stats.get("filename")
        quoted = urllib.parse.quote(name or "")
        meta = (self.fetch(printer["host"], f"/server/files/metadata?filename={quoted}").get("result") or {}) if name else {}
        mapping, used = self._mapping_for(sync, config, stats, name, True)
        start = meta.get("print_start_time") or 0
        self._charge(printer, n, job_ref=f"file:{name}:{int(start)}", filename=name,
                     completed=stats.get("state") == "complete", end_time=time.time(),
                     filament_used=stats.get("filament_used"), meta=meta, mapping=mapping, used=used,
                     status=stats.get("state"))

    def _charge(self, printer, n, job_ref, filename, completed, end_time, filament_used, meta, mapping, used, status):
        grams, estimated = toolhead_grams(meta, filament_used, completed, mapping, used, n)
        if not grams:
            return
        pid = printer["id"]
        link = self.db.one("SELECT id FROM print WHERE printer_id=? AND (remote_job_id=? OR upload_name=?) "
                           "ORDER BY remote_job_id IS ? DESC, id DESC LIMIT 1", (pid, job_ref, filename, job_ref))
        for th, g in sorted(grams.items()):
            with self.db.transaction() as conn:
                spool = conn.execute("SELECT id, created_at FROM spool WHERE printer_id=? AND toolhead=?",
                                     (pid, th)).fetchone()
                if spool is None or (end_time and end_time < _epoch(spool[1])):
                    continue   # nothing loaded, or the job ended before this spool was catalogued
                charged = self._ledger(conn, spool[0], g, "print", print_id=link and link["id"], printer_id=pid,
                                       toolhead=th, job_ref=job_ref, estimated=estimated, at=_iso(end_time),
                                       note=f"{filename or 'job'} ({status})")
            if charged:
                self._emit("inventory.spool", id=spool[0], event="usage", grams=g, job_ref=job_ref)
                log.info("printer %d toolhead %d: %.2f g from spool %d for %s", pid, th, g, spool[0], job_ref)
