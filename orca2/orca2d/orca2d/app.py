# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Orca v2 contributors
"""The orca2d HTTP/WebSocket API (Starlette).

Plugin pages are loaded with SetPage() under a file:// base URL, so the web UI is cross-origin from a
``null`` origin until it navigates to /app/: every response carries ``Access-Control-Allow-Origin: *``
and the session token travels in a header (``Authorization: Bearer`` or ``X-Orca2-Token``), never a
cookie. ``?token=`` is accepted on GET and WebSocket requests, which cannot set headers (<img>, WS).
Public without a token: /app/* (static UI, no data) and /openapi.json.
"""

import asyncio
import contextlib
import hmac
import json
import logging
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.parse import parse_qs

import anyio
from starlette.applications import Starlette
from starlette.exceptions import HTTPException
from starlette.middleware import Middleware
from starlette.middleware.cors import CORSMiddleware
from starlette.responses import FileResponse, HTMLResponse, JSONResponse, Response
from starlette.routing import Mount, Route, WebSocketRoute
from starlette.staticfiles import StaticFiles
from starlette.websockets import WebSocket, WebSocketDisconnect

from . import __version__
from .blobs import BlobStore
from .db import open_database
from . import device_api, inventory_api
from .device import Devices
from .gcode import GcodeParseError
from .inventory import Inventory
from .journal import Journal, NotFound
from .journal_sync import JournalSync
from .library import Library
from .moonraker import Moonraker, backfill as moonraker_backfill
from .openapi import build_openapi
from .pick import pick_folder

log = logging.getLogger("orca2d.api")

STATIC_DIR = Path(__file__).resolve().parent / "static"
API = "/api/v1"
EVENT_KINDS = ("slice", "export", "upload", "print_state", "project_saved", "device")
WATCH_FIRST_SCAN = 15   # seconds after start before the watched folders are first scanned
WATCH_INTERVAL = 300    # seconds between scans of the watched folders


def find_web_dir(explicit=None):
    """The built web UI: $ORCA2D_WEB_DIR, else <plugin>/web (installed), else orca2/web/dist (repo)."""
    here = Path(__file__).resolve().parent
    # frozen helper (scripts/build_helper.sh): <root>/orca2d/orca2d next to <root>/web
    frozen = Path(sys.executable).resolve().parent.parent / "web" if getattr(sys, "frozen", False) else None
    for candidate in (explicit, os.environ.get("ORCA2D_WEB_DIR"), frozen, here.parent / "web",
                      here.parents[2] / "web" / "dist"):
        if candidate and (Path(candidate) / "index.html").is_file():
            return Path(candidate)
    return None


# --- auth ---------------------------------------------------------------------------------------

def _is_public(path):
    return path == "/app" or path.startswith("/app/") or path == "/openapi.json"


class TokenAuth:
    """Pure ASGI middleware (BaseHTTPMiddleware does not cover WebSockets)."""

    def __init__(self, app, token):
        self.app = app
        self.token = token

    def _ok(self, scope):
        headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope.get("headers", [])}
        auth = headers.get("authorization", "")
        candidates = [auth[7:]] if auth.startswith("Bearer ") else []
        candidates.append(headers.get("x-orca2-token", ""))
        if scope["type"] == "websocket" or scope.get("method") in ("GET", "HEAD"):
            candidates += parse_qs(scope.get("query_string", b"").decode()).get("token", [])
        return any(c and hmac.compare_digest(c, self.token) for c in candidates)

    async def __call__(self, scope, receive, send):
        if scope["type"] not in ("http", "websocket") or _is_public(scope["path"]) \
                or scope.get("method") == "OPTIONS" or self._ok(scope):
            return await self.app(scope, receive, send)
        if scope["type"] == "websocket":
            await send({"type": "websocket.close", "code": 4401})
            return None
        response = JSONResponse({"error": "unauthorized"}, status_code=401)
        return await response(scope, receive, send)


