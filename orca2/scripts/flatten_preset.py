#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
# Orca v2 — flatten an Orca system preset by resolving its `inherits` chain.
# The Orca CLI (--load-settings / --load-filaments) does not resolve `inherits`,
# so headless slicing needs fully flattened preset JSON. Prototype for orca2d.
#
# usage: flatten_preset.py <profiles_root> <vendor> <machine|process|filament> "<preset name>" > out.json
import json, sys, pathlib

def index(root: pathlib.Path, vendor: str, kind: str):
    by_name = {}
    # Vendor presets may inherit from shared bases in OrcaFilamentLibrary etc.
    for vdir in [root / vendor, *[p for p in root.iterdir() if p.is_dir() and p.name != vendor]]:
        d = vdir / kind
        if not d.is_dir():
            continue
        for f in d.rglob("*.json"):
            try:
                j = json.loads(f.read_text(encoding="utf-8-sig"))
            except Exception:
                continue
            # Prefer the requested vendor's definition when names collide.
            if "name" in j and (j["name"] not in by_name or vdir.name == vendor):
                by_name[j["name"]] = j
    return by_name

def flatten(by_name, name, seen=()):
    if name in seen:
        raise SystemExit(f"inherits cycle at {name}")
    j = by_name.get(name)
    if j is None:
        raise SystemExit(f"preset not found: {name}")
    base = flatten(by_name, j["inherits"], seen + (name,)) if j.get("inherits") else {}
    out = {**base, **j}
    return out

def main():
    root, vendor, kind, name = pathlib.Path(sys.argv[1]), sys.argv[2], sys.argv[3], sys.argv[4]
    out = flatten(index(root, vendor, kind), name)
    out.pop("inherits", None)
    out["from"] = "system"
    out["type"] = kind
    out["name"] = name
    json.dump(out, sys.stdout, indent=2)

if __name__ == "__main__":
    main()
