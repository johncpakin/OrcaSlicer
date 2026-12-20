# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Orca v2 contributors
"""Diff two resolved configs (serialized values, as in CONFIG_BLOCK).

Phase 1 groups by the preset a key belongs to only when the caller supplies the key sets; the
settings taxonomy and plain-language grouping arrive with P4 (BLUEPRINT §8).
"""

# Keys that differ on every slice or identify the preset rather than describe a setting. They are
# reported separately so "what changed" stays about the print.
IDENTITY_KEYS = frozenset({
    "print_settings_id", "printer_settings_id", "filament_settings_id", "inherits", "inherits_group",
    "print_compatible_printers", "compatible_printers", "compatible_prints", "upward_compatible_machine",
})


def diff_configs(a, b):
    """Return {"changed": [{key, a, b}], "only_a": [{key, a}], "only_b": [{key, b}],
    "identity": [{key, a, b}], "counts": {...}} with keys sorted."""
    a, b = a or {}, b or {}
    changed, only_a, only_b, identity = [], [], [], []
    for key in sorted(set(a) | set(b)):
        if key not in b:
            only_a.append({"key": key, "a": a[key]})
        elif key not in a:
            only_b.append({"key": key, "b": b[key]})
        elif a[key] != b[key]:
            (identity if key in IDENTITY_KEYS else changed).append({"key": key, "a": a[key], "b": b[key]})
    return {
        "changed": changed, "only_a": only_a, "only_b": only_b, "identity": identity,
        "counts": {"changed": len(changed), "only_a": len(only_a), "only_b": len(only_b),
                   "identity": len(identity), "keys_a": len(a), "keys_b": len(b)},
    }
