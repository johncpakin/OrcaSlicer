# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Orca v2 contributors
import sqlite3

import pytest

from orca2d import db as dbmod
from orca2d.blobs import BlobStore, sha256_file


def test_fresh_migrate(tmp_path):
    database = dbmod.open_database(tmp_path)
    assert database.schema_version() == len(dbmod.migrations()) >= 1
    assert database.one("PRAGMA journal_mode")["journal_mode"] == "wal"
    assert database.one("PRAGMA foreign_keys")["foreign_keys"] == 1
    rows = database.query("SELECT version, name FROM schema_migrations ORDER BY version")
    assert rows[0] == {"version": 1, "name": "initial"}
    assert database.migrate() == []          # idempotent
    database.close()
    again = dbmod.open_database(tmp_path)    # reopen keeps data and version
    assert again.schema_version() == len(dbmod.migrations())


def test_schema_matches_blueprint(tmp_path):
    database = dbmod.open_database(tmp_path)
    cols = {r["name"] for r in database.query("PRAGMA table_info(slice)")}
    for col in ("trigger", "project_blob_sha256", "gcode_blob_sha256", "printer_settings_id",
                "filament_settings_ids_json", "est_time_s", "filament_used_g", "filament_used_m",
                "resolved_config_json", "config_hash"):
        assert col in cols
    with pytest.raises(sqlite3.IntegrityError):
        database.execute("INSERT INTO print(state) VALUES ('bogus')")


def test_failed_migration_rolls_back(tmp_path, monkeypatch):
    good = dbmod.migrations()
    bad = good + [(len(good) + 1, "broken", "CREATE TABLE ok_table(x);\nTHIS IS NOT SQL;")]
    monkeypatch.setattr(dbmod, "migrations", lambda: bad)
    database = dbmod.Database(tmp_path / "x.sqlite")
    with pytest.raises(sqlite3.OperationalError):
        database.migrate()
    assert database.schema_version() == len(good)
    assert database.one("SELECT name FROM sqlite_master WHERE name='ok_table'") is None


def test_newer_schema_refused(tmp_path):
    database = dbmod.Database(tmp_path / "x.sqlite")
    database.execute("PRAGMA user_version=999")
    with pytest.raises(RuntimeError, match="newer"):
        database.migrate()


def test_synced_dir_relocated(tmp_path, monkeypatch):
    monkeypatch.delenv("ORCA2D_DB_DIR", raising=False)
    assert dbmod.local_db_dir(tmp_path) == tmp_path / "db"
    synced = tmp_path / "Library" / "Mobile Documents" / "orca2"
    assert "orca2d-local" in str(dbmod.local_db_dir(synced))
    monkeypatch.setenv("ORCA2D_DB_DIR", str(tmp_path / "elsewhere"))
    assert dbmod.local_db_dir(synced) == tmp_path / "elsewhere"


def test_blob_store_dedupes(tmp_path):
    database = dbmod.open_database(tmp_path)
    store = BlobStore(tmp_path / "blobs", database)
    src = tmp_path / "a.stl"
    src.write_bytes(b"solid x\nendsolid x\n")
    sha1, size = store.put_file(src)
    sha2, _ = store.put_bytes(src.read_bytes())
    assert sha1 == sha2 == sha256_file(src) and size == src.stat().st_size
    assert store.path_for(sha1).read_bytes() == src.read_bytes()
    assert database.one("SELECT COUNT(*) AS n FROM blob")["n"] == 1
    assert not list(store.root.glob(".incoming-*"))
    with pytest.raises(ValueError):
        store.path_for("../../etc/passwd")


def test_upgrade_v1_keeps_prints_and_adds_history_columns(tmp_path, monkeypatch):
    all_migrations = dbmod.migrations()
    monkeypatch.setattr(dbmod, "migrations", lambda: all_migrations[:1])
    database = dbmod.Database(tmp_path / "x.sqlite")
    database.migrate()
    database.execute("INSERT INTO printer(id, name) VALUES (1, 'p')")
    for _ in range(2):   # plugin rows may repeat a remote_job_id: the 0002 unique index must not trip on them
        database.execute("INSERT INTO print(printer_id, remote_job_id, state) VALUES (1, '7', 'complete')")
    monkeypatch.setattr(dbmod, "migrations", lambda: all_migrations)
    assert 2 in database.migrate()
    cols = {r["name"] for r in database.query("PRAGMA table_info(print)")}
    assert {"source", "title", "remote_filename", "print_duration_s", "thumbnail_blob_sha256"} <= cols
    assert database.one("SELECT COUNT(*) AS n FROM print")["n"] == 2
    database.execute("INSERT INTO print(printer_id, remote_job_id, state, source) VALUES (1, '8', 'complete', 'moonraker')")
    with pytest.raises(sqlite3.IntegrityError):
        database.execute("INSERT INTO print(printer_id, remote_job_id, state, source) VALUES (1, '8', 'error', 'moonraker')")
