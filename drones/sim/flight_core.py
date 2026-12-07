"""Flight core: one simulated Crazyflie with a cflib high-level-commander style API.

Two implementations share the same API:
- FirmwareFlightCore: planner + controller from the real Crazyflie firmware
  (cffirmware Python bindings, see issue #2).
- PythonFlightCore: fallback with a Python planner and controller, used when
  the bindings are not installed.

Units: metres, seconds, radians (yaw), like cflib's HighLevelCommander.
"""

import math
from abc import ABC, abstractmethod

import numpy as np

from . import faults as fl
from .dynamics import RigidBody, cross3, rotation_to_quat, rotation_to_rpy, rpy_to_rotation
from .params import DEFAULT_PARAMS, GRAVITY, INNER_RATE_HZ, OUTER_RATE_HZ, CrazyflieParams
from .planner import PythonPlanner

try:
    import cffirmware  # built from crazyflie-firmware/bindings (cf21bl_defconfig)
except ImportError:  # pragma: no cover - depends on the machine
    cffirmware = None

# hl_state values (sent as-is in telemetry)
IDLE = "idle"          # on the ground, motors off, never flown
TAKEOFF = "takeoff"
FLYING = "flying"      # hovering or executing go_to
LANDING = "landing"
LANDED = "landed"
STOPPED = "stopped"    # motors cut by stop(), falls if airborne

LOW_BATTERY = 0.05     # auto-land below this level


def firmware_available():
    return cffirmware is not None


