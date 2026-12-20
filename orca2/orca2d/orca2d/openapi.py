# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Orca v2 contributors
"""OpenAPI 3.1 document for the orca2d API, written by hand next to the routes in app.py.

The web UI generates its TypeScript client from /openapi.json. test_api.py checks that every route
in the app appears here and vice versa, so the two cannot drift.
"""

def _ref(name):
    return {"$ref": f"#/components/schemas/{name}"}


def _json(schema, description="OK"):
    return {"description": description, "content": {"application/json": {"schema": schema}}}


def _body(schema, required=True):
    return {"required": required, "content": {"application/json": {"schema": schema}}}


def _id(name="id"):
    return {"name": name, "in": "path", "required": True, "schema": {"type": "integer"}}


def _q(name, type_="string", description=None):
    param = {"name": name, "in": "query", "required": False, "schema": {"type": type_}}
    if description:
        param["description"] = description
    return param


NULLABLE_STR = {"type": ["string", "null"]}
NULLABLE_NUM = {"type": ["number", "null"]}
NULLABLE_INT = {"type": ["integer", "null"]}
ERRORS = {"400": _json(_ref("Error"), "Bad request"), "401": _json(_ref("Error"), "Missing or wrong token"),
          "404": _json(_ref("Error"), "Not found")}

