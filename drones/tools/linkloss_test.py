"""Hardware test for the linkloss_land firmware app (see drones/README.md).

Writes the `linkloss.hb` heartbeat param at 5 Hz, then stops, and prints
`linkloss.state` and `linkloss.age_ms` so you can see the failsafe trigger.

Needs a Crazyflie flashed with drones/firmware_apps/linkloss_land, a Crazyradio
and (for flying) a Flow deck over a floor with texture.

  pip install cflib
  python drones/tools/linkloss_test.py --uri URI                 # ground test, motors never spin
  python drones/tools/linkloss_test.py --uri URI --handheld      # hold it 30 cm over the floor, see what it tracks
  python drones/tools/linkloss_test.py --uri URI --preflight     # all flight checks, no takeoff
  python drones/tools/linkloss_test.py --uri URI --hover-only    # hover 0.3 m, land by script
  python drones/tools/linkloss_test.py --uri URI --fly           # hover, stop heartbeat, app must land

Flight safety (drones/tools/flight_safety.py):
  - no takeoff when the battery is < 3.6 V, USB is plugged in, there is no Flow
    deck, or the height is outside 0.2-0.5 m
  - the Kalman estimator is reset and must converge before takeoff
  - every 50 ms: drift > --max-drift from the takeoff point, tilt > 20 deg,
    climbing too high, position variance > 0.01 m^2 (Flow deck lost the floor)
    or stale telemetry -> EMERGENCY STOP (motors off, drone drops)
  - Ctrl+C -> EMERGENCY STOP
After an emergency stop the drone stays locked: power-cycle it.
"""
import argparse
import math
import os
import sys
import tempfile
import time

import cflib.crtp
from cflib.crazyflie import Crazyflie
from cflib.crazyflie.log import LogConfig
from cflib.crazyflie.syncCrazyflie import SyncCrazyflie

from flight_safety import (
    ESTIMATOR_KALMAN, Limits, flight_violation, origin_problem, position_uncertain,
    preflight_problems, variance_converged,
)

STATES = {0: "waiting", 1: "armed", 2: "LANDING"}
DECKS = ("bcFlow", "bcFlow2", "bcZRanger2", "bcMultiranger", "bcAI")
TICK_S = 0.05
BEAT_EVERY_S = 0.2
LANDED_Z = 0.08


class EmergencyStop(Exception):
    pass


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--uri", default="radio://0/80/2M/E7E7E7E7E7")
    ap.add_argument("--preflight", action="store_true", help="run every flight check, do NOT take off")
    ap.add_argument("--handheld", action="store_true",
                    help="no motors: reset the estimator, then print position and variance while you move it by hand")
    ap.add_argument("--fly", action="store_true", help="hover, stop the heartbeat, the app must land the drone")
    ap.add_argument("--hover-only", action="store_true",
                    help="hover with heartbeat on, then land by script. Failsafe is NOT tested")
    ap.add_argument("--height", type=float, default=0.3)
    ap.add_argument("--max-drift", type=float, default=Limits().max_drift_m,
                    help="metres from the takeoff point before the motors are cut")
    ap.add_argument("--beat-s", type=float, default=5.0, help="seconds of heartbeat before it stops")
    ap.add_argument("--watch-s", type=float, default=6.0, help="seconds to watch after the heartbeat stops")
    args = ap.parse_args()
    flying = args.fly or args.hover_only

    cflib.crtp.init_drivers()
    cf = Crazyflie(rw_cache=os.path.join(tempfile.gettempdir(), "cflib_cache"))
    with SyncCrazyflie(args.uri, cf=cf) as scf:
        t = Telemetry(scf.cf)
        try:
            scf.cf.param.set_value("linkloss.enable", "1")
            if args.handheld:
                ok = handheld(scf.cf, t, args)
            elif args.preflight or flying:
                if not preflight(scf.cf, t, args.height):
                    print("FAIL (preflight)")
                    sys.exit(1)
                if args.preflight:
                    print("PASS (preflight: ready to fly, nothing took off)")
                    return
                ok = fly(scf.cf, t, args)
            else:
                ok = ground_test(scf.cf, t, args)
        finally:
            t.stop()
    print("PASS" if ok else "FAIL")
    sys.exit(0 if ok else 1)


