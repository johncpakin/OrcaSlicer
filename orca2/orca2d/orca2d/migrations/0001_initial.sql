-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Copyright (C) 2026 Orca v2 contributors
--
-- orca2d schema v1: BLUEPRINT §5. Additions beyond §5 are marked "(+)" and exist so the journal can
-- keep raw captures and link events that arrive separately (slice, then export, then upload, then
-- print state). Never edit an applied migration: add 0002_*.sql instead.

-- Blob store index (+). Files live at blobs/<sha[:2]>/<sha>; this table only records metadata.
CREATE TABLE blob (
    sha256      TEXT PRIMARY KEY,
    size        INTEGER NOT NULL,
    mime        TEXT,
    created_at  TEXT NOT NULL
);

-- Library ---------------------------------------------------------------------------------------

CREATE TABLE part (
    id          INTEGER PRIMARY KEY,
    name        TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL,
    cover_blob  TEXT REFERENCES blob(sha256),
    archived    INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE part_version (
    id                INTEGER PRIMARY KEY,
    part_id           INTEGER NOT NULL REFERENCES part(id) ON DELETE CASCADE,
    version_no        INTEGER NOT NULL,
    kind              TEXT NOT NULL CHECK (kind IN ('imported', 'design', 'ai_generated', 'edited')),
    blob_sha256       TEXT REFERENCES blob(sha256),
    file_name         TEXT,
    format            TEXT,          -- stl | 3mf | step | obj | drc | orca_cad_json
    file_size         INTEGER,       -- (+)
    parent_version_id INTEGER REFERENCES part_version(id),
    source_path       TEXT,
    notes             TEXT NOT NULL DEFAULT '',
    created_at        TEXT NOT NULL,
    cad_recipe_json   TEXT,
    gen_prompt        TEXT,
    gen_transcript_id INTEGER,
    UNIQUE (part_id, version_no)
);
CREATE INDEX part_version_blob ON part_version(blob_sha256);

CREATE TABLE tag (
    id   INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE
);
CREATE TABLE part_tag (
    part_id INTEGER NOT NULL REFERENCES part(id) ON DELETE CASCADE,
    tag_id  INTEGER NOT NULL REFERENCES tag(id) ON DELETE CASCADE,
    PRIMARY KEY (part_id, tag_id)
);

CREATE TABLE collection (
    id        INTEGER PRIMARY KEY,
    name      TEXT NOT NULL,
    parent_id INTEGER REFERENCES collection(id) ON DELETE CASCADE
);
CREATE TABLE collection_part (
    collection_id INTEGER NOT NULL REFERENCES collection(id) ON DELETE CASCADE,
    part_id       INTEGER NOT NULL REFERENCES part(id) ON DELETE CASCADE,
    PRIMARY KEY (collection_id, part_id)
);

CREATE TABLE watch_folder (
    id           INTEGER PRIMARY KEY,
    path         TEXT NOT NULL UNIQUE,
    recursive    INTEGER NOT NULL DEFAULT 1,
    last_scan_at TEXT
);

CREATE TABLE thumbnail (
    blob_sha256     TEXT NOT NULL REFERENCES blob(sha256),
    size            INTEGER NOT NULL,
    png_blob_sha256 TEXT NOT NULL REFERENCES blob(sha256),
    PRIMARY KEY (blob_sha256, size)
);

-- Journal ---------------------------------------------------------------------------------------

CREATE TABLE slice (
    id                        INTEGER PRIMARY KEY,
    created_at                TEXT NOT NULL,
    trigger                   TEXT NOT NULL CHECK (trigger IN ('slice', 'export', 'upload', 'cli')),
    project_path              TEXT,
    project_blob_sha256       TEXT REFERENCES blob(sha256),
    plate_index               INTEGER,
    gcode_blob_sha256         TEXT REFERENCES blob(sha256),
    gcode_path                TEXT,          -- (+) where Orca wrote/exported it
    orca_version              TEXT,
    printer_settings_id       TEXT,
    print_settings_id         TEXT,
    filament_settings_ids_json TEXT,
    est_time_s                REAL,
    filament_used_g           REAL,
    filament_used_m           REAL,
    resolved_config_json      TEXT,
    config_hash               TEXT,
    config_source             TEXT CHECK (config_source IN ('gcode', 'full_config')),  -- (+)
    stats_json                TEXT           -- (+) every footer/header statistic we parsed
);
CREATE INDEX slice_created ON slice(created_at);
CREATE INDEX slice_config_hash ON slice(config_hash);
CREATE INDEX slice_gcode_blob ON slice(gcode_blob_sha256);

CREATE TABLE slice_part (
    slice_id        INTEGER NOT NULL REFERENCES slice(id) ON DELETE CASCADE,
    part_version_id INTEGER NOT NULL REFERENCES part_version(id) ON DELETE CASCADE,
    PRIMARY KEY (slice_id, part_version_id)
);

CREATE TABLE printer (
    id        INTEGER PRIMARY KEY,
    name      TEXT,
    kind      TEXT,
    host      TEXT,
    serial    TEXT,
    agent     TEXT,
    online    INTEGER,       -- (+) last DeviceOnline/Offline
    last_seen TEXT,          -- (+)
    UNIQUE (serial)
);

CREATE TABLE print (
    id            INTEGER PRIMARY KEY,
    slice_id      INTEGER REFERENCES slice(id) ON DELETE SET NULL,
    printer_id    INTEGER REFERENCES printer(id),
    remote_job_id TEXT,
    upload_name   TEXT,      -- (+) file name as uploaded; the correlation key with print_stats.filename
    started_at    TEXT,
    finished_at   TEXT,
    state         TEXT NOT NULL CHECK (state IN ('uploaded', 'printing', 'complete', 'cancelled', 'error', 'interrupted')),
    outcome       TEXT CHECK (outcome IN ('pass', 'fail', 'partial')),
    rating        INTEGER CHECK (rating BETWEEN 1 AND 5),
    notes         TEXT NOT NULL DEFAULT ''
);
CREATE INDEX print_slice ON print(slice_id);
CREATE INDEX print_upload ON print(upload_name);

CREATE TABLE print_photo (
    print_id    INTEGER NOT NULL REFERENCES print(id) ON DELETE CASCADE,
    blob_sha256 TEXT NOT NULL REFERENCES blob(sha256),
    caption     TEXT NOT NULL DEFAULT '',
    taken_at    TEXT,
    source      TEXT CHECK (source IN ('user', 'camera_snapshot')),
    PRIMARY KEY (print_id, blob_sha256)
);

-- Raw lifecycle capture (+): every event the plugin forwards, before interpretation. Lets us
-- re-derive journal rows after a parser fix and debug correlation.
CREATE TABLE event (
    id          INTEGER PRIMARY KEY,
    received_at TEXT NOT NULL,
    kind        TEXT NOT NULL,           -- slice | export | upload | print_state | project_saved | device
    payload_json TEXT NOT NULL,
    slice_id    INTEGER REFERENCES slice(id) ON DELETE SET NULL,
    print_id    INTEGER REFERENCES print(id) ON DELETE SET NULL,
    error       TEXT
);
CREATE INDEX event_kind ON event(kind, received_at);

-- AI --------------------------------------------------------------------------------------------

CREATE TABLE conversation (
    id         INTEGER PRIMARY KEY,
    created_at TEXT NOT NULL,
    title      TEXT NOT NULL DEFAULT ''
);
CREATE TABLE message (
    id              INTEGER PRIMARY KEY,
    conversation_id INTEGER NOT NULL REFERENCES conversation(id) ON DELETE CASCADE,
    role            TEXT NOT NULL,
    content_json    TEXT NOT NULL,
    created_at      TEXT NOT NULL
);
