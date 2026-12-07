"""Hardware test for the linkloss_land firmware app (see drones/README.md).

Writes the `linkloss.hb` heartbeat param at 5 Hz, then stops, and prints
`linkloss.state` and `linkloss.age_ms` so you can see the failsafe trigger.

Needs a Crazyflie flashed with drones/firmware_apps/linkloss_land and a Crazyradio.

  pip install cflib
  python drones/tools/linkloss_test.py                  # ground test, props off
  python drones/tools/linkloss_test.py --hover-only     # dry run: hover, NO failsafe test
  python drones/tools/linkloss_test.py --fly            # real flight at 0.5 m

Expected: state 0 -> 1 while beating, then age_ms climbs and state becomes 2
about 2 s after the last heartbeat (only 2 when flying, on the ground it stays 1).
"""
import argparse
import os
import tempfile
import time

import cflib.crtp
from cflib.crazyflie import Crazyflie
from cflib.crazyflie.log import LogConfig
from cflib.crazyflie.syncCrazyflie import SyncCrazyflie

STATES = {0: "waiting", 1: "armed", 2: "LANDING"}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--uri", default="radio://0/80/2M/E7E7E7E7E7")
    ap.add_argument("--fly", action="store_true", help="take off to --height (props ON, clear area, kill switch ready)")
    ap.add_argument("--hover-only", action="store_true",
                    help="take off, hover with heartbeat on, then land by script. Failsafe is NOT tested")
    ap.add_argument("--height", type=float, default=0.5)
    ap.add_argument("--beat-s", type=float, default=5.0, help="seconds of heartbeat before it stops")
    ap.add_argument("--watch-s", type=float, default=6.0, help="seconds to watch after the heartbeat stops")
    args = ap.parse_args()
    if args.hover_only:
        args.fly = True

    cflib.crtp.init_drivers()
    last = {}

    def on_log(ts, data, _):
        last.update(data)

    with SyncCrazyflie(args.uri, cf=Crazyflie(rw_cache=os.path.join(tempfile.gettempdir(), "cflib_cache"))) as scf:
        cf = scf.cf
        log = LogConfig(name="linkloss", period_in_ms=100)
        log.add_variable("linkloss.state", "uint8_t")
        log.add_variable("linkloss.age_ms", "uint32_t")
        cf.log.add_config(log)
        log.data_received_cb.add_callback(on_log)
        log.start()

        cf.param.set_value("linkloss.enable", "1")

        if args.fly:
            cf.param.set_value("commander.enHighLevel", "1")
            if hasattr(cf, "platform"):
                cf.platform.send_arming_request(True)
            time.sleep(1.0)
            cf.high_level_commander.takeoff(args.height, 2.0)
            print(f"takeoff to {args.height} m")
            beat_until = time.time() + 2.0 + args.beat_s
        else:
            beat_until = time.time() + args.beat_s

        print(f"heartbeat for {args.beat_s:.0f} s ...")
        while time.time() < beat_until:
            cf.param.set_value("linkloss.hb", str(int(time.time()) % 250))
            time.sleep(0.2)
            print_state(last)

        if args.hover_only:
            print("hover done, landing by script (heartbeat stays on)")
            cf.high_level_commander.land(0.0, 2.0)
            for _ in range(15):  # keep beating while it comes down
                cf.param.set_value("linkloss.hb", str(int(time.time()) % 250))
                time.sleep(0.2)
            print_state(last)
            log.stop()
            ok = last.get("linkloss.state") == 1
            print("PASS (stable hover, failsafe did not fire)" if ok else "FAIL (failsafe fired during hover)")
            return

        print("HEARTBEAT STOPPED")
        t0 = time.time()
        landed_by_app = False
        while time.time() - t0 < args.watch_s:
            time.sleep(0.2)
            print_state(last)
            if last.get("linkloss.state") == 2:
                landed_by_app = True

        if args.fly and not landed_by_app:
            print("App did not land the drone: landing manually")
            cf.high_level_commander.land(0.0, 2.0)
            time.sleep(3.0)
        elif args.fly:
            time.sleep(3.0)

        log.stop()

    ok = landed_by_app if args.fly else last.get("linkloss.state") in (1, 2)
    print("PASS" if ok else "FAIL")


def print_state(last):
    s = last.get("linkloss.state")
    print(f"  state={STATES.get(s, s)} age_ms={last.get('linkloss.age_ms')}")


if __name__ == "__main__":
    main()
