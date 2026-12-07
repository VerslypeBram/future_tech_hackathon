"""Demo: 3 drones take off, fly a square, land.

Run from the repo root:  python -m drones.demo_hover [--core auto|python|firmware]
"""

import argparse
import math

import numpy as np

from .sim import Swarm, firmware_available

HEIGHT = 1.0
DOCKS = [(0.0, 0.0, 0.0), (0.5, 0.0, 0.0), (1.0, 0.0, 0.0)]
SQUARE = [(0.0, 1.0), (1.0, 1.0), (1.0, 2.0), (0.0, 2.0)]
DT = 0.05            # 20 Hz, same as telemetry
TOLERANCE = 0.10     # m


def run(swarm, seconds, log_every=1.0):
    steps = int(round(seconds / DT))
    every = int(round(log_every / DT))
    for i in range(steps):
        swarm.step(DT)
        if (i + 1) % every == 0:
            line = "  ".join(f"{s['id']} ({s['pos'][0]:5.2f},{s['pos'][1]:5.2f},{s['pos'][2]:4.2f}) {s['hl_state']:7s}"
                             for s in swarm.states())
            print(f"t={swarm.t:5.1f}s  {line}")


def check(swarm, targets, label):
    ok = True
    for drone, target in zip(swarm, targets):
        err = float(np.linalg.norm(drone.body.pos - np.array(target)))
        speed = float(np.linalg.norm(drone.body.vel))
        good = err <= TOLERANCE and speed < 0.05
        ok &= good
        print(f"  [{'OK ' if good else 'BAD'}] {label} {drone.id}: error {err * 100:.1f} cm, speed {speed:.3f} m/s")
    return ok


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--core", default="auto", choices=["auto", "python", "firmware"])
    args = parser.parse_args()
    if args.core == "firmware" and not firmware_available():
        raise SystemExit("cffirmware bindings not installed (see issue #2), use --core python")

    swarm = Swarm(DOCKS, core=args.core)
    print(f"Core: {next(iter(swarm)).core_name}, {len(swarm)} drones")
    ok = True

    print("\n-- takeoff")
    for d in swarm:
        d.takeoff(HEIGHT, 2.0)
    run(swarm, 4.0)
    ok &= check(swarm, [(x, y, HEIGHT) for x, y, _ in DOCKS], "hover")

    # Each drone flies the square, starting at a different corner
    for leg in range(len(SQUARE)):
        print(f"\n-- square leg {leg + 1}")
        targets = []
        for i, d in enumerate(swarm):
            x, y = SQUARE[(leg + i) % len(SQUARE)]
            d.go_to(x, y, HEIGHT, 0.0, 2.5)
            targets.append((x, y, HEIGHT))
        run(swarm, 4.0)
        ok &= check(swarm, targets, f"leg {leg + 1}")

    print("\n-- back to docks + land")
    for d in swarm:
        d.go_to(d.dock[0], d.dock[1], HEIGHT, 0.0, 3.0)
    run(swarm, 4.0)
    for d in swarm:
        d.land(0.0, 2.0)
    run(swarm, 3.0)
    ok &= check(swarm, DOCKS, "landed")
    for s in swarm.states():
        print(f"  {s['id']}: {s['hl_state']}, docked={s['docked']}, battery={s['battery'] * 100:.1f}%")

    print("\nRESULT:", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
