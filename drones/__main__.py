"""Drone layer entry point: simulated swarm + WebSocket bridge to the backend.

Run from the repo root:
    python -m drones --host localhost --count 5
"""

import argparse
import asyncio
import dataclasses
import logging

from .bridge import DEFAULT_MAP, DroneBridge, Geofence, load_map, spawn_points
from .sim.decks import Grid
from .sim import Swarm, firmware_available
from .sim.params import DEFAULT_PARAMS

# Demo: a real Crazyflie 2.1 with decks flies ~5 min, too short to map the 60 m demo floor in one go.
DEMO_BATTERY_MINUTES = 15.0
# Demo: the simulated drones run this many times faster than real time (physics and battery alike).
DEMO_SPEED = 3


def main():
    parser = argparse.ArgumentParser(description="Simulated Crazyflie swarm, connected to the backend over /drones")
    parser.add_argument("--host", default="localhost", help="backend host (default: localhost)")
    parser.add_argument("--port", type=int, default=5000)
    parser.add_argument("--url", help="full WebSocket URL, overrides --host/--port (e.g. ws://192.168.1.20:5000/drones)")
    parser.add_argument("--count", type=int, help="number of drones (default: one per dock in the map)")
    parser.add_argument("--core", default="auto", choices=["auto", "python", "firmware"])
    parser.add_argument("--map", default=str(DEFAULT_MAP), help="map JSON (default: shared/map.json)")
    parser.add_argument("--battery-minutes", type=float, default=DEMO_BATTERY_MINUTES,
                        help=f"simulated flight time on a full battery (default {DEMO_BATTERY_MINUTES:g} for the demo; "
                             f"a real Crazyflie 2.1 with decks: ~{DEFAULT_PARAMS.battery_flight_time_s / 60:g})")
    parser.add_argument("--speed", type=int, default=DEMO_SPEED,
                        help=f"fast-forward the simulation (default {DEMO_SPEED} for the demo; 1 = real time)")
    parser.add_argument("-v", "--verbose", action="store_true")
    args = parser.parse_args()

    logging.basicConfig(level=logging.DEBUG if args.verbose else logging.INFO,
                        format="%(asctime)s %(levelname)-7s %(message)s", datefmt="%H:%M:%S")
    logging.getLogger("websockets").setLevel(logging.WARNING)

    if args.core == "firmware" and not firmware_available():
        raise SystemExit("cffirmware bindings not installed (see issue #2), use --core python")

    building = load_map(args.map)
    count = args.count or len(building["docks"])
    params = dataclasses.replace(DEFAULT_PARAMS, battery_flight_time_s=max(1.0, args.battery_minutes) * 60.0)
    swarm = Swarm(spawn_points(building["docks"], count), core=args.core, params=params)
    url = args.url or f"ws://{args.host}:{args.port}/drones"
    logging.info("%d drones (%s core), battery %.0f min, speed x%d, backend %s",
                 len(swarm), next(iter(swarm)).core_name, args.battery_minutes, args.speed, url)

    bridge = DroneBridge(url, swarm, Geofence.from_map(building), Grid.from_map(building), time_scale=args.speed)
    try:
        asyncio.run(bridge.run())
    except KeyboardInterrupt:
        logging.info("stopped")


if __name__ == "__main__":
    main()