class Telemetry:
    """Latest values of the log blocks, with the arrival time of the pose."""

    def __init__(self, cf):
        self.values = {}
        self.pose = None
        self.variances = []
        self.configs = []
        self._add(cf, "linkloss", 100, [("linkloss.state", "uint8_t"), ("linkloss.age_ms", "uint32_t")])
        self._add(cf, "pose", 50, [("stateEstimate.x", "float"), ("stateEstimate.y", "float"),
                                   ("stateEstimate.z", "float"), ("stateEstimate.roll", "float"),
                                   ("stateEstimate.pitch", "float")], self._on_pose)
        self._add(cf, "health", 100, [("pm.vbat", "float"), ("pm.state", "int8_t"),
                                      ("kalman.varPX", "float"), ("kalman.varPY", "float"),
                                      ("kalman.varPZ", "float")], self._on_health)
        try:  # Flow deck surface quality, only for printing
            self._add(cf, "flow", 100, [("motion.squal", "uint8_t")])
        except (KeyError, AttributeError):
            pass

    def _add(self, cf, name, period, variables, extra_cb=None):
        log = LogConfig(name=name, period_in_ms=period)
        for var, kind in variables:
            log.add_variable(var, kind)
        cf.log.add_config(log)
        log.data_received_cb.add_callback(lambda ts, data, _: self.values.update(data))
        if extra_cb:
            log.data_received_cb.add_callback(lambda ts, data, _: extra_cb(data))
        log.start()
        self.configs.append(log)

    def _on_pose(self, d):
        self.pose = {"x": d["stateEstimate.x"], "y": d["stateEstimate.y"], "z": d["stateEstimate.z"],
                     "roll": d["stateEstimate.roll"], "pitch": d["stateEstimate.pitch"],
                     "t": time.monotonic()}

    def _on_health(self, d):
        self.variances.append((d["kalman.varPX"], d["kalman.varPY"], d["kalman.varPZ"]))

    def stop(self):
        for log in self.configs:
            try:
                log.stop()
            except Exception:
                pass


def preflight(cf, t, height):
    """Checks before takeoff. Returns True only when it is safe to arm."""
    time.sleep(1.0)  # let the log blocks deliver
    decks = {}
    for deck in DECKS:
        try:
            decks[deck] = cf.param.get_value(f"deck.{deck}")
        except KeyError:
            pass
    vbat, pm_state = t.values.get("pm.vbat"), t.values.get("pm.state")
    if vbat is None:
        print("  no battery telemetry")
        return False
    print(f"  battery {vbat:.2f} V, pm.state {pm_state}, decks "
          + ", ".join(f"{k}={v}" for k, v in decks.items()))

    problems = preflight_problems(vbat, pm_state, decks, height)
    if not problems:
        problems = estimator_problems(cf, t)
    for p in problems:
        print(f"  NOT READY: {p}")
    return not problems


def estimator_problems(cf, t):
    if int(cf.param.get_value("stabilizer.estimator")) != ESTIMATOR_KALMAN:
        cf.param.set_value("stabilizer.estimator", str(ESTIMATOR_KALMAN))
        time.sleep(0.5)
    print("  resetting the position estimator (keep the drone still on the floor)")
    cf.param.set_value("kalman.resetEstimation", "1")
    time.sleep(0.1)
    cf.param.set_value("kalman.resetEstimation", "0")
    t.variances.clear()
    deadline = time.monotonic() + 10.0
    while not variance_converged(t.variances):
        if time.monotonic() > deadline:
            return ["position estimator did not settle within 10 s (Flow deck sees no texture?)"]
        time.sleep(0.1)
    time.sleep(0.2)
    p = t.pose
    if p is None:
        return ["no position telemetry"]
    print(f"  estimator settled at x={p['x']:+.2f} y={p['y']:+.2f} z={p['z']:+.2f}")
    problem = origin_problem(p["x"], p["y"], p["z"])
    return [problem] if problem else []