# --- websocket hub ------------------------------------------------------------------------------

class EventHub:
    """Fan-out of server events to every connected /events socket."""

    def __init__(self):
        self.sockets = set()

    async def publish(self, kind, **data):
        message = json.dumps({"kind": kind, "ts": time.time(), **data}, default=str)
        for ws in list(self.sockets):
            try:
                await ws.send_text(message)
            except Exception:  # noqa: BLE001 - a dead socket must not break the publisher
                self.sockets.discard(ws)

    async def endpoint(self, ws: WebSocket):
        await ws.accept()
        self.sockets.add(ws)
        await ws.send_text(json.dumps({"kind": "hello", "service": "orca2d", "version": __version__}))
        try:
            while True:
                text = await ws.receive_text()
                if text == "ping":
                    await ws.send_text(json.dumps({"kind": "pong"}))
        except WebSocketDisconnect:
            pass
        finally:
            self.sockets.discard(ws)


# --- static UI ----------------------------------------------------------------------------------

# On every HTML document under /app/: the UI never frames anything but itself and never embeds plugins. Kept to
# these two directives so scripts, styles, fonts, images, fetch and WebSocket (including the printer addresses the
# Inventory page talks to) are not affected.
APP_CSP = "frame-src 'self'; object-src 'none'"


def _with_csp(response):
    if response.headers.get("content-type", "").startswith("text/html"):
        response.headers["Content-Security-Policy"] = APP_CSP
    return response


class SpaStatic(StaticFiles):
    """StaticFiles with a fallback to index.html for client-side routes."""

    async def get_response(self, path, scope):
        try:
            response = await super().get_response(path, scope)
        except HTTPException as error:
            if error.status_code != 404 or "." in Path(path).name:
                raise
            response = await super().get_response("index.html", scope)
        return _with_csp(response)


# --- app ----------------------------------------------------------------------------------------

def _error_response(error):
    if isinstance(error, NotFound):
        return JSONResponse({"error": "not found", "detail": str(error)}, status_code=404)
    if isinstance(error, GcodeParseError):
        return JSONResponse({"error": "unparseable gcode", "detail": str(error)}, status_code=422)
    if isinstance(error, (ValueError, KeyError, TypeError)):
        return JSONResponse({"error": "bad request", "detail": str(error)}, status_code=400)
    raise error


async def _body(request):
    raw = await request.body()
    if not raw:
        return {}
    try:
        data = json.loads(raw)
    except ValueError as error:
        raise ValueError(f"invalid JSON: {error}") from None
    if not isinstance(data, dict):
        raise ValueError("JSON body must be an object")
    return data


def _int(request, name, default):
    value = request.query_params.get(name)
    return default if value in (None, "") else int(value)


