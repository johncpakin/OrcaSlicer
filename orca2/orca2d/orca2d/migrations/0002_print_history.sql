-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Copyright (C) 2026 Orca v2 contributors
--
-- orca2d schema v2: what a print looked like on the printer, so a job pulled from a printer's own
-- history (Moonraker /server/history) is a complete journal row even when its G-code is gone.

ALTER TABLE print ADD COLUMN source TEXT;                -- NULL = plugin events; 'moonraker' = history backfill
ALTER TABLE print ADD COLUMN title TEXT;                 -- human name (file name without folder/extension/U1 suffix)
ALTER TABLE print ADD COLUMN remote_filename TEXT;       -- file name exactly as the printer reports it (may hold a folder)
ALTER TABLE print ADD COLUMN print_duration_s REAL;      -- time actually printing
ALTER TABLE print ADD COLUMN total_duration_s REAL;      -- wall time from start to end, pauses included
ALTER TABLE print ADD COLUMN filament_used_mm REAL;      -- actually extruded
ALTER TABLE print ADD COLUMN filament_used_g REAL;       -- planned weight scaled by the share actually extruded
ALTER TABLE print ADD COLUMN thumbnail_blob_sha256 TEXT REFERENCES blob(sha256);
ALTER TABLE print ADD COLUMN metadata_json TEXT;         -- the printer's file metadata at print time

-- One journal row per printer job, so re-running a backfill updates instead of duplicating. Partial,
-- so plugin-created rows (which may repeat a remote_job_id) are never constrained retroactively.
CREATE UNIQUE INDEX print_remote_job ON print(printer_id, remote_job_id) WHERE source = 'moonraker';
CREATE INDEX printer_host ON printer(host);