def fly(cf, t, args):
    limits = Limits(max_drift_m=args.max_drift)
    origin = (t.pose["x"], t.pose["y"])
    stats = {"drift": 0.0, "tilt": 0.0, "app_fired": False}
    beat = Heartbeat(cf)

    def watch(seconds, heartbeat_on, until=None):
        """Run the watchdog for `seconds`. Stops early when until() is true."""
        end = time.monotonic() + seconds
        next_print = 0.0
        while time.monotonic() < end:
            now = time.monotonic()
            if heartbeat_on:
                beat.maybe_send(now)
            reason = (flight_violation(t.pose, origin, args.height, now, limits)
                      or position_uncertain(t.values.get("kalman.varPX"), t.values.get("kalman.varPY"), limits))
            if t.values.get("linkloss.state") == 2:
                stats["app_fired"] = True
            if reason:
                raise EmergencyStop(reason)
            track(stats, t.pose, origin)
            if now >= next_print:
                print_state(t)
                next_print = now + 0.5
            if until and until():
                return True
            time.sleep(TICK_S)
        return False

    try:
        cf.param.set_value("commander.enHighLevel", "1")
        cf.supervisor.send_arming_request(True)
        time.sleep(0.5)
        print(f"takeoff to {args.height:.2f} m (Ctrl+C = emergency stop)")
        cf.high_level_commander.takeoff(args.height, 2.0)
        watch(2.5, heartbeat_on=True)
        print(f"hover with heartbeat for {args.beat_s:.0f} s")
        watch(args.beat_s, heartbeat_on=True)

        landed = lambda: t.pose["z"] < LANDED_Z
        if args.hover_only:
            print("landing by script (heartbeat stays on)")
            cf.high_level_commander.land(0.0, 2.0)
            down = watch(4.0, heartbeat_on=True, until=landed)
            ok = down and not stats["app_fired"]
            if stats["app_fired"]:
                print("  the app went to LANDING while the heartbeat was on")
        else:
            print("HEARTBEAT STOPPED: the app should land the drone in ~2 s")
            app_landing = lambda: t.values.get("linkloss.state") == 2
            fired = watch(args.watch_s, heartbeat_on=False, until=app_landing)
            down = fired and watch(4.0, heartbeat_on=False, until=landed)
            if not down:
                print("  the app did not land the drone: landing by script")
                cf.high_level_commander.land(0.0, 2.0)
                watch(4.0, heartbeat_on=False, until=landed)
            ok = fired and down
    except EmergencyStop as e:
        emergency_stop(cf, f"EMERGENCY STOP: {e}")
        return False
    except KeyboardInterrupt:
        emergency_stop(cf, "EMERGENCY STOP: Ctrl+C")
        return False
    except Exception:
        emergency_stop(cf, "EMERGENCY STOP: script error")
        raise

    cf.high_level_commander.stop()
    cf.supervisor.send_arming_request(False)
    print(f"max drift {stats['drift']:.2f} m (limit {limits.max_drift_m} m), max tilt {stats['tilt']:.0f} deg")
    return ok


def handheld(cf, t, args):
    """No motors. Shows if the Flow deck tracks this floor, before anything flies."""
    for p in estimator_problems(cf, t):
        print(f"  warning: {p} (printing anyway, this mode is for finding out why)")
    seconds = max(args.watch_s, 30.0)
    print("lift it ~30 cm over the floor and move it slowly sideways."
          f" Printing for {seconds:.0f} s ...")
    worst = 0.0
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        p, v = t.pose, t.values
        var = max(v.get("kalman.varPX", 0.0), v.get("kalman.varPY", 0.0))
        worst = max(worst, var)
        print(f"  x={p['x']:+.2f} y={p['y']:+.2f} z={p['z']:.2f} var={var:.5f}"
              f" squal={v.get('motion.squal', '-')}")
        time.sleep(0.25)
    print(f"highest variance {worst:.5f} m^2 (flight cut-off {Limits().max_position_var})")
    print("check: squal well above 0, x/y followed your hand, z matched the height -> the floor works")
    return worst <= Limits().max_position_var


def ground_test(cf, t, args):
    """Motors never spin: the app must stay armed (it only lands when flying)."""
    beat = Heartbeat(cf)
    print(f"heartbeat for {args.beat_s:.0f} s ...")
    end = time.monotonic() + args.beat_s
    while time.monotonic() < end:
        beat.maybe_send(time.monotonic())
        time.sleep(0.2)
        print_state(t)
    print("HEARTBEAT STOPPED")
    end = time.monotonic() + args.watch_s
    while time.monotonic() < end:
        time.sleep(0.2)
        print_state(t)
    return t.values.get("linkloss.state") == 1 and (t.values.get("linkloss.age_ms") or 0) > 2000


class Heartbeat:
    def __init__(self, cf):
        self.cf = cf
        self.next = 0.0
        self.counter = 0

    def maybe_send(self, now):
        if now >= self.next:
            self.counter = (self.counter + 1) % 250
            self.cf.param.set_value("linkloss.hb", str(self.counter))
            self.next = now + BEAT_EVERY_S


def emergency_stop(cf, message):
    for _ in range(3):  # radio packets can get lost
        try:
            cf.supervisor.send_emergency_stop()
        except Exception:
            pass
        time.sleep(0.02)
    print(message)
    print("motors are off. Power-cycle the drone before the next flight.")


def track(stats, pose, origin):
    stats["drift"] = max(stats["drift"], math.hypot(pose["x"] - origin[0], pose["y"] - origin[1]))
    stats["tilt"] = max(stats["tilt"], abs(pose["roll"]), abs(pose["pitch"]))


def print_state(t):
    s = t.values.get("linkloss.state")
    p = t.pose or {}
    print(f"  state={STATES.get(s, s)} age_ms={t.values.get('linkloss.age_ms')}"
          f" z={p.get('z', float('nan')):.2f}")


if __name__ == "__main__":
    main()
