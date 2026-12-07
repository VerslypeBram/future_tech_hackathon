import unittest

from drones.tools.flight_safety import (
    PM_BATTERY, PM_CHARGING, PM_CHARGED, PM_LOW_POWER,
    Limits, flight_violation, origin_problem, position_uncertain, preflight_problems,
    variance_converged,
)

FLOW = {"bcFlow2": "1", "bcZRanger2": "1"}


class PreflightTest(unittest.TestCase):
    def test_ready_drone_may_fly(self):
        self.assertEqual(preflight_problems(4.1, PM_BATTERY, FLOW, 0.3), [])

    def test_low_battery_blocks(self):
        # 3.69 V was the battery of the flight that hit the wall
        problems = preflight_problems(3.69, PM_BATTERY, FLOW, 0.3)
        self.assertTrue(any("battery" in p for p in problems))

    def test_usb_connected_blocks(self):
        for state in (PM_CHARGING, PM_CHARGED):
            problems = preflight_problems(4.1, state, FLOW, 0.3)
            self.assertTrue(any("USB" in p for p in problems), state)

    def test_low_power_state_blocks(self):
        self.assertTrue(preflight_problems(4.1, PM_LOW_POWER, FLOW, 0.3))

    def test_no_flow_deck_blocks(self):
        problems = preflight_problems(4.1, PM_BATTERY, {"bcFlow2": "0", "bcAI": "1"}, 0.3)
        self.assertTrue(any("Flow deck" in p for p in problems))

    def test_flow_v1_is_accepted(self):
        self.assertEqual(preflight_problems(4.1, PM_BATTERY, {"bcFlow": 1}, 0.3), [])

    def test_height_out_of_range_blocks(self):
        self.assertTrue(preflight_problems(4.1, PM_BATTERY, FLOW, 1.0))
        self.assertTrue(preflight_problems(4.1, PM_BATTERY, FLOW, 0.1))


class EstimatorTest(unittest.TestCase):
    def test_not_converged_with_few_samples(self):
        self.assertFalse(variance_converged([(0.0, 0.0, 0.0)] * 5))

    def test_converged_when_stable(self):
        history = [(1.0, 1.0, 1.0)] * 5 + [(0.0101, 0.0102, 0.0001)] * 10
        self.assertTrue(variance_converged(history))

    def test_not_converged_while_one_axis_moves(self):
        history = [(0.01, 0.01 + i * 0.001, 0.0) for i in range(10)]
        self.assertFalse(variance_converged(history))

    def test_origin_ok_near_zero(self):
        self.assertIsNone(origin_problem(0.02, -0.03, 0.01))

    def test_origin_far_away_is_a_problem(self):
        # the cfclient screenshot before the crash showed x=-0.10, y=-0.23 without a reset
        self.assertIsNotNone(origin_problem(-0.10, -0.23, 0.0))


class FlightWatchdogTest(unittest.TestCase):
    def sample(self, **kw):
        s = {"x": 0.0, "y": 0.0, "z": 0.3, "roll": 0.0, "pitch": 0.0, "t": 10.0}
        s.update(kw)
        return s

    def test_steady_hover_is_fine(self):
        self.assertIsNone(flight_violation(self.sample(x=0.05, y=-0.05), (0.0, 0.0), 0.3, now=10.1))

    def test_drift_cuts(self):
        reason = flight_violation(self.sample(x=0.2), (0.0, 0.0), 0.3, now=10.1)
        self.assertIn("drifted", reason)

    def test_drift_is_measured_from_takeoff_point(self):
        self.assertIsNone(flight_violation(self.sample(x=1.05), (1.0, 0.0), 0.3, now=10.1))

    def test_tilt_cuts(self):
        self.assertIn("tilted", flight_violation(self.sample(pitch=-25.0), (0.0, 0.0), 0.3, now=10.1))

    def test_climb_cuts(self):
        self.assertIn("climbed", flight_violation(self.sample(z=0.6), (0.0, 0.0), 0.3, now=10.1))

    def test_stale_telemetry_cuts(self):
        self.assertIn("no fresh", flight_violation(self.sample(), (0.0, 0.0), 0.3, now=11.0))
        self.assertIn("no fresh", flight_violation(None, (0.0, 0.0), 0.3, now=11.0))

    def test_limits_are_configurable(self):
        self.assertIsNone(flight_violation(self.sample(x=0.2), (0.0, 0.0), 0.3, now=10.1,
                                           limits=Limits(max_drift_m=0.3)))


class EstimatorLostTest(unittest.TestCase):
    def test_good_flow_tracking_is_fine(self):
        self.assertIsNone(position_uncertain(0.0005, 0.0008))

    def test_growing_variance_cuts(self):
        self.assertIn("lost", position_uncertain(0.0005, 0.02))

    def test_missing_variance_cuts(self):
        self.assertIsNotNone(position_uncertain(None, 0.0005))


if __name__ == "__main__":
    unittest.main()
