"""Generate shared/map.json: Howest The Penta (ground floor) as a grid.

Standard library only. Run from the repo root:
    python shared/tools/generate_penta_map.py

The interior is an approximation (no public floor plan), see shared/README.md.
Axes: x = east, y = north, cell (cx, cy) centre = ((cx+0.5)*cs, (cy+0.5)*cs).
"""

import json
import math
from pathlib import Path

CELL = 0.5                 # m per cell
INRADIUS = 18.0            # m, centre to flat facade (north side)
CORNER_R = 4.0             # m, rounded corners
MARGIN = 1                 # cells of OUTSIDE around the building

# Bands, measured inward from the facade (m)
WALL_OUT = 0.75            # outer wall / glass facade (>= 1.5 cells: no diagonal leaks)
ROOMS_END = 8.5            # room depth ends here
WALL_IN = 9.25             # inner wall between rooms and corridor
CORRIDOR_END = 11.0        # 2 m ring corridor around the hall

STAIR_W, STAIR_H = 3.0, 5.0  # stair void in the middle of the hall (m)

OUTSIDE, FLOOR, WALL, DOOR, WINDOW, EXIT = 5, 0, 1, 2, 3, 4

# Angle sectors (deg, 0 = east, counter-clockwise). Lobby faces north.
SECTORS = [
    # id, name, from, to
    ("lobby", "Inkomhal", 60, 120),
    ("room1", "Lokaal 1", 0, 60),
    ("room2", "Lokaal 2", -60, 0),
    ("lab", "Lab (parkzijde)", -120, -60),
    ("room3", "Lokaal 3", -180, -120),
    ("room4", "Lokaal 4", 120, 180),
]
PASSAGE_ANGLE = -120       # park-side escape passage (between lab and room3)
PASSAGE_HALF = 1.0         # m, half width of the passage floor
DOCK_ANGLES = [90, 30, -30, -150, 150]
DOCK_Z = 2.2


def pentagon(apothem):
    """Regular pentagon, flat edge north, apex south. Returns vertices."""
    rc = apothem / math.cos(math.radians(36))
    return [(rc * math.cos(math.radians(a)), rc * math.sin(math.radians(a)))
            for a in (-90, -18, 54, 126, 198)]


