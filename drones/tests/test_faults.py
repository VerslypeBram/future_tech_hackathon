"""Unit tests for the simulated hardware faults (issue #39).

PowerShell, from the repo root:  python -m unittest drones.tests.test_faults
"""

import unittest

from drones.bridge import CommandRejected, DroneBridge, Geofence
from drones.sim import Swarm, make_flight_core
from drones.sim import faults as fl
from drones.sim.decks import TEST_MAP, FlowDeck, Grid, MultiRanger
from drones.sim.flight_core import FLYING, LANDED, LANDING, STOPPED


def flying_drone(height=1.5):
    drone = make_flight_core("cf1", (2.0, 1.5, 0.0), core="python")
    drone.takeoff(height, 2.0)
    drone.step(4.0)
    assert drone.hl_state == FLYING
    return drone


def make_bridge():
    swarm = Swarm([(2.0, 1.5, 0.0)], core="python")
    grid = Grid.from_map(TEST_MAP)
    return DroneBridge("ws://unused", swarm, Geofence(5.0, 3.0), grid)


class FlightFaultsTest(unittest.TestCase):
    def test_motor_failure_drops_the_drone(self):
        drone = flying_drone()
        drone.inject_fault(fl.MOTOR)
        drone.step(1.5)
        self.assertLess(drone.body.pos[2], 0.1)
        self.assertEqual(drone.fault_labels(), ["motor_m2"])

    def test_motor_failure_high_up_tries_an_emergency_landing(self):
        drone = flying_drone()
        drone.inject_fault(fl.MOTOR)
        self.assertEqual(drone.hl_state, LANDING)

    def test_motor_failure_close_to_the_ground_is_a_crash(self):
        drone = flying_drone(height=0.3)
        drone.inject_fault(fl.MOTOR)
        self.assertEqual(drone.hl_state, STOPPED)
        self.assertFalse(drone.motors_on)

    def test_motor_failure_blocks_takeoff(self):
        drone = make_flight_core("cf1", (2.0, 1.5, 0.0), core="python")
        drone.inject_fault(fl.MOTOR)
        self.assertFalse(drone.takeoff(1.0))

    def test_flow_failure_lands_the_drone_by_itself(self):
        drone = flying_drone()
        drone.inject_fault(fl.FLOW)
        drone.step(1.0)
        self.assertEqual(drone.hl_state, LANDING)
        drone.step(5.0)
        self.assertEqual(drone.hl_state, LANDED)
        self.assertLess(drone.body.pos[2], 0.05)

    def test_flow_failure_makes_the_height_estimate_drift(self):
        drone = flying_drone()
        drone.inject_fault(fl.FLOW)
        drone.step(3.0)
        self.assertGreater(drone.flow_drift, 0.05)
        self.assertLessEqual(drone.flow_drift, fl.FLOW_DRIFT_MAX)

    def test_landed_drone_with_flow_failure_reports_the_ground(self):
        drone = flying_drone()
        drone.inject_fault(fl.FLOW)
        drone.step(8.0)
        self.assertEqual(drone.hl_state, LANDED)
        self.assertEqual(drone.flow_drift, 0.0)

    def test_battery_empty_cuts_the_motors(self):
        drone = flying_drone()
        drone.inject_fault(fl.BATTERY_EMPTY)
        drone.step(0.5)
        self.assertEqual(drone.hl_state, STOPPED)
        drone.step(1.5)
        self.assertLess(drone.body.pos[2], 0.05)

    def test_battery_drain_is_ten_times_faster(self):
        normal, drained = flying_drone(), flying_drone()
        drained.inject_fault(fl.BATTERY_DRAIN)
        start = (normal.battery, drained.battery)
        normal.step(5.0)
        drained.step(5.0)
        used_normal, used_drained = start[0] - normal.battery, start[1] - drained.battery
        self.assertAlmostEqual(used_drained / used_normal, fl.BATTERY_DRAIN_FACTOR, delta=0.5)

    def test_low_battery_still_lands_by_itself(self):
        drone = flying_drone()
        drone.battery = 0.049
        drone.step(0.1)
        self.assertEqual(drone.hl_state, LANDING)

    def test_clear_faults_restores_the_drone(self):
        drone = make_flight_core("cf1", (2.0, 1.5, 0.0), core="python")
        drone.inject_fault(fl.MOTOR)
        drone.inject_fault(fl.RANGER)
        drone.clear_faults()
        self.assertEqual(drone.fault_labels(), [])
        self.assertTrue(drone.takeoff(1.0))

    def test_unknown_fault_is_refused(self):
        with self.assertRaises(ValueError):
            make_flight_core("cf1", (2.0, 1.5, 0.0), core="python").inject_fault("gremlins")


