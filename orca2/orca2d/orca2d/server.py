# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Orca v2 contributors
"""Run the orca2d app under uvicorn: logging, port reporting, parent watchdog, graceful shutdown."""

import contextlib
import json
import logging
import logging.handlers
import os
import signal
import socket
import sys
import threading
import time
from pathlib import Path

from . import __version__

log = logging.getLogger("orca2d")


class JsonFormatter(logging.Formatter):
    """One JSON object per line: ts, level, logger, msg (+ exc)."""

    def format(self, record):
        entry = {"ts": round(record.created, 3), "level": record.levelname, "logger": record.name,
                 "msg": record.getMessage(), "pid": record.process}
        if record.exc_info:
            entry["exc"] = self.formatException(record.exc_info)
        return json.dumps(entry, ensure_ascii=False)


def setup_logging(data_dir, level=logging.INFO):
    log_dir = Path(data_dir) / "logs"
    log_dir.mkdir(parents=True, exist_ok=True)
    handler = logging.handlers.RotatingFileHandler(log_dir / "orca2d.log", maxBytes=5 << 20, backupCount=3,
                                                   encoding="utf-8")
    handler.setFormatter(JsonFormatter())
    root = logging.getLogger()
    root.handlers[:] = [handler]
    root.setLevel(level)
    for name in ("uvicorn", "uvicorn.error", "uvicorn.access"):
        logging.getLogger(name).handlers[:] = []
        logging.getLogger(name).propagate = True
    return log_dir / "orca2d.log"


def _write_port_file(port_file, port):
    tmp = Path(port_file).with_suffix(".tmp")
    tmp.write_text(str(port))
    os.replace(tmp, port_file)


def _write_session_file(data_dir, port, token, parent_pid):
    """<data dir>/session.json, owner-only: how local tools (tools/orca2_mcp.py) find this instance.
    Written via a 0600 temp file and an atomic rename, so it is never readable by others or half-written."""
    path = Path(data_dir) / "session.json"
    tmp = path.with_suffix(".tmp")
    tmp.unlink(missing_ok=True)
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump({"base": f"http://127.0.0.1:{port}", "port": port, "token": token, "pid": os.getpid(),
                   "orca_pid": parent_pid}, f)
    os.replace(tmp, path)
    return path


def _remove_session_file(path):
    """Remove session.json on a clean stop, unless another orca2d has since replaced it with its own."""
    with contextlib.suppress(OSError, ValueError):
        if json.loads(path.read_text(encoding="utf-8")).get("pid") == os.getpid():
            path.unlink()


def _parent_alive_posix(pid):
    """Signal 0 checks for the process without touching it. EPERM means it exists but is not ours to signal."""
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def _parent_alive_windows(pid):
    """On Windows os.kill(pid, 0) is not a probe: it calls TerminateProcess. Open the process for SYNCHRONIZE and
    poll its handle instead; a process that cannot be opened at all no longer exists (or never did)."""
    import ctypes
    from ctypes import wintypes

    SYNCHRONIZE, WAIT_TIMEOUT, ERROR_ACCESS_DENIED = 0x00100000, 0x00000102, 5
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.OpenProcess.restype = wintypes.HANDLE
    kernel32.OpenProcess.argtypes = (wintypes.DWORD, wintypes.BOOL, wintypes.DWORD)
    kernel32.WaitForSingleObject.restype = wintypes.DWORD
    kernel32.WaitForSingleObject.argtypes = (wintypes.HANDLE, wintypes.DWORD)
    kernel32.CloseHandle.argtypes = (wintypes.HANDLE,)
    handle = kernel32.OpenProcess(SYNCHRONIZE, False, pid)
    if not handle:
        return ctypes.get_last_error() == ERROR_ACCESS_DENIED
    try:
        return kernel32.WaitForSingleObject(handle, 0) == WAIT_TIMEOUT
    finally:
        kernel32.CloseHandle(handle)


_parent_alive = _parent_alive_windows if sys.platform == "win32" else _parent_alive_posix


def _watch_parent(server, parent_pid, interval=1.0):
    """Stop when the launching OrcaSlicer process is gone (crash or force quit)."""
    while not server.should_exit:
        time.sleep(interval)
        if not _parent_alive(parent_pid):
            log.info("parent %d gone; shutting down", parent_pid)
            server.should_exit = True
            return


def _make_server(config):
    import uvicorn

    class Server(uvicorn.Server):
        """uvicorn re-raises SIGTERM/SIGINT after a graceful shutdown, which turns a clean stop into
        exit status -15 and skips our cleanup. Handle them as a plain shutdown request instead."""

        @contextlib.contextmanager
        def capture_signals(self):
            previous = {sig: signal.signal(sig, self.handle_exit) for sig in (signal.SIGINT, signal.SIGTERM)}
            try:
                yield
            finally:
                for sig, handler in previous.items():
                    signal.signal(sig, handler)

    return Server(config)


def serve(host, port, token, data_dir, parent_pid=0, port_file="", web_dir=None):
    import uvicorn

    from .app import create_app

    data_dir = Path(data_dir)
    setup_logging(data_dir)
    holder = {}
    app = create_app(data_dir, token, web_dir=web_dir, poll_printers=True,
                     on_shutdown_request=lambda: setattr(holder["server"], "should_exit", True))

    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    sock.bind((host, port))
    sock.listen(128)  # connections queue here until uvicorn starts accepting
    bound_port = sock.getsockname()[1]

    config = uvicorn.Config(app, log_config=None, access_log=True, ws="websockets", lifespan="on",
                            timeout_graceful_shutdown=3, server_header=False)
    server = _make_server(config)
    holder["server"] = server
    log.info("orca2d %s on %s:%d (pid %d, parent %d, python %s)", __version__, host, bound_port, os.getpid(),
             parent_pid, sys.version.split()[0])

    session_file = _write_session_file(data_dir, bound_port, token, parent_pid)
    print(f"ORCA2D_PORT={bound_port}", flush=True)
    if port_file:
        _write_port_file(port_file, bound_port)
    if parent_pid > 0:
        threading.Thread(target=_watch_parent, args=(server, parent_pid), name="orca2d-watchdog", daemon=True).start()
    try:
        server.run(sockets=[sock])  # SIGINT/SIGTERM -> graceful shutdown, exit 0
    finally:
        if port_file:
            Path(port_file).unlink(missing_ok=True)
        _remove_session_file(session_file)
        log.info("orca2d stopped")
    return 0
