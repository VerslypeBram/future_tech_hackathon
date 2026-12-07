"""Simulated expansion decks: Multi-ranger, Flow deck v2 and an LED deck.

The real drone measures the building with these decks; here they read the
floorplan grid instead (shared/map.json = ground truth). Every deck takes the
pose as a plain tuple (x, y, z, yaw_deg), so this module does not depend on the
flight core.

Simplifications (good enough for visualisation):
- walls, windows and cells outside the building block a ray; doors and exits
  are open
- the ceiling is flat (CEILING_HEIGHT), the floor is z = 0
- the drone is level (roll/pitch ignored)
"""

import json
import math
import random
import re
from pathlib import Path

DEFAULT_MAP = Path(__file__).resolve().parents[2] / "shared" / "map.json"

RANGER_MAX = 4.0        # m, VL53L1x out of range: the Multi-ranger reports this value
CEILING_HEIGHT = 2.6    # m
FLOW_MAX = 4.0          # m, Flow deck v2 range
FLOW_NOISE = 0.005      # m, standard deviation of the height noise

SMOKE_RANGER_NOISE = 0.15   # m, standard deviation of the ranger noise in dense smoke (intensity 1)
SMOKE_FLOW_NOISE = 0.03     # m, same for the Flow deck height
SMOKE_FLOW_DROPOUT = 0.3    # chance per sample that the Flow deck reads nothing in dense smoke (intensity 1)

FLOOR, WALL, DOOR, WINDOW, EXIT, OUTSIDE = 0, 1, 2, 3, 4, 5
BLOCKING = frozenset({WALL, WINDOW, OUTSIDE})

LED_PATTERN = re.compile(r"^#[0-9a-fA-F]{6}$")

# Small test map (10 x 6 cells of 0.5 m): a room with a door on the right.
#   ##########
#   #........#
#   #........#
#   #........D
#   #........#
#   ##########
_TEST_ROWS = [
    "##########",
    "#........#",
    "#........#",
    "#........D",
    "#........#",
    "##########",
]
_CHAR_TO_CELL = {".": FLOOR, "#": WALL, "D": DOOR, "=": WINDOW, "E": EXIT, " ": OUTSIDE}
TEST_MAP = {
    "width": len(_TEST_ROWS[0]),
    "height": len(_TEST_ROWS),
    "cellSize": 0.5,
    # row-major, cy = 0 is the bottom row (y = 0), so reverse the drawing
    "cells": [_CHAR_TO_CELL[c] for row in reversed(_TEST_ROWS) for c in row],
}


class Grid:
    """The floorplan as a blocking/non-blocking grid in metres."""

    def __init__(self, width, height, cell_size, cells, origin_x=0.0, origin_y=0.0):
        if len(cells) != width * height:
            raise ValueError(f"cells has {len(cells)} values, expected {width * height}")
        self.width = width
        self.height = height
        self.cell_size = cell_size
        self.cells = cells
        self.origin_x = origin_x
        self.origin_y = origin_y

    @classmethod
    def from_map(cls, building):
        return cls(building["width"], building["height"], building["cellSize"], building["cells"],
                   building.get("originX", 0.0), building.get("originY", 0.0))

    def cell(self, cx, cy):
        """Cell value, OUTSIDE when (cx, cy) is off the grid."""
        if 0 <= cx < self.width and 0 <= cy < self.height:
            return self.cells[cy * self.width + cx]
        return OUTSIDE

    def blocked(self, cx, cy):
        return self.cell(cx, cy) in BLOCKING

    def raycast(self, x, y, angle, max_dist=RANGER_MAX):
        """Distance from (x, y) along `angle` (rad, 0 = +x, counter-clockwise) to the first
        blocking cell, capped at max_dist. Grid traversal (Amanatides & Woo)."""
        s = self.cell_size
        gx, gy = (x - self.origin_x) / s, (y - self.origin_y) / s
        cx, cy = math.floor(gx), math.floor(gy)
        if self.blocked(cx, cy):
            return 0.0
        dx, dy = math.cos(angle), math.sin(angle)
        step_x = 1 if dx > 0 else -1
        step_y = 1 if dy > 0 else -1
        # distance (m) along the ray to cross one cell, and to the first cell border
        t_delta_x = s / abs(dx) if abs(dx) > 1e-12 else math.inf
        t_delta_y = s / abs(dy) if abs(dy) > 1e-12 else math.inf
        t_max_x = ((cx + (dx > 0)) - gx) * s / dx if abs(dx) > 1e-12 else math.inf
        t_max_y = ((cy + (dy > 0)) - gy) * s / dy if abs(dy) > 1e-12 else math.inf
        while True:
            if t_max_x < t_max_y:
                t = t_max_x
                cx += step_x
                t_max_x += t_delta_x
            else:
                t = t_max_y
                cy += step_y
                t_max_y += t_delta_y
            if t >= max_dist:
                return max_dist
            if self.blocked(cx, cy):
                return t


