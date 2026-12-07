"""Python trajectory planner with the semantics of the firmware high-level commander.

Each command creates a smooth minimum-jerk segment from the current
setpoint to the goal (zero velocity/acceleration at both ends).
"""

import math

import numpy as np


def _wrap(angle):
    return (angle + math.pi) % (2 * math.pi) - math.pi


class Segment:
    def __init__(self, p0, yaw0, p1, yaw1, t0, duration):
        self.p0 = np.array(p0, dtype=float)
        self.dp = np.array(p1, dtype=float) - self.p0
        self.yaw0 = yaw0
        self.dyaw = _wrap(yaw1 - yaw0)
        self.t0 = t0
        self.T = max(duration, 1e-3)

    def finished(self, t):
        return t >= self.t0 + self.T

    def eval(self, t):
        """Returns (pos, vel, acc, yaw) at time t."""
        s = min(max((t - self.t0) / self.T, 0.0), 1.0)
        h = 10 * s**3 - 15 * s**4 + 6 * s**5
        dh = (30 * s**2 - 60 * s**3 + 30 * s**4) / self.T
        ddh = (60 * s - 180 * s**2 + 120 * s**3) / self.T**2
        return self.p0 + self.dp * h, self.dp * dh, self.dp * ddh, _wrap(self.yaw0 + self.dyaw * h)


class PythonPlanner:
    def __init__(self, position, yaw=0.0):
        self._hold = (np.array(position, dtype=float), yaw)
        self.segment = None

    def _start(self, t):
        if self.segment is None:
            return self._hold
        pos, _, _, yaw = self.segment.eval(t)
        return pos, yaw

    def go_to(self, pos, yaw, duration, t):
        p0, yaw0 = self._start(t)
        self.segment = Segment(p0, yaw0, pos, yaw, t, duration)

    def hold(self, pos, yaw):
        self._hold = (np.array(pos, dtype=float), yaw)
        self.segment = None

    def current_goal(self, t):
        if self.segment is None:
            pos, yaw = self._hold
            return pos.copy(), np.zeros(3), np.zeros(3), yaw
        return self.segment.eval(t)

    def finished(self, t):
        return self.segment is None or self.segment.finished(t)