SCHEMAS = {
    "Error": {"type": "object", "required": ["error"], "properties": {"error": {"type": "string"}, "detail": {"type": "string"}}},
    "Health": {"type": "object", "properties": {
        "ok": {"type": "boolean"}, "service": {"type": "string"}, "version": {"type": "string"},
        "pid": {"type": "integer"}, "python": {"type": "string"}, "uptime_s": {"type": "number"},
        "schema_version": {"type": "integer"}, "data_dir": {"type": "string"}, "db_path": {"type": "string"},
        "web_ui": {"type": "boolean"}, "origin": NULLABLE_STR}},
    "PrinterRef": {"type": "object", "description": "Printer identity; serial (dev_id) preferred, else name+host",
                   "properties": {"serial": {"type": "string"}, "name": {"type": "string"}, "host": {"type": "string"},
                                  "kind": {"type": "string"}, "agent": {"type": "string"}}},
    "SliceEvent": {"type": "object", "description": "SlicingJobComplete. gcode_path is parsed when present; "
                   "full_config (key -> serialized value) is the fallback.", "properties": {
        "gcode_path": {"type": "string"}, "full_config": {"type": "object", "additionalProperties": {"type": "string"}},
        "plate_index": {"type": "integer"}, "project_path": {"type": "string"}, "orca_version": {"type": "string"},
        "trigger": {"type": "string", "enum": ["slice", "export", "upload", "cli"]},
        "part_version_ids": {"type": "array", "items": {"type": "integer"}}}},
    "ExportEvent": {"type": "object", "required": ["gcode_path"], "properties": {
        "gcode_path": {"type": "string"}, "plate_index": {"type": "integer"}, "project_path": {"type": "string"}}},
    "UploadEvent": {"type": "object", "properties": {
        "gcode_path": {"type": "string"}, "upload_name": {"type": "string"}, "printer": _ref("PrinterRef"),
        "phase": {"type": "string", "enum": ["started", "finished"]}, "ok": {"type": "boolean"},
        "error": {"type": "string"}, "remote_job_id": {"type": "string"}, "slice_id": {"type": "integer"}}},
    "PrintStateEvent": {"type": "object", "required": ["state"], "properties": {
        "state": {"type": "string", "description": "raw agent/Moonraker state; mapped to Print.state"},
        "filename": {"type": "string"}, "printer": _ref("PrinterRef"), "remote_job_id": {"type": "string"},
        "print_id": {"type": "integer"}, "at": {"type": "string", "format": "date-time"}}},
    "ProjectSavedEvent": {"type": "object", "required": ["project_path"], "properties": {"project_path": {"type": "string"}}},
    "DeviceEvent": {"type": "object", "properties": {"printer": _ref("PrinterRef"), "online": {"type": "boolean"}}},
    "EventResult": {"type": "object", "required": ["event_id"], "properties": {
        "event_id": {"type": "integer"}, "slice_id": NULLABLE_INT, "print_id": NULLABLE_INT,
        "printer_id": NULLABLE_INT, "state": {"type": "string"}, "linked": {"type": "boolean"},
        "created": {"type": "boolean"}, "config_source": NULLABLE_STR, "warning": NULLABLE_STR}},
    "Print": {"type": "object", "properties": {
        "id": {"type": "integer"}, "slice_id": NULLABLE_INT, "printer_id": NULLABLE_INT,
        "remote_job_id": NULLABLE_STR, "upload_name": NULLABLE_STR, "started_at": NULLABLE_STR,
        "finished_at": NULLABLE_STR,
        "state": {"type": "string", "enum": ["uploaded", "printing", "complete", "cancelled", "error", "interrupted"]},
        "outcome": {"type": ["string", "null"], "enum": ["pass", "fail", "partial", None]},
        "rating": NULLABLE_INT, "notes": {"type": "string"},
        "printer_name": NULLABLE_STR, "printer_host": NULLABLE_STR,
        "source": {"type": ["string", "null"], "description": "null = plugin events; moonraker = history backfill"},
        "title": NULLABLE_STR, "remote_filename": NULLABLE_STR, "print_duration_s": NULLABLE_NUM,
        "total_duration_s": NULLABLE_NUM, "filament_used_mm": NULLABLE_NUM, "filament_used_g": NULLABLE_NUM,
        "thumbnail_blob_sha256": NULLABLE_STR,
        "timelapse_file": {"type": ["string", "null"], "description": "timelapse video in the printer's camera root (GET /prints/{id}/timelapse)"},
        "metadata": {"type": ["object", "null"], "description": "printer file metadata (journal detail only)"}}},
    "Printer": {"type": "object", "properties": {
        "id": {"type": "integer"}, "name": NULLABLE_STR, "kind": NULLABLE_STR, "host": NULLABLE_STR,
        "serial": NULLABLE_STR, "agent": NULLABLE_STR, "online": NULLABLE_INT, "last_seen": NULLABLE_STR,
        "print_count": {"type": "integer"}, "last_print_at": NULLABLE_STR}},
    "BackfillStart": {"type": "object", "required": ["base_url"], "properties": {
        "base_url": {"type": "string", "description": "Moonraker URL, e.g. http://192.168.0.5:7125"},
        "name": {"type": "string"}, "api_key": {"type": "string"}}},
    "BackfillJob": {"type": "object", "properties": {
        "id": {"type": "integer"}, "state": {"type": "string", "enum": ["running", "done", "failed"]},
        "base_url": {"type": "string"}, "name": NULLABLE_STR, "printer_id": NULLABLE_INT,
        "total": {"type": "integer"}, "done": {"type": "integer"}, "added": {"type": "integer"},
        "existing": {"type": "integer"}, "updated": {"type": "integer"}, "failed": {"type": "integer"},
        "current": NULLABLE_STR, "detail": {"type": "string"},
        "errors": {"type": "array", "items": {"type": "object", "properties": {
            "job_id": {"type": "string"}, "filename": {"type": "string"},
            "error": {"type": "string", "description": "the job was not recorded"},
            "warning": {"type": "string", "description": "recorded, but without G-code or thumbnail"}}}}}},
    "PrintUpdate": {"type": "object", "properties": {
        "outcome": {"type": ["string", "null"], "enum": ["pass", "fail", "partial", None]},
        "rating": {"type": ["integer", "null"], "minimum": 1, "maximum": 5}, "notes": {"type": "string"},
        "defects": {"type": "array", "items": {"type": "string"}, "description": "defect codes ticked with a fail/partial verdict"}}},
    "SliceSummary": {"type": "object", "properties": {
        "id": {"type": "integer"}, "created_at": {"type": "string"},
        "trigger": {"type": "string", "enum": ["slice", "export", "upload", "cli"]},
        "project_path": NULLABLE_STR, "plate_index": NULLABLE_INT, "gcode_blob_sha256": NULLABLE_STR,
        "gcode_path": NULLABLE_STR, "orca_version": NULLABLE_STR, "printer_settings_id": NULLABLE_STR,
        "print_settings_id": NULLABLE_STR, "filament_settings_ids": {"type": "array", "items": {"type": "string"}},
        "est_time_s": NULLABLE_NUM, "filament_used_g": NULLABLE_NUM, "filament_used_m": NULLABLE_NUM,
        "config_hash": NULLABLE_STR, "config_source": {"type": ["string", "null"], "enum": ["gcode", "full_config", None]},
        "prints": {"type": "array", "items": _ref("Print")}}},
    "SliceDetail": {"allOf": [_ref("SliceSummary"), {"type": "object", "properties": {
        "project_blob_sha256": NULLABLE_STR, "stats": {"type": "object", "additionalProperties": {"type": "string"}},
        "config_key_count": {"type": "integer"},
        "resolved_config": {"type": "object", "additionalProperties": {"type": "string"}},
        "parts": {"type": "array", "items": {"type": "object"}},
        "events": {"type": "array", "items": {"type": "object"}}}}]},
    "JournalPage": {"type": "object", "properties": {
        "items": {"type": "array", "items": _ref("SliceSummary")}, "total": {"type": "integer"},
        "limit": {"type": "integer"}, "offset": {"type": "integer"}}},
    "ConfigDiff": {"type": "object", "properties": {
        "a": {"type": "integer"}, "b": {"type": "integer"},
        "changed": {"type": "array", "items": {"type": "object", "properties": {
            "key": {"type": "string"}, "a": {"type": "string"}, "b": {"type": "string"}}}},
        "only_a": {"type": "array", "items": {"type": "object"}},
        "only_b": {"type": "array", "items": {"type": "object"}},
        "identity": {"type": "array", "items": {"type": "object"}},
        "counts": {"type": "object", "additionalProperties": {"type": "integer"}}}},
    "PartVersion": {"type": "object", "properties": {
        "id": {"type": "integer"}, "part_id": {"type": "integer"}, "version_no": {"type": "integer"},
        "kind": {"type": "string", "enum": ["imported", "design", "ai_generated", "edited"]},
        "blob_sha256": NULLABLE_STR, "file_name": NULLABLE_STR, "format": NULLABLE_STR, "file_size": NULLABLE_INT,
        "parent_version_id": NULLABLE_INT, "source_path": NULLABLE_STR, "notes": {"type": "string"},
        "created_at": {"type": "string"}, "cad_recipe_json": NULLABLE_STR, "gen_prompt": NULLABLE_STR,
        "gen_transcript_id": NULLABLE_INT}},
    "Part": {"type": "object", "properties": {
        "id": {"type": "integer"}, "name": {"type": "string"}, "description": {"type": "string"},
        "created_at": {"type": "string"}, "updated_at": {"type": "string"}, "cover_blob": NULLABLE_STR,
        "archived": {"type": "boolean"}, "favorite": {"type": "boolean"}, "tags": {"type": "array", "items": {"type": "string"}},
        "thumbnail_sha256": {**NULLABLE_STR, "description": "preview PNG blob of the latest version, if stored"},
        "latest_version": {"oneOf": [_ref("PartVersion"), {"type": "null"}]}}},
    "PartDetail": {"allOf": [_ref("Part"), {"type": "object", "properties": {
        "versions": {"type": "array", "items": _ref("PartVersion")},
        "collections": {"type": "array", "items": _ref("Collection")},
        "slices": {"type": "array", "items": {"type": "object"}},
        "existing": {"type": "boolean", "description": "create only: the file was already in the library"}}}]},
    "ImportJob": {"type": "object", "properties": {
        "id": {"type": "integer"}, "state": {"type": "string", "enum": ["running", "done", "failed"]},
        "total": {"type": "integer"}, "done": {"type": "integer"}, "added": {"type": "integer"},
        "existing": {"type": "integer"}, "failed": {"type": "integer"}, "current": {"type": "string"},
        "updated": {"type": "integer", "description": "files imported before that changed: added as new versions"},
        "kind": {"type": "string", "enum": ["watch"], "description": "set on a watched-folder scan"},
        "path": {"type": "string", "description": "watched-folder scan: the folder being read now"},
        "errors": {"type": "array", "items": {"type": "string"}}}},
    "WatchFolder": {"type": "object", "properties": {
        "id": {"type": "integer"}, "path": {"type": "string"}, "recursive": {"type": "boolean"},
        "last_scan_at": NULLABLE_STR, "exists": {"type": "boolean"},
        "files": {"type": "integer", "description": "files in the library that came from this folder"},
        "missing": {"type": "integer", "description": "of those, how many are gone from disk"},
        "existing": {"type": "boolean", "description": "add only: the folder was watched already"}}},
    "PartPage": {"type": "object", "properties": {
        "items": {"type": "array", "items": _ref("Part")}, "total": {"type": "integer"},
        "limit": {"type": "integer"}, "offset": {"type": "integer"}}},
    "PartCreate": {"type": "object", "required": ["path"], "properties": {
        "path": {"type": "string", "description": "absolute path to an STL/3MF/STEP/OBJ/DRC file"},
        "name": {"type": "string"}, "description": {"type": "string"},
        "tags": {"type": "array", "items": {"type": "string"}},
        "collection_ids": {"type": "array", "items": {"type": "integer"}}, "allow_duplicate": {"type": "boolean"}}},
    "PartUpdate": {"type": "object", "properties": {
        "name": {"type": "string"}, "description": {"type": "string"}, "archived": {"type": "boolean"},
        "favorite": {"type": "boolean"}, "cover_blob": NULLABLE_STR, "tags": {"type": "array", "items": {"type": "string"}}}},
    "VersionCreate": {"type": "object", "required": ["path"], "properties": {
        "path": {"type": "string"}, "kind": {"type": "string", "enum": ["imported", "design", "ai_generated", "edited"]},
        "notes": {"type": "string"}, "parent_version_id": {"type": "integer"},
        "cad_recipe_json": {"type": "string"}, "gen_prompt": {"type": "string"}}},
    "Tag": {"type": "object", "properties": {"id": {"type": "integer"}, "name": {"type": "string"},
                                             "part_count": {"type": "integer"}}},
    "Collection": {"type": "object", "properties": {"id": {"type": "integer"}, "name": {"type": "string"},
                                                    "parent_id": NULLABLE_INT, "part_count": {"type": "integer"}}},
    "CollectionCreate": {"type": "object", "required": ["name"], "properties": {
        "name": {"type": "string"}, "parent_id": {"type": "integer"}}},
    "Ok": {"type": "object", "additionalProperties": True},
}