class BridgeFaultsTest(unittest.TestCase):
    def setUp(self):
        self.bridge = make_bridge()
        self.drone = self.bridge.swarm["cf1"]

    def test_healthy_telemetry_has_no_faults(self):
        msg = self.bridge.telemetry(self.drone)
        self.assertEqual(msg["faults"], [])
        self.assertIsNotNone(msg["flowZ"])
        self.assertNotIn(None, msg["ranger"].values())

    def test_inject_fault_command_shows_up_in_telemetry(self):
        self.bridge.execute(self.drone, "inject_fault", {"fault": "motor"})
        self.assertEqual(self.bridge.telemetry(self.drone)["faults"], ["motor_m2"])

    def test_ranger_fault_reads_null(self):
        self.bridge.execute(self.drone, "inject_fault", {"fault": "ranger"})
        msg = self.bridge.telemetry(self.drone)
        self.assertIsNone(msg["ranger"]["front"])
        self.assertIsNotNone(msg["ranger"]["back"])
        self.assertEqual(msg["faults"], ["ranger_front"])

    def test_all_ranger_directions_can_fail(self):
        self.drone.fail_ranger()
        msg = self.bridge.telemetry(self.drone)
        self.assertEqual(set(msg["ranger"].values()), {None})

    def test_stuck_ranger_keeps_its_value(self):
        self.drone.fail_ranger(["left"], mode=fl.RANGER_STUCK)
        first = self.bridge.telemetry(self.drone)["ranger"]["left"]
        self.drone.body.pos[0] += 1.0
        self.assertEqual(self.bridge.telemetry(self.drone)["ranger"]["left"], first)

    def test_flow_fault_reads_null(self):
        self.bridge.execute(self.drone, "inject_fault", {"fault": "flow"})
        msg = self.bridge.telemetry(self.drone)
        self.assertIsNone(msg["flowZ"])
        self.assertEqual(msg["faults"], ["flow"])

    def test_battery_faults_share_one_label(self):
        for fault in ("battery_drain", "battery_empty"):
            self.bridge.execute(self.drone, "inject_fault", {"fault": fault})
        self.assertEqual(self.bridge.telemetry(self.drone)["faults"], ["battery"])

    def test_temp_sensor_fault_is_reported(self):
        self.bridge.execute(self.drone, "inject_fault", {"fault": "temp_sensor"})
        self.assertEqual(self.bridge.telemetry(self.drone)["faults"], ["temp_sensor"])

    def test_unknown_fault_is_rejected(self):
        with self.assertRaises(CommandRejected):
            self.bridge.execute(self.drone, "inject_fault", {"fault": "gremlins"})

    def test_message_for_the_drone_runs_the_command(self):
        self.bridge._on_drone_cmd("cf1", {"type": "drone_cmd", "id": "cf1", "cmd": "inject_fault",
                                          "args": {"fault": "flow"}})
        self.assertIn("flow", self.drone.faults)


class SmokeTest(unittest.TestCase):
    def test_dense_smoke_makes_the_decks_unreliable(self):
        grid = Grid.from_map(TEST_MAP)
        pose = (2.5, 1.5, 1.0, 0.0)
        clean = MultiRanger(seed=1).read(pose, grid)
        smoky = [MultiRanger(seed=s).read(pose, grid, smoke=1.0) for s in range(20)]
        self.assertTrue(any(r["front"] != clean["front"] for r in smoky))
        flow = FlowDeck(seed=3)
        readings = [flow.read(pose, smoke=1.0) for _ in range(200)]
        self.assertIn(None, readings)
        self.assertIsNotNone(next(r for r in readings if r is not None))
        clear = [FlowDeck(seed=3).read(pose) for _ in range(50)]
        self.assertNotIn(None, clear)

    def test_bridge_uses_smoke_cells_with_high_intensity_only(self):
        bridge = make_bridge()
        bridge.set_smoke([{"cell": [4, 3], "type": "smoke", "intensity": 0.9, "discovered": True},
                          {"cell": [2, 2], "type": "smoke", "intensity": 0.2, "discovered": True},
                          {"cell": [6, 3], "type": "fire", "intensity": 1.0, "discovered": True}])
        self.assertEqual(bridge.smoke_at(2.25, 1.75), 0.9)   # cell (4, 3)
        self.assertEqual(bridge.smoke_at(1.25, 1.25), 0.0)   # light smoke is ignored
        self.assertEqual(bridge.smoke_at(3.25, 1.75), 0.0)   # fire is not smoke

    def test_telemetry_in_smoke_drops_out_sometimes(self):
        bridge = make_bridge()
        drone = bridge.swarm["cf1"]
        bridge.set_smoke([{"cell": [4, 3], "type": "smoke", "intensity": 1.0, "discovered": True}])
        drone.body.pos[:] = (2.25, 1.75, 1.0)
        flows = [bridge.telemetry(drone)["flowZ"] for _ in range(100)]
        self.assertIn(None, flows)
        self.assertEqual(bridge.telemetry(drone)["faults"], [])  # smoke is no fault


if __name__ == "__main__":
    unittest.main()