class FlightCore(ABC):
    core_name = "base"

    def __init__(self, drone_id, position, yaw=0.0, params: CrazyflieParams = DEFAULT_PARAMS, dock=None):
        self.id = drone_id
        self.params = params
        self.body = RigidBody(params, position)
        self.body.R = rpy_to_rotation(0.0, 0.0, yaw)
        self.dock = np.array(dock if dock is not None else position, dtype=float)

        self.t = 0.0
        self.hl_state = IDLE
        self.motors_on = False
        self.battery = 1.0

        # Injected faults (sim/faults.py)
        self.faults = set()
        self.ranger_failed = {}        # direction -> "null" | "stuck"
        self.ranger_stuck = {}         # direction -> frozen value, filled by whoever reads the ranger
        self.flow_drift = 0.0          # m, error of the height estimate without a working Flow deck

        self._dt = 1.0 / INNER_RATE_HZ
        self._outer_every = INNER_RATE_HZ // OUTER_RATE_HZ
        self._tick = 0
        self._time_acc = 0.0

    # ----------------------------------------------------------- public API

    def takeoff(self, height, duration=2.0):
        """Take off vertically to an absolute height (m) above the floor."""
        if self.battery <= LOW_BATTERY or self.hl_state in (TAKEOFF, FLYING):
            return False
        if self.faults & {fl.MOTOR, fl.FLOW, fl.BATTERY_EMPTY}:
            return False  # the preflight check of a real drone would refuse too
        self.motors_on = True
        self.hl_state = TAKEOFF
        self._reset_controller()
        self._plan_takeoff(self.body.pos.copy(), self.yaw, float(height), float(duration))
        return True

    def go_to(self, x, y, z, yaw=None, duration=2.0, relative=False):
        """Fly to (x, y, z) with the given yaw (rad). Only while airborne."""
        if not self.motors_on or self.hl_state in (LANDING, STOPPED):
            return False
        target = np.array([x, y, z], dtype=float)
        goal_yaw = self.yaw if yaw is None else float(yaw)
        if relative:
            pos, _, _, cur_yaw = self._current_goal()
            target = pos + target
            goal_yaw = cur_yaw + (0.0 if yaw is None else float(yaw))
        self.hl_state = FLYING
        self._plan_go_to(target, goal_yaw, float(duration))
        return True

    def land(self, height=0.0, duration=2.0):
        """Descend to height (m) and cut the motors."""
        if not self.motors_on or self.hl_state == STOPPED:
            return False
        self.hl_state = LANDING
        self._plan_land(float(height), float(duration))
        return True

    def stop(self):
        """Emergency stop: motors off immediately (an airborne drone falls)."""
        self.motors_on = False
        self.hl_state = STOPPED
        self._reset_controller()

    def step(self, dt):
        """Advance the simulation by dt seconds using fixed inner steps."""
        self._time_acc += dt
        while self._time_acc >= self._dt - 1e-12:
            self._time_acc -= self._dt
            self._inner_step()

    def state(self):
        b = self.body
        roll, pitch, yaw = rotation_to_rpy(b.R)
        return {
            "id": self.id,
            "t": round(self.t, 4),
            "core": self.core_name,
            "pos": b.pos.tolist(),
            "vel": b.vel.tolist(),
            "rpy": [roll, pitch, yaw],
            "yaw": yaw,
            "battery": round(self.battery, 4),
            "hl_state": self.hl_state,
            "motors_on": self.motors_on,
            "docked": self.docked,
            "faults": self.fault_labels(),
        }

    # ----------------------------------------------------------- faults

    def inject_fault(self, name):
        """Switch on a simulated hardware fault (names in sim/faults.py)."""
        if name not in fl.FAULT_NAMES:
            raise ValueError(f"unknown fault {name!r}, expected one of {', '.join(fl.FAULT_NAMES)}")
        self.faults.add(name)
        if name == fl.MOTOR:
            self.body.motor_gain[fl.FAILED_MOTOR] = 0.0
            self._emergency_landing()
        elif name == fl.RANGER:
            self.fail_ranger(["front"])
        elif name == fl.BATTERY_EMPTY:
            self.battery = 0.0  # _update_battery cuts the motors
        elif name == fl.FLOW:
            self._flow_landing()

    def fail_ranger(self, directions=fl.RANGER_DIRECTIONS, mode=fl.RANGER_NULL):
        """Break some Multi-ranger directions: `null` (no reading) or `stuck` (last value stays)."""
        if mode not in (fl.RANGER_NULL, fl.RANGER_STUCK):
            raise ValueError(f"mode must be null or stuck, got {mode!r}")
        for direction in directions:
            if direction not in fl.RANGER_DIRECTIONS:
                raise ValueError(f"unknown ranger direction {direction!r}")
            self.ranger_failed[direction] = mode
            self.ranger_stuck.pop(direction, None)
        self.faults.add(fl.RANGER)

    def clear_faults(self):
        self.faults.clear()
        self.ranger_failed.clear()
        self.ranger_stuck.clear()
        self.flow_drift = 0.0
        self.body.motor_gain[:] = 1.0

    def fault_labels(self):
        """Labels for telemetry.faults / state.drones[].faults, e.g. ["motor_m2", "ranger_front"]."""
        labels = []
        if fl.MOTOR in self.faults:
            labels.append(f"motor_m{fl.FAILED_MOTOR + 1}")
        labels += [f"ranger_{d}" for d in fl.RANGER_DIRECTIONS if d in self.ranger_failed]
        for name in (fl.FLOW, fl.TEMP_SENSOR):
            if name in self.faults:
                labels.append(name)
        if self.faults & {fl.BATTERY_DRAIN, fl.BATTERY_EMPTY}:
            labels.append("battery")
        return labels

    def _emergency_landing(self):
        """Motor failure: high enough, try a controlled landing; too low, the drone just crashes."""
        if not self.motors_on:
            return
        height = float(self.body.pos[2] - self.body.ground_z)
        if height >= fl.EMERGENCY_MIN_HEIGHT and self.hl_state in (TAKEOFF, FLYING, LANDING):
            self.land(0.0, max(1.0, height / fl.EMERGENCY_DESCENT_SPEED))
        else:
            self.stop()

    def _flow_landing(self):
        """Flow deck gone: the height estimate drifts, so land by itself, slowly."""
        if self.motors_on and self.hl_state in (TAKEOFF, FLYING):
            height = float(self.body.pos[2] - self.body.ground_z)
            self.land(0.0, max(3.0, height / fl.FLOW_LAND_DESCENT_SPEED))

    def _update_faults(self):
        if fl.FLOW in self.faults:
            # the estimate only drifts while flying, a drone on the ground knows where it is
            self.flow_drift = (min(fl.FLOW_DRIFT_MAX, self.flow_drift + fl.FLOW_DRIFT_RATE * self._dt)
                               if self.motors_on else 0.0)
            self._flow_landing()
        # A drone with a dead motor is done once it touches the ground
        if fl.MOTOR in self.faults and self.motors_on and self.body.on_ground:
            self.stop()

    @property
    def yaw(self):
        return rotation_to_rpy(self.body.R)[2]

    @property
    def docked(self):
        b = self.body
        return (not self.motors_on
                and abs(b.pos[2] - self.dock[2]) <= self.params.ground_height
                and np.linalg.norm(b.pos[:2] - self.dock[:2]) <= self.params.dock_radius)

    # ------------------------------------------------------------ internals

    def _update_surface(self):
        # Docks hang on a wall console above the floor. The console carries the drone
        # while it rests or lands on it; after takeoff the drone leaves it freely.
        b = self.body
        on_console = (np.linalg.norm(b.pos[:2] - self.dock[:2]) <= self.params.dock_radius
                      and b.pos[2] >= self.dock[2] - 0.05)
        resting = not self.motors_on or self.hl_state == LANDING
        b.ground_z = float(self.dock[2]) if on_console and resting else 0.0

    def _inner_step(self):
        self._update_surface()
        run_outer = self._tick % self._outer_every == 0
        cmd = self._control(run_outer) if self.motors_on else np.zeros(4)
        self.body.step(cmd, self._dt)
        self.t += self._dt
        self._tick += 1
        self._update_state()
        self._update_battery()
        if self.faults:
            self._update_faults()

    def _update_state(self):
        if self.hl_state == TAKEOFF and self._plan_finished():
            self.hl_state = FLYING
        elif self.hl_state == LANDING and self._plan_finished() \
                and self.body.pos[2] <= max(self._land_height, self.body.ground_z) + self.params.ground_height:
            self.motors_on = False
            self.hl_state = LANDED
            self._reset_controller()

        if self.motors_on and self.battery <= LOW_BATTERY and self.hl_state in (TAKEOFF, FLYING):
            self.land(0.0, 3.0)

    def _update_battery(self):
        p = self.params
        drain = fl.BATTERY_DRAIN_FACTOR if fl.BATTERY_DRAIN in self.faults else 1.0
        if self.motors_on:
            self.battery -= drain * self._dt / p.battery_flight_time_s
        elif self.docked:
            self.battery += self._dt / p.battery_charge_time_s
        else:
            self.battery -= drain * self._dt * p.battery_idle_ratio / p.battery_flight_time_s
        self.battery = min(1.0, max(0.0, self.battery))
        if self.battery <= 0.0 and self.motors_on:
            self.stop()

    _land_height = 0.0

    @abstractmethod
    def _plan_takeoff(self, pos, yaw, height, duration): ...

    @abstractmethod
    def _plan_go_to(self, pos, yaw, duration): ...

    @abstractmethod
    def _plan_land(self, height, duration): ...

    @abstractmethod
    def _plan_finished(self): ...

    @abstractmethod
    def _current_goal(self):
        """Returns (pos, vel, acc, yaw) of the current setpoint."""

    @abstractmethod
    def _control(self, run_outer):
        """Returns four motor thrust commands (N)."""

    def _reset_controller(self):
        pass


