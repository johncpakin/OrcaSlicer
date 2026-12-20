# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Orca v2 contributors
"""orca2d as the host starts it: a real process, configured only through the environment, posted to the way
the slicer's native side posts a finished slice. Set ORCA2D_EXE to run the same checks against the frozen
helper built by scripts/build_helper.sh instead of `python -m orca2d`."""
import json
import os
import signal
import stat
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

import pytest

TOKEN = "process-test-token"


def start(tmp_path, parent_pid=0):
    data_dir, web_dir = tmp_path / "orca2", tmp_path / "web"
    web_dir.mkdir(exist_ok=True)
    (web_dir / "index.html").write_text("<!doctype html><title>orca2 test ui</title>")
    env = {k: v for k, v in os.environ.items() if k not in ("PYTHONHOME", "PYTHONPATH")}
    env.update(ORCA2D_TOKEN=TOKEN, ORCA2D_DATA_DIR=str(data_dir), ORCA2D_PORT_FILE=str(tmp_path / "orca2d.port"),
               ORCA2D_WEB_DIR=str(web_dir), ORCA2D_PARENT_PID=str(parent_pid))
    exe = os.environ.get("ORCA2D_EXE")
    if exe:
        argv = [exe]
    else:
        argv = [sys.executable, "-m", "orca2d"]
        env["PYTHONPATH"] = str(Path(__file__).resolve().parents[1])
    out = open(tmp_path / "stdout.log", "wb")
    proc = subprocess.Popen(argv, env=env, stdout=out, stderr=subprocess.STDOUT)
    out.close()
    port_file, deadline = tmp_path / "orca2d.port", time.monotonic() + 30
    while not port_file.exists():
        assert proc.poll() is None and time.monotonic() < deadline, (tmp_path / "stdout.log").read_text()
        time.sleep(0.02)
    return proc, int(port_file.read_text()), data_dir


def call(port, path, body=None, token=TOKEN):
    req = urllib.request.Request(f"http://127.0.0.1:{port}{path}", method="GET" if body is None else "POST",
                                 data=None if body is None else json.dumps(body).encode(),
                                 headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=5) as resp:
        raw = resp.read()
        return json.loads(raw) if resp.headers.get_content_type() == "application/json" else raw.decode()


def test_launch_contract_and_slice_event(tmp_path, u1_gcode):
    proc, port, data_dir = start(tmp_path)
    try:
        session_file = data_dir / "session.json"
        assert stat.S_IMODE(session_file.stat().st_mode) == 0o600
        session = json.loads(session_file.read_text())
        assert set(session) == {"base", "port", "token", "pid", "orca_pid"}
        assert session["base"] == f"http://127.0.0.1:{port}" and session["token"] == TOKEN
        assert session["pid"] == proc.pid

        assert "orca2 test ui" in call(port, "/app/", token="")             # UI is public
        with pytest.raises(urllib.error.HTTPError) as denied:
            call(port, "/api/v1/journal", token="wrong")
        assert denied.value.code == 401

        # what the native side sends after a successful slice (plan patch 9)
        sid = call(port, "/events/slice", {"trigger": "slice", "gcode_path": str(u1_gcode), "plate_index": 0})["slice_id"]
        s = call(port, f"/api/v1/journal/{sid}")
        assert s["config_source"] == "gcode" and s["plate_index"] == 0 and s["est_time_s"] == 610
    finally:
        proc.send_signal(signal.SIGTERM)
        assert proc.wait(timeout=10) == 0
    assert not session_file.exists() and not (tmp_path / "orca2d.port").exists()


def test_exits_when_parent_dies(tmp_path):
    parent = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])
    proc, _, _ = start(tmp_path, parent_pid=parent.pid)
    try:
        parent.kill()
        parent.wait()
        assert proc.wait(timeout=10) == 0
    finally:
        if proc.poll() is None:
            proc.kill()


def test_parent_probe(monkeypatch):
    """The POSIX probe as the watchdog uses it; the Windows probe is only selected on Windows, but must import."""
    from orca2d import server
    assert server._parent_alive_posix(os.getpid()) is True
    gone = subprocess.Popen([sys.executable, "-c", "pass"])
    gone.wait()
    assert server._parent_alive_posix(gone.pid) is False
    assert callable(server._parent_alive_windows)
    if sys.platform != "win32":
        assert server._parent_alive is server._parent_alive_posix
        # EPERM (another user's process, e.g. pid 1) still counts as alive
        monkeypatch.setattr(os, "kill", lambda pid, sig: (_ for _ in ()).throw(PermissionError()))
        assert server._parent_alive_posix(12345) is True


def test_watchdog_stops_server_when_parent_is_gone(monkeypatch):
    from orca2d import server

    class FakeServer:
        should_exit = False

    monkeypatch.setattr(server, "_parent_alive", lambda pid: False)
    fake = FakeServer()
    server._watch_parent(fake, 4242, interval=0)
    assert fake.should_exit is True
