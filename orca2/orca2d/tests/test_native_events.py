# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Orca v2 contributors
"""The /events/* bodies exactly as the native side (src/slic3r/GUI/Orca2/Orca2Events.cpp) sends them, posted to a
real orca2d process: slice, export, project_saved and the upload pair from the Snapmaker send dialog."""
import shutil
import signal

from test_process import call, start


def journal(port, slice_id):
    return call(port, f"/api/v1/journal/{slice_id}?config=0")


def test_native_event_payloads(tmp_path, u1_gcode, x1c_gcode):
    proc, port, _ = start(tmp_path)
    try:
        original = u1_gcode.read_bytes()

        # Plate sliced, project never saved: no project_path key.
        r = call(port, "/events/slice", {"plate_index": 0, "model_name": "cube", "trigger": "slice",
                                         "gcode_path": str(u1_gcode)})
        a = journal(port, r["slice_id"])
        assert (a["trigger"], a["plate_index"], a["gcode_path"], a["config_source"]) == \
            ("slice", 0, str(u1_gcode), "gcode")
        assert a["est_time_s"] == 610 and a["gcode_blob_sha256"]

        # Send dialog opened, then reported finish: the print joins the slice of that temp G-code.
        r = call(port, "/events/upload", {"phase": "started", "gcode_path": str(u1_gcode), "upload_name": "cube.gcode"})
        assert "print_id" not in r
        r = call(port, "/events/upload", {"phase": "finished", "gcode_path": str(u1_gcode), "upload_name": "cube.gcode",
                                          "ok": True})
        assert r["slice_id"] == a["id"]
        assert [p["upload_name"] for p in journal(port, a["id"])["prints"]] == ["cube.gcode"]

        # The next slice overwrites the temp file: the first slice already holds its own copy.
        shutil.copy(x1c_gcode, u1_gcode)
        assert call(port, f"/api/v1/blobs/{a['gcode_blob_sha256']}").encode() == original

        # Export G-code to a file the user picked, same bytes as the first slice: that row becomes the export.
        exported = tmp_path / "out" / "cube_10m.gcode"
        exported.parent.mkdir()
        exported.write_bytes(original)
        r = call(port, "/events/export", {"plate_index": 0, "model_name": "cube", "gcode_path": str(exported)})
        assert r["slice_id"] == a["id"] and r["linked"] is True
        a = journal(port, a["id"])
        assert (a["trigger"], a["gcode_path"]) == ("export", str(exported))

        # Export of a pass the Journal has not seen (sliced and exported in one go): a new export row.
        other = tmp_path / "out" / "plate_2.gcode"
        shutil.copy(x1c_gcode, other)
        r = call(port, "/events/export", {"plate_index": 1, "model_name": "cube", "gcode_path": str(other)})
        assert r["linked"] is False and journal(port, r["slice_id"])["trigger"] == "export"

        # A saved project: the slice carries its path, and the save attaches the file to that slice.
        project = tmp_path / "cube.3mf"
        project.write_bytes(b"PK\x03\x04 not really a 3mf")
        r = call(port, "/events/slice", {"plate_index": 0, "model_name": "cube", "project_path": str(project),
                                         "trigger": "slice", "gcode_path": str(u1_gcode)})
        b = r["slice_id"]
        r = call(port, "/events/project_saved", {"project_path": str(project)})
        assert r["slice_id"] == b and r["project_blob_sha256"]
        b = journal(port, b)
        assert b["project_path"] == str(project) and b["project_blob_sha256"] == r["project_blob_sha256"]
    finally:
        proc.send_signal(signal.SIGTERM)
        assert proc.wait(timeout=10) == 0
