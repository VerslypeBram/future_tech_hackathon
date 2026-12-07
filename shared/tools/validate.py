"""Validate shared/map.json, shared/floors/*.json and shared/samples/*.json against shared/schemas.

    pip install jsonschema
    python shared/tools/validate.py
"""

import json
import sys
from pathlib import Path

from jsonschema import Draft202012Validator

SHARED = Path(__file__).resolve().parent.parent


def load(p):
    return json.loads(p.read_text(encoding="utf-8"))


def check(name, doc):
    schema = load(SHARED / "schemas" / f"{name}.json")
    errors = list(Draft202012Validator(schema).iter_errors(doc))
    for e in errors:
        print(f"  {name}: {'/'.join(map(str, e.path))}: {e.message[:120]}")
    return not errors


ok = True
targets = [("map", SHARED / "map.json")]
targets += [("map", p) for p in sorted((SHARED / "floors").glob("*.json"))]  # other storeys


def schema_name(stem):
    """state_faults.json is a second sample of the state schema: strip suffixes until a schema exists."""
    while not (SHARED / "schemas" / f"{stem}.json").exists() and "_" in stem:
        stem = stem.rsplit("_", 1)[0]
    return stem


targets += [(schema_name(p.stem), p) for p in sorted((SHARED / "samples").glob("*.json"))]
for name, path in targets:
    doc = load(path)
    good = check(name, doc)
    if name == "map" and len(doc["cells"]) != doc["width"] * doc["height"]:
        print("  map: len(cells) != width*height")
        good = False
    print(f"{'OK  ' if good else 'FAIL'} {path.relative_to(SHARED)}")
    ok &= good

sys.exit(0 if ok else 1)