def _event(kind, schema, summary):
    return {"post": {"tags": ["events"], "operationId": f"event_{kind}", "summary": summary,
                     "requestBody": _body(_ref(schema)), "responses": {"200": _json(_ref("EventResult")), **ERRORS,
                                                                       "422": _json(_ref("Error"), "G-code without CONFIG_BLOCK")}}}


PATHS = {
    "/health": {"get": {"tags": ["meta"], "operationId": "health", "summary": "Liveness and versions",
                        "responses": {"200": _json(_ref("Health"))}}},
    "/api/v1/health": {"get": {"tags": ["meta"], "operationId": "health_v1", "summary": "Alias of /health",
                               "responses": {"200": _json(_ref("Health"))}}},
    "/openapi.json": {"get": {"tags": ["meta"], "operationId": "openapi", "summary": "This document (no token)",
                              "security": [], "responses": {"200": _json({"type": "object"})}}},
    "/shutdown": {"post": {"tags": ["meta"], "operationId": "shutdown", "summary": "Stop orca2d gracefully",
                           "responses": {"200": _json(_ref("Ok"))}}},
    "/events": {"get": {"tags": ["events"], "operationId": "events_ws",
                        "summary": "WebSocket (ws://…/events?token=). Server pushes {kind, ts, id, …}: "
                                   "hello, journal.slice, journal.print, journal.backfill, library.part. Send 'ping' for 'pong'.",
                        "parameters": [_q("token")], "responses": {"101": {"description": "Switching protocols"}}}},
    "/events/slice": _event("slice", "SliceEvent", "SlicingJobComplete: record a slice"),
    "/events/export": _event("export", "ExportEvent", "GCodeExportFinished: attach the exported G-code"),
    "/events/upload": _event("upload", "UploadEvent", "UploadStarted/Finished: record an upload (print, state=uploaded)"),
    "/events/print_state": _event("print_state", "PrintStateEvent", "PrintJobStarted/Finished, PrintStateChanged"),
    "/events/project_saved": _event("project_saved", "ProjectSavedEvent", "ProjectAfterSave: snapshot the 3MF"),
    "/events/device": _event("device", "DeviceEvent", "DeviceOnline/Offline"),
    "/api/v1/journal": {"get": {"tags": ["journal"], "operationId": "journal_list", "summary": "Slices, newest first",
                                "parameters": [_q("limit", "integer"), _q("offset", "integer"),
                                               _q("printer_settings_id"), _q("config_hash")],
                                "responses": {"200": _json(_ref("JournalPage")), **ERRORS}}},
    "/api/v1/journal/diff": {"get": {"tags": ["journal"], "operationId": "journal_diff",
                                     "summary": "Diff two slices' resolved configs (a -> b)",
                                     "parameters": [_q("a", "integer"), _q("b", "integer")],
                                     "responses": {"200": _json(_ref("ConfigDiff")), **ERRORS}}},
    "/api/v1/journal/sync": {
        "get": {"tags": ["journal"], "operationId": "journal_sync_status",
                "summary": "Automatic printer-history sync: state, last success, what the last run added",
                "responses": {"200": _json({"type": "object"}), **ERRORS}},
        "post": {"tags": ["journal"], "operationId": "journal_sync_start",
                 "summary": "Sync now if the last sync is older than max_age_s (default 300) or force; returns at once",
                 "requestBody": _body({"type": "object", "properties": {"max_age_s": {"type": "number"},
                                                                        "force": {"type": "boolean"}}}, required=False),
                 "responses": {"202": _json({"type": "object"}, "Status"), **ERRORS}}},
    "/api/v1/prints/{id}/timelapse": {
        "get": {"tags": ["journal"], "operationId": "print_timelapse",
                "summary": "The print's timelapse video, streamed from the printer (Range supported)",
                "parameters": [_id()], "responses": {"200": {"description": "video/mp4"}, **ERRORS}}},
    "/api/v1/journal/{id}": {"get": {"tags": ["journal"], "operationId": "journal_get", "summary": "One slice",
                                     "parameters": [_id(), _q("config", "string", "0 to omit resolved_config")],
                                     "responses": {"200": _json(_ref("SliceDetail")), **ERRORS}}},
    "/api/v1/journal/{id}/thumbnail": {
        "get": {"tags": ["journal"], "operationId": "journal_thumbnail",
                "summary": "PNG preview extracted from a slice's cached G-code (?token= allowed for <img>)",
                "parameters": [_id()],
                "responses": {"200": {"description": "PNG image", "content": {"image/png": {
                    "schema": {"type": "string", "format": "binary"}}}}, "304": {"description": "Not modified"},
                    **ERRORS}}},
    "/api/v1/reveal": {
        "post": {"tags": ["library"], "operationId": "reveal_file",
                 "summary": "Reveal a library part version, slice G-code or watched folder in the OS file manager",
                 "requestBody": _body({"type": "object", "properties": {
                     "part_id": {"type": "integer"}, "version_no": {"type": "integer"}, "slice_id": {"type": "integer"},
                     "watch_folder_id": {"type": "integer"}}}),
                 "responses": {"200": _json(_ref("Ok")), **ERRORS}}},
    "/api/v1/prints/{id}": {"patch": {"tags": ["journal"], "operationId": "print_update",
                                      "summary": "Set outcome, rating, notes", "parameters": [_id()],
                                      "requestBody": _body(_ref("PrintUpdate")),
                                      "responses": {"200": _json(_ref("Print")), **ERRORS}}},
    "/api/v1/parts": {
        "get": {"tags": ["library"], "operationId": "parts_list", "summary": "Search and list parts",
                "parameters": [_q("q"), _q("tag"), _q("collection_id", "integer"), _q("include_archived"),
                               _q("limit", "integer"), _q("offset", "integer")],
                "responses": {"200": _json(_ref("PartPage")), **ERRORS}},
        "post": {"tags": ["library"], "operationId": "parts_create", "summary": "Import a file as a new part",
                 "requestBody": _body(_ref("PartCreate")),
                 "responses": {"201": _json(_ref("PartDetail"), "Created"),
                               "200": _json(_ref("PartDetail"), "Same file already in the library"), **ERRORS}}},
    "/api/v1/parts/upload": {
        "post": {"tags": ["library"], "operationId": "parts_upload", "summary": "Import uploaded file bytes as a new part",
                 "parameters": [_q("filename")],
                 "requestBody": {"required": True, "content": {"application/octet-stream": {"schema": {"type": "string", "format": "binary"}}}},
                 "responses": {"201": _json(_ref("PartDetail"), "Created"),
                               "200": _json(_ref("PartDetail"), "Same file already in the library"), **ERRORS}}},
    "/api/v1/folders/pick": {
        "post": {"tags": ["library"], "operationId": "folder_pick", "summary": "Show the native folder dialog",
                 "responses": {"200": _json({"type": "object", "properties": {"path": NULLABLE_STR}}), **ERRORS}}},
    "/api/v1/import": {
        "post": {"tags": ["library"], "operationId": "import_start",
                 "summary": "Import a folder tree in the background; subfolders become nested collections",
                 "requestBody": _body({"type": "object", "required": ["path"], "properties": {"path": {"type": "string"}}}),
                 "responses": {"202": _json(_ref("ImportJob"), "Started"), **ERRORS}}},
    "/api/v1/import/{id}": {
        "get": {"tags": ["library"], "operationId": "import_status", "summary": "Progress of a folder import",
                "parameters": [_id()], "responses": {"200": _json(_ref("ImportJob")), **ERRORS}}},
    "/api/v1/watch-folders": {
        "get": {"tags": ["library"], "operationId": "watch_folders_list", "summary": "Watched folders",
                "responses": {"200": _json({"type": "object", "properties": {
                    "items": {"type": "array", "items": _ref("WatchFolder")}}}), **ERRORS}},
        "post": {"tags": ["library"], "operationId": "watch_folder_add", "summary": "Start watching a folder",
                 "requestBody": _body({"type": "object", "required": ["path"], "properties": {"path": {"type": "string"}}}),
                 "responses": {"201": _json(_ref("WatchFolder"), "Created"),
                               "200": _json(_ref("WatchFolder"), "Already watched"), **ERRORS}}},
    "/api/v1/watch-folders/scan": {
        "post": {"tags": ["library"], "operationId": "watch_folders_scan",
                 "summary": "Import new and changed files from the watched folders (background; poll /import/{id})",
                 "requestBody": _body({"type": "object", "properties": {
                     "ids": {"type": "array", "items": {"type": "integer"}, "description": "only these folders"}}},
                     required=False),
                 "responses": {"202": _json(_ref("ImportJob"), "Started, or the scan already running"), **ERRORS}}},
    "/api/v1/watch-folders/{id}": {
        "delete": {"tags": ["library"], "operationId": "watch_folder_remove",
                   "summary": "Stop watching a folder (its parts stay in the library)",
                   "parameters": [_id()], "responses": {"200": _json(_ref("Ok")), **ERRORS}}},
    "/api/v1/printers": {
        "get": {"tags": ["printers"], "operationId": "printers_list", "summary": "Known printers with print counts",
                "responses": {"200": _json({"type": "object", "properties": {
                    "items": {"type": "array", "items": _ref("Printer")}}}), **ERRORS}}},
    "/api/v1/printers/backfill": {
        "post": {"tags": ["printers"], "operationId": "printer_backfill_start",
                 "summary": "Import a Moonraker printer's job history into the journal (background, re-runnable)",
                 "requestBody": _body(_ref("BackfillStart")),
                 "responses": {"202": _json(_ref("BackfillJob"), "Started"), **ERRORS}}},
    "/api/v1/printers/backfill/{id}": {
        "get": {"tags": ["printers"], "operationId": "printer_backfill_status", "summary": "Progress of a backfill",
                "parameters": [_id()], "responses": {"200": _json(_ref("BackfillJob")), **ERRORS}}},
    "/api/v1/parts/{id}": {
        "get": {"tags": ["library"], "operationId": "part_get", "summary": "Part with versions, tags, collections",
                "parameters": [_id()], "responses": {"200": _json(_ref("PartDetail")), **ERRORS}},
        "patch": {"tags": ["library"], "operationId": "part_update", "summary": "Rename, describe, archive, retag",
                  "parameters": [_id()], "requestBody": _body(_ref("PartUpdate")),
                  "responses": {"200": _json(_ref("PartDetail")), **ERRORS}},
        "delete": {"tags": ["library"], "operationId": "part_delete", "summary": "Archive (or ?hard=1 delete)",
                   "parameters": [_id(), _q("hard")], "responses": {"200": _json(_ref("Ok")), **ERRORS}}},
    "/api/v1/parts/{id}/thumbnail": {
        "get": {"tags": ["library"], "operationId": "part_thumbnail",
                "summary": "PNG preview of the latest version (?token= allowed for <img>); 404 if the file has none",
                "parameters": [_id(), _q("v", "string", "thumbnail_sha256 of the part: makes the response immutable")],
                "responses": {"200": {"description": "PNG image", "content": {"image/png": {
                    "schema": {"type": "string", "format": "binary"}}}}, "304": {"description": "Not modified"},
                    **ERRORS}}},
    "/api/v1/parts/{id}/versions": {"post": {"tags": ["library"], "operationId": "part_version_create",
                                             "summary": "Add a version from a file", "parameters": [_id()],
                                             "requestBody": _body(_ref("VersionCreate")),
                                             "responses": {"201": _json(_ref("PartVersion"), "Created"), **ERRORS}}},
    "/api/v1/parts/{id}/tags": {"put": {"tags": ["library"], "operationId": "part_tags_set", "summary": "Replace tags",
                                        "parameters": [_id()],
                                        "requestBody": _body({"type": "object", "required": ["tags"], "properties": {
                                            "tags": {"type": "array", "items": {"type": "string"}}}}),
                                        "responses": {"200": _json({"type": "object", "properties": {
                                            "tags": {"type": "array", "items": {"type": "string"}}}}), **ERRORS}}},
    "/api/v1/tags": {"get": {"tags": ["library"], "operationId": "tags_list", "summary": "All tags with counts",
                             "responses": {"200": _json({"type": "object", "properties": {
                                 "items": {"type": "array", "items": _ref("Tag")}}})}}},
    "/api/v1/collections": {
        "get": {"tags": ["library"], "operationId": "collections_list", "summary": "All collections",
                "responses": {"200": _json({"type": "object", "properties": {
                    "items": {"type": "array", "items": _ref("Collection")}}})}},
        "post": {"tags": ["library"], "operationId": "collections_create", "summary": "Create a collection",
                 "requestBody": _body(_ref("CollectionCreate")),
                 "responses": {"201": _json(_ref("Collection"), "Created"), **ERRORS}}},
    "/api/v1/collections/{id}/parts/{part_id}": {
        "post": {"tags": ["library"], "operationId": "collection_part_add", "summary": "Add a part",
                 "parameters": [_id(), _id("part_id")], "responses": {"200": _json(_ref("Ok")), **ERRORS}},
        "delete": {"tags": ["library"], "operationId": "collection_part_remove", "summary": "Remove a part",
                   "parameters": [_id(), _id("part_id")], "responses": {"200": _json(_ref("Ok")), **ERRORS}}},
    "/api/v1/blobs/{sha}": {"get": {"tags": ["library"], "operationId": "blob_get",
                                    "summary": "Raw blob by sha256 (?token= allowed for <img>)",
                                    "parameters": [{"name": "sha", "in": "path", "required": True,
                                                    "schema": {"type": "string", "pattern": "^[0-9a-f]{64}$"}}],
                                    "responses": {"200": {"description": "File bytes"}, **ERRORS}}},
}