class PythonFlightCore(FlightCore):
    """Fallback: minimum-jerk planner + cascaded geometric controller.

    Outer loop (100 Hz): position/velocity PID -> desired thrust vector.
    Inner loop (500 Hz): attitude controller on SO(3) -> body torques.
    """

    core_name = "python"

    # Position loop gains (per axis x, y, z)
    KP = np.array([6.0, 6.0, 10.0])
    KD = np.array([4.5, 4.5, 6.0])
    KI = np.array([1.0, 1.0, 2.0])
    I_LIMIT = 0.5
    MAX_TILT = math.radians(25)
    # Attitude loop: natural frequency / damping per axis (roll, pitch, yaw)
    ATT_WN = np.array([20.0, 20.0, 8.0])
    ATT_ZETA = 0.8

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.planner = PythonPlanner(self.body.pos, self.yaw)
        self._kR = self.body.J @ (self.ATT_WN ** 2)
        self._kW = self.body.J @ (2 * self.ATT_ZETA * self.ATT_WN)
        self._reset_controller()

    def _reset_controller(self):
        self._i_err = np.zeros(3)
        self._R_des = self.body.R.copy()
        self._thrust = 0.0

    # planner
    def _plan_takeoff(self, pos, yaw, height, duration):
        self.planner.hold(pos, yaw)
        self.planner.go_to([pos[0], pos[1], height], yaw, duration, self.t)

    def _plan_go_to(self, pos, yaw, duration):
        self.planner.go_to(pos, yaw, duration, self.t)

    def _plan_land(self, height, duration):
        self._land_height = height
        pos, _, _, yaw = self.planner.current_goal(self.t)
        self.planner.go_to([pos[0], pos[1], height], yaw, duration, self.t)

    def _plan_finished(self):
        return self.planner.finished(self.t)

    def _current_goal(self):
        return self.planner.current_goal(self.t)

    # controller
    def _control(self, run_outer):
        b = self.body
        if run_outer:
            pos_r, vel_r, acc_r, yaw_r = self.planner.current_goal(self.t)
            e_p = pos_r - b.pos
            e_v = vel_r - b.vel
            dt_outer = self._dt * self._outer_every
            if not b.on_ground:
                self._i_err = np.clip(self._i_err + e_p * dt_outer, -self.I_LIMIT, self.I_LIMIT)
            a_cmd = acc_r + self.KP * e_p + self.KD * e_v + self.KI * self._i_err
            F = self.params.mass * (a_cmd + np.array([0.0, 0.0, GRAVITY]))
            F[2] = max(F[2], 0.1 * self.params.mass * GRAVITY)
            # Tilt limit
            horiz = np.linalg.norm(F[:2])
            max_h = F[2] * math.tan(self.MAX_TILT)
            if horiz > max_h:
                F[:2] *= max_h / horiz
            z_b = F / np.linalg.norm(F)
            x_c = np.array([math.cos(yaw_r), math.sin(yaw_r), 0.0])
            y_b = cross3(z_b, x_c)
            y_b /= np.linalg.norm(y_b)
            x_b = cross3(y_b, z_b)
            self._R_des = np.column_stack([x_b, y_b, z_b])
            self._thrust = float(F @ b.R[:, 2])

        R, Rd = b.R, self._R_des
        E = 0.5 * (Rd.T @ R - R.T @ Rd)
        e_R = np.array([E[2, 1], E[0, 2], E[1, 0]])
        torque = -self._kR * e_R - self._kW * b.omega + cross3(b.omega, b.J @ b.omega)
        return b.mix(self._thrust, torque)


