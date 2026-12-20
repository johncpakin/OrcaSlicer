# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Orca v2 contributors
"""SQLite access and versioned migrations.

Migrations are ``migrations/NNNN_name.sql`` applied in order, each in its own transaction, recorded
in ``schema_migrations`` and mirrored in ``PRAGMA user_version``. The database runs in WAL mode, so it
must live in a local, non-synced folder (WAL over iCloud/Dropbox corrupts): see ``local_db_dir``.
"""

import logging
import os
import re
import sqlite3
import sys
import threading
from datetime import datetime, timezone
from pathlib import Path

log = logging.getLogger("orca2d.db")

MIGRATIONS_DIR = Path(__file__).resolve().parent / "migrations"
DB_NAME = "orca2.sqlite"
# Path components that mean "this folder is synced by a cloud client"
SYNCED_MARKERS = ("Mobile Documents", "iCloud", "Dropbox", "OneDrive", "Google Drive", "GoogleDrive", "CloudStorage")


def utcnow():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def migrations():
    """[(version, name, sql)] sorted by version."""
    found = []
    for path in sorted(MIGRATIONS_DIR.glob("*.sql")):
        match = re.match(r"(\d+)_(.+)\.sql$", path.name)
        if match:
            found.append((int(match.group(1)), match.group(2), path.read_text(encoding="utf-8")))
    versions = [v for v, _, _ in found]
    if versions != list(range(1, len(versions) + 1)):
        raise RuntimeError(f"migration versions must be 1..N without gaps, got {versions}")
    return found


def looks_synced(path):
    return any(marker in Path(path).resolve().parts for marker in SYNCED_MARKERS)


def local_db_dir(data_dir):
    """Where the database goes. <data_dir>/db unless that is inside a cloud-synced folder, in which
    case a per-data-dir folder under the platform's local application data (logged as a warning).
    $ORCA2D_DB_DIR always wins."""
    override = os.environ.get("ORCA2D_DB_DIR")
    if override:
        return Path(override)
    preferred = Path(data_dir) / "db"
    if not looks_synced(preferred):
        return preferred
    import hashlib
    key = hashlib.sha256(str(Path(data_dir).resolve()).encode()).hexdigest()[:16]
    if sys.platform == "darwin":
        base = Path.home() / "Library" / "Application Support" / "orca2d-local"
    elif os.name == "nt":
        base = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "orca2d-local"
    else:
        base = Path(os.environ.get("XDG_STATE_HOME", Path.home() / ".local" / "state")) / "orca2d-local"
    log.warning("data dir %s looks cloud-synced; keeping the WAL database in %s", data_dir, base / key)
    return base / key


class Database:
    """One connection shared across threads behind a lock. Small, local, low-contention workload:
    the journal sees a handful of writes per slice, the library a burst on import."""

    def __init__(self, path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.conn = sqlite3.connect(str(self.path), check_same_thread=False, isolation_level=None)
        self.conn.row_factory = sqlite3.Row
        self.lock = threading.RLock()
        self.conn.execute("PRAGMA journal_mode=WAL")
        self.conn.execute("PRAGMA synchronous=NORMAL")
        self.conn.execute("PRAGMA foreign_keys=ON")
        self.conn.execute("PRAGMA busy_timeout=5000")

    def close(self):
        with self.lock:
            self.conn.close()

    # --- migrations ---------------------------------------------------------------------------

    def schema_version(self):
        return self.conn.execute("PRAGMA user_version").fetchone()[0]

    def migrate(self):
        """Apply pending migrations. Returns the list of versions applied."""
        applied = []
        with self.lock:
            self.conn.execute(
                "CREATE TABLE IF NOT EXISTS schema_migrations ("
                "version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)")
            current = self.schema_version()
            all_migrations = migrations()
            if current > len(all_migrations):
                raise RuntimeError(f"database schema v{current} is newer than this orca2d (knows v{len(all_migrations)})")
            for version, name, sql in all_migrations:
                if version <= current:
                    continue
                try:
                    self.conn.execute("BEGIN IMMEDIATE")
                    for statement in split_sql(sql):
                        self.conn.execute(statement)
                    self.conn.execute("INSERT INTO schema_migrations(version, name, applied_at) VALUES (?, ?, ?)",
                                      (version, name, utcnow()))
                    self.conn.execute(f"PRAGMA user_version={version}")
                    self.conn.execute("COMMIT")
                except Exception:
                    self.conn.execute("ROLLBACK")
                    raise
                log.info("applied migration %04d_%s", version, name)
                applied.append(version)
        return applied

    # --- helpers ------------------------------------------------------------------------------

    def query(self, sql, params=()):
        with self.lock:
            return [dict(row) for row in self.conn.execute(sql, params).fetchall()]

    def one(self, sql, params=()):
        with self.lock:
            row = self.conn.execute(sql, params).fetchone()
            return dict(row) if row else None

    def execute(self, sql, params=()):
        with self.lock:
            return self.conn.execute(sql, params)

    def transaction(self):
        return _Transaction(self)


class _Transaction:
    def __init__(self, db):
        self.db = db

    def __enter__(self):
        self.db.lock.acquire()
        self.db.conn.execute("BEGIN IMMEDIATE")
        return self.db.conn

    def __exit__(self, exc_type, exc, tb):
        try:
            self.db.conn.execute("ROLLBACK" if exc_type else "COMMIT")
        finally:
            self.db.lock.release()
        return False


def split_sql(sql):
    """Split a migration into statements (sqlite3.complete_statement keeps triggers intact)."""
    statements, buffer = [], ""
    for line in sql.splitlines(keepends=True):
        if not buffer and line.strip().startswith("--"):
            continue
        buffer += line
        if sqlite3.complete_statement(buffer):
            if buffer.strip():
                statements.append(buffer.strip())
            buffer = ""
    if buffer.strip() and not all(l.strip().startswith("--") or not l.strip() for l in buffer.splitlines()):
        raise ValueError("incomplete SQL statement at end of migration")
    return statements


def open_database(data_dir):
    db = Database(local_db_dir(data_dir) / DB_NAME)
    db.migrate()
    return db