def seg_dist(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return math.hypot(px - ax - t * dx, py - ay - t * dy)


def signed_dist(px, py, verts, apothem):
    """Signed distance to a regular convex polygon (negative inside)."""
    inside = -1e9
    for i in range(len(verts)):
        ax, ay = verts[i]
        bx, by = verts[(i + 1) % len(verts)]
        mx, my = (ax + bx) / 2, (ay + by) / 2
        n = math.hypot(mx, my)
        inside = max(inside, (px * mx + py * my) / n - apothem)
    if inside <= 0:
        return inside
    return min(seg_dist(px, py, *verts[i], *verts[(i + 1) % len(verts)])
               for i in range(len(verts)))


SMALL_AP = INRADIUS - CORNER_R
SMALL = pentagon(SMALL_AP)


def depth(px, py):
    """Distance from the (rounded) facade inward. < 0 = outside."""
    return CORNER_R - signed_dist(px, py, SMALL, SMALL_AP)


def angle(px, py):
    return math.degrees(math.atan2(py, px))


def sector(a):
    for sid, _, lo, hi in SECTORS:
        if lo <= a < hi:
            return sid
    return "room4" if a >= 120 else "room3"


def perp(px, py, deg):
    """Distance to the ray from the centre at angle deg (inf if behind)."""
    ux, uy = math.cos(math.radians(deg)), math.sin(math.radians(deg))
    if px * ux + py * uy < 0:
        return math.inf
    return abs(-px * uy + py * ux)


def classify(px, py):
    d = depth(px, py)
    if d < 0:
        return OUTSIDE, None
    a = angle(px, py)
    sid = sector(a)
    passage = perp(px, py, PASSAGE_ANGLE)
    in_passage = passage < PASSAGE_HALF and d < WALL_IN
    passage_wall = PASSAGE_HALF <= passage < PASSAGE_HALF + 1.5 * CELL and d < WALL_IN

    if d < WALL_OUT:  # facade
        if in_passage:
            return EXIT, "passage"
        if sid == "lobby":
            if abs(px) < 1.0:
                return EXIT, None  # main entrance, 2 m wide
            return WINDOW, None
        if passage_wall:
            return WALL, None
        return (WINDOW if int((a + 180) * 2) % 5 in (1, 2, 3) else WALL), None

    if in_passage:
        return FLOOR, "passage"
    if passage_wall:
        return WALL, None

    if d < ROOMS_END:
        # radial walls between sectors (lobby keeps its own walls too)
        for _, _, lo, _ in SECTORS:
            if lo != PASSAGE_ANGLE and perp(px, py, lo) < CELL * 0.9:
                return WALL, None
        return FLOOR, sid
    if d < WALL_IN:
        if sid == "lobby":
            return FLOOR, None  # lobby opens onto the corridor
        mid = next((lo + hi) / 2 for s, _, lo, hi in SECTORS if s == sid)
        door_half = 1.0 if sid == "lab" else 0.5  # lab: 2 m double door
        if perp(px, py, mid) < door_half:
            return DOOR, None
        return WALL, None
    if d < CORRIDOR_END:
        return FLOOR, None
    if abs(px) < STAIR_W / 2 and abs(py) < STAIR_H / 2:
        return WALL, None  # stair void (not walkable, not flyable at z < 2 m)
    return FLOOR, None


def build():
    big = pentagon(SMALL_AP)  # rounded shape = small pentagon grown by CORNER_R
    xs = [v[0] - CORNER_R for v in big] + [v[0] + CORNER_R for v in big]
    ys = [v[1] - CORNER_R for v in big] + [v[1] + CORNER_R for v in big]
    min_x, min_y = min(xs) - MARGIN * CELL, min(ys) - MARGIN * CELL
    width = math.ceil((max(xs) - min(xs)) / CELL) + 2 * MARGIN
    height = math.ceil((max(ys) - min(ys)) / CELL) + 2 * MARGIN

    cells, rooms = [], {s[0]: [] for s in SECTORS if s[0] != "lobby"}
    exit_cells = {"main": [], "passage": []}
    for cy in range(height):
        for cx in range(width):
            px = min_x + (cx + 0.5) * CELL
            py = min_y + (cy + 0.5) * CELL
            v, tag = classify(px, py)
            cells.append(v)
            if v == FLOOR and tag in rooms:
                rooms[tag].append([cx, cy])
            if v == EXIT:
                exit_cells["passage" if tag == "passage" else "main"].append([cx, cy])

    def centre_cell(lst):
        lst = sorted(lst)
        return lst[len(lst) // 2]

    docks = []
    for i, deg in enumerate(DOCK_ANGLES, 1):
        # on the corridor's inner wall side, just in front of the room wall
        r = 1.0
        while depth(r * math.cos(math.radians(deg)), r * math.sin(math.radians(deg))) > WALL_IN + 0.3:
            r += 0.05
        x = r * math.cos(math.radians(deg)) - min_x
        y = r * math.sin(math.radians(deg)) - min_y
        docks.append({"id": f"dock{i}", "x": round(x, 2), "y": round(y, 2), "z": DOCK_Z})

    names = {s[0]: s[1] for s in SECTORS}
    return {
        "width": width,
        "height": height,
        "cellSize": CELL,
        "cells": cells,
        "rooms": [{"id": rid, "name": names[rid], "cells": c} for rid, c in rooms.items()],
        "exits": [centre_cell(exit_cells["main"]), centre_cell(exit_cells["passage"])],
        "docks": docks,
    }


def ascii_preview(m):
    ch = {OUTSIDE: " ", FLOOR: ".", WALL: "#", DOOR: "D", WINDOW: "=", EXIT: "E"}
    w, h = m["width"], m["height"]
    grid = [[ch[m["cells"][cy * w + cx]] for cx in range(w)] for cy in range(h)]
    labels = {"room1": "1", "room2": "2", "room3": "3", "room4": "4", "lab": "L"}
    for r in m["rooms"]:
        c = r["cells"][len(r["cells"]) // 2]
        grid[c[1]][c[0]] = labels[r["id"]]
    for d in m["docks"]:
        grid[int(d["y"] / m["cellSize"])][int(d["x"] / m["cellSize"])] = "o"
    # north up: highest cy first
    return "\n".join("".join(row).rstrip() for row in reversed(grid))


def dump_map(m):
    """Readable JSON: one grid row per line."""
    w = m["width"]
    rows = [",".join(str(v) for v in m["cells"][i:i + w]) for i in range(0, len(m["cells"]), w)]
    head = {k: m[k] for k in ("width", "height", "cellSize")}
    out = json.dumps(head)[:-1] + ',\n  "cells": [\n    ' + ",\n    ".join(rows) + "\n  ],\n"
    out += '  "rooms": [\n    ' + ",\n    ".join(
        json.dumps(r, separators=(",", ":")) for r in m["rooms"]) + "\n  ],\n"
    out += '  "exits": ' + json.dumps(m["exits"]) + ",\n"
    out += '  "docks": [\n    ' + ",\n    ".join(json.dumps(d) for d in m["docks"]) + "\n  ]\n}\n"
    return out


if __name__ == "__main__":
    shared = Path(__file__).resolve().parent.parent
    m = build()
    (shared / "map.json").write_text(dump_map(m), encoding="utf-8")
    print(ascii_preview(m))
    print(f"\n{m['width']}x{m['height']} cells, {len(m['rooms'])} rooms, "
          f"{len(m['exits'])} exits, {len(m['docks'])} docks")
