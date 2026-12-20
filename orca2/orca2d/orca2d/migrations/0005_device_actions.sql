-- SPDX-License-Identifier: AGPL-3.0-or-later
-- Copyright (C) 2026 Orca v2 contributors
--
-- Audit log of printer control requests (device.py): every action asked of a known printer, whether
-- it was sent, refused (400/409/501) or failed, with the exact command that went to the printer.

CREATE TABLE device_action (
    id          INTEGER PRIMARY KEY,
    at          TEXT NOT NULL,
    printer_id  INTEGER REFERENCES printer(id) ON DELETE SET NULL,
    action      TEXT NOT NULL,
    params_json TEXT NOT NULL,     -- the request body minus "action"
    status      INTEGER NOT NULL,  -- HTTP status returned to the caller
    result      TEXT NOT NULL,     -- 'ok', 'running' (long command still executing), or the error kind
    detail      TEXT,              -- why it was refused or failed
    command     TEXT               -- the G-code script or 'POST /printer/...' sent (or that would have been)
);
CREATE INDEX device_action_printer ON device_action(printer_id, id);
