# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Orca v2 contributors
from orca2d import gcode
from orca2d.diff import diff_configs


def test_diff_basic():
    d = diff_configs({"a": "1", "b": "2", "print_settings_id": "x", "gone": "1"},
                     {"a": "1", "b": "3", "print_settings_id": "y", "new": "2"})
    assert d["changed"] == [{"key": "b", "a": "2", "b": "3"}]
    assert d["identity"] == [{"key": "print_settings_id", "a": "x", "b": "y"}]
    assert d["only_a"] == [{"key": "gone", "a": "1"}] and d["only_b"] == [{"key": "new", "b": "2"}]
    assert d["counts"]["changed"] == 1


def test_diff_identical_is_empty(u1_gcode):
    cfg = gcode.parse_gcode(u1_gcode)["config"]
    d = diff_configs(cfg, dict(cfg))
    assert not (d["changed"] or d["only_a"] or d["only_b"] or d["identity"])


def test_diff_real_printers(u1_gcode, x1c_gcode):
    a, b = gcode.parse_gcode(u1_gcode)["config"], gcode.parse_gcode(x1c_gcode)["config"]
    d = diff_configs(a, b)
    keys = {row["key"] for row in d["changed"]}
    assert "machine_start_gcode" in keys
    assert "printer_settings_id" in {row["key"] for row in d["identity"]}
