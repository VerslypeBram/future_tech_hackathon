"""Rigid-body quadrotor dynamics (X-configuration, z up, world frame in metres)."""

import math

import numpy as np

from .params import GRAVITY, CrazyflieParams

# Motor layout as in the Crazyflie firmware: M1 front-right, M2 back-right,
# M3 back-left, M4 front-left (x forward, y left). Spin sign for yaw torque.
_MOTOR_XY = np.array([[1, -1], [-1, -1], [-1, 1], [1, 1]], dtype=float) / math.sqrt(2)
_MOTOR_SPIN = np.array([-1.0, 1.0, -1.0, 1.0])


def cross3(a, b):
    """Cross product of two 3-vectors. np.cross costs ~25 us for this size, this ~2 us."""
    return np.array([a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]])


def skew(v):
    return np.array([[0.0, -v[2], v[1]], [v[2], 0.0, -v[0]], [-v[1], v[0], 0.0]])


def rotation_to_rpy(R):
    """Rotation matrix -> (roll, pitch, yaw) in radians (ZYX convention)."""
    roll = math.atan2(R[2, 1], R[2, 2])
    pitch = -math.asin(max(-1.0, min(1.0, R[2, 0])))
    yaw = math.atan2(R[1, 0], R[0, 0])
    return roll, pitch, yaw


def rpy_to_rotation(roll, pitch, yaw):
    cr, sr = math.cos(roll), math.sin(roll)
    cp, sp = math.cos(pitch), math.sin(pitch)
    cy, sy = math.cos(yaw), math.sin(yaw)
    return np.array([
        [cy * cp, cy * sp * sr - sy * cr, cy * sp * cr + sy * sr],
        [sy * cp, sy * sp * sr + cy * cr, sy * sp * cr - cy * sr],
        [-sp, cp * sr, cp * cr],
    ])


def rotation_to_quat(R):
    """Rotation matrix -> quaternion (x, y, z, w)."""
    tr = R[0, 0] + R[1, 1] + R[2, 2]
    if tr > 0:
        s = math.sqrt(tr + 1.0) * 2
        return ((R[2, 1] - R[1, 2]) / s, (R[0, 2] - R[2, 0]) / s, (R[1, 0] - R[0, 1]) / s, 0.25 * s)
    i = int(np.argmax([R[0, 0], R[1, 1], R[2, 2]]))
    j, k = (i + 1) % 3, (i + 2) % 3
    s = math.sqrt(1.0 + R[i, i] - R[j, j] - R[k, k]) * 2
    q = [0.0, 0.0, 0.0, 0.0]
    q[i] = 0.25 * s
    q[j] = (R[j, i] + R[i, j]) / s
    q[k] = (R[k, i] + R[i, k]) / s
    q[3] = (R[k, j] - R[j, k]) / s
    return tuple(q)


class RigidBody:
    """Quadrotor body driven by four motor thrust commands (N)."""

    def __init__(self, params: CrazyflieParams, position):
        self.p = params
        self.pos = np.array(position, dtype=float)
        self.vel = np.zeros(3)
        self.R = np.eye(3)
        self.omega = np.zeros(3)          # body rates, rad/s
        self.motor_thrust = np.zeros(4)   # actual (lagged) motor thrust, N
        self.J = np.diag(params.inertia)
        self.J_inv = np.linalg.inv(self.J)
        self._steps = 0
        self.ground_z = 0.0               # surface under the drone: floor (0) or a dock console
        self.motor_gain = np.ones(4)      # 1 = healthy, 0 = motor failed (fault injection)

        # Mixer: [T, tau_x, tau_y, tau_z] = A @ f
        d = params.arm_length
        A = np.vstack([
            np.ones(4),
            d * _MOTOR_XY[:, 1],
            -d * _MOTOR_XY[:, 0],
            params.yaw_torque_coeff * _MOTOR_SPIN,
        ])
        self._A = A
        self._A_inv = np.linalg.inv(A)

    @property
    def on_ground(self):
        return self.pos[2] <= self.ground_z + 1e-4 and self.vel[2] <= 0.0

    def mix(self, thrust, torque):
        """Collective thrust (N) + body torques (N*m) -> clipped motor thrusts (N)."""
        f = self._A_inv @ np.array([thrust, torque[0], torque[1], torque[2]])
        return np.clip(f, 0.0, self.p.max_motor_thrust)

    def step(self, motor_cmd, dt):
        p = self.p
        cmd = np.clip(np.asarray(motor_cmd, dtype=float), 0.0, p.max_motor_thrust) * self.motor_gain
        self.motor_thrust += (cmd - self.motor_thrust) * min(1.0, dt / p.motor_tau)

        wrench = self._A @ self.motor_thrust
        thrust, torque = wrench[0], wrench[1:]

        # Translation (semi-implicit Euler)
        acc = self.R[:, 2] * thrust / p.mass - np.array([0.0, 0.0, GRAVITY]) - self.vel * p.linear_drag / p.mass
        self.vel += acc * dt
        self.pos += self.vel * dt

        # Rotation
        omega_dot = self.J_inv @ (torque - cross3(self.omega, self.J @ self.omega))
        self.omega += omega_dot * dt
        angle = np.linalg.norm(self.omega) * dt
        if angle > 1e-12:
            axis = self.omega / np.linalg.norm(self.omega)
            K = skew(axis)
            self.R = self.R @ (np.eye(3) + math.sin(angle) * K + (1 - math.cos(angle)) * K @ K)

        self._steps += 1
        if self._steps % 200 == 0:  # keep R orthonormal
            u, _, vt = np.linalg.svd(self.R)
            self.R = u @ vt

        # Ground contact: the floor (or dock) holds the drone, level and still
        if self.pos[2] <= self.ground_z:
            self.pos[2] = self.ground_z
            if self.vel[2] < 0.0:
                self.vel[:] = 0.0
                _, _, yaw = rotation_to_rpy(self.R)
                self.R = rpy_to_rotation(0.0, 0.0, yaw)
                self.omega[:] = 0.0
