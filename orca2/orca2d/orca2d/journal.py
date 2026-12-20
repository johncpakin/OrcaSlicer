# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Orca v2 contributors
"""Print journal: turn lifecycle events from the plugin into slice / print rows.

Events arrive separately and in order: SlicingJobComplete -> GCodeExportFinished -> Upload* ->
PrintJob*/PrintStateChanged. Each one is stored raw in ``event`` first, then interpreted. The rules
that link them are deliberately simple for Phase 1 and are all in this file:

- an export attaches to the newest slice from the last LINK_WINDOW that has no G-code yet;
- an upload attaches to the slice whose G-code it is (by path, then by content hash), else the newest;
- print state attaches to the newest open print with the same file name on the same printer.
"""

import json
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlparse

from . import gcode as gcode_mod
from .blobs import sha256_file
from .db import utcnow
from .diff import diff_configs

LINK_WINDOW = timedelta(hours=2)
FINAL_STATES = {"complete", "cancelled", "error", "interrupted"}
# raw printer/agent states -> print.state (BLUEPRINT §5). Moonraker print_stats.state and Orca's
# PrintStateChanged strings both land here; unknown states are kept in the event row only.
STATE_MAP = {
    "uploaded": "uploaded",
    "printing": "printing", "running": "printing", "started": "printing", "paused": "printing",
    "prepare": "printing", "resumed": "printing", "pause": "printing", "in_progress": "printing",
    "complete": "complete", "completed": "complete", "finished": "complete", "finish": "complete",
    "success": "complete",
    "cancelled": "cancelled", "canceled": "cancelled", "stopped": "cancelled", "aborted": "cancelled",
    "error": "error", "failed": "error", "failure": "error",
    "interrupted": "interrupted", "klippy_shutdown": "interrupted", "disconnected": "interrupted",
    "klippy_disconnect": "interrupted", "server_exit": "interrupted",
}

SLICE_SUMMARY_COLS = (
    "id, created_at, trigger, project_path, plate_index, gcode_blob_sha256, gcode_path, orca_version, "
    "printer_settings_id, print_settings_id, filament_settings_ids_json, est_time_s, filament_used_g, "
    "filament_used_m, config_hash, config_source")


class NotFound(LookupError):
    pass


def _cutoff():
    return (datetime.now(timezone.utc) - LINK_WINDOW).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _json(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, default=str)


