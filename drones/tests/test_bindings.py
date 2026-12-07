"""Smoke test for the real Crazyflie firmware bindings (cffirmware).

Build them first with `bash drones/scripts/build_bindings.sh` (Linux/WSL2),
then `pip install drones/vendor/cffirmware-*.whl`.
"""
import numpy as np
import pytest

cffirmware = pytest.importorskip(
    "cffirmware",
    reason="cffirmware not installed, run drones/scripts/build_bindings.sh",
)


def test_planner_takeoff_setpoint_rises():
    planner = cffirmware.planner()
    cffirmware.plan_init(planner)

    pos = cffirmware.mkvec(0, 0, 0)
    target_height = 1.0
    duration = 2.0
    cffirmware.plan_takeoff(planner, pos, 0.0, target_height, 0.0, duration, 0.0)

    zs = [
        cffirmware.plan_current_goal(planner, t).pos.z
        for t in np.linspace(0.0, duration, 11)
    ]

    assert zs[0] == pytest.approx(0.0, abs=1e-3)
    assert zs[-1] == pytest.approx(target_height, abs=1e-3)
    assert all(b >= a for a, b in zip(zs, zs[1:])), "setpoint z must rise monotonically"
