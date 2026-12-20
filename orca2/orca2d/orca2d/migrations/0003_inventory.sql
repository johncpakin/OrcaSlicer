-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Copyright (C) 2026 Orca v2 contributors
--
-- Filament inventory: spools, a usage ledger, what each toolhead reports, and per-printer sync state.
-- spool.remaining_g is a cached balance: initial_g - SUM(spool_usage.grams) at all times, so every
-- change to it is explained by a ledger row (inventory.py keeps the two in one transaction).

CREATE TABLE spool (
    id           INTEGER PRIMARY KEY,
    brand        TEXT,
    material     TEXT NOT NULL DEFAULT 'PLA',
    sub_type     TEXT,
    color_name   TEXT,
    color_hex    TEXT,                       -- 6 hex digits, no '#'
    diameter_mm  REAL NOT NULL DEFAULT 1.75,
    initial_g    REAL NOT NULL DEFAULT 1000, -- net filament weight when new
    remaining_g  REAL NOT NULL,
    price        REAL,
    currency     TEXT NOT NULL DEFAULT 'USD',
    vendor       TEXT,                       -- where it was bought
    purchased_at TEXT,
    sku          TEXT,                       -- printer-reported product code (U1 RFID filament_sku)
    notes        TEXT NOT NULL DEFAULT '',
    archived     INTEGER NOT NULL DEFAULT 0,
    printer_id   INTEGER REFERENCES printer(id),
    toolhead     INTEGER,                    -- printer_id + toolhead: where it is loaded; both NULL on the shelf
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL
);
CREATE UNIQUE INDEX spool_loaded ON spool(printer_id, toolhead) WHERE printer_id IS NOT NULL;

CREATE TABLE spool_usage (
    id         INTEGER PRIMARY KEY,
    spool_id   INTEGER NOT NULL REFERENCES spool(id) ON DELETE CASCADE,
    at         TEXT NOT NULL,
    grams      REAL NOT NULL,                -- positive = consumed
    kind       TEXT NOT NULL CHECK (kind IN ('print', 'weigh', 'adjust')),
    print_id   INTEGER REFERENCES print(id) ON DELETE SET NULL,
    printer_id INTEGER REFERENCES printer(id) ON DELETE SET NULL,
    toolhead   INTEGER,
    job_ref    TEXT,                         -- Moonraker job_id, or file:<name>:<start> without history
    estimated  INTEGER NOT NULL DEFAULT 0,
    note       TEXT NOT NULL DEFAULT ''
);
CREATE INDEX spool_usage_spool ON spool_usage(spool_id, at);
-- one deduction per job and toolhead, whichever path (live transition or history catch-up) sees it first
CREATE UNIQUE INDEX spool_usage_job ON spool_usage(printer_id, toolhead, job_ref) WHERE job_ref IS NOT NULL;

-- Last thing the printer reported per toolhead, plus the matching verdict derived from it.
CREATE TABLE toolhead_state (
    printer_id      INTEGER NOT NULL REFERENCES printer(id) ON DELETE CASCADE,
    toolhead        INTEGER NOT NULL,
    exist           INTEGER,                 -- NULL: the printer reports nothing (manual load only)
    vendor          TEXT,
    type            TEXT,
    sub_type        TEXT,
    color_hex       TEXT,
    sku             TEXT,
    status          TEXT NOT NULL DEFAULT 'unknown' CHECK (status IN ('matched', 'ambiguous', 'unknown', 'empty')),
    candidates_json TEXT NOT NULL DEFAULT '[]',
    pinned          INTEGER NOT NULL DEFAULT 0, -- user loaded/unloaded by hand: no auto-load until the report changes
    updated_at      TEXT NOT NULL,
    PRIMARY KEY (printer_id, toolhead)
);

CREATE TABLE printer_sync (
    printer_id     INTEGER PRIMARY KEY REFERENCES printer(id) ON DELETE CASCADE,
    last_end_time  REAL,                     -- history cursor: end_time of the newest handled job
    last_job_id    TEXT,
    last_state     TEXT,                     -- print_stats.state at the previous sync
    last_filename  TEXT,
    job_filename   TEXT,                     -- the job the snapshot below was taken from
    map_json       TEXT,                     -- extruder_map_table while that job was printing
    used_json      TEXT,                     -- extruders_used while that job was printing
    updated_at     TEXT NOT NULL
);