def create_app(data_dir, token, web_dir=None, on_shutdown_request=None, poll_printers=False, poll_interval=20.0):
    """poll_printers starts the inventory's Moonraker poller (off by default so tests never touch a network)."""
    data_dir = Path(data_dir)
    data_dir.mkdir(parents=True, exist_ok=True)
    db = open_database(data_dir)
    blobs = BlobStore(data_dir / "blobs", db)
    journal = Journal(db, blobs)
    library = Library(db, blobs)
    inventory = Inventory(db, journal)
    devices = Devices(db)
    hub = EventHub()
    journal_sync = JournalSync(journal)
    web_dir = find_web_dir(web_dir)
    started = time.time()

    async def call(fn, *args, **kwargs):
        """Run blocking work (SQLite, hashing, parsing) off the event loop and map errors."""
        try:
            return await anyio.to_thread.run_sync(lambda: fn(*args, **kwargs))
        except Exception as error:  # noqa: BLE001
            return _error_response(error)

    def respond(result, status=200):
        return result if isinstance(result, Response) else JSONResponse(result, status_code=status)

    # -- meta

    async def health(request):
        return JSONResponse({
            "ok": True, "service": "orca2d", "version": __version__, "pid": os.getpid(),
            "python": sys.version.split()[0], "uptime_s": round(time.time() - started, 3),
            "schema_version": db.schema_version(), "data_dir": str(data_dir), "db_path": str(db.path),
            "web_ui": bool(web_dir), "origin": request.headers.get("origin"),
        })

    async def openapi(request):
        return JSONResponse(build_openapi(__version__))

    async def shutdown(request):
        if on_shutdown_request is None:
            return JSONResponse({"error": "shutdown not available"}, status_code=409)
        on_shutdown_request()
        return JSONResponse({"ok": True})

    # -- events (plugin -> journal)

    def make_event_endpoint(kind):
        async def endpoint(request):
            try:
                payload = await _body(request)
            except ValueError as error:
                return _error_response(error)
            result = await call(journal.ingest, kind, payload)
            if isinstance(result, Response):
                return result
            if result.get("slice_id"):
                await hub.publish("journal.slice", id=result["slice_id"], event=kind)
            if result.get("print_id"):
                await hub.publish("journal.print", id=result["print_id"], event=kind)
            return JSONResponse(result)
        endpoint.__name__ = f"event_{kind}"
        return endpoint

    # -- journal

    async def journal_list(request):
        try:
            limit, offset = _int(request, "limit", 50), _int(request, "offset", 0)
        except ValueError as error:
            return _error_response(error)
        return respond(await call(journal.list, limit=min(limit, 500), offset=offset,
                                  printer_settings_id=request.query_params.get("printer_settings_id"),
                                  config_hash=request.query_params.get("config_hash")))

    async def journal_detail(request):
        include = request.query_params.get("config", "1") not in ("0", "false")
        return respond(await call(journal.get, request.path_params["id"], include_config=include))

    async def journal_thumbnail(request):
        sha = await call(journal.slice_thumbnail, request.path_params["id"])
        if isinstance(sha, Response):
            return sha
        headers = {"ETag": f'"{sha}"', "Cache-Control": "private, max-age=31536000, immutable"}
        if f'"{sha}"' in request.headers.get("if-none-match", ""):
            return Response(status_code=304, headers=headers)
        return FileResponse(blobs.path_for(sha), media_type="image/png", headers=headers)

    def _reveal_path(body):
        target = None
        if body.get("slice_id") is not None:
            row = db.one("SELECT gcode_path, gcode_blob_sha256 FROM slice WHERE id=?", (int(body["slice_id"]),))
            if row is None:
                raise NotFound(f"slice {body['slice_id']}")
            gp = Path(row["gcode_path"]) if row.get("gcode_path") else None
            if gp and gp.is_file():
                target = gp
            elif row.get("gcode_blob_sha256"):
                bp = blobs.path_for(row["gcode_blob_sha256"])
                if bp.is_file():
                    target = bp
        elif body.get("part_id") is not None:
            vno = body.get("version_no")
            row = db.one(
                "SELECT source_path, blob_sha256 FROM part_version WHERE part_id=?"
                + (" AND version_no=?" if vno is not None else " ORDER BY version_no DESC LIMIT 1"),
                (int(body["part_id"]), int(vno)) if vno is not None else (int(body["part_id"]),))
            if row is None:
                raise NotFound(f"part {body['part_id']}")
            sp = Path(row["source_path"]) if row.get("source_path") else None
            if sp and sp.is_file():
                target = sp
            elif row.get("blob_sha256"):
                bp = blobs.path_for(row["blob_sha256"])
                if bp.is_file():
                    target = bp
        elif body.get("watch_folder_id") is not None:
            row = db.one("SELECT path FROM watch_folder WHERE id=?", (int(body["watch_folder_id"]),))
            if row is None:
                raise NotFound(f"watched folder {body['watch_folder_id']}")
            target = Path(row["path"])
        else:
            raise ValueError("part_id, slice_id or watch_folder_id is required")
        if not target or not target.exists():
            raise NotFound("file not found on disk")
        if sys.platform == "darwin":
            subprocess.Popen(["open", "-R", str(target)])
        elif sys.platform.startswith("win"):
            subprocess.Popen(["explorer", f"/select,{target}"])
        else:
            subprocess.Popen(["xdg-open", str(target.parent)])
        return {"ok": True, "path": str(target)}

    async def reveal_file(request):
        try:
            body = await _body(request)
        except ValueError as error:
            return _error_response(error)
        return respond(await call(_reveal_path, body))

    async def journal_diff(request):
        a, b = request.query_params.get("a"), request.query_params.get("b")
        if not (a and b and a.isdigit() and b.isdigit()):
            return _error_response(ValueError("query parameters a and b (slice ids) are required"))
        return respond(await call(journal.diff, a, b))

    async def journal_sync_status(request):
        """The automatic printer-history sync: state (idle/syncing/error), when it last succeeded, what it added."""
        return JSONResponse(journal_sync.status())

    async def journal_sync_start(request):
        """Sync now when the last good sync is older than max_age_s (default 300) or force is true; returns at
        once with the status (state 'syncing' when a run started). A 'journal.sync' event follows when it ends."""
        try:
            body = await _body(request)
        except ValueError:
            body = {}
        max_age = float(body.get("max_age_s", 300) or 0)
        journal_sync.trigger(hub, force=bool(body.get("force")), max_age=max_age)
        await asyncio.sleep(0)   # let a started run mark itself 'syncing' before the status is read
        return JSONResponse(journal_sync.status(), status_code=202)

    async def print_timelapse(request):
        """Stream a print's timelapse video from the printer's 'camera' file root (passes Range through)."""
        try:
            host, name = await anyio.to_thread.run_sync(journal.timelapse_of, request.path_params["id"])
        except NotFound as error:
            return JSONResponse({"error": "not found", "detail": str(error)}, status_code=404)
        import urllib.error
        import urllib.request
        from urllib.parse import quote
        from starlette.responses import StreamingResponse
        headers = {"User-Agent": "orca2d"}
        if request.headers.get("range"):
            headers["Range"] = request.headers["range"]
        url = host.rstrip("/") + "/server/files/camera/" + quote(name)
        try:
            upstream = await anyio.to_thread.run_sync(
                lambda: urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=15))
        except urllib.error.HTTPError as error:
            return JSONResponse({"error": "not found", "detail": f"printer answered {error.code}"},
                                status_code=404 if error.code == 404 else 502)
        except OSError as error:
            return JSONResponse({"error": "unreachable", "detail": f"printer not reachable: {error}"}, status_code=502)

        def chunks():
            with upstream:
                while True:
                    block = upstream.read(1 << 16)
                    if not block:
                        break
                    yield block
        out = {k: upstream.headers[k] for k in ("Content-Length", "Content-Range", "Accept-Ranges") if upstream.headers.get(k)}
        return StreamingResponse(chunks(), status_code=upstream.status, media_type="video/mp4", headers=out)

    async def print_update(request):
        try:
            changes = await _body(request)
        except ValueError as error:
            return _error_response(error)
        result = await call(journal.update_print, request.path_params["id"], changes)
        if not isinstance(result, Response):
            await hub.publish("journal.print", id=result["id"], event="update")
        return respond(result)

    # -- library

    async def parts_list(request):
        qp = request.query_params
        try:
            collection = qp.get("collection_id")
            kwargs = dict(q=qp.get("q"), tag=qp.get("tag"),
                          collection_id=int(collection) if collection else None,
                          include_archived=qp.get("include_archived") in ("1", "true"),
                          limit=min(_int(request, "limit", 100), 20000), offset=_int(request, "offset", 0))
        except ValueError as error:
            return _error_response(error)
        return respond(await call(library.list_parts, **kwargs))

    async def parts_create(request):
        try:
            body = await _body(request)
        except ValueError as error:
            return _error_response(error)
        result = await call(library.create_part, body.get("path"), name=body.get("name"),
                            description=body.get("description", ""), tags=body.get("tags") or (),
                            collection_ids=body.get("collection_ids") or (),
                            allow_duplicate=bool(body.get("allow_duplicate")))
        if isinstance(result, Response):
            return result
        await hub.publish("library.part", id=result["id"], event="existing" if result["existing"] else "created")
        return JSONResponse(result, status_code=200 if result["existing"] else 201)

    imports = {}   # job id -> progress dict of a running or finished folder import

    async def folder_pick(request):
        return respond(await call(lambda: {"path": pick_folder()}))

    async def import_start(request):
        """Start importing a folder tree in the background; poll GET /import/{id} for progress."""
        try:
            path = Path(str((await _body(request)).get("path") or "")).expanduser()
        except ValueError as error:
            return _error_response(error)
        if not path.is_dir():
            return JSONResponse({"error": "bad request", "detail": f"folder not found: {path}"}, status_code=400)
        job_id = len(imports) + 1
        job = imports[job_id] = {"id": job_id, "state": "running", "total": 0, "done": 0}

        async def run():
            try:
                await anyio.to_thread.run_sync(library.import_folder, path, job)
                job["state"] = "done"
            except Exception as error:  # noqa: BLE001
                job.update(state="failed", detail=str(error))
            await hub.publish("library.import", id=job_id, event=job["state"])

        job["task"] = asyncio.create_task(run())   # keep a reference so the task is not collected
        return JSONResponse({k: v for k, v in job.items() if k != "task"}, status_code=202)

    async def import_status(request):
        job = imports.get(request.path_params["id"])
        if job is None:
            return JSONResponse({"error": "not found", "detail": "no such import"}, status_code=404)
        return JSONResponse({k: v for k, v in job.items() if k != "task"})

    # -- watched folders: rescanned on request and every WATCH_INTERVAL seconds while the app runs

    scan = {"job": None}   # the watched-folder scan running now, if any (its progress is also in `imports`)

    async def watch_folders_list(request):
        return respond({"items": await anyio.to_thread.run_sync(library.list_watch_folders)})

    async def watch_folder_add(request):
        try:
            body = await _body(request)
        except ValueError as error:
            return _error_response(error)
        result = await call(library.add_watch_folder, body.get("path"))
        if isinstance(result, Response):
            return result
        return JSONResponse(result, status_code=200 if result["existing"] else 201)

    async def watch_folder_remove(request):
        return respond(await call(library.remove_watch_folder, request.path_params["id"]))

    def start_scan(ids=None):
        """Start a scan of the watched folders, or return the one already running."""
        running = scan["job"]
        if running is not None and running["state"] == "running":
            return running
        job_id = len(imports) + 1
        job = imports[job_id] = {"id": job_id, "kind": "watch", "state": "running", "total": 0, "done": 0}
        scan["job"] = job

        async def run():
            try:
                await anyio.to_thread.run_sync(lambda: library.scan_watch_folders(job, ids))
                job["state"] = "done"
            except Exception as error:  # noqa: BLE001
                log.exception("watched folder scan failed")
                job.update(state="failed", detail=str(error))
            await hub.publish("library.import", id=job_id, event=job["state"],
                              added=job.get("added", 0), updated=job.get("updated", 0))

        job["task"] = asyncio.create_task(run())
        return job

    async def watch_folders_scan(request):
        """Import new and changed files from the watched folders in the background; poll GET /import/{id}."""
        try:
            body = await _body(request)
            ids = body.get("ids")
            if ids is not None and (not isinstance(ids, list) or not all(isinstance(i, int) for i in ids)):
                raise ValueError("ids must be a list of watched folder ids")
        except ValueError as error:
            return _error_response(error)
        job = start_scan(ids)
        return JSONResponse({k: v for k, v in job.items() if k != "task"}, status_code=202)

    async def watch_loop():
        with contextlib.suppress(Exception):   # folders imported by an earlier version become watched, once
            adopted = await anyio.to_thread.run_sync(library.adopt_imported_folders)
            if adopted:
                log.info("now watching %d imported folder(s): %s", len(adopted), ", ".join(adopted))
        await asyncio.sleep(WATCH_FIRST_SCAN)
        while True:
            if await anyio.to_thread.run_sync(lambda: bool(db.one("SELECT 1 AS x FROM watch_folder LIMIT 1"))):
                job = start_scan()
                with contextlib.suppress(Exception):
                    await job["task"]
            await asyncio.sleep(WATCH_INTERVAL)

    # -- printers

    backfills = {}   # job id -> progress dict of a running or finished printer history backfill

    def _backfill_view(job):
        return {**{k: v for k, v in job.items() if k != "task"}, "errors": list(job["errors"])}

    async def printers_list(request):
        return respond({"items": await anyio.to_thread.run_sync(journal.printers)})

    async def backfill_start(request):
        """Pull a Moonraker printer's job history into the journal in the background (same pattern as
        /import); poll GET /printers/backfill/{id}."""
        try:
            body = await _body(request)
            client = Moonraker(body.get("base_url"), api_key=body.get("api_key"))
        except ValueError as error:
            return _error_response(error)
        job_id = len(backfills) + 1
        job = backfills[job_id] = {
            "id": job_id, "state": "running", "base_url": client.base_url, "name": body.get("name"),
            "printer_id": None, "total": 0, "done": 0, "added": 0, "existing": 0, "updated": 0, "failed": 0,
            "current": None, "errors": []}

        async def run():
            try:
                await anyio.to_thread.run_sync(moonraker_backfill, journal, client, job, body.get("name"))
                job["state"] = "done"
            except Exception as error:  # noqa: BLE001
                job.update(state="failed", detail=f"{type(error).__name__}: {error}")
            await hub.publish("journal.backfill", id=job_id, event=job["state"], added=job["added"])

        job["task"] = asyncio.create_task(run())
        return JSONResponse(_backfill_view(job), status_code=202)

    async def backfill_status(request):
        job = backfills.get(request.path_params["id"])
        if job is None:
            return JSONResponse({"error": "not found", "detail": "no such backfill"}, status_code=404)
        return JSONResponse(_backfill_view(job))

    async def parts_upload(request):
        """Import a file the web UI holds as bytes (a picked or dropped file has no path in a browser).
        ?folder=A/B files the part in nested collections A > B (a dropped folder keeps its structure)."""
        file_name = Path(request.query_params.get("filename") or "").name
        folders = [f for f in (request.query_params.get("folder") or "").split("/") if f and f not in (".", "..")]
        with tempfile.TemporaryDirectory(prefix="orca2d-upload-") as tmp:
            target = Path(tmp) / (file_name or "upload")
            with open(target, "wb") as out:
                async for chunk in request.stream():
                    out.write(chunk)
            result = await call(library.create_part, target, keep_source=False)
        if isinstance(result, Response):
            return result
        if folders:
            await call(lambda: library.add_to_collection(library.collection_for_path(folders), result["id"]))
        await hub.publish("library.part", id=result["id"], event="existing" if result["existing"] else "created")
        return JSONResponse(result, status_code=200 if result["existing"] else 201)

    async def part_detail(request):
        return respond(await call(library.get_part, request.path_params["id"]))

    async def part_thumbnail(request):
        """PNG preview of the part's latest version (made on first request for older parts). The URL
        is per part while the image is per version, so by default the browser revalidates with the
        ETag; a caller that adds ?v=<thumbnail_sha256> gets a response it may cache for good."""
        sha = await call(library.part_thumbnail, request.path_params["id"])
        if isinstance(sha, Response):
            return sha
        pinned = request.query_params.get("v") == sha
        headers = {"ETag": f'"{sha}"',
                   "Cache-Control": "private, max-age=31536000, immutable" if pinned else "private, no-cache"}
        if f'"{sha}"' in request.headers.get("if-none-match", ""):
            return Response(status_code=304, headers=headers)
        return FileResponse(blobs.path_for(sha), media_type="image/png", headers=headers)

    async def part_update(request):
        try:
            body = await _body(request)
        except ValueError as error:
            return _error_response(error)
        result = await call(library.update_part, request.path_params["id"], body)
        if not isinstance(result, Response):
            await hub.publish("library.part", id=result["id"], event="updated")
        return respond(result)

    async def part_delete(request):
        hard = request.query_params.get("hard") in ("1", "true")
        result = await call(library.delete_part, request.path_params["id"], hard=hard)
        if not isinstance(result, Response):
            await hub.publish("library.part", id=request.path_params["id"], event="deleted" if hard else "archived")
        return respond(result)

    async def part_versions_create(request):
        try:
            body = await _body(request)
        except ValueError as error:
            return _error_response(error)
        result = await call(library.add_version, request.path_params["id"], body.get("path"),
                            kind=body.get("kind", "edited"), notes=body.get("notes", ""),
                            parent_version_id=body.get("parent_version_id"),
                            cad_recipe_json=body.get("cad_recipe_json"), gen_prompt=body.get("gen_prompt"))
        if isinstance(result, Response):
            return result
        await hub.publish("library.part", id=result["part_id"], event="version", version_id=result["id"])
        return JSONResponse(result, status_code=201)

    async def part_tags_put(request):
        try:
            body = await _body(request)
        except ValueError as error:
            return _error_response(error)
        tags = body.get("tags")
        if not isinstance(tags, list):
            return _error_response(ValueError("tags must be a list of strings"))
        result = await call(library.set_tags, request.path_params["id"], tags)
        return respond(result if isinstance(result, Response) else {"tags": result})

    async def tags_list(request):
        return respond({"items": await anyio.to_thread.run_sync(library.list_tags)})

    async def collections_list(request):
        return respond({"items": await anyio.to_thread.run_sync(library.list_collections)})

    async def collections_create(request):
        try:
            body = await _body(request)
        except ValueError as error:
            return _error_response(error)
        result = await call(library.create_collection, body.get("name"), body.get("parent_id"))
        return respond(result, 201)

    async def collection_part_add(request):
        return respond(await call(library.add_to_collection, request.path_params["id"], request.path_params["part_id"]))

    async def collection_part_remove(request):
        return respond(await call(library.remove_from_collection, request.path_params["id"],
                                  request.path_params["part_id"]))

    async def blob_get(request):
        sha = request.path_params["sha"]
        try:
            path = blobs.path_for(sha)
        except ValueError as error:
            return _error_response(error)
        if not path.is_file():
            return JSONResponse({"error": "not found"}, status_code=404)
        row = await anyio.to_thread.run_sync(lambda: db.one("SELECT mime FROM blob WHERE sha256=?", (sha,)))
        return FileResponse(path, media_type=(row or {}).get("mime") or "application/octet-stream",
                            headers={"Cache-Control": "private, max-age=31536000, immutable"})

    async def placeholder(request):
        return _with_csp(HTMLResponse((STATIC_DIR / "placeholder.html").read_text(encoding="utf-8")))

    routes = [
        Route("/health", health),
        Route(API + "/health", health),
        Route("/openapi.json", openapi),
        Route("/shutdown", shutdown, methods=["POST"]),
        WebSocketRoute("/events", hub.endpoint),
        *[Route(f"/events/{kind}", make_event_endpoint(kind), methods=["POST"]) for kind in EVENT_KINDS],
        Route(API + "/journal", journal_list),
        Route(API + "/journal/diff", journal_diff),
        Route(API + "/journal/sync", journal_sync_status),
        Route(API + "/journal/sync", journal_sync_start, methods=["POST"]),
        Route(API + "/prints/{id:int}/timelapse", print_timelapse),
        Route(API + "/journal/{id:int}", journal_detail),
        Route(API + "/journal/{id:int}/thumbnail", journal_thumbnail),
        Route(API + "/reveal", reveal_file, methods=["POST"]),
        Route(API + "/prints/{id:int}", print_update, methods=["PATCH"]),
        Route(API + "/parts", parts_list),
        Route(API + "/parts", parts_create, methods=["POST"]),
        Route(API + "/parts/upload", parts_upload, methods=["POST"]),
        Route(API + "/folders/pick", folder_pick, methods=["POST"]),
        Route(API + "/import", import_start, methods=["POST"]),
        Route(API + "/import/{id:int}", import_status),
        Route(API + "/watch-folders", watch_folders_list),
        Route(API + "/watch-folders", watch_folder_add, methods=["POST"]),
        Route(API + "/watch-folders/scan", watch_folders_scan, methods=["POST"]),
        Route(API + "/watch-folders/{id:int}", watch_folder_remove, methods=["DELETE"]),
        Route(API + "/printers", printers_list),
        Route(API + "/printers/backfill", backfill_start, methods=["POST"]),
        Route(API + "/printers/backfill/{id:int}", backfill_status),
        Route(API + "/parts/{id:int}", part_detail),
        Route(API + "/parts/{id:int}", part_update, methods=["PATCH"]),
        Route(API + "/parts/{id:int}", part_delete, methods=["DELETE"]),
        Route(API + "/parts/{id:int}/thumbnail", part_thumbnail),
        Route(API + "/parts/{id:int}/versions", part_versions_create, methods=["POST"]),
        Route(API + "/parts/{id:int}/tags", part_tags_put, methods=["PUT"]),
        Route(API + "/tags", tags_list),
        Route(API + "/collections", collections_list),
        Route(API + "/collections", collections_create, methods=["POST"]),
        Route(API + "/collections/{id:int}/parts/{part_id:int}", collection_part_add, methods=["POST"]),
        Route(API + "/collections/{id:int}/parts/{part_id:int}", collection_part_remove, methods=["DELETE"]),
        Route(API + "/blobs/{sha}", blob_get),
        *inventory_api.routes(API, inventory, hub, call, respond, _body, _error_response),
        *device_api.routes(API, devices, hub, call, respond, _body, _error_response),
    ]
    if web_dir:
        routes.append(Mount("/app", app=SpaStatic(directory=str(web_dir), html=True)))
    else:
        routes += [Route("/app", placeholder), Route("/app/{rest:path}", placeholder)]

    @contextlib.asynccontextmanager
    async def lifespan(app):
        log.info("api up: data_dir=%s db=%s schema=v%d web=%s", data_dir, db.path, db.schema_version(), web_dir)
        async def device_status():
            await device_api.publish(hub, await anyio.to_thread.run_sync(devices.poll))
        poller = asyncio.create_task(inventory_api.poll(inventory, hub, poll_interval, also=(device_status,))) \
            if poll_printers else None
        history_sync = asyncio.create_task(journal_sync.loop(hub)) if poll_printers else None
        watcher = asyncio.create_task(watch_loop()) if poll_printers else None
        yield
        if watcher:
            watcher.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await watcher
        if history_sync:
            history_sync.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await history_sync
            await journal_sync.stop()
        if poller:
            poller.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await poller
        for ws in list(hub.sockets):
            try:
                await ws.close(code=1001)
            except Exception:  # noqa: BLE001
                pass
        db.close()
        log.info("api down")

    middleware = [
        Middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
                   allow_headers=["Authorization", "Content-Type", "X-Orca2-Token"], max_age=600),
        Middleware(TokenAuth, token=token),
    ]
    app = Starlette(routes=routes, middleware=middleware, lifespan=lifespan)
    app.state.db, app.state.journal, app.state.library, app.state.hub = db, journal, library, hub
    app.state.web_dir = web_dir
    app.state.inventory = inventory
    app.state.devices = devices
    app.state.journal_sync = journal_sync
    return app
