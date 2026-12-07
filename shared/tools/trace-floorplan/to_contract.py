"""Bring a traced floor in line with the shared map contract (in place, safe to re-run).

    python shared/tools/trace-floorplan/to_contract.py shared/map.json shared/floors/*.json

- Wall cells outside the building (reachable from the grid border over walls that
  don't touch a walkable cell) become 5 = outside.
- Wall cells left on the facade (next to an outside cell) become 3 = window: the
  Penta ground floor and upper floors are a glass facade all around.
Standard library only.
"""

import json
import sys
from pathlib import Path

FLOOR, WALL, DOOR, WINDOW, EXIT, OUTSIDE = 0, 1, 2, 3, 4, 5
WALK = {FLOOR, DOOR, EXIT}


def convert(m):
    W, H, c = m["width"], m["height"], m["cells"]
    at = lambda x, y: c[y * W + x] if 0 <= x < W and 0 <= y < H else OUTSIDE

    def near_walk(x, y):
        return any(at(x + dx, y + dy) in WALK for dy in (-1, 0, 1) for dx in (-1, 0, 1))

    out = [False] * (W * H)
    stack = [(x, y) for x in range(W) for y in (0, H - 1)] + [(x, y) for y in range(H) for x in (0, W - 1)]
    stack += [(i % W, i // W) for i, v in enumerate(c) if v == OUTSIDE]
    while stack:
        x, y = stack.pop()
        if not (0 <= x < W and 0 <= y < H) or out[y * W + x]:
            continue
        v = c[y * W + x]
        if v == OUTSIDE or (v == WALL and not near_walk(x, y)):
            out[y * W + x] = True
            stack += [(x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)]
    for i in range(W * H):
        if out[i]:
            c[i] = OUTSIDE
    for y in range(H):
        for x in range(W):
            i = y * W + x
            if c[i] == WALL and any(at(x + dx, y + dy) == OUTSIDE for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))):
                c[i] = WINDOW
    return m


def dump(m):
    # one row of cells per line, like generate_penta_map.py, so diffs stay readable
    W = m["width"]
    head = {k: v for k, v in m.items() if k != "cells"}
    rows = ",\n    ".join(",".join(map(str, m["cells"][r * W:(r + 1) * W])) for r in range(m["height"]))
    body = json.dumps(head, ensure_ascii=False, separators=(",", ":"))
    return body[:-1] + ',\n  "cells": [\n    ' + rows + "\n  ]\n}\n"


for p in map(Path, sys.argv[1:]):
    m = convert(json.loads(p.read_text(encoding="utf-8")))
    p.write_text(dump(m), encoding="utf-8")
    n = {v: m["cells"].count(v) for v in range(6)}
    print(f"{p}: {m['width']}x{m['height']} outside={n[5]} window={n[3]} wall={n[1]}")
