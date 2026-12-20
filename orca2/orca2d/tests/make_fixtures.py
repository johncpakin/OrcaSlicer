#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Orca v2 contributors
"""Regenerate tests/fixtures/*.gcode from the built OrcaSlicer CLI.

Slices resources/handy_models/OrcaToleranceTest.drc with a Snapmaker U1 profile (non-BBL layout:
CONFIG_BLOCK at the bottom) and a Bambu X1C profile (BBL layout: CONFIG_BLOCK at the top), then keeps
everything except the middle of the move block so the fixtures stay small but byte-real.

usage: make_fixtures.py [--app OrcaSlicer.app]
"""
import argparse
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
DEFAULT_APP = REPO / "build/arm64/OrcaSlicer/OrcaSlicer.app"
MODEL = REPO / "resources/handy_models/OrcaToleranceTest.drc"
PROFILES = {
    "u1_bottom": ("Snapmaker", "machine/Snapmaker U1 (0.4 nozzle).json",
                  "process/0.20 Standard @Snapmaker U1 (0.4 nozzle).json", "filament/Generic PLA @U1 0.4 nozzle.json"),
    "x1c_top": ("BBL", "machine/Bambu Lab X1 Carbon 0.4 nozzle.json",
                "process/0.20mm Standard @BBL X1C.json", "filament/Bambu PLA Basic @BBL X1C.json"),
}
KEEP_MOVES = 40


def slice_cli(app, vendor, machine, process, filament, outdir):
    p = REPO / "resources/profiles" / vendor
    cmd = [str(app / "Contents/MacOS/OrcaSlicer"), "--load-settings", f"{p / machine};{p / process}",
           "--load-filaments", str(p / filament), "--slice", "0", "--outputdir", str(outdir), str(MODEL)]
    Path(outdir).mkdir(parents=True, exist_ok=True)
    # the CLI drops a 00000.log into its working directory
    subprocess.run(cmd, check=True, cwd=outdir, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return Path(outdir) / "plate_1.gcode"


def trim(lines):
    start = next(i for i, l in enumerate(lines) if l.startswith("; EXECUTABLE_BLOCK_START"))
    end = next(i for i, l in enumerate(lines) if l.startswith("; EXECUTABLE_BLOCK_END"))
    if end - start <= 2 * KEEP_MOVES:
        return lines
    return lines[:start + KEEP_MOVES] + ["; (orca2 fixture: moves trimmed)\n"] + lines[end - KEEP_MOVES:]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--app", type=Path, default=DEFAULT_APP)
    args = parser.parse_args()
    for name, profile in PROFILES.items():
        with tempfile.TemporaryDirectory() as tmp:
            gcode = slice_cli(args.app, *profile, tmp)
            lines = gcode.read_text(encoding="utf-8").splitlines(keepends=True)
        out = HERE / "fixtures" / f"{name}.gcode"
        out.write_text("".join(trim(lines)), encoding="utf-8")
        print(out, out.stat().st_size)


if __name__ == "__main__":
    sys.exit(main())
