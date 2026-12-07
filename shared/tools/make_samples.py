"""Rebuild the map-dependent samples (state, command, alert, drone_cmd, telemetry) for shared/map.json.

    python shared/tools/make_samples.py

Run it after map.json changes, so the fixtures point at real rooms, cells and routes.
The scenario stays the same: fire in the largest classroom, smoke next to it, a heat
spot not found yet, a person in Lokaal 3 escorted by cf1 to the nearest exit,
cf2 scanning near the fire, cf3 at a window, cf4 docked. Standard library only.
"""

import json
import math
from collections import deque
from pathlib import Path

SHARED = Path(__file__).resolve().parent.parent
m = json.loads((SHARED / "map.json").read_text(encoding="utf-8"))
W, H, cs, cells = m["width"], m["height"], m["cellSize"], m["cells"]
WALK = {0, 2, 4}
N8 = [(1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (1, -1), (-1, 1), (-1, -1)]


def walk(x, y):
    return 0 <= x < W and 0 <= y < H and cells[y * W + x] in WALK


def centre(cx, cy):
    return [round((cx + 0.5) * cs, 2), round((cy + 0.5) * cs, 2)]


def room(rid):
    return next(r for r in m["rooms"] if r["id"] == rid)


def room_cell(r):
    """The room's walkable cell nearest its centroid, with the most free space around it."""
    pts = [tuple(c) for c in r["cells"] if walk(*c)]
    mx = sum(p[0] for p in pts) / len(pts)
    my = sum(p[1] for p in pts) / len(pts)
    free = lambda p: sum(walk(p[0] + dx, p[1] + dy) for dx in range(-2, 3) for dy in range(-2, 3))
    return min(pts, key=lambda p: (-free(p), math.hypot(p[0] - mx, p[1] - my)))


def bfs(start, goals):
    prev = {start: None}
    q = deque([start])
    while q:
        p = q.popleft()
        if p in goals:
            path = []
            while p:
                path.append(p)
                p = prev[p]
            return path[::-1]
        for dx, dy in N8:
            n = (p[0] + dx, p[1] + dy)
            # no corner cutting on diagonals
            if n in prev or not walk(*n) or (dx and dy and not (walk(p[0] + dx, p[1]) and walk(p[0], p[1] + dy))):
                continue
            prev[n] = p
            q.append(n)
    raise SystemExit(f"no path from {start}")


def line_free(a, b):
    n = int(max(abs(b[0] - a[0]), abs(b[1] - a[1])) * 3) + 1
    return all(walk(round(a[0] + (b[0] - a[0]) * t / n), round(a[1] + (b[1] - a[1]) * t / n)) for t in range(n + 1))


def pull(path):
    """String pulling: keep only the corners."""
    out, i = [path[0]], 0
    while i < len(path) - 1:
        j = len(path) - 1
        while j > i + 1 and not line_free(path[i], path[j]):
            j -= 1
        out.append(path[j])
        i = j
    return out


classrooms = sorted((r for r in m["rooms"] if r["id"].startswith("room")), key=lambda r: -len(r["cells"]))
fire_room = classrooms[0]
fire = room_cell(fire_room)
smoke = min((c for c in map(tuple, fire_room["cells"]) if walk(*c) and math.dist(c, fire) >= 6), key=lambda c: abs(math.dist(c, fire) - 7))
heat_room = classrooms[1]
heat = room_cell(heat_room)

person_room = room("room3")
person = room_cell(person_room)
route_cells = pull(bfs(person, {tuple(e) for e in m["exits"]}))
route = [centre(*c) for c in route_cells]
px, py = centre(*person)

window = next((x, y) for y in range(H) for x in range(W) if cells[y * W + x] == 3 and any(walk(x + dx, y + dy) for dx, dy in N8))
wx, wy = next(centre(x + dx, y + dy) for x, y in [window] for dx, dy in N8 if walk(x + dx, y + dy))
sx, sy = centre(*fire)
near_fire = next(centre(fire[0] + dx, fire[1] + dy) for dx, dy in [(3, 0), (-3, 0), (0, 3), (0, -3), (2, 2)] if walk(fire[0] + dx, fire[1] + dy))
dock = m["docks"][0]

known = [i for i, v in enumerate(cells) if v != 5]
ang = lambda a, b: round(math.degrees(math.atan2(b[1] - a[1], b[0] - a[0])), 1)

state = {
    "tick": 1842,
    "phase": "ALARM",
    "coverage": 1.0,
    "knownCells": known,
    "drones": [
        {"id": "cf1", "mode": "ESCORTING_PERSON", "x": round(px + 0.4, 2), "y": round(py + 0.3, 2), "z": 1.2, "yaw": ang([px, py], route[1]),
         "battery": 0.71, "led": "#00ff00", "linkOk": True, "sensors": {"tempC": 24.5, "coPpm": 12}},
        {"id": "cf2", "mode": "SCANNING", "x": near_fire[0], "y": near_fire[1], "z": 1.4, "yaw": ang(near_fire, [sx, sy]),
         "battery": 0.64, "led": "#ff0000", "linkOk": True, "sensors": {"tempC": 61.0, "coPpm": 180}},
        {"id": "cf3", "mode": "WINDOW_INSPECTION", "x": wx, "y": wy, "z": 1.0, "yaw": ang([wx, wy], centre(*window)),
         "battery": 0.78, "led": "#ffaa00", "linkOk": True, "sensors": {"tempC": 22.0, "coPpm": 0}},
        {"id": "cf4", "mode": "DOCKED", "x": dock["x"], "y": dock["y"], "z": dock["z"], "yaw": 0.0,
         "battery": 0.98, "led": "#000000", "linkOk": True, "sensors": {"tempC": 21.0, "coPpm": 0}},
    ],
    "hazards": [
        {"cell": list(fire), "type": "fire", "intensity": 0.85, "discovered": True},
        {"cell": list(smoke), "type": "smoke", "intensity": 0.6, "discovered": True},
        {"cell": list(heat), "type": "heat", "intensity": 0.4, "discovered": False},
    ],
    "persons": [{"id": "p1", "x": px, "y": py, "status": "ESCORTED", "discovered": True, "priority": 1}],
    "routes": [{"id": "r1", "kind": "escort", "droneId": "cf1", "points": route}],
}

# Second state sample: cf1 crashed, cf2 flies with a broken ranger, cf3 lands itself, one person does not follow
faults = json.loads(json.dumps(state))
faults["drones"][0].update(mode="CRASHED", z=0.0, battery=0.05, led="#ff0000", faults=["motor_m2", "battery"], lastSeenMs=4200)
faults["drones"][1].update(faults=["ranger_front"], lastSeenMs=40)
faults["drones"][2].update(mode="EMERGENCY_LANDING", z=0.4, linkOk=False, faults=["flow"], lastSeenMs=2600)
for d in faults["drones"][3:]:
    d.update(faults=[], lastSeenMs=50)
faults["persons"][0]["status"] = "UNRESPONSIVE"
faults["routes"] = []

cf1 = state["drones"][0]
samples = {
    "state": state,
    "state_faults": faults,
    "command": {"type": "ignite", "cell": list(fire)},
    "alert": {"level": "critical", "text": f"Persoon gevonden in {person_room['name']}", "targetId": "p1"},
    "drone_cmd": {"type": "drone_cmd", "id": "cf1", "cmd": "go_to",
                  "args": {"x": route[1][0], "y": route[1][1], "z": 1.2, "yaw": 0, "duration": 2.0}},
    "telemetry": {"type": "telemetry", "id": "cf1", "x": cf1["x"], "y": cf1["y"], "z": 1.2, "vx": 0.25, "vy": 0.1, "vz": 0.0,
                  "yaw": cf1["yaw"], "battery": 0.71, "ranger": {"front": 1.8, "back": 3.2, "left": 0.9, "right": 2.4, "up": 1.8},
                  "flowZ": 1.2, "hlState": "FLYING", "led": "#00ff00"},
}


def dump(name, doc):
    text = json.dumps(doc, indent=2, ensure_ascii=False)
    if name.startswith("state"):  # keep the long index list on one line
        text = text.replace(json.dumps(known, indent=2), json.dumps(known, separators=(",", ":")))
    (SHARED / "samples" / f"{name}.json").write_text(text + "\n", encoding="utf-8")


for k, v in samples.items():
    dump(k, v)
print(f"fire in {fire_room['name']} {fire}, heat in {heat_room['name']}, person in {person_room['name']} {person}, "
      f"route {len(route)} points to exit {list(route_cells[-1])}")
