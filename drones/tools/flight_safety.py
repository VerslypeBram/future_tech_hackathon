"""Safety rules for real flights with drones/tools/linkloss_test.py.

Pure functions, no cflib, so they are unit-tested (drones/tests/test_flight_safety.py).

Why this exists: the first hover test took off without resetting the Kalman
estimator and without watching the drone, and it flew sideways into a wall.
These checks stop a flight before takeoff when the drone is not ready, and cut
the motors when it drifts, tilts or climbs while it should hover.
"""
import math
from dataclasses import dataclass

MIN_VBAT = 3.6  # V, resting. Full 1S LiPo ~4.2 V; sags ~0.4 V under load; shutdown ~3.0 V.
MIN_HEIGHT = 0.2  # m, the Flow deck is unreliable lower than this
MAX_HEIGHT = 0.5  # m, test flights stay low so an emergency stop is a harmless drop

# pm.state values (firmware src/hal/interface/pm.h)
PM_BATTERY, PM_CHARGING, PM_CHARGED, PM_LOW_POWER, PM_SHUTDOWN = range(5)

# stabilizer.estimator value for the Kalman filter (firmware estimator.h)
ESTIMATOR_KALMAN = 2


@dataclass(frozen=True)
class Limits:
    max_drift_m: float = 0.15  # horizontal distance from the takeoff point
    max_tilt_deg: float = 20.0  # roll or pitch
    max_overshoot_m: float = 0.25  # above the target height
    max_telemetry_age_s: float = 0.5  # no fresh position data -> we are flying blind
    # Kalman x/y position variance (m^2). 0.01 = 10 cm standard deviation: the
    # estimator no longer knows where it is (Flow deck lost the floor), so the
    # drift check above can no longer be trusted.
    max_position_var: float = 0.01


def preflight_problems(vbat, pm_state, decks, height):
    """Reasons not to take off. An empty list means the drone may fly.

    decks: dict of deck.* params, values as int or str ("1" / "0").
    """
    problems = []
    if not MIN_HEIGHT <= height <= MAX_HEIGHT:
        problems.append(f"height {height:.2f} m is outside {MIN_HEIGHT}-{MAX_HEIGHT} m for a test flight")
    if pm_state in (PM_CHARGING, PM_CHARGED):
        problems.append("USB / charger is connected: unplug the cable before flying")
    elif pm_state in (PM_LOW_POWER, PM_SHUTDOWN):
        problems.append("battery is in low-power state: charge it")
    if vbat < MIN_VBAT:
        problems.append(f"battery {vbat:.2f} V is below {MIN_VBAT} V: charge it")
    has_flow = _on(decks.get("bcFlow2")) or _on(decks.get("bcFlow"))
    if not has_flow:
        problems.append("no Flow deck detected: the drone cannot hold its position")
    return problems


def variance_converged(history, threshold=0.001, window=10):
    """True when the Kalman position variance is stable on all axes.

    history: list of (varPX, varPY, varPZ) samples, oldest first. Same rule as
    cflib's Swarm.reset_estimators: the last `window` samples of each axis vary
    by less than `threshold`.
    """
    if len(history) < window:
        return False
    recent = history[-window:]
    for axis in range(3):
        values = [sample[axis] for sample in recent]
        if max(values) - min(values) >= threshold:
            return False
    return True


def origin_problem(x, y, z, max_offset_m=0.10):
    """After an estimator reset the drone should believe it is at (0, 0, ~0)."""
    if math.hypot(x, y) > max_offset_m:
        return f"estimator thinks it is {math.hypot(x, y):.2f} m from its start point right after reset"
    if abs(z) > max_offset_m:
        return f"estimator thinks it is at height {z:.2f} m while on the ground"
    return None


def flight_violation(sample, origin, target_height, now, limits=Limits()):
    """Reason to cut the motors right now, or None when the flight is fine.

    sample: dict with x, y, z, roll, pitch (stateEstimate.*) and t (time.monotonic()
    when it arrived). origin: (x, y) of the takeoff point.
    """
    if sample is None or now - sample["t"] > limits.max_telemetry_age_s:
        return "no fresh position data"
    drift = math.hypot(sample["x"] - origin[0], sample["y"] - origin[1])
    if drift > limits.max_drift_m:
        return f"drifted {drift:.2f} m from the takeoff point (limit {limits.max_drift_m} m)"
    tilt = max(abs(sample["roll"]), abs(sample["pitch"]))
    if tilt > limits.max_tilt_deg:
        return f"tilted {tilt:.0f} deg (limit {limits.max_tilt_deg:.0f} deg)"
    if sample["z"] > target_height + limits.max_overshoot_m:
        return f"climbed to {sample['z']:.2f} m (target {target_height:.2f} m)"
    return None


def position_uncertain(var_px, var_py, limits=Limits()):
    """Reason to cut the motors when the estimator has lost track, else None.

    Drift is measured with the estimate itself. If the Flow deck stops seeing the
    floor, the estimate freezes while the drone slides away; the growing variance
    is the only sign of that.
    """
    if var_px is None or var_py is None:
        return "no estimator variance data"
    worst = max(var_px, var_py)
    if worst > limits.max_position_var:
        return (f"position estimate lost (variance {worst:.4f} m^2, limit {limits.max_position_var}): "
                "Flow deck cannot see the floor?")
    return None


def _on(value):
    try:
        return int(value) == 1
    except (TypeError, ValueError):
        return False