# --- filament inventory (inventory.py / inventory_api.py) -------------------------------------------

_SPOOL_INPUT = {
    "brand": NULLABLE_STR, "material": {"type": "string"}, "sub_type": NULLABLE_STR, "color_name": NULLABLE_STR,
    "color_hex": {"type": ["string", "null"], "pattern": "^#?[0-9A-Fa-f]{6}$"},
    "diameter_mm": {"type": "number"}, "initial_g": {"type": "number", "description": "net filament weight when new"},
    "remaining_g": {"type": "number", "description": "on create defaults to initial_g; a change is booked as an 'adjust' row"},
    "price": NULLABLE_NUM, "currency": {"type": "string"}, "vendor": NULLABLE_STR, "purchased_at": NULLABLE_STR,
    "sku": NULLABLE_STR, "notes": {"type": "string"}, "archived": {"type": "boolean"}}
INVENTORY_SCHEMAS = {
    "SpoolInput": {"type": "object", "properties": _SPOOL_INPUT},
    "Spool": {"type": "object", "properties": {
        **_SPOOL_INPUT, "id": {"type": "integer"}, "color_hex": NULLABLE_STR,
        "printer_id": NULLABLE_INT, "toolhead": NULLABLE_INT, "created_at": {"type": "string"},
        "updated_at": {"type": "string"},
        "used_g": {"type": "number", "description": "initial_g - remaining_g: the sum of every ledger row"},
        "cost_per_g": {"type": ["number", "null"], "description": "price / initial_g"},
        "tag_uids": {"type": "array", "items": {"type": "string"},
                     "description": "chip serials (hex) of the spool's RFID tags; PATCH with a list to replace them"}}},
    "SpoolUsage": {"type": "object", "properties": {
        "id": {"type": "integer"}, "spool_id": {"type": "integer"}, "at": {"type": "string"},
        "grams": {"type": "number", "description": "positive = consumed"},
        "kind": {"type": "string", "enum": ["print", "weigh", "adjust"]}, "print_id": NULLABLE_INT,
        "printer_id": NULLABLE_INT, "toolhead": NULLABLE_INT, "job_ref": NULLABLE_STR,
        "estimated": {"type": "boolean"}, "note": {"type": "string"}}},
    "Toolhead": {"type": "object", "properties": {
        "printer_id": {"type": "integer"}, "printer_name": NULLABLE_STR, "toolhead": {"type": "integer"},
        "reported": {"type": ["object", "null"], "description": "null when the printer reports nothing", "properties": {
            "vendor": NULLABLE_STR, "type": NULLABLE_STR, "sub_type": NULLABLE_STR, "color_hex": NULLABLE_STR,
            "sku": NULLABLE_STR, "exist": {"type": "boolean"},
            "tag_uid": {"type": ["string", "null"], "description": "chip serial (hex) of the RFID tag on the toolhead"}}},
        "spool_id": NULLABLE_INT, "status": {"type": "string", "enum": ["matched", "ambiguous", "unknown", "empty"]},
        "candidates": {"type": "array", "items": {"type": "integer"}}}},
}
_SPOOL = {"200": _json(_ref("Spool")), **ERRORS}
_ITEMS = lambda name: _json({"type": "object", "properties": {"items": {"type": "array", "items": _ref(name)}}})  # noqa: E731
INVENTORY_PATHS = {
    "/api/v1/spools": {
        "get": {"tags": ["inventory"], "operationId": "spools_list", "summary": "Filament spools",
                "parameters": [_q("include_archived")], "responses": {"200": _ITEMS("Spool"), **ERRORS}},
        "post": {"tags": ["inventory"], "operationId": "spool_create", "summary": "Catalogue a spool",
                 "requestBody": _body(_ref("SpoolInput")), "responses": {"201": _json(_ref("Spool"), "Created"), **ERRORS}}},
    "/api/v1/spools/{id}": {
        "get": {"tags": ["inventory"], "operationId": "spool_get", "summary": "One spool",
                "parameters": [_id()], "responses": _SPOOL},
        "patch": {"tags": ["inventory"], "operationId": "spool_update", "summary": "Edit a spool",
                  "parameters": [_id()], "requestBody": _body(_ref("SpoolInput")), "responses": _SPOOL},
        "delete": {"tags": ["inventory"], "operationId": "spool_delete", "summary": "Archive (or ?hard=1 delete)",
                   "parameters": [_id(), _q("hard")], "responses": {"200": _json(_ref("Ok")), **ERRORS}}},
    "/api/v1/spools/{id}/weigh": {
        "post": {"tags": ["inventory"], "operationId": "spool_weigh",
                 "summary": "Record a weighed net remaining weight (the delta becomes a 'weigh' ledger row)",
                 "parameters": [_id()], "requestBody": _body({"type": "object", "required": ["remaining_g"],
                                                               "properties": {"remaining_g": {"type": "number"}}}),
                 "responses": _SPOOL}},
    "/api/v1/spools/{id}/load": {
        "post": {"tags": ["inventory"], "operationId": "spool_load",
                 "summary": "Put a spool on a toolhead (unloads whatever was there)", "parameters": [_id()],
                 "requestBody": _body({"type": "object", "required": ["printer_id", "toolhead"], "properties": {
                     "printer_id": {"type": "integer"}, "toolhead": {"type": "integer"}}}),
                 "responses": _SPOOL}},
    "/api/v1/spools/{id}/unload": {
        "post": {"tags": ["inventory"], "operationId": "spool_unload", "summary": "Back on the shelf",
                 "parameters": [_id()], "responses": _SPOOL}},
    "/api/v1/spools/{id}/usage": {
        "get": {"tags": ["inventory"], "operationId": "spool_usage", "summary": "Ledger rows, newest first",
                "parameters": [_id()], "responses": {"200": _ITEMS("SpoolUsage"), **ERRORS}}},
    "/api/v1/toolheads": {
        "get": {"tags": ["inventory"], "operationId": "toolheads_list",
                "summary": "What each printer toolhead reports and which spool it is matched to",
                "responses": {"200": _ITEMS("Toolhead"), **ERRORS}}},
    "/api/v1/printers/sync": {
        "post": {"tags": ["inventory"], "operationId": "printers_sync",
                 "summary": "Register a Moonraker printer (base_url) and sync it now, or sync all printers",
                 "requestBody": _body({"type": "object", "properties": {"base_url": {"type": "string"},
                                                                        "name": {"type": "string"}}}, required=False),
                 "responses": {"200": _ITEMS("Toolhead"), "502": _json(_ref("Error"), "Printer unreachable"), **ERRORS}}},
}


