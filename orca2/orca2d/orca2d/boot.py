# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Orca v2 contributors
"""Launcher: ``<Orca's bundled python3> -m orca2d.boot [orca2d args]``.

Stdlib only. Creates/refreshes ``<data_dir>/venv`` with Orca's bundled ``uv``, installs the pinned
requirements (offline from ``<plugin>/wheels`` when present, else from uv's cache or the network),
then ``exec``s ``<venv>/bin/python -m orca2d`` with the same arguments (same pid).

This is the single process grant the plugin requests (spike S3 recommendation): the argv never
changes per run, and the venv work happens out of the plugin's audited process.
"""

import hashlib
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

PKG_DIR = Path(__file__).resolve().parent
REQUIREMENTS = PKG_DIR / "requirements.txt"
STAMP = ".orca2d-requirements.sha256"


def bundled_uv():
    """Orca's uv: <App>/Contents/Resources/python -> <App>/Contents/MacOS/tools/uv/uv (macOS);
    $ORCA2D_UV or uv on PATH otherwise."""
    if os.environ.get("ORCA2D_UV"):
        return os.environ["ORCA2D_UV"]
    home = Path(os.path.realpath(sys.base_prefix))
    for candidate in (home.parent.parent / "MacOS" / "tools" / "uv" / "uv",
                      home.parent / "tools" / "uv" / ("uv.exe" if os.name == "nt" else "uv")):
        if candidate.is_file():
            return str(candidate)
    return shutil.which("uv")


def venv_python(venv):
    return venv / ("Scripts/python.exe" if os.name == "nt" else "bin/python3")


def _log(log_file, message):
    line = f"{time.strftime('%Y-%m-%dT%H:%M:%S')} boot: {message}\n"
    if log_file:
        with open(log_file, "a", encoding="utf-8") as f:
            f.write(line)
    else:
        sys.stderr.write(line)


def ensure_venv(venv, log_file=None):
    """Create the venv and install the pinned requirements when they changed. Returns timings."""
    timings = {}
    uv = bundled_uv()
    if not uv:
        raise RuntimeError("uv not found (bundled with OrcaSlicer; or set ORCA2D_UV)")
    out = open(log_file, "ab") if log_file else None
    try:
        t0 = time.monotonic()
        if not venv_python(venv).exists():
            subprocess.run([uv, "venv", "--offline", "--python", sys.executable, str(venv)],
                           stdout=out, stderr=subprocess.STDOUT, check=True)
            timings["venv_s"] = round(time.monotonic() - t0, 3)
        want = hashlib.sha256(REQUIREMENTS.read_bytes()).hexdigest()
        stamp = venv / STAMP
        if not stamp.exists() or stamp.read_text().strip() != want:
            t1 = time.monotonic()
            base = [uv, "pip", "install", "--python", str(venv_python(venv)), "-r", str(REQUIREMENTS)]
            wheels = PKG_DIR.parent / "wheels"
            attempts = []
            if wheels.is_dir():
                attempts.append(("wheels", base + ["--offline", "--no-index", "--find-links", str(wheels)]))
            attempts += [("offline-cache", base + ["--offline"]), ("online", base)]
            for mode, cmd in attempts:
                if subprocess.run(cmd, stdout=out, stderr=subprocess.STDOUT).returncode == 0:
                    timings["install_mode"] = mode
                    break
            else:
                raise RuntimeError("could not install orca2d requirements (offline and online both failed)")
            stamp.write_text(want)
            timings["install_s"] = round(time.monotonic() - t1, 3)
    finally:
        if out:
            out.close()
    return timings


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    data_dir = Path(os.environ.get("ORCA2D_DATA_DIR") or os.path.join(os.getcwd(), "orca2-data"))
    data_dir.mkdir(parents=True, exist_ok=True)
    (data_dir / "logs").mkdir(exist_ok=True)
    log_file = data_dir / "logs" / "boot.log"
    venv = Path(os.environ.get("ORCA2D_VENV") or data_dir / "venv")
    t0 = time.monotonic()
    try:
        timings = ensure_venv(venv, log_file)
    except Exception as error:  # noqa: BLE001
        _log(log_file, f"FAILED: {type(error).__name__}: {error}")
        return 3
    _log(log_file, f"venv ready in {time.monotonic() - t0:.3f}s {timings}; exec orca2d")
    python = str(venv_python(venv))
    # PYTHONPATH (the plugin dir holding orca2d/) is inherited, so the venv runs this same package.
    os.execv(python, [python, "-m", "orca2d", *argv])


if __name__ == "__main__":
    sys.exit(main())
