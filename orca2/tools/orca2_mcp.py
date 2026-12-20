#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Zero-dependency stdio MCP server for Orca v2's library, journal and filament inventory.

Speaks MCP (JSON-RPC 2.0, newline-delimited stdio) to an MCP client such as Claude Code and turns each tool
call into a request to orca2d, the local helper service the slicer starts. The service's
address and session token change on every launch, so they are read from <datadir>/orca2/session.json on each
call; when Orca v2 is not running the tools say so instead of failing obscurely.

Usage:  orca2_mcp.py [DATADIR]      (default: $ORCA2_DATADIR or ~/Developer/snapmakerOrca/devdata/dev)
"""
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

DATADIR = os.path.expanduser(sys.argv[1] if len(sys.argv) > 1 else
                             os.environ.get("ORCA2_DATADIR", "~/Developer/snapmakerOrca/devdata/dev"))
SERVER_INFO = {"name": "orca2", "version": "0.1"}
NOT_RUNNING = "Orca v2 is not running (no session file). Ask the user to open Orca v2 from the Dock, then retry."


class ToolError(Exception):
    pass


def api(method, path, body=None, timeout=60):
    try:
        with open(os.path.join(DATADIR, "orca2", "session.json"), encoding="utf-8") as f:
            session = json.load(f)
    except OSError:
        raise ToolError(NOT_RUNNING) from None
    req = urllib.request.Request(session["base"] + path, method=method,
                                 data=None if body is None else json.dumps(body).encode(),
                                 headers={"Authorization": "Bearer " + session["token"], "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read() or b"null")
    except urllib.error.HTTPError as error:
        detail = error.read().decode(errors="replace")[:500]
        raise ToolError(f"orca2d answered {error.code}: {detail}") from None
    except (urllib.error.URLError, OSError):
        raise ToolError(NOT_RUNNING.replace("no session file", "the service did not answer")) from None


def wait_job(start_path, body, status_path):
    """Start a background job (folder import, printer history pull) and poll it to the end."""
    job = api("POST", start_path, body)
    deadline = time.time() + 1800
    while job.get("state") == "running" and time.time() < deadline:
        time.sleep(1)
        job = api("GET", status_path.format(id=job["id"]))
    return {k: v for k, v in job.items() if k in
            ("state", "total", "done", "added", "existing", "updated", "failed", "errors", "detail", "root")}


def query(params):
    params = {k: v for k, v in params.items() if v not in (None, "")}
    return ("?" + urllib.parse.urlencode(params)) if params else ""


def brief_part(p):
    v = p.get("latest_version") or {}
    return {"id": p["id"], "name": p["name"], "tags": p.get("tags", []), "collection_id": p.get("collection_id"),
            "format": v.get("format"), "file": v.get("file_name"), "source_path": v.get("source_path"),
            "updated_at": p.get("updated_at")}


def journal_list(a):
    rows = []
    for s in api("GET", "/api/v1/journal" + query({"limit": a.get("limit", 100), "offset": a.get("offset")}))["items"]:
        base = {"slice_id": s["id"], "preset": s.get("print_settings_id"), "printer_preset": s.get("printer_settings_id"),
                "filament": (s.get("filament_settings_ids") or [None])[0], "est_time_s": s.get("est_time_s")}
        if not s["prints"]:
            rows.append(dict(base, type="slice", at=s["created_at"], grams=s.get("filament_used_g")))
        for p in s["prints"]:
            rows.append(dict(base, type="print", print_id=p["id"], title=p.get("title") or p.get("upload_name"),
                             state=p["state"], outcome=p.get("outcome"), defects=p.get("defects", []),
                             notes=p.get("notes") or "", started_at=p.get("started_at"), finished_at=p.get("finished_at"),
                             print_time_s=p.get("print_duration_s"), grams=p.get("filament_used_g"),
                             printer=p.get("printer_name")))
    text = (a.get("search") or "").lower()
    return [r for r in rows if not text or text in json.dumps(r).lower()]


def journal_get(a):
    d = api("GET", f"/api/v1/journal/{int(a['slice_id'])}")
    config = d.pop("resolved_config", None) or {}
    keys = a.get("keys")
    if keys:
        d["settings"] = {k: config.get(k) for k in keys}
    elif a.get("all_settings"):
        d["settings"] = config
    else:   # the handful people check first; pass keys=[...] or all_settings=true for more (there are ~600)
        common = ("layer_height", "initial_layer_print_height", "wall_loops", "sparse_infill_density", "sparse_infill_pattern",
                  "top_shell_layers", "bottom_shell_layers", "enable_support", "support_type", "brim_type", "brim_width",
                  "nozzle_temperature", "hot_plate_temp", "textured_plate_temp", "curr_bed_type", "seam_position",
                  "outer_wall_speed", "inner_wall_speed", "sparse_infill_speed", "travel_speed", "default_acceleration",
                  "filament_type", "filament_colour", "filament_flow_ratio", "pressure_advance", "retraction_length",
                  "nozzle_diameter", "printer_model")
        d["settings"] = {k: config[k] for k in common if k in config}
    d.pop("events", None)
    return d


def obj(properties=None, required=()):
    return {"type": "object", "properties": properties or {}, "required": list(required)}


S, N, I, B = {"type": "string"}, {"type": "number"}, {"type": "integer"}, {"type": "boolean"}
SPOOL_FIELDS = {"brand": S, "material": S, "sub_type": S, "color_name": S,
                "color_hex": {"type": "string", "description": "6 hex digits, no #"},
                "initial_g": {"type": "number", "description": "net filament weight when new, grams"},
                "remaining_g": N, "price": {"type": "number", "description": "what was paid for the spool"},
                "currency": S, "vendor": S, "purchased_at": {"type": "string", "description": "YYYY-MM-DD"}, "notes": S}

# name -> (description, input schema, handler)
TOOLS = {
    "orca2_status": ("Is Orca v2 running? Returns the service health and how many parts, journal entries and spools exist.",
                     obj(), lambda a: {"health": api("GET", "/health"),
                                       "parts": api("GET", "/api/v1/parts?limit=1")["total"],
                                       "journal_entries": len(journal_list({"limit": 500})),
                                       "spools": len(api("GET", "/api/v1/spools")["items"])}),
    # --- library
    "library_list_parts": ("List parts in the Orca v2 library (name, tags, collection, file). Optional text search and collection filter.",
                           obj({"search": S, "tag": S, "collection_id": I, "limit": I}),
                           lambda a: [brief_part(p) for p in api("GET", "/api/v1/parts" + query(
                               {"q": a.get("search"), "tag": a.get("tag"), "collection_id": a.get("collection_id"),
                                "limit": a.get("limit", 200)}))["items"]]),
    "library_get_part": ("One part with its versions, tags, collections and the slices made from it.",
                         obj({"part_id": I}, ["part_id"]), lambda a: api("GET", f"/api/v1/parts/{int(a['part_id'])}")),
    "library_list_collections": ("All collections (folders) in the library, with parent ids and part counts.",
                                 obj(), lambda a: api("GET", "/api/v1/collections")["items"]),
    "library_import_folder": ("Import every model file (STL, 3MF, STEP, OBJ) under a folder into the library. Subfolders become "
                              "nested collections; files already in the library are not duplicated. Waits until done.",
                              obj({"path": {"type": "string", "description": "absolute folder path"}}, ["path"]),
                              lambda a: wait_job("/api/v1/import", {"path": a["path"]}, "/api/v1/import/{id}")),
    "library_import_file": ("Import one model file into the library as a new part.",
                            obj({"path": S, "name": S, "tags": {"type": "array", "items": S}}, ["path"]),
                            lambda a: brief_part(api("POST", "/api/v1/parts", {k: a[k] for k in ("path", "name", "tags") if k in a}))),
    "library_update_part": ("Rename a part, change its description, or replace its tags.",
                            obj({"part_id": I, "name": S, "description": S, "tags": {"type": "array", "items": S}}, ["part_id"]),
                            lambda a: brief_part(api("PATCH", f"/api/v1/parts/{int(a['part_id'])}",
                                                     {k: a[k] for k in ("name", "description", "tags") if k in a}))),
    # --- journal
    "journal_list": ("The print journal, newest first: every print and slice with its title, state, verdict, time and filament used. "
                     "`search` filters on any text (part name, preset, outcome).",
                     obj({"search": S, "limit": I, "offset": I}), journal_list),
    "journal_get": ("Full record of one journal entry by slice_id: the prints made from it and the slicer settings read from its G-code. "
                    "Returns the common settings by default; pass `keys` for specific ones or all_settings=true for everything (~600).",
                    obj({"slice_id": I, "keys": {"type": "array", "items": S}, "all_settings": B}, ["slice_id"]), journal_get),
    "journal_compare": ("Setting-by-setting difference between two journal entries (slice ids), e.g. a failed print against a good one.",
                        obj({"a": I, "b": I}, ["a", "b"]),
                        lambda a: api("GET", f"/api/v1/journal/diff?a={int(a['a'])}&b={int(a['b'])}")),
    "journal_set_verdict": ("Record how a print turned out: outcome pass | partial | fail (or null to clear), optional defect codes and notes.",
                            obj({"print_id": I, "outcome": {"type": ["string", "null"], "enum": ["pass", "partial", "fail", None]},
                                 "defects": {"type": "array", "items": S}, "notes": S}, ["print_id"]),
                            lambda a: api("PATCH", f"/api/v1/prints/{int(a['print_id'])}",
                                          {k: a[k] for k in ("outcome", "defects", "notes") if k in a})),
    "journal_pull_printer_history": ("Read the printer's own job history (Moonraker) into the journal. Read-only on the printer; "
                                     "prints already recorded are left alone. Uses the registered printer unless base_url is given.",
                                     obj({"base_url": {"type": "string", "description": "e.g. http://192.168.0.222:7125"}}),
                                     lambda a: wait_job("/api/v1/printers/backfill", {"base_url": a.get("base_url") or registered_printer()},
                                                        "/api/v1/printers/backfill/{id}")),
    # --- inventory
    "inventory_list_spools": ("Filament spools in stock: brand, material, colour, grams left, price paid, and the toolhead each is loaded on.",
                              obj(), lambda a: api("GET", "/api/v1/spools")["items"]),
    "inventory_add_spool": ("Add a spool to the inventory.", obj(SPOOL_FIELDS, ["material"]), lambda a: api("POST", "/api/v1/spools", a)),
    "inventory_update_spool": ("Change a spool's details (brand, colour, price, notes…).", obj(dict(SPOOL_FIELDS, spool_id=I), ["spool_id"]),
                               lambda a: api("PATCH", f"/api/v1/spools/{int(a['spool_id'])}", {k: v for k, v in a.items() if k != "spool_id"})),
    "inventory_weigh_spool": ("Correct a spool's remaining filament after weighing it (grams of filament, not including the empty spool).",
                              obj({"spool_id": I, "remaining_g": N}, ["spool_id", "remaining_g"]),
                              lambda a: api("POST", f"/api/v1/spools/{int(a['spool_id'])}/weigh", {"remaining_g": a["remaining_g"]})),
    "inventory_load_spool": ("Mark a spool as loaded on a printer toolhead (0-based), or pass toolhead=null to put it back on the shelf.",
                             obj({"spool_id": I, "printer_id": I, "toolhead": {"type": ["integer", "null"]}}, ["spool_id"]),
                             lambda a: api("POST", f"/api/v1/spools/{int(a['spool_id'])}/unload", {}) if a.get("toolhead") is None
                             else api("POST", f"/api/v1/spools/{int(a['spool_id'])}/load",
                                      {"printer_id": a.get("printer_id") or registered_printer(want="id"), "toolhead": a["toolhead"]})),
    "inventory_spool_usage": ("A spool's history: every print that used it and every weigh-in, newest first.",
                              obj({"spool_id": I}, ["spool_id"]), lambda a: api("GET", f"/api/v1/spools/{int(a['spool_id'])}/usage")["items"]),
    "inventory_toolheads": ("What the printer reports on each toolhead right now (brand, type, colour) and the spool matched to it. "
                            "Reads the printer first unless refresh=false.",
                            obj({"refresh": B}),
                            lambda a: (api("POST", "/api/v1/printers/sync", {}) if a.get("refresh", True) else api("GET", "/api/v1/toolheads"))["items"]),
}


def registered_printer(want="host"):
    printers = [p for p in api("GET", "/api/v1/printers")["items"] if str(p.get("host") or "").startswith("http")]
    if not printers:
        raise ToolError("No printer is registered yet. Pass base_url (e.g. http://192.168.0.222:7125).")
    return printers[0][want]


def handle(req):
    method, rid = req.get("method"), req.get("id")
    if method == "initialize":
        version = (req.get("params") or {}).get("protocolVersion", "2024-11-05")
        return {"jsonrpc": "2.0", "id": rid, "result": {
            "protocolVersion": version, "capabilities": {"tools": {"listChanged": False}}, "serverInfo": SERVER_INFO}}
    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": rid, "result": {"tools": [
            {"name": name, "description": desc, "inputSchema": schema} for name, (desc, schema, _) in TOOLS.items()]}}
    if method == "tools/call":
        params = req.get("params") or {}
        tool = TOOLS.get(params.get("name"))
        try:
            if tool is None:
                raise ToolError(f"unknown tool {params.get('name')!r}")
            text, is_error = json.dumps(tool[2](params.get("arguments") or {}), indent=1, default=str), False
        except ToolError as error:
            text, is_error = str(error), True
        except Exception as error:  # noqa: BLE001 - a bad argument must come back as a tool error, not kill the server
            text, is_error = f"{type(error).__name__}: {error}", True
        return {"jsonrpc": "2.0", "id": rid, "result": {"content": [{"type": "text", "text": text}], "isError": is_error}}
    if method == "ping":
        return {"jsonrpc": "2.0", "id": rid, "result": {}}
    if rid is None:   # a notification (e.g. notifications/initialized): nothing to answer
        return None
    return {"jsonrpc": "2.0", "id": rid, "error": {"code": -32601, "message": f"method not found: {method}"}}


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            reply = handle(json.loads(line))
        except ValueError:
            reply = {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "parse error"}}
        if reply is not None:
            sys.stdout.write(json.dumps(reply) + "\n")
            sys.stdout.flush()


if __name__ == "__main__":
    main()