# --- live printer status and control (device.py / device_api.py) ----------------------------------

_N = lambda schema: {"anyOf": [schema, {"type": "null"}]}  # noqa: E731
_OBJ = lambda props, **kw: {"type": "object", "properties": props, **kw}  # noqa: E731
_STATE = {"type": "string", "enum": ["printing", "paused", "idle", "offline", "error"]}
DEVICE_SCHEMAS = {
    "DeviceTag": _OBJ({"manufacturer": NULLABLE_STR, "weight_g": NULLABLE_NUM, "nozzle_min": NULLABLE_NUM,
                       "nozzle_max": NULLABLE_NUM, "bed_temp": NULLABLE_NUM, "dry_temp": NULLABLE_NUM,
                       "dry_hours": NULLABLE_NUM}, description="the spool's NFC/RFID tag as the printer read it"),
    "DeviceFilament": _OBJ({"type": NULLABLE_STR, "sub_type": NULLABLE_STR, "vendor": NULLABLE_STR,
                            "color_hex": {"type": ["string", "null"], "pattern": "^#[0-9A-F]{6}$"},
                            "color_name": NULLABLE_STR, "detected": {"type": ["boolean", "null"]},
                            "tag": _N(_ref("DeviceTag")),
                            "official": {"type": ["boolean", "null"], "description": "an official (vendor-tagged) spool"},
                            "color_multi": _N(_OBJ({"mode": NULLABLE_INT, "colors": {"type": "array", "items": {
                                "type": "string", "pattern": "^#[0-9A-F]{6}$"}}},
                                description="multi-colour spool: the printer's colour mode and colours"))}),
    "DeviceToolhead": _OBJ({"index": {"type": "integer"}, "label": {"type": "string", "description": "T1.. (multi-tool), T0 (single)"},
                            "temp": NULLABLE_NUM, "target": NULLABLE_NUM, "active": {"type": "boolean"},
                            "nozzle_diameter": NULLABLE_NUM,
                            "nozzle_volume_type": {**NULLABLE_STR, "description": "standard, high_flow, ... (as the printer reports it)"},
                            "filament": _N(_ref("DeviceFilament"))}),
    "DeviceJob": _OBJ({"filename": {"type": "string"}, "title": {"type": "string"},
                       "progress": {"type": "number", "minimum": 0, "maximum": 1},
                       "layer": _N(_OBJ({"current": {"type": "integer"}, "total": {"type": "integer"}})),
                       "started_at": NULLABLE_STR, "elapsed_s": {"type": "integer"}, "remaining_s": NULLABLE_INT,
                       "eta": NULLABLE_STR, "thumbnail_url": NULLABLE_STR}),
    "DeviceSummary": _OBJ({
        "id": {"type": "integer"}, "name": {"type": "string"}, "model": NULLABLE_STR, "host": NULLABLE_STR,
        "online": {"type": "boolean"}, "state": _STATE, "job": _N(_ref("DeviceJob")),
        "last_job": _N(_OBJ({"title": {"type": "string"}, "filename": NULLABLE_STR, "finished_at": NULLABLE_STR, "duration_s": NULLABLE_NUM,
                             "outcome": {"type": ["string", "null"], "description": "Moonraker job status (completed, cancelled, error, ...)"}})),
        "bed": _N(_OBJ({"temp": NULLABLE_NUM, "target": NULLABLE_NUM})), "chamber": _N(_OBJ({"temp": NULLABLE_NUM})),
        "toolheads": {"type": "array", "items": _ref("DeviceToolhead")},
        "camera": _OBJ({"snapshot_url": NULLABLE_STR, "stream_url": NULLABLE_STR,
                        "snapshot_at": {**NULLABLE_STR, "description": "ISO-8601 last-modified time of the snapshot "
                                        "image (null = unknown or a webcam); a stale time means the frame is old"}})}),
    "DeviceDetail": {"allOf": [_ref("DeviceSummary"), _OBJ({
        "position": _N(_OBJ({"x": NULLABLE_NUM, "y": NULLABLE_NUM, "z": NULLABLE_NUM})),
        "homed": {"type": "string"}, "speed_factor": {"type": ["number", "null"], "description": "null when offline"},
        "fans": {"type": "array", "items": _OBJ({"key": {"type": "string"}, "label": {"type": "string"},
                                                  "speed": {"type": "number"}, "controllable": {"type": "boolean"}})},
        "light": _N(_OBJ({"on": {"type": "boolean"}})), "purifier": _N(_OBJ({"attached": {"type": "boolean"}})),
        "defect_detection": _N(_OBJ({"enabled": {"type": "boolean"}, "checks": {"type": "array", "items": _OBJ({
            "key": {"type": "string"}, "enabled": {"type": "boolean"},
            "sensitivity": {"type": "string", "enum": ["low", "medium", "high"]}})}})),
        "timelapse": _N(_OBJ({"enabled": {"type": "boolean"}})),
        "exceptions": {"type": "array", "items": _OBJ({"code": {"type": "string"}, "message": {"type": "string"}})},
        "totals": _N(_OBJ({"jobs": {"type": "integer"}, "print_time_s": NULLABLE_NUM, "filament_mm": NULLABLE_NUM,
                           "longest_s": NULLABLE_NUM})),
        "firmware": NULLABLE_STR,
        "tool_actions": {"type": "array", "description": "toolhead actions this printer has a verified command for",
                         "items": {"type": "string", "enum": ["load", "unload", "extrude", "retract", "pick", "park"]}}})]},
    "DeviceTemperatures": _OBJ({"step_s": {"type": "integer"}, "series": {"type": "array", "items": _OBJ({
        "key": {"type": "string"}, "label": {"type": "string"},
        "temps": {"type": "array", "items": NULLABLE_NUM}, "targets": {"type": "array", "items": NULLABLE_NUM}})}}),
    "DeviceBedMesh": _OBJ({"profile": {"type": "string"}, "min": {"type": "array", "items": {"type": "number"}},
                           "max": {"type": "array", "items": {"type": "number"}},
                           "points": {"type": "array", "items": {"type": "array", "items": {"type": "number"}}}}),
    "DeviceCalibration": _OBJ({
        "vibration": _N(_OBJ({"x_hz": {"type": "number"}, "y_hz": {"type": "number"}, "type": NULLABLE_STR})),
        "tilt": _N(_OBJ({"tolerance_mm": {"type": "number"}})),
        "offsets": _N({"type": "array", "items": _OBJ({"toolhead": {"type": "integer"}, "x": NULLABLE_NUM,
                                                       "y": NULLABLE_NUM, "z": NULLABLE_NUM})})}),
    "DeviceHistory": _OBJ({"total": {"type": "integer"}, "items": {"type": "array", "items": _OBJ({
        "job_id": {"type": "string"}, "title": {"type": "string"}, "filename": NULLABLE_STR, "status": {"type": "string"},
        "started_at": NULLABLE_STR, "print_duration_s": NULLABLE_NUM, "filament_mm": NULLABLE_NUM,
        "thumbnail_url": NULLABLE_STR, "has_timelapse": {"type": ["boolean", "null"]}})}}),
    "DeviceAction": _OBJ({
        "action": {"type": "string", "enum": ["pause", "resume", "cancel", "set_target", "jog", "home", "extrude",
                                              "retract", "load", "unload", "pick", "park", "set_fan", "set_speed",
                                              "set_light", "set_defect_detection", "set_timelapse", "reprint",
                                              "run_calibration", "reconnect"]},
        "heater": {"type": "string", "description": "set_target: heater_bed, extruder, extruder1, ..."},
        "target": {"type": "number", "description": "set_target °C: nozzle 0-300, bed 0-120, capped by the heater's max_temp"},
        "axis": {"type": "string", "enum": ["x", "y", "z"]},
        "distance": {"type": "number", "description": "jog mm, |x|,|y| <= 100, |z| <= 50"},
        "axes": {"type": "string", "enum": ["xy", "z", "all"]},
        "toolhead": {"type": "integer"}, "length": {"type": "number", "description": "extrude/retract mm, 0 < length <= 50"},
        "key": {"type": "string", "description": "set_fan: a fan key from the device detail"},
        "speed": {"type": "number", "minimum": 0, "maximum": 1}, "factor": {"type": "number", "minimum": 0.1, "maximum": 2.0},
        "on": {"type": "boolean"}, "enabled": {"type": "boolean"}, "check": {"type": "string"},
        "check_enabled": {"type": "boolean"}, "sensitivity": {"type": "string", "enum": ["low", "medium", "high"]},
        "filename": {"type": "string"},
        "kind": {"type": "string", "enum": ["bed_mesh", "offsets", "vibration", "tilt", "nozzle_clean"]}},
        required=["action"]),
}
_DEV_ERRORS = {**ERRORS, "502": _json(_ref("Error"), "Printer unreachable or it rejected the command")}
_dev = lambda op, summary, schema, params=(): {"get": {  # noqa: E731
    "tags": ["device"], "operationId": op, "summary": summary, "parameters": [_id(), *params],
    "responses": {"200": _json(schema), **_DEV_ERRORS}}}