class FirmwareFlightCore(FlightCore):
    """Planner and controller from the real Crazyflie firmware (cffirmware bindings).

    Uses the high-level commander planner (plan_takeoff/plan_go_to/plan_land)
    and the Mellinger controller, which keeps its state per instance so N
    drones in one process do not share integrators (the PID controller uses
    static C variables and would). Legacy control output is mixed per motor
    like the firmware's quad-X power distribution.

    NOTE: written against the bindings API of crazyflie-firmware 2024+;
    validate once issue #2 has built the bindings.
    """

    core_name = "firmware"

    def __init__(self, *args, **kwargs):
        if cffirmware is None:
            raise RuntimeError("cffirmware bindings not installed, use PythonFlightCore")
        super().__init__(*args, **kwargs)
        fw = cffirmware
        self.planner = fw.planner()
        fw.plan_init(self.planner)
        self.ctrl = fw.controllerMellinger_t()
        fw.controllerMellingerInit(self.ctrl)
        self.ctrl.mass = self.params.mass
        # Firmware maps thrust in N to PWM with massThrust; we use the same factor back.
        self._pwm_per_newton = float(self.ctrl.massThrust)
        self._control_out = fw.control_t()
        self._setpoint = fw.setpoint_t()
        self._sensors = fw.sensorData_t()
        self._state = fw.state_t()
        self._fw_tick = 0
        self._last_motor = np.zeros(4)

    @staticmethod
    def _vec(v):
        return cffirmware.mkvec(float(v[0]), float(v[1]), float(v[2]))

    def _reset_controller(self):
        if hasattr(self, "ctrl"):
            cffirmware.controllerMellingerReset(self.ctrl)

    # planner (signatures changed between firmware versions: try newest first)
    def _plan_takeoff(self, pos, yaw, height, duration):
        p, fw = self.planner, cffirmware
        try:
            fw.plan_takeoff(p, self._vec(pos), yaw, height, yaw, duration, self.t)
        except TypeError:
            fw.plan_takeoff(p, self._vec(pos), yaw, height, duration, self.t)

    def _plan_go_to(self, pos, yaw, duration):
        p, fw = self.planner, cffirmware
        try:
            fw.plan_go_to(p, False, False, self._vec(pos), yaw, duration, self.t)
        except TypeError:
            fw.plan_go_to(p, False, self._vec(pos), yaw, duration, self.t)

    def _plan_land(self, height, duration):
        p, fw = self.planner, cffirmware
        self._land_height = height
        pos, yaw = self.body.pos, self.yaw
        try:
            fw.plan_land(p, self._vec(pos), yaw, height, yaw, duration, self.t)
        except TypeError:
            fw.plan_land(p, self._vec(pos), yaw, height, duration, self.t)

    def _plan_finished(self):
        return bool(cffirmware.plan_is_finished(self.planner, self.t))

    def _current_goal(self):
        ev = cffirmware.plan_current_goal(self.planner, self.t)
        return (np.array([ev.pos.x, ev.pos.y, ev.pos.z]), np.array([ev.vel.x, ev.vel.y, ev.vel.z]),
                np.array([ev.acc.x, ev.acc.y, ev.acc.z]), ev.yaw)

    # controller
    def _control(self, run_outer):
        fw, b = cffirmware, self.body
        pos, vel, acc, yaw = self._current_goal()

        sp = self._setpoint
        sp.mode.x = sp.mode.y = sp.mode.z = fw.modeAbs
        sp.mode.yaw = fw.modeAbs
        sp.mode.roll = sp.mode.pitch = fw.modeDisable
        sp.position.x, sp.position.y, sp.position.z = pos
        sp.velocity.x, sp.velocity.y, sp.velocity.z = vel
        sp.acceleration.x, sp.acceleration.y, sp.acceleration.z = acc
        sp.attitude.yaw = math.degrees(yaw)

        st = self._state
        st.position.x, st.position.y, st.position.z = b.pos
        st.velocity.x, st.velocity.y, st.velocity.z = b.vel
        roll, pitch, yaw_now = rotation_to_rpy(b.R)
        st.attitude.roll = math.degrees(roll)
        st.attitude.pitch = -math.degrees(pitch)  # legacy firmware convention
        st.attitude.yaw = math.degrees(yaw_now)
        q = rotation_to_quat(b.R)
        st.attitudeQuaternion.x, st.attitudeQuaternion.y, st.attitudeQuaternion.z, st.attitudeQuaternion.w = q

        g = np.degrees(b.omega)
        self._sensors.gyro.x, self._sensors.gyro.y, self._sensors.gyro.z = g

        # Firmware main loop runs at 1000 Hz, attitude at 500 Hz: advance 2 ticks per inner step
        self._fw_tick += 2
        fw.controllerMellinger(self.ctrl, self._control_out, sp, self._sensors, st, self._fw_tick)

        c = self._control_out
        r, p = c.roll / 2.0, c.pitch / 2.0
        pwm = np.array([
            c.thrust - r + p + c.yaw,
            c.thrust - r - p - c.yaw,
            c.thrust + r - p + c.yaw,
            c.thrust + r + p - c.yaw,
        ])
        pwm = np.clip(pwm, 0, 65535)
        # pwm = massThrust * F_total, spread over 4 motors
        return pwm / (4.0 * self._pwm_per_newton)


def make_flight_core(drone_id, position, yaw=0.0, core="auto", params=DEFAULT_PARAMS, dock=None):
    """core: 'auto' (firmware if bindings are installed), 'firmware' or 'python'."""
    if core == "auto":
        core = "firmware" if firmware_available() else "python"
    cls = {"firmware": FirmwareFlightCore, "python": PythonFlightCore}[core]
    return cls(drone_id, position, yaw=yaw, params=params, dock=dock)
