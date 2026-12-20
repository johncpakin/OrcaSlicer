"""aiohttp transport: Moonraker HTTP + JSON-RPC WebSocket, octoprint_compat, webcam, /sim admin.

Every Moonraker method is implemented once in `Api.call(method, params)`; the HTTP
routes and the WebSocket both go through it, as real Moonraker does.
"""
from __future__ import annotations

import asyncio
import copy
import json
import logging
import platform
import re
import time
import uuid
from typing import Any

from aiohttp import WSMsgType, web

from . import image
from .engine import Engine, Faults
from .gcode import parse_gcode

log = logging.getLogger("moonsim")
MOONRAKER_VERSION = "v0.9.3-sim"
KLIPPER_VERSION = "v0.12.0-sim"
TICK_REAL = 0.5  # seconds between engine ticks (real time)


class RpcError(Exception):
    def __init__(self, code: int, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def _diff(old: Any, new: Any) -> Any:
    """Recursive delta of dicts; returns None when equal. Lists are compared whole."""
    if isinstance(old, dict) and isinstance(new, dict):
        out = {}
        for k, v in new.items():
            if k not in old:
                out[k] = copy.deepcopy(v)
            else:
                d = _diff(old[k], v)
                if d is not None:
                    out[k] = d
        return out or None
    return None if old == new else copy.deepcopy(new)


class Connection:
    """One WebSocket client, with its subscription and last-sent status."""
    _seq = 0

    def __init__(self, ws: web.WebSocketResponse):
        Connection._seq += 1
        self.id = 1_000_000 + Connection._seq
        self.ws = ws
        self.subscription: dict[str, list[str] | None] = {}
        self.last_sent: dict = {}
        self.identified: dict = {}


class Api:
    def __init__(self, engine: Engine, hostname: str, port: int, api_key: str | None, webcam_base: str):
        self.engine = engine
        self.hostname = hostname
        self.port = port
        self.api_key = api_key
        self.webcam_base = webcam_base
        self.connections: dict[int, Connection] = {}
        self.start_time = time.time()

    # ----------------------------------------------------------- dispatcher
    async def call(self, method: str, params: dict | list | None, conn: Connection | None = None) -> Any:
        p: dict = params if isinstance(params, dict) else {}
        e = self.engine
        try:
            if method == "server.info":
                return {
                    "klippy_connected": e.klippy_state != "disconnected", "klippy_state": e.klippy_state,
                    "components": ["klippy_connection", "file_manager", "machine", "database", "data_store",
                                   "history", "webcam", "octoprint_compat", "update_manager", "job_queue"],
                    "failed_components": [], "registered_directories": ["config", "gcodes", "logs"],
                    "warnings": [], "websocket_count": len(self.connections),
                    "moonraker_version": MOONRAKER_VERSION, "missing_klippy_requirements": [],
                    "api_version": [1, 5, 0], "api_version_string": "1.5.0",
                }
            if method == "server.config":
                return {"config": {"server": {"host": "0.0.0.0", "port": self.port}, "history": {}, "octoprint_compat": {}}, "orig": {}, "files": []}
            if method == "server.connection.identify":
                if conn is None:
                    raise RpcError(-32601, "Method not available over HTTP")
                conn.identified = {k: p.get(k) for k in ("client_name", "version", "type", "url")}
                return {"connection_id": conn.id}
            if method == "server.websocket.id":
                return {"websocket_id": conn.id if conn else 0}
            if method == "printer.info":
                return {
                    "state": e.klippy_state, "state_message": e.status["webhooks"]["state_message"],
                    "hostname": self.hostname, "software_version": KLIPPER_VERSION, "cpu_info": "moonsim",
                    "klipper_path": "/sim/klipper", "python_path": "/sim/python", "log_file": "/sim/klippy.log",
                    "config_file": "/sim/printer.cfg", "app": "Klipper",
                }
            if method == "printer.objects.list":
                return {"objects": e.objects_list()}
            if method == "printer.objects.query":
                objs = p.get("objects") or {}
                return {"eventtime": e.eventtime(), "status": e.query(objs)}
            if method == "printer.objects.subscribe":
                if conn is None:
                    raise RpcError(-32601, "Subscriptions require a websocket")
                conn.subscription = p.get("objects") or {}
                status = e.query(conn.subscription)
                conn.last_sent = copy.deepcopy(status)
                return {"eventtime": e.eventtime(), "status": status}
            if method == "printer.query_endstops.status":
                return {"x": "open", "y": "open", "z": "open"}
            if method == "printer.gcode.script":
                e.run_gcode(p.get("script", ""))
                return "ok"
            if method == "printer.gcode.help":
                return {"SDCARD_PRINT_FILE": "Loads a SD file and starts the print", "PAUSE": "", "RESUME": "", "CANCEL_PRINT": ""}
            if method == "printer.print.start":
                fn = p.get("filename", "")
                e.start_print(fn)
                return "ok"
            if method == "printer.print.pause":
                e.pause_print(); return "ok"
            if method == "printer.print.resume":
                e.resume_print(); return "ok"
            if method == "printer.print.cancel":
                e.cancel_print(); return "ok"
            if method == "printer.emergency_stop":
                e.emergency_stop(); return "ok"
            if method in ("printer.restart", "printer.firmware_restart"):
                e.firmware_restart(); return "ok"
            if method == "server.files.list":
                root = p.get("root", "gcodes")
                if root == "camera" and self._camera_root():
                    return [{"path": "monitor.jpg", "modified": time.time(), "size": 0, "permissions": "r"}]
                if root != "gcodes":
                    return []
                return [{"path": n, "modified": f["modified"], "size": f["size"], "permissions": "rw"}
                        for n, f in sorted(e.files.items())]
            if method == "server.files.roots":
                roots = [{"name": "config", "path": "/sim/config", "permissions": "rw"},
                         {"name": "gcodes", "path": "/sim/gcodes", "permissions": "rw"},
                         {"name": "logs", "path": "/sim/logs", "permissions": "r"}]
                if self._camera_root():   # U1: the firmware keeps snapshots and timelapses here
                    roots.append({"name": "camera", "path": "/sim/camera", "permissions": "r"})
                return roots
            if method == "server.files.metadata":
                md = e.file_metadata(p.get("filename", ""))
                if md is None:
                    raise RpcError(404, f"Metadata not available for <{p.get('filename')}>")
                return md
            if method == "server.files.metascan":
                md = e.file_metadata(p.get("filename", ""))
                if md is None:
                    raise RpcError(404, "File not found")
                return md
            if method == "server.files.thumbnails":
                return []
            if method == "server.files.get_directory":
                return {"dirs": [], "files": await self.call("server.files.list", {"root": "gcodes"}),
                        "disk_usage": {"total": 10**10, "used": sum(f["size"] for f in e.files.values()), "free": 10**10},
                        "root_info": {"name": "gcodes", "permissions": "rw"}}
            if method == "server.files.delete_file":
                path = p.get("path", "")
                name = path.split("/", 1)[1] if path.startswith("gcodes/") else path
                if not e.delete_file(name):
                    raise RpcError(404, "File not found")
                return {"item": {"path": name, "root": "gcodes"}, "action": "delete_file"}
            if method == "server.history.list":
                return e.history_list(limit=int(p.get("limit", 50)), start=int(p.get("start", 0)),
                                      since=_fnum(p.get("since")), before=_fnum(p.get("before")),
                                      order=p.get("order", "desc"))
            if method == "server.history.totals":
                return e.history_totals()
            if method == "server.history.get_job":
                job = e.history_get(p.get("uid", ""))
                if job is None:
                    raise RpcError(404, "Job not found")
                return {"job": job}
            if method == "server.history.delete_job":
                return {"deleted_jobs": e.history_delete(p.get("uid"), all_=bool(p.get("all")))}
            if method == "server.webcams.list":
                # a real U1 registers no webcam (its camera is reached through the 'camera' file root)
                return {"webcams": [self._webcam()] if e.profile["info"].get("webcam", True) else []}
            if method == "server.webcams.get_item":
                return {"webcam": self._webcam()}
            if method == "machine.system_info":
                return {"system_info": {
                    "python": {"version": list(platform.python_version_tuple()), "version_string": platform.python_version()},
                    "cpu_info": {"cpu_count": 4, "bits": "64bit", "processor": platform.machine(), "model": "moonsim",
                                 "total_memory": 4000000, "memory_units": "kB"},
                    "sd_info": {}, "distribution": {"name": "moonsim", "id": "moonsim", "version": "1"},
                    "virtualization": {"virt_type": "none", "virt_identifier": "none"},
                    "network": {}, "canbus": {}, "instance_ids": {"moonraker": "moonraker", "klipper": "klipper"},
                    "service_state": {"klipper": {"active_state": "active", "sub_state": "running"},
                                      "moonraker": {"active_state": "active", "sub_state": "running"}},
                    "provider": "none", "available_services": ["klipper", "moonraker"],
                    **({"product_info": e.profile["info"]["product_info"]} if "product_info" in e.profile["info"] else {}),
                }}
            if method == "machine.proc_stats":
                return {"moonraker_stats": [], "throttled_state": {"bits": 0, "flags": []},
                        "cpu_temp": 42.0, "network": {}, "system_cpu_usage": {}, "system_uptime": time.time() - self.start_time, "websocket_connections": len(self.connections)}
            if method == "server.database.item":
                ns = p.get("namespace", "")
                return {"namespace": ns, "key": p.get("key"), "value": {}}
            if method == "server.database.list":
                return {"namespaces": ["moonsim"]}
            if method == "server.job_queue.status":
                return {"queued_jobs": [], "queue_state": "ready"}
            if method == "server.temperature_store":
                return e.temperature_store()
            if method == "server.gcode_store":
                return {"gcode_store": [{"message": g, "time": time.time(), "type": "command"} for g in e.gcode_log[-50:]]}
            if method == "machine.update.status":
                return {"busy": False, "github_rate_limit": 60, "github_requests_remaining": 60, "github_limit_reset_time": 0, "version_info": {}}
            if method == "access.oneshot_token":
                return uuid.uuid4().hex
            if method == "access.info":
                return {"default_source": "moonraker", "available_sources": ["moonraker"]}
            raise RpcError(-32601, f"Method not found: {method}")
        except RpcError:
            raise
        except KeyError as ex:
            raise RpcError(400, str(ex).strip("'"))
        except RuntimeError as ex:
            raise RpcError(400, str(ex))

    def _camera_root(self) -> bool:
        return bool(self.engine.profile["info"].get("camera_root"))

    def _webcam(self) -> dict:
        return {
            "name": "sim-cam", "location": "printer", "service": "mjpegstreamer-adaptive", "enabled": True,
            "icon": "mdiWebcam", "target_fps": 5, "target_fps_idle": 1,
            "stream_url": f"{self.webcam_base}/webcam/?action=stream",
            "snapshot_url": f"{self.webcam_base}/webcam/?action=snapshot",
            "flip_horizontal": False, "flip_vertical": False, "rotation": 0, "aspect_ratio": "4:3",
            "source": "config", "uid": "sim-cam-0000", "extra_data": {},
        }

    # ----------------------------------------------------------- broadcast
    async def broadcast_status(self) -> None:
        e = self.engine
        status = e.snapshot()
        for conn in list(self.connections.values()):
            if not conn.subscription:
                continue
            cur = e.query(conn.subscription)
            delta = _diff(conn.last_sent, cur)
            if delta:
                conn.last_sent = copy.deepcopy(cur)
                await self._send(conn, {"jsonrpc": "2.0", "method": "notify_status_update", "params": [delta, e.eventtime()]})
        del status

    async def broadcast_events(self) -> None:
        for method, params in self.engine.drain_events():
            msg = {"jsonrpc": "2.0", "method": method}
            if params is not None and params != []:
                msg["params"] = params if isinstance(params, list) else [params]
            for conn in list(self.connections.values()):
                await self._send(conn, msg)

    async def _send(self, conn: Connection, msg: dict) -> None:
        try:
            await conn.ws.send_str(json.dumps(msg))
        except Exception:
            self.connections.pop(conn.id, None)

    async def disconnect_all(self) -> None:
        for conn in list(self.connections.values()):
            try:
                await conn.ws.close(code=1001, message=b"simulated disconnect")
            except Exception:
                pass
        self.connections.clear()

    async def tick_loop(self) -> None:
        e = self.engine
        try:
            while True:
                await asyncio.sleep(TICK_REAL)
                e.tick(TICK_REAL * e.time_scale)
                if e.request_disconnect:
                    e.request_disconnect = False
                    await self.disconnect_all()
                await self.broadcast_status()
                await self.broadcast_events()
        except asyncio.CancelledError:
            pass


def _fnum(v: Any) -> float | None:
    try:
        return float(v) if v not in (None, "") else None
    except (TypeError, ValueError):
        return None


# =============================================================== HTTP layer
def _result(result: Any) -> web.Response:
    return web.json_response({"result": result})


def _error(code: int, message: str) -> web.Response:
    status = code if 400 <= code < 600 else 400
    return web.json_response({"error": {"code": status, "message": message, "traceback": ""}}, status=status)


def build_app(engine: Engine, hostname: str, port: int, api_key: str | None = None,
              webcam_base: str | None = None) -> web.Application:
    webcam_base = webcam_base or f"http://127.0.0.1:{port}"
    api = Api(engine, hostname, port, api_key, webcam_base)
    app = web.Application(client_max_size=512 * 1024 * 1024)
    app["api"] = api
    app["engine"] = engine

    @web.middleware
    async def auth_mw(request: web.Request, handler):
        if api_key and not request.path.startswith(("/sim", "/webcam", "/websocket")):
            key = request.headers.get("X-Api-Key") or request.query.get("token")
            if key != api_key:
                return web.json_response({"error": {"code": 401, "message": "Unauthorized"}}, status=401)
        return await handler(request)

    app.middlewares.append(auth_mw)

    # --- generic HTTP <-> RPC mapping -----------------------------------
    async def rpc_http(request: web.Request, method: str, params: dict) -> web.Response:
        try:
            return _result(await api.call(method, params))
        except RpcError as ex:
            return _error(ex.code, ex.message)

    def route(http_method: str, path: str, rpc: str, *, query_objects: bool = False):
        async def handler(request: web.Request):
            params: dict = dict(request.match_info)
            params.update(request.query)
            if request.can_read_body and request.content_type == "application/json":
                try:
                    body = await request.json()
                    if isinstance(body, dict):
                        params.update(body)
                except Exception:
                    pass
            elif request.can_read_body and http_method == "POST" and request.content_type == "application/x-www-form-urlencoded":
                params.update(dict(await request.post()))
            if query_objects:
                objs: dict[str, list[str] | None] = {}
                for k, v in request.query.items():
                    objs[k] = v.split(",") if v else None
                if isinstance(params.get("objects"), dict):
                    objs.update(params["objects"])
                params = {"objects": objs}
            return await rpc_http(request, rpc, params)
        app.router.add_route(http_method, path, handler)

    route("GET", "/server/info", "server.info")
    route("GET", "/server/config", "server.config")
    route("GET", "/printer/info", "printer.info")
    route("GET", "/printer/objects/list", "printer.objects.list")
    route("GET", "/printer/objects/query", "printer.objects.query", query_objects=True)
    route("POST", "/printer/objects/query", "printer.objects.query", query_objects=True)
    route("GET", "/printer/query_endstops/status", "printer.query_endstops.status")
    route("POST", "/printer/gcode/script", "printer.gcode.script")
    route("GET", "/printer/gcode/help", "printer.gcode.help")
    route("POST", "/printer/print/start", "printer.print.start")
    route("POST", "/printer/print/pause", "printer.print.pause")
    route("POST", "/printer/print/resume", "printer.print.resume")
    route("POST", "/printer/print/cancel", "printer.print.cancel")
    route("POST", "/printer/emergency_stop", "printer.emergency_stop")
    route("POST", "/printer/restart", "printer.restart")
    route("POST", "/printer/firmware_restart", "printer.firmware_restart")
    route("GET", "/server/files/list", "server.files.list")
    route("GET", "/server/files/roots", "server.files.roots")
    route("GET", "/server/files/metadata", "server.files.metadata")
    route("GET", "/server/files/metascan", "server.files.metascan")
    route("POST", "/server/files/metascan", "server.files.metascan")
    route("GET", "/server/files/thumbnails", "server.files.thumbnails")
    route("GET", "/server/files/directory", "server.files.get_directory")
    route("DELETE", "/server/files/{path:.*}", "server.files.delete_file")
    route("GET", "/server/history/list", "server.history.list")
    route("GET", "/server/history/totals", "server.history.totals")
    route("GET", "/server/history/job", "server.history.get_job")
    route("DELETE", "/server/history/job", "server.history.delete_job")
    route("GET", "/server/webcams/list", "server.webcams.list")
    route("GET", "/server/webcams/item", "server.webcams.get_item")
    route("GET", "/machine/system_info", "machine.system_info")
    route("GET", "/machine/proc_stats", "machine.proc_stats")
    route("GET", "/machine/update/status", "machine.update.status")
    route("GET", "/server/database/item", "server.database.item")
    route("GET", "/server/database/list", "server.database.list")
    route("GET", "/server/job_queue/status", "server.job_queue.status")
    route("GET", "/server/temperature_store", "server.temperature_store")
    route("GET", "/server/gcode_store", "server.gcode_store")
    route("POST", "/access/oneshot_token", "access.oneshot_token")
    route("GET", "/access/info", "access.info")

    # --- uploads / downloads -----------------------------------------------
    async def read_upload(request: web.Request) -> tuple[str, bytes, dict]:
        fields: dict[str, str] = {}
        filename, data = "", b""
        reader = await request.multipart()
        async for part in reader:
            if part.name == "file":
                filename = part.filename or "upload.gcode"
                data = await part.read(decode=False)
            else:
                fields[part.name or ""] = (await part.text()).strip()
        return filename, data, fields

    async def files_upload(request: web.Request):
        if engine.faults.reject_uploads:
            return _error(500, "Simulated upload failure (reject_uploads)")
        filename, data, fields = await read_upload(request)
        if not filename:
            return _error(400, "No file in upload")
        root = fields.get("root", "gcodes")
        if root != "gcodes":
            return _error(400, f"Uploads to root '{root}' not supported by moonsim")
        path = fields.get("path", "").strip("/")
        name = f"{path}/{filename}" if path else filename
        engine.add_file(name, data, parse_gcode(data))
        started = False
        if fields.get("print", "false").lower() == "true":
            try:
                engine.start_print(name)
                started = True
            except RuntimeError as ex:
                log.warning("upload print=true but could not start: %s", ex)
        return web.json_response({"item": {"path": name, "root": "gcodes", "size": len(data),
                                           "modified": engine.files[name]["modified"]},
                                  "print_started": started, "action": "create_file"}, status=201)

    app.router.add_post("/server/files/upload", files_upload)

    async def files_download(request: web.Request):
        name = request.match_info["path"]
        item = engine.files.get(name)
        if item is None:
            return _error(404, "File not found")
        return web.Response(body=item["data"], content_type="text/plain")

    app.router.add_get("/server/files/gcodes/{path:.*}", files_download)

    async def camera_file(request: web.Request):
        if not api._camera_root() or request.match_info["path"] != "monitor.jpg":
            return _error(404, "File not found")
        body, ctype = _frame()
        return web.Response(body=body, content_type=ctype, headers={"Cache-Control": "no-cache"})

    app.router.add_get("/server/files/camera/{path:.*}", camera_file)

    # --- JSON-RPC over HTTP (POST /jsonrpc, like Moonraker's "jsonrpc" transport) --
    async def jsonrpc_http(request: web.Request):
        body = await request.json()
        resp = await handle_rpc_message(body, None)
        return web.json_response(resp)

    app.router.add_post("/jsonrpc", jsonrpc_http)

    async def handle_rpc_message(msg: dict, conn: Connection | None) -> dict | None:
        mid = msg.get("id")
        try:
            result = await api.call(msg.get("method", ""), msg.get("params"), conn)
            return None if mid is None else {"jsonrpc": "2.0", "result": result, "id": mid}
        except RpcError as ex:
            return {"jsonrpc": "2.0", "error": {"code": ex.code, "message": ex.message}, "id": mid}
        except Exception as ex:  # pragma: no cover
            log.exception("rpc failure")
            return {"jsonrpc": "2.0", "error": {"code": -32603, "message": str(ex)}, "id": mid}

    # --- WebSocket --------------------------------------------------------
    async def websocket(request: web.Request):
        if api_key:
            key = request.headers.get("X-Api-Key") or request.query.get("token")
            if key != api_key:
                return web.json_response({"error": {"code": 401, "message": "Unauthorized"}}, status=401)
        ws = web.WebSocketResponse(heartbeat=20)
        await ws.prepare(request)
        conn = Connection(ws)
        api.connections[conn.id] = conn
        log.info("ws connect id=%s from %s", conn.id, request.remote)
        try:
            async for m in ws:
                if m.type == WSMsgType.TEXT:
                    try:
                        payload = json.loads(m.data)
                    except json.JSONDecodeError:
                        await ws.send_str(json.dumps({"jsonrpc": "2.0", "error": {"code": -32700, "message": "Parse error"}, "id": None}))
                        continue
                    msgs = payload if isinstance(payload, list) else [payload]
                    for one in msgs:
                        resp = await handle_rpc_message(one, conn)
                        if resp is not None:
                            await ws.send_str(json.dumps(resp))
                    # commands can emit events (e.g. history added) -> flush now so ordering is tight
                    await api.broadcast_status()
                    await api.broadcast_events()
                elif m.type in (WSMsgType.ERROR, WSMsgType.CLOSE):
                    break
        finally:
            api.connections.pop(conn.id, None)
            log.info("ws disconnect id=%s", conn.id)
        return ws

    app.router.add_get("/websocket", websocket)
    app.router.add_get("/klippysocket", websocket)

    # --- octoprint_compat (what the U1 preset's host_type=octoprint uses) ----
    async def oc_version(request: web.Request):
        return web.json_response({"server": "1.5.0", "api": "0.1", "text": f"OctoPrint (Moonraker {MOONRAKER_VERSION})"})

    async def oc_server(request: web.Request):
        return web.json_response({"server": "1.5.0", "safemode": "settings"})

    async def oc_login(request: web.Request):
        return web.json_response({"_is_external_client": False, "_login_mechanism": "apikey", "name": "_api",
                                  "active": True, "admin": True, "apikey": None, "permissions": [], "groups": ["admins", "users"]})

    async def oc_settings(request: web.Request):
        return web.json_response({"plugins": {"UltimakerFormatPackage": {"align_inline_thumbnail": False}},
                                  "feature": {"sdSupport": False, "temperatureGraph": False},
                                  "webcam": {"webcamEnabled": True, "streamUrl": api._webcam()["stream_url"],
                                             "snapshotUrl": api._webcam()["snapshot_url"], "flipH": False, "flipV": False, "rotate90": False}})

    async def oc_job(request: web.Request):
        ps = engine.ps
        state = {"printing": "Printing", "paused": "Paused", "complete": "Operational", "standby": "Operational",
                 "cancelled": "Operational", "error": "Error"}.get(ps["state"], "Offline")
        est = engine.current["est"] if engine.current else None
        return web.json_response({
            "job": {"file": {"name": ps["filename"] or None, "path": ps["filename"] or None}, "estimatedPrintTime": est,
                    "filament": {"length": ps["filament_used"], "volume": 0}, "user": "_api"},
            "progress": {"completion": engine.vsd["progress"] * 100.0, "filepos": engine.vsd["file_position"],
                         "printTime": ps["print_duration"], "printTimeLeft": max(0.0, (est or 0) - ps["print_duration"]) if est else 0,
                         "printTimeLeftOrigin": "estimate"},
            "state": state,
        })

    async def oc_printer(request: web.Request):
        ps_state = engine.ps["state"]
        t = {"bed": {"actual": engine.status["heater_bed"]["temperature"], "target": engine.status["heater_bed"]["target"], "offset": 0}}
        i = 0
        for name in sorted(k for k in engine.status if re.fullmatch(r"extruder\d*", k)):
            t[f"tool{i}"] = {"actual": engine.status[name]["temperature"], "target": engine.status[name]["target"], "offset": 0}
            i += 1
        return web.json_response({
            "temperature": t,
            "state": {"text": "Operational" if ps_state not in ("printing", "paused") else ps_state.title(),
                      "flags": {"operational": True, "paused": ps_state == "paused", "printing": ps_state == "printing",
                                "cancelling": False, "pausing": False, "error": ps_state == "error", "ready": ps_state not in ("printing", "paused"),
                                "closedOrError": ps_state == "error"}},
        })

    async def oc_files_local(request: web.Request):
        if engine.faults.reject_uploads:
            return _error(500, "Simulated upload failure (reject_uploads)")
        filename, data, fields = await read_upload(request)
        if not filename:
            return _error(400, "No file in upload")
        path = fields.get("path", "").strip("/")
        name = f"{path}/{filename}" if path else filename
        engine.add_file(name, data, parse_gcode(data))
        started = False
        if fields.get("print", "false").lower() == "true":
            try:
                engine.start_print(name)
                started = True
            except RuntimeError as ex:
                log.warning("octoprint upload print=true but could not start: %s", ex)
        return web.json_response({"files": {"local": {"name": name, "path": name, "origin": "local",
                                                      "refs": {"resource": f"http://{request.host}/api/files/local/{name}",
                                                               "download": f"http://{request.host}/downloads/files/local/{name}"}}},
                                  "done": True}, status=201)

    async def oc_files(request: web.Request):
        return web.json_response({"files": [{"name": n, "path": n, "type": "machinecode", "typePath": ["machinecode", "gcode"],
                                             "origin": "local", "size": f["size"], "date": int(f["modified"])}
                                            for n, f in engine.files.items()], "free": 10**10, "total": 10**10})

    async def oc_profiles(request: web.Request):
        return web.json_response({"profiles": {"_default": {"id": "_default", "name": "Default", "color": "default",
                                                            "model": engine.profile["info"]["model"], "default": True, "current": True,
                                                            "heatedBed": True, "heatedChamber": False,
                                                            "extruder": {"count": engine.profile["info"]["toolheads"], "offsets": [[0, 0]]}}}})

    app.router.add_get("/api/version", oc_version)
    app.router.add_get("/api/server", oc_server)
    app.router.add_get("/api/login", oc_login)
    app.router.add_post("/api/login", oc_login)
    app.router.add_get("/api/settings", oc_settings)
    app.router.add_get("/api/job", oc_job)
    app.router.add_get("/api/printer", oc_printer)
    app.router.add_get("/api/files", oc_files)
    app.router.add_get("/api/files/local", oc_files)
    app.router.add_post("/api/files/local", oc_files_local)
    app.router.add_get("/api/printerprofiles", oc_profiles)

    # --- webcam ---------------------------------------------------------------
    def _frame() -> tuple[bytes, str]:
        return image.frame(engine.vsd["progress"], engine.ps["state"], engine.ps["info"]["current_layer"] or 0, hostname)

    async def webcam(request: web.Request):
        action = request.query.get("action", "snapshot")
        if action == "snapshot":
            body, ctype = _frame()
            return web.Response(body=body, content_type=ctype, headers={"Cache-Control": "no-cache"})
        boundary = "moonsimframe"
        resp = web.StreamResponse(headers={"Content-Type": f"multipart/x-mixed-replace; boundary={boundary}",
                                           "Cache-Control": "no-cache"})
        await resp.prepare(request)
        try:
            while True:
                body, ctype = _frame()
                await resp.write(f"--{boundary}\r\nContent-Type: {ctype}\r\nContent-Length: {len(body)}\r\n\r\n".encode() + body + b"\r\n")
                await asyncio.sleep(0.5)
        except (asyncio.CancelledError, ConnectionResetError):
            pass
        return resp

    app.router.add_get("/webcam/", webcam)
    app.router.add_get("/webcam", webcam)
    app.router.add_get("/webcam/snapshot", webcam)

    # --- /sim admin (not part of Moonraker) ----------------------------------
    async def sim_state(request: web.Request):
        return web.json_response(engine.sim_state())

    async def sim_fault(request: web.Request):
        """POST {"action": "cancel"|"error"|"klippy_shutdown"|"klippy_disconnect"|"disconnect"|"restart"|"pause"|"resume"|"complete",
                 "message"?: str}  or  {"set": {fault-field: value, ...}} to arm layer-based faults."""
        body = await request.json()
        if "set" in body:
            for k, v in body["set"].items():
                if not hasattr(engine.faults, k):
                    return _error(400, f"unknown fault field {k}")
                setattr(engine.faults, k, v)
        action = body.get("action")
        if action == "cancel":
            engine.cancel_print()
        elif action == "error":
            engine.fail_print(body.get("message"))
        elif action == "klippy_shutdown":
            engine.klippy_shutdown(body.get("message", "Simulated shutdown"))
        elif action == "klippy_disconnect":
            engine.klippy_disconnect()
        elif action == "restart":
            engine.firmware_restart()
        elif action == "disconnect":
            await api.disconnect_all()
        elif action == "pause":
            engine.pause_print()
        elif action == "resume":
            engine.resume_print()
        elif action == "complete":
            if engine.current:
                engine.ps["print_duration"] = engine.current["est"]
                engine.current["heat_phase"] = False
                engine.tick(0.0)
        elif action is not None:
            return _error(400, f"unknown action {action}")
        await api.broadcast_status()
        await api.broadcast_events()
        return web.json_response({"ok": True, "faults": engine.faults.__dict__})

    async def sim_u1_slot(request: web.Request):
        """POST {"slot": 0..3, "exist": bool, "type": "PLA", "sub_type": "", "color_rgba": "FF0000FF", "vendor": "Snapmaker"}"""
        b = await request.json()
        try:
            engine.set_u1_slot(int(b["slot"]), bool(b.get("exist", True)), b.get("type", ""), b.get("sub_type", ""),
                               b.get("color_rgba", "FFFFFFFF"), b.get("vendor", ""))
        except (RuntimeError, IndexError, KeyError) as ex:
            return _error(400, str(ex))
        await api.broadcast_status()
        return web.json_response({"ok": True, "print_task_config": engine.status["print_task_config"]})

    async def sim_time_scale(request: web.Request):
        b = await request.json()
        engine.time_scale = float(b["time_scale"])
        return web.json_response({"ok": True, "time_scale": engine.time_scale})

    async def sim_reset(request: web.Request):
        engine.__init__(engine.profile_name, engine.time_scale, Faults())
        return web.json_response({"ok": True})

    app.router.add_get("/sim/state", sim_state)
    app.router.add_post("/sim/fault", sim_fault)
    app.router.add_post("/sim/u1/slot", sim_u1_slot)
    app.router.add_post("/sim/time_scale", sim_time_scale)
    app.router.add_post("/sim/reset", sim_reset)

    async def index(request: web.Request):
        return web.Response(text=f"moonsim {MOONRAKER_VERSION} profile={engine.profile_name} hostname={hostname}\n"
                                 f"Moonraker API at /server/info, WS at /websocket, admin at /sim/state\n", content_type="text/plain")

    app.router.add_get("/", index)

    async def on_startup(app: web.Application):
        app["tick_task"] = asyncio.create_task(api.tick_loop())

    async def on_cleanup(app: web.Application):
        app["tick_task"].cancel()
        await api.disconnect_all()

    app.on_startup.append(on_startup)
    app.on_cleanup.append(on_cleanup)
    return app