_IMAGE = {"200": {"description": "Image bytes (?token= allowed for <img>)"}, **_DEV_ERRORS}
DEVICE_PATHS = {
    "/api/v1/devices": {"get": {"tags": ["device"], "operationId": "devices_list",
                                "summary": "Live status of every printer (unreachable ones as state=offline)",
                                "responses": {"200": _ITEMS("DeviceSummary"), **ERRORS}}},
    "/api/v1/devices/{id}": _dev("device_get", "Summary plus position, fans, light, checks, totals", _ref("DeviceDetail")),
    "/api/v1/devices/{id}/temperatures": _dev("device_temperatures", "Heater/sensor history from Moonraker's temperature store",
                                              _ref("DeviceTemperatures"), [_q("minutes", "integer", "window, default 60")]),
    "/api/v1/devices/{id}/bed_mesh": _dev("device_bed_mesh", "Probed bed mesh (404 when none)", _ref("DeviceBedMesh")),
    "/api/v1/devices/{id}/calibration": _dev("device_calibration", "Input shaper, screw tilt tolerance, toolhead offsets",
                                             _ref("DeviceCalibration")),
    "/api/v1/devices/{id}/history": _dev("device_history", "The printer's own job history, newest first",
                                         _ref("DeviceHistory"), [_q("limit", "integer", "1-100, default 10")]),
    "/api/v1/devices/{id}/thumbnail": {"get": {"tags": ["device"], "operationId": "device_thumbnail",
                                               "summary": "A G-code thumbnail from the printer (proxied)",
                                               "parameters": [_id(), _q("path", "string", "image path under the gcodes root")],
                                               "responses": _IMAGE}},
    "/api/v1/devices/{id}/camera/snapshot": {"get": {"tags": ["device"], "operationId": "device_snapshot",
                                                     "summary": "The printer's latest camera still (proxied)",
                                                     "parameters": [_id()], "responses": _IMAGE}},
    "/api/v1/devices/{id}/actions": {"post": {
        "tags": ["device"], "operationId": "device_action",
        "summary": "Control the printer (validated, state-guarded, audited; 501 = not verified for this printer)",
        "parameters": [_id()], "requestBody": _body(_ref("DeviceAction")),
        "responses": {"200": _json(_ref("Ok")), "409": _json(_ref("Error"), "Not allowed in the printer's current state"),
                      "501": _json(_ref("Error"), "Action not supported/verified on this printer"), **_DEV_ERRORS}}},
}


