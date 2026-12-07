"""Unit tests for the simulated decks (issue #4).

PowerShell, from the repo root:  python -m unittest discover -s drones/tests -t .
"""

import math
import unittest

from drones.sim.decks import (CEILING_HEIGHT, DEFAULT_MAP, RANGER_MAX, TEST_MAP, FlowDeck, Grid,
                              LedDeck, MultiRanger, load_grid)

# TEST_MAP: room of 10 x 6 cells (0.5 m). Inside: x 0.5..4.5, y 0.5..2.5.
# Door in the right wall at y 1.0..1.5.


class MultiRangerTest(unittest.TestCase):
    def setUp(self):
        self.grid = Grid.from_map(TEST_MAP)
        self.ranger = MultiRanger()

    def test_one_metre_from_wall_reads_one_metre_front(self):
        r = self.ranger.read((3.5, 2.25, 1.0, 0.0), self.grid)
        self.assertAlmostEqual(r["front"], 1.0, places=3)
        self.assertAlmostEqual(r["back"], 3.0, places=3)
        self.assertAlmostEqual(r["left"], 0.25, places=3)
        self.assertAlmostEqual(r["right"], 1.75, places=3)
        self.assertAlmostEqual(r["up"], CEILING_HEIGHT - 1.0, places=3)

    def test_yaw_rotates_the_sensors(self):
        r = self.ranger.read((3.5, 2.25, 1.0, 90.0), self.grid)
        self.assertAlmostEqual(r["front"], 0.25, places=3)   # nose points +y
        self.assertAlmostEqual(r["right"], 1.0, places=3)    # right points +x

    def test_diagonal(self):
        # from the room centre at 45 deg, the top wall (y = 2.5) is hit first
        x, y = 2.5, 1.5
        r = self.ranger.read((x, y, 1.0, 45.0), self.grid)
        self.assertAlmostEqual(r["front"], (2.5 - y) / math.sin(math.radians(45)), places=3)

    def test_open_door_lets_the_ray_through(self):
        r = self.ranger.read((3.5, 1.25, 1.0, 0.0), self.grid)
        self.assertAlmostEqual(r["front"], 1.5, places=3)    # stops at the grid edge (x = 5.0)

    def test_out_of_range_reads_max(self):
        open_grid = Grid(40, 40, 0.5, [0] * 1600)
        r = self.ranger.read((10.0, 10.0, 1.0, 0.0), open_grid)
        self.assertEqual(r["front"], RANGER_MAX)

    def test_inside_a_wall_reads_zero(self):
        r = self.ranger.read((0.25, 0.25, 1.0, 0.0), self.grid)
        self.assertEqual(r["front"], 0.0)

    def test_up_is_clamped(self):
        self.assertEqual(self.ranger.read((2.5, 1.5, 3.0, 0.0), self.grid)["up"], 0.0)


class FlowDeckTest(unittest.TestCase):
    def test_height_above_floor_without_noise(self):
        self.assertAlmostEqual(FlowDeck(noise=0).read((1.0, 1.0, 1.2, 0.0)), 1.2)

    def test_height_above_dock(self):
        self.assertAlmostEqual(FlowDeck(noise=0).read((1.0, 1.0, 2.2, 0.0), floor_z=2.2), 0.0)

    def test_noise_is_small_and_never_negative(self):
        flow = FlowDeck(seed=1)
        readings = [flow.read((0, 0, 1.0, 0)) for _ in range(200)]
        self.assertTrue(all(abs(h - 1.0) < 0.05 for h in readings))
        self.assertGreater(len(set(readings)), 1)
        self.assertTrue(all(flow.read((0, 0, 0.0, 0)) >= 0.0 for _ in range(50)))


class LedDeckTest(unittest.TestCase):
    def test_set_led(self):
        led = LedDeck()
        self.assertEqual(led.color, "#000000")
        self.assertEqual(led.set("#FF8800"), "#ff8800")

    def test_bad_color_is_rejected(self):
        with self.assertRaises(ValueError):
            LedDeck().set("red")


class MapTest(unittest.TestCase):
    def test_missing_map_falls_back_to_test_map(self):
        grid = load_grid("does/not/exist.json")
        self.assertEqual((grid.width, grid.height), (TEST_MAP["width"], TEST_MAP["height"]))

    @unittest.skipUnless(DEFAULT_MAP.is_file(), "shared/map.json not found")
    def test_shared_map_gives_valid_readings_at_every_dock(self):
        import json
        with open(DEFAULT_MAP, encoding="utf-8") as f:
            building = json.load(f)
        grid = load_grid()
        self.assertEqual(grid.width, building["width"])
        for dock in building["docks"]:
            r = MultiRanger().read((dock["x"], dock["y"], 1.0, 0.0), grid)
            for name in ("front", "back", "left", "right"):
                self.assertTrue(0.0 <= r[name] <= RANGER_MAX, (dock["id"], name, r[name]))
            # docks hang on a wall console, so at least one sensor sees a wall
            self.assertLess(min(r["front"], r["back"], r["left"], r["right"]), RANGER_MAX, dock["id"])


if __name__ == "__main__":
    unittest.main()