def load_grid(path=DEFAULT_MAP):
    """Grid from shared/map.json, or the inline TEST_MAP when that file is missing."""
    path = Path(path) if path else None
    if path and path.is_file():
        with open(path, encoding="utf-8") as f:
            return Grid.from_map(json.load(f))
    return Grid.from_map(TEST_MAP)


class MultiRanger:
    """Five VL53L1x ToF sensors: front, back, left, right (horizontal) and up."""

    # sensor direction relative to the nose, counter-clockwise (left = +90 deg)
    DIRECTIONS = {"front": 0.0, "left": 90.0, "back": 180.0, "right": -90.0}

    def __init__(self, max_dist=RANGER_MAX, ceiling=CEILING_HEIGHT, seed=None):
        self.max_dist = max_dist
        self.ceiling = ceiling
        self._rng = random.Random(seed)

    def read(self, pose, grid, smoke=0.0):
        """pose = (x, y, z, yaw_deg). Returns distances in m, max_dist when nothing is in range.
        smoke (0..1) is the smoke intensity around the drone: it adds noise to every reading."""
        x, y, z, yaw = pose
        out = {name: grid.raycast(x, y, math.radians(yaw + offset), self.max_dist)
               for name, offset in self.DIRECTIONS.items()}
        out["up"] = min(self.max_dist, max(0.0, self.ceiling - z))
        if smoke > 0.0:
            sigma = SMOKE_RANGER_NOISE * smoke
            out = {k: min(self.max_dist, max(0.0, v + self._rng.gauss(0.0, sigma))) for k, v in out.items()}
        return {k: round(v, 3) for k, v in out.items()}


class FlowDeck:
    """Flow deck v2: the VL53L1x pointing down gives the height above the surface below."""

    def __init__(self, noise=FLOW_NOISE, max_dist=FLOW_MAX, seed=None):
        self.noise = noise
        self.max_dist = max_dist
        self._rng = random.Random(seed)

    def read(self, pose, floor_z=0.0, smoke=0.0):
        """pose = (x, y, z, ...). floor_z = height of the surface below (a dock console, ...).
        smoke (0..1): more noise, and a chance that the deck reads nothing (returns None)."""
        h = pose[2] - floor_z
        sigma = self.noise + SMOKE_FLOW_NOISE * smoke
        if sigma:
            h += self._rng.gauss(0.0, sigma)
        if smoke > 0.0 and self._rng.random() < SMOKE_FLOW_DROPOUT * smoke:
            return None
        return round(min(self.max_dist, max(0.0, h)), 3)


class LedDeck:
    """LED ring, one colour for the whole ring, set by drone_cmd set_led."""

    def __init__(self, color="#000000"):
        self.color = "#000000"
        self.set(color)

    def set(self, rgb):
        rgb = str(rgb)
        if not LED_PATTERN.match(rgb):
            raise ValueError(f"rgb must look like #rrggbb, got {rgb!r}")
        self.color = rgb.lower()
        return self.color