# --- removing a printer, refreshing the camera-root listing (printer menu) ---------------------------------------
DEVICE_PATHS["/api/v1/devices/{id}"]["delete"] = {
    "tags": ["device"], "operationId": "device_remove",
    "summary": "Stop treating a printer as a device: clears its address (no longer listed or polled) and unloads its "
               "spools; its journal history and print records are kept. Nothing is sent to the printer.",
    "parameters": [_id()],
    "responses": {"200": _json(_OBJ({"ok": {"type": "boolean"}, "id": {"type": "integer"}, "name": NULLABLE_STR,
                                     "unloaded_spools": {"type": "array", "items": {"type": "integer"}}})), **ERRORS}}
DEVICE_PATHS["/api/v1/devices/{id}/history"]["get"]["parameters"].append(
    _q("refresh", "string", "1 = list the camera file root again now (timelapses; otherwise cached ~5 min)"))


def build_openapi(version):
    return {
        "openapi": "3.1.0",
        "info": {"title": "orca2d", "version": version,
                 "description": "Orca v2 sidecar API. Bind 127.0.0.1 only; per-session bearer token."},
        "servers": [{"url": "/"}],
        "security": [{"bearer": []}],
        "components": {"schemas": {**SCHEMAS, **INVENTORY_SCHEMAS, **DEVICE_SCHEMAS},
                       "securitySchemes": {"bearer": {"type": "http", "scheme": "bearer"}}},
        "paths": {**PATHS, **INVENTORY_PATHS, **DEVICE_PATHS},
    }