class Journal:
    def __init__(self, db, blobs):
        self.db = db
        self.blobs = blobs

    # --- raw events ---------------------------------------------------------------------------

    def record_event(self, kind, payload):
        cur = self.db.execute("INSERT INTO event(received_at, kind, payload_json) VALUES (?, ?, ?)",
                              (utcnow(), kind, _json(payload)))
        return cur.lastrowid

    def _finish_event(self, event_id, slice_id=None, print_id=None, error=None):
        self.db.execute("UPDATE event SET slice_id=?, print_id=?, error=? WHERE id=?",
                        (slice_id, print_id, error, event_id))

    def ingest(self, kind, payload):
        """Store and interpret one event. Returns {"event_id", "slice_id"?, "print_id"?, ...}."""
        payload = payload if isinstance(payload, dict) else {"data": payload}
        handler = getattr(self, "_on_" + kind)
        event_id = self.record_event(kind, payload)
        try:
            result = handler(payload) or {}
        except Exception as error:
            self._finish_event(event_id, error=f"{type(error).__name__}: {error}")
            raise
        self._finish_event(event_id, result.get("slice_id"), result.get("print_id"), result.get("warning"))
        return dict(result, event_id=event_id)

    # --- slices -------------------------------------------------------------------------------

    def _capture(self, payload):
        """Fields for a slice row from a G-code path (preferred) or a full_config snapshot."""
        fields, warning = {}, None
        path = payload.get("gcode_path")
        if path and Path(path).is_file():
            parsed = gcode_mod.parse_gcode(path)
            sha, _ = self.blobs.put_file(path, mime="text/x.gcode")
            fields.update(
                gcode_blob_sha256=sha, gcode_path=str(path), config_source="gcode",
                resolved_config_json=_json(parsed["config"]), config_hash=parsed["config_hash"],
                orca_version=parsed["orca_version"], printer_settings_id=parsed["printer_settings_id"],
                print_settings_id=parsed["print_settings_id"],
                filament_settings_ids_json=_json(parsed["filament_settings_ids"]),
                est_time_s=parsed["est_time_s"], filament_used_g=parsed["filament_used_g"],
                filament_used_m=parsed["filament_used_m"], stats_json=_json(parsed["stats"]))
        else:
            if path:
                warning = f"gcode_path not found: {path}"
                fields["gcode_path"] = str(path)
            config = payload.get("full_config")
            if isinstance(config, dict) and config:
                config = {str(k): v if isinstance(v, str) else _json(v) for k, v in config.items()}
                fields.update(
                    config_source="full_config", resolved_config_json=_json(config),
                    config_hash=gcode_mod.config_hash(config),
                    printer_settings_id=gcode_mod._scalar(config.get("printer_settings_id")),
                    print_settings_id=gcode_mod._scalar(config.get("print_settings_id")),
                    filament_settings_ids_json=_json(gcode_mod.split_values(config.get("filament_settings_id"))))
        for key in ("orca_version", "est_time_s", "filament_used_g", "filament_used_m"):
            if payload.get(key) is not None and fields.get(key) is None:
                fields[key] = payload[key]
        if payload.get("project_path"):
            fields["project_path"] = payload["project_path"]
        if payload.get("plate_index") is not None:
            fields["plate_index"] = int(payload["plate_index"])
        return fields, warning

    def _insert_slice(self, trigger, fields, part_version_ids=()):
        fields = {"created_at": utcnow(), **fields, "trigger": trigger}   # a backfill dates its slices
        cols = ", ".join(fields)
        with self.db.transaction() as conn:
            cur = conn.execute(f"INSERT INTO slice({cols}) VALUES ({', '.join('?' * len(fields))})",
                               tuple(fields.values()))
            slice_id = cur.lastrowid
            for pv in part_version_ids or ():
                conn.execute("INSERT OR IGNORE INTO slice_part(slice_id, part_version_id) VALUES (?, ?)",
                             (slice_id, int(pv)))
        return slice_id

    def _update_slice(self, slice_id, fields):
        if fields:
            sets = ", ".join(f"{k}=?" for k in fields)
            self.db.execute(f"UPDATE slice SET {sets} WHERE id=?", (*fields.values(), slice_id))

    def _on_slice(self, payload):
        trigger = payload.get("trigger") or "slice"
        if trigger not in ("slice", "export", "upload", "cli"):
            raise ValueError(f"unknown trigger {trigger!r}")
        fields, warning = self._capture(payload)
        sha = fields.get("gcode_blob_sha256")
        if sha:
            # The same G-code reported again for this plate (a repeated event, or a re-slice that changed nothing):
            # keep the newest row for the plate instead of adding an identical one.
            newest = self.db.one("SELECT id, gcode_blob_sha256 FROM slice WHERE plate_index IS ? ORDER BY id DESC LIMIT 1",
                                 (fields.get("plate_index"),))
            if newest and newest["gcode_blob_sha256"] == sha:
                for pv in payload.get("part_version_ids") or ():
                    self.db.execute("INSERT OR IGNORE INTO slice_part(slice_id, part_version_id) VALUES (?, ?)",
                                    (newest["id"], int(pv)))
                return {"slice_id": newest["id"], "duplicate": True, "warning": warning,
                        "config_source": fields.get("config_source")}
        slice_id = self._insert_slice(trigger, fields, payload.get("part_version_ids"))
        return {"slice_id": slice_id, "warning": warning, "config_source": fields.get("config_source")}

    def _on_export(self, payload):
        fields, warning = self._capture(payload)
        if not fields.get("gcode_blob_sha256"):
            raise ValueError(warning or "export event needs an existing gcode_path")
        # the same bytes already captured (e.g. the slice event carried this path): reuse that row
        same = self.db.one("SELECT id FROM slice WHERE gcode_blob_sha256=? ORDER BY id DESC LIMIT 1",
                           (fields["gcode_blob_sha256"],))
        target = same or self.db.one(
            "SELECT id FROM slice WHERE gcode_blob_sha256 IS NULL AND trigger='slice' AND created_at>=? "
            "AND (plate_index IS NULL OR ? IS NULL OR plate_index=?) ORDER BY id DESC LIMIT 1",
            (_cutoff(), fields.get("plate_index"), fields.get("plate_index")))
        if target:
            fields["trigger"] = "export"
            self._update_slice(target["id"], fields)
            return {"slice_id": target["id"], "linked": True, "warning": warning}
        return {"slice_id": self._insert_slice("export", fields), "linked": False, "warning": warning}

    def _on_project_saved(self, payload):
        path = payload.get("project_path")
        if not path:
            raise ValueError("project_path is required")
        result = {"project_blob_sha256": None}
        if Path(path).is_file():
            sha, _ = self.blobs.put_file(path, mime="model/3mf")
            result["project_blob_sha256"] = sha
            target = self.db.one(
                "SELECT id FROM slice WHERE project_blob_sha256 IS NULL AND created_at>=? "
                "AND (project_path IS NULL OR project_path=?) ORDER BY id DESC LIMIT 1", (_cutoff(), path))
            if target:
                self._update_slice(target["id"], {"project_path": path, "project_blob_sha256": sha})
                result["slice_id"] = target["id"]
        else:
            result["warning"] = f"project file not found: {path}"
        return result

    # --- printers and prints ------------------------------------------------------------------

    def _printer_id(self, printer):
        if not printer:
            return None
        if isinstance(printer, str):
            printer = {"serial": printer}
        serial = printer.get("serial") or printer.get("id") or printer.get("dev_id")
        name, host = printer.get("name"), printer.get("host")
        if serial:
            row = self.db.one("SELECT id FROM printer WHERE serial=?", (str(serial),))
            if row is None:
                # Snapmaker/Moonraker printers report their address as the serial: reuse the printer added by address
                same = self._printer_at_address(serial)
                if same is not None:
                    return self._fill_printer(same, {"name": name, "kind": printer.get("kind"), "agent": printer.get("agent")})
        else:
            row = self.db.one("SELECT id FROM printer WHERE serial IS NULL AND name IS ? AND host IS ?", (name, host))
        values = {"name": name, "kind": printer.get("kind"), "host": host, "agent": printer.get("agent")}
        if row:
            sets = {k: v for k, v in values.items() if v is not None}
            if sets:
                self.db.execute(f"UPDATE printer SET {', '.join(f'{k}=?' for k in sets)} WHERE id=?",
                                (*sets.values(), row["id"]))
            return row["id"]
        cur = self.db.execute("INSERT INTO printer(name, kind, host, serial, agent) VALUES (?, ?, ?, ?, ?)",
                              (name, values["kind"], host, str(serial) if serial else None, values["agent"]))
        return cur.lastrowid

    def _slice_for_file(self, path):
        if path:
            row = self.db.one("SELECT id FROM slice WHERE gcode_path=? ORDER BY id DESC LIMIT 1", (str(path),))
            if row is None and os.sep not in str(path):
                # Orca's UploadStarted/Finished carry only the file name of the sliced (temp) G-code
                row = self.db.one("SELECT id FROM slice WHERE gcode_path LIKE ? ESCAPE '\\' ORDER BY id DESC LIMIT 1",
                                  ("%" + os.sep + str(path).replace("%", "\\%").replace("_", "\\_"),))
            if row:
                return row["id"]
            if Path(path).is_file():
                row = self.db.one("SELECT id FROM slice WHERE gcode_blob_sha256=? ORDER BY id DESC LIMIT 1",
                                  (sha256_file(path),))
                if row:
                    return row["id"]
        row = self.db.one("SELECT id FROM slice WHERE created_at>=? ORDER BY id DESC LIMIT 1", (_cutoff(),))
        return row["id"] if row else None

    def _on_upload(self, payload):
        path = payload.get("gcode_path") or payload.get("path")
        upload_name = payload.get("upload_name") or (os.path.basename(path) if path else None)
        printer_id = self._printer_id(payload.get("printer"))
        phase = payload.get("phase") or "finished"
        if phase == "started":
            return {"printer_id": printer_id}  # the raw event row is the record; the print starts on success
        if payload.get("ok") is False:
            return {"warning": "upload failed: " + str(payload.get("error") or "")}
        existing = self.db.one(
            "SELECT id FROM print WHERE upload_name IS ? AND printer_id IS ? AND state='uploaded' "
            "AND (started_at IS NULL) ORDER BY id DESC LIMIT 1", (upload_name, printer_id))
        if existing:
            return {"print_id": existing["id"], "slice_id": self._slice_of_print(existing["id"])}
        slice_id = payload.get("slice_id") or self._slice_for_file(path)
        cur = self.db.execute(
            "INSERT INTO print(slice_id, printer_id, remote_job_id, upload_name, state) VALUES (?, ?, ?, ?, 'uploaded')",
            (slice_id, printer_id, payload.get("remote_job_id"), upload_name))
        return {"print_id": cur.lastrowid, "slice_id": slice_id}

    def _slice_of_print(self, print_id):
        row = self.db.one("SELECT slice_id FROM print WHERE id=?", (print_id,))
        return row["slice_id"] if row else None

    def _on_print_state(self, payload):
        raw = str(payload.get("state") or "").strip().lower()
        state = STATE_MAP.get(raw)
        if state is None:
            return {"warning": f"unmapped print state {raw!r}"}
        printer_id = self._printer_id(payload.get("printer"))
        filename = payload.get("filename") or payload.get("upload_name")
        name = os.path.basename(filename) if filename else None
        row = None
        if payload.get("print_id"):
            row = self.db.one("SELECT * FROM print WHERE id=?", (int(payload["print_id"]),))
        if row is None and name:
            row = self.db.one(
                "SELECT * FROM print WHERE upload_name=? AND printer_id IS ? AND state NOT IN "
                "('complete','cancelled','error','interrupted') ORDER BY id DESC LIMIT 1", (name, printer_id))
        if row is None and not name and printer_id is not None:
            # Orca's PrintStateChanged carries only the device id: the printer's newest open print
            row = self.db.one("SELECT * FROM print WHERE printer_id=? AND state NOT IN "
                              "('complete','cancelled','error','interrupted') ORDER BY id DESC LIMIT 1", (printer_id,))
        if row is None and payload.get("remote_job_id"):
            row = self.db.one("SELECT * FROM print WHERE remote_job_id=? AND printer_id IS ? ORDER BY id DESC LIMIT 1",
                              (str(payload["remote_job_id"]), printer_id))
        now = payload.get("at") or utcnow()
        if row is None:
            slice_id = self._slice_for_file(filename) if filename else None
            cur = self.db.execute(
                "INSERT INTO print(slice_id, printer_id, remote_job_id, upload_name, state, started_at) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                (slice_id, printer_id, payload.get("remote_job_id"), name, state,
                 now if state == "printing" else None))
            print_id = cur.lastrowid
            if state in FINAL_STATES:
                self.db.execute("UPDATE print SET finished_at=? WHERE id=?", (now, print_id))
            return {"print_id": print_id, "slice_id": slice_id, "state": state, "created": True}
        updates = {"state": state}
        if state == "printing" and not row["started_at"]:
            updates["started_at"] = now
        if state in FINAL_STATES and not row["finished_at"]:
            updates["finished_at"] = now
        if payload.get("remote_job_id") and not row["remote_job_id"]:
            updates["remote_job_id"] = str(payload["remote_job_id"])
        self.db.execute(f"UPDATE print SET {', '.join(f'{k}=?' for k in updates)} WHERE id=?",
                        (*updates.values(), row["id"]))
        return {"print_id": row["id"], "slice_id": row["slice_id"], "state": state, "created": False}

    def _on_device(self, payload):
        printer_id = self._printer_id(payload.get("printer") or payload)
        if printer_id is None:
            return {"warning": "device event without printer identity"}
        online = payload.get("online")
        self.db.execute("UPDATE printer SET online=?, last_seen=? WHERE id=?",
                        (None if online is None else int(bool(online)), utcnow(), printer_id))
        return {"printer_id": printer_id}

    # --- printer history (backfill) -----------------------------------------------------------

    def printer_for_host(self, host, name=None, kind="moonraker"):
        """The printer row of a network printer that has no serial, keyed on its base URL."""
        row = self.db.one("SELECT id FROM printer WHERE host=? AND serial IS NULL ORDER BY id LIMIT 1", (host,))
        if row:
            if name:
                self.db.execute("UPDATE printer SET name=? WHERE id=?", (name, row["id"]))
            return row["id"]
        return self.db.execute("INSERT INTO printer(name, kind, host, agent) VALUES (?, ?, ?, ?)",
                               (name or urlparse(host).hostname or host, kind, host, kind)).lastrowid

    def slice_for_gcode(self, path, **fields):
        """(slice_id, created) for a G-code file pulled off a printer. The same bytes already in the
        journal reuse that slice; otherwise it is captured exactly as a slice event would (blob store +
        CONFIG_BLOCK parse; raises GcodeParseError for a G-code Orca did not write)."""
        row = self.db.one("SELECT id FROM slice WHERE gcode_blob_sha256=? ORDER BY id LIMIT 1", (sha256_file(path),))
        if row:
            return row["id"], False
        captured, _ = self._capture({"gcode_path": str(path)})
        return self._insert_slice(fields.pop("trigger", "upload"), {**captured, **fields}), True

    def stub_slice(self, **fields):
        """A slice known only from the printer's metadata (its G-code is gone or unreadable)."""
        return self._insert_slice(fields.pop("trigger", "upload"), fields)

    def remote_print(self, printer_id, remote_job_id):
        return self.db.one("SELECT * FROM print WHERE printer_id=? AND remote_job_id=? ORDER BY id LIMIT 1",
                           (printer_id, str(remote_job_id)))

    def record_remote_print(self, printer_id, remote_job_id, fields):
        """Insert or refresh the print of one printer job. Returns (print_id, "added" | "updated" |
        "existing"). A finished row is left alone (the user may have rated it); an open one (the job
        was still running at the last backfill) takes the printer's newer state and slice."""
        row = self.remote_print(printer_id, remote_job_id)
        if row is None:
            fields = dict(fields, printer_id=printer_id, remote_job_id=str(remote_job_id))
            cur = self.db.execute(f"INSERT INTO print({', '.join(fields)}) VALUES ({', '.join('?' * len(fields))})",
                                  tuple(fields.values()))
            return cur.lastrowid, "added"
        if row["state"] in FINAL_STATES:
            return row["id"], "existing"
        fields = {k: v for k, v in fields.items() if v is not None}
        self.db.execute(f"UPDATE print SET {', '.join(f'{k}=?' for k in fields)} WHERE id=?",
                        (*fields.values(), row["id"]))
        return row["id"], "updated"

    def reconcile_uploads(self):
        """Fold the placeholder print an Orca upload event leaves behind into the printer's own record of that job.

        Orca's Upload* events carry no printer identity, so ``_on_upload`` records an ``uploaded`` print with no
        printer and no start. When the printer sync later finds the job in Moonraker's history it adds the real
        row, and the placeholder would linger as a second, never-ending "print". A placeholder is folded once a
        printer job with the same file name started after the upload's slice was made: its events move to the
        real row and the placeholder is deleted. A placeholder nobody printed stays: the journal shows it as a
        slice that was sent, not as a print. Returns the number folded."""
        rows = self.db.query(
            "SELECT p.id, r.id AS real_id FROM print p LEFT JOIN slice s ON s.id = p.slice_id "
            "JOIN print r ON r.source = 'moonraker' AND r.upload_name = p.upload_name "
            "AND r.started_at >= COALESCE(s.created_at, '') "
            "WHERE p.state = 'uploaded' AND p.started_at IS NULL AND p.source IS NULL AND p.outcome IS NULL "
            "AND COALESCE(p.notes, '') = '' ORDER BY p.id, r.started_at")
        folded = {}
        for row in rows:
            folded.setdefault(row["id"], row["real_id"])   # the earliest printer job after the upload
        with self.db.transaction() as conn:
            for pid, real in folded.items():
                conn.execute("UPDATE event SET print_id=? WHERE print_id=?", (real, pid))
                conn.execute("DELETE FROM print WHERE id=?", (pid,))
        return len(folded)

    def prints_without_timelapse(self, printer_id, days=30):
        since = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        return self.db.query(
            "SELECT id, remote_filename, upload_name, started_at, finished_at FROM print WHERE printer_id=? "
            "AND source='moonraker' AND timelapse_file IS NULL AND finished_at IS NOT NULL AND started_at>=? "
            "ORDER BY id", (printer_id, since))

    def set_timelapse(self, print_id, name):
        self.db.execute("UPDATE print SET timelapse_file=? WHERE id=?", (name, int(print_id)))

    def timelapse_of(self, print_id):
        """(Moonraker base URL, camera-root file name) of a print's timelapse, or NotFound."""
        row = self.db.one("SELECT p.timelapse_file, pr.host FROM print p LEFT JOIN printer pr ON pr.id = p.printer_id "
                          "WHERE p.id=?", (int(print_id),))
        if row is None:
            raise NotFound(f"print {print_id}")
        if not row["timelapse_file"] or not str(row["host"] or "").startswith("http"):
            raise NotFound(f"no timelapse for print {print_id}")
        return row["host"], row["timelapse_file"]

    def has_gcode(self, slice_id):
        return bool(self.db.one("SELECT 1 AS x FROM slice WHERE id=? AND gcode_blob_sha256 IS NOT NULL", (slice_id,)))

    def drop_orphan_stub(self, slice_id):
        """Delete a metadata-only slice no print uses any more (replaced once the real G-code arrived)."""
        self.db.execute("DELETE FROM slice WHERE id=? AND gcode_blob_sha256 IS NULL AND config_source IS NULL "
                        "AND NOT EXISTS (SELECT 1 FROM print WHERE slice_id=?)", (slice_id, slice_id))

    def printers(self):
        rows = self.db.query(
            "SELECT pr.*, COUNT(p.id) AS print_count, MAX(p.started_at) AS last_print_at FROM printer pr "
            "LEFT JOIN print p ON p.printer_id = pr.id GROUP BY pr.id ORDER BY pr.id")
        for row in rows:
            bed = None
            sl = self.db.one(
                "SELECT s.resolved_config_json FROM print p JOIN slice s ON s.id = p.slice_id "
                "WHERE p.printer_id=? AND s.resolved_config_json IS NOT NULL ORDER BY s.id DESC LIMIT 1",
                (row["id"],))
            if sl is None and row.get("name"):
                sl = self.db.one(
                    "SELECT resolved_config_json FROM slice WHERE printer_settings_id LIKE ? "
                    "AND resolved_config_json IS NOT NULL ORDER BY id DESC LIMIT 1",
                    (f"%{row['name']}%",))
            if sl and sl.get("resolved_config_json"):
                try:
                    bed = gcode_mod.parse_bed_size(json.loads(sl["resolved_config_json"]))
                except ValueError:
                    bed = None
            row["bed"] = bed
        return rows

    def slice_thumbnail(self, slice_id):
        """PNG blob sha256 extracted from a slice's cached G-code (cached in ``thumbnail``), or NotFound."""
        row = self.db.one("SELECT gcode_blob_sha256 FROM slice WHERE id=?", (int(slice_id),))
        if row is None:
            raise NotFound(f"slice {slice_id}")
        sha = row.get("gcode_blob_sha256")
        if not sha:
            raise NotFound(f"no gcode for slice {slice_id}")
        cached = self.db.one("SELECT png_blob_sha256 FROM thumbnail WHERE blob_sha256=? AND size=256", (sha,))
        if cached:
            return cached["png_blob_sha256"]
        gpath = self.blobs.path_for(sha)
        if not gpath.is_file():
            raise NotFound(f"gcode blob missing for slice {slice_id}")
        png = gcode_mod.extract_gcode_thumbnail(gpath)
        if not png:
            raise NotFound(f"no embedded thumbnail for slice {slice_id}")
        png_sha, _ = self.blobs.put_bytes(png, mime="image/png")
        self.db.execute(
            "INSERT OR REPLACE INTO thumbnail(blob_sha256, size, png_blob_sha256) VALUES (?, 256, ?)",
            (sha, png_sha))
        return png_sha

    # --- reads --------------------------------------------------------------------------------

    def list(self, limit=50, offset=0, printer_settings_id=None, config_hash=None):
        where, params = [], []
        if printer_settings_id:
            where.append("printer_settings_id=?")
            params.append(printer_settings_id)
        if config_hash:
            where.append("config_hash=?")
            params.append(config_hash)
        clause = ("WHERE " + " AND ".join(where)) if where else ""
        rows = self.db.query(f"SELECT {SLICE_SUMMARY_COLS}, json_extract(resolved_config_json, '$.layer_height') "
                             f"AS layer_height FROM slice {clause} ORDER BY id DESC LIMIT ? OFFSET ?",
                             (*params, int(limit), int(offset)))
        total = self.db.one(f"SELECT COUNT(*) AS n FROM slice {clause}", tuple(params))["n"]
        for row in rows:
            row["filament_settings_ids"] = json.loads(row.pop("filament_settings_ids_json") or "[]")
            # the layer height the G-code was sliced with: the preset NAME ("0.24mm Standard") stays the same when
            # the user edits layer_height, so the name alone is not what was printed
            row["layer_height"] = gcode_mod.layer_height_value(row.get("layer_height"))
            row["prints"] = self.db.query(
                "SELECT p.id, p.state, p.outcome, p.rating, p.printer_id, p.started_at, p.finished_at, "
                "p.remote_job_id, p.upload_name, p.source, p.title, p.remote_filename, p.print_duration_s, "
                "p.total_duration_s, p.filament_used_mm, p.filament_used_g, p.thumbnail_blob_sha256, p.notes, "
                "p.defects_json, p.timelapse_file, json_extract(p.metadata_json, '$.layer_height') AS layer_height, "
                "pr.name AS printer_name, pr.host AS printer_host FROM print p "
                "LEFT JOIN printer pr ON pr.id = p.printer_id WHERE p.slice_id=? ORDER BY p.id", (row["id"],))
            for p in row["prints"]:
                p["defects"] = json.loads(p.pop("defects_json") or "[]")
                p["layer_height"] = gcode_mod.layer_height_value(p.get("layer_height"))
                if row["layer_height"] is None:   # a slice known only from the printer's metadata
                    row["layer_height"] = p["layer_height"]
        return {"items": rows, "total": total, "limit": int(limit), "offset": int(offset)}

    def get(self, slice_id, include_config=True):
        row = self.db.one("SELECT * FROM slice WHERE id=?", (int(slice_id),))
        if row is None:
            raise NotFound(f"slice {slice_id}")
        row["filament_settings_ids"] = json.loads(row.pop("filament_settings_ids_json") or "[]")
        row["stats"] = json.loads(row.pop("stats_json") or "{}")
        config = json.loads(row.pop("resolved_config_json") or "{}")
        row["config_key_count"] = len(config)
        if include_config:
            row["resolved_config"] = config
        row["prints"] = self.db.query(
            "SELECT p.*, pr.name AS printer_name, pr.host AS printer_host FROM print p "
            "LEFT JOIN printer pr ON pr.id = p.printer_id WHERE p.slice_id=? ORDER BY p.id", (row["id"],))
        for p in row["prints"]:
            p["metadata"] = json.loads(p.pop("metadata_json") or "null")
            p["defects"] = json.loads(p.pop("defects_json") or "[]")
        row["parts"] = self.db.query(
            "SELECT pv.id AS part_version_id, pv.part_id, pv.version_no, p.name FROM slice_part sp "
            "JOIN part_version pv ON pv.id = sp.part_version_id JOIN part p ON p.id = pv.part_id "
            "WHERE sp.slice_id=?", (row["id"],))
        row["events"] = self.db.query(
            "SELECT id, received_at, kind, error FROM event WHERE slice_id=? ORDER BY id", (row["id"],))
        return row

    def config(self, slice_id):
        row = self.db.one("SELECT resolved_config_json FROM slice WHERE id=?", (int(slice_id),))
        if row is None:
            raise NotFound(f"slice {slice_id}")
        return json.loads(row["resolved_config_json"] or "{}")

    def diff(self, a_id, b_id):
        result = diff_configs(self.config(a_id), self.config(b_id))
        result.update(a=int(a_id), b=int(b_id))
        return result

    def update_print(self, print_id, changes):
        allowed = {k: changes[k] for k in ("outcome", "rating", "notes") if k in changes}
        if "defects" in changes:
            if not isinstance(changes["defects"], list) or not all(isinstance(d, str) for d in changes["defects"]):
                raise ValueError("defects must be a list of defect codes")
            allowed["defects_json"] = json.dumps(changes["defects"])
        if "outcome" in allowed and allowed["outcome"] not in (None, "pass", "fail", "partial"):
            raise ValueError("outcome must be pass, fail, partial or null")
        if allowed.get("rating") is not None and not 1 <= int(allowed["rating"]) <= 5:
            raise ValueError("rating must be 1..5")
        if self.db.one("SELECT id FROM print WHERE id=?", (int(print_id),)) is None:
            raise NotFound(f"print {print_id}")
        if allowed:
            self.db.execute(f"UPDATE print SET {', '.join(f'{k}=?' for k in allowed)} WHERE id=?",
                            (*allowed.values(), int(print_id)))
        row = self.db.one("SELECT * FROM print WHERE id=?", (int(print_id),))
        row["defects"] = json.loads(row.pop("defects_json") or "[]")
        return row

    # --- one printer, one row (added: slicer events vs. printers added by address) -------------------------------

    def _printer_at_address(self, serial):
        """The printer row whose Moonraker address is ``serial`` (``192.168.0.222`` or ``host:port``), i.e. whose host
        is ``http(s)://<serial>[:port]``. None when no such row exists or ``serial`` does not look like an address."""
        text = str(serial).strip()
        if not text or "/" in text or " " in text:
            return None
        try:
            want = urlparse("http://" + text)
            want_host, want_port = want.hostname, want.port
        except ValueError:
            return None
        if not want_host:
            return None
        rows = self.db.query("SELECT id, host FROM printer WHERE host LIKE 'http://%' OR host LIKE 'https://%' ORDER BY id")
        for row in rows:
            try:
                have = urlparse(row["host"])
                if have.hostname == want_host and (want_port is None or have.port in (want_port, None)):
                    return row["id"]
            except ValueError:
                continue
        return None

    def _fill_printer(self, printer_id, values):
        """Set only the columns that are still empty: a printer added by address keeps its own name and host."""
        row = self.db.one("SELECT * FROM printer WHERE id=?", (printer_id,))
        sets = {k: v for k, v in values.items() if v is not None and row.get(k) is None}
        if sets:
            self.db.execute(f"UPDATE printer SET {', '.join(f'{k}=?' for k in sets)} WHERE id=?", (*sets.values(), printer_id))
        return printer_id

    def merge_printers(self, keep_id, drop_id):
        """Fold printer ``drop_id`` into ``keep_id`` (two rows for one physical printer) in one transaction: prints,
        spools, spool usage, toolhead state, sync state and the device action log move to ``keep_id``; then the
        ``drop_id`` row is deleted. ``keep_id`` keeps its own name, host and serial. Never run automatically.
        Raises NotFound for an unknown id and ValueError when both rows hold the same backfilled printer job."""
        keep_id, drop_id = int(keep_id), int(drop_id)
        if keep_id == drop_id:
            raise ValueError("keep_id and drop_id are the same printer")
        for pid in (keep_id, drop_id):
            if self.db.one("SELECT id FROM printer WHERE id=?", (pid,)) is None:
                raise NotFound(f"printer {pid}")
        moved = {}
        with self.db.transaction() as conn:
            clash = conn.execute(
                "SELECT d.remote_job_id FROM print d JOIN print k ON k.remote_job_id = d.remote_job_id "
                "AND k.printer_id = ? AND k.source = 'moonraker' WHERE d.printer_id = ? AND d.source = 'moonraker'",
                (keep_id, drop_id)).fetchall()
            if clash:
                raise ValueError("both printers hold the same printer jobs: " + ", ".join(str(r[0]) for r in clash))
            moved["prints"] = conn.execute("UPDATE print SET printer_id=? WHERE printer_id=?", (keep_id, drop_id)).rowcount
            # a toolhead already holding a spool on keep_id wins; the other spool goes back on the shelf
            conn.execute("UPDATE spool SET printer_id=NULL, toolhead=NULL WHERE printer_id=? AND toolhead IN "
                         "(SELECT toolhead FROM spool WHERE printer_id=?)", (drop_id, keep_id))
            moved["spools"] = conn.execute("UPDATE spool SET printer_id=? WHERE printer_id=?", (keep_id, drop_id)).rowcount
            moved["spool_usage"] = conn.execute("UPDATE OR IGNORE spool_usage SET printer_id=? WHERE printer_id=?",
                                                (keep_id, drop_id)).rowcount
            conn.execute("UPDATE spool_usage SET printer_id=NULL WHERE printer_id=?", (drop_id,))   # same job twice
            for table in ("toolhead_state", "printer_sync"):   # caches of live printer state: keep_id's own win
                conn.execute(f"UPDATE OR IGNORE {table} SET printer_id=? WHERE printer_id=?", (keep_id, drop_id))
                conn.execute(f"DELETE FROM {table} WHERE printer_id=?", (drop_id,))
            moved["device_actions"] = conn.execute("UPDATE device_action SET printer_id=? WHERE printer_id=?",
                                                   (keep_id, drop_id)).rowcount
            conn.execute("DELETE FROM printer WHERE id=?", (drop_id,))
        return {"kept": keep_id, "dropped": drop_id, "moved": moved}
