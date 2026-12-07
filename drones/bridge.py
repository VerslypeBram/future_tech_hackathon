"""Drone bridge: connects the simulated swarm to the backend over the /drones WebSocket.

Protocol (see shared/README.md and shared/schemas):
- One /drones socket per drone, so the backend's per-socket heartbeat (and cut_link) hits exactly one drone.
- drone -> backend: `hello` with its own id once per connection, then its `telemetry` at 20 Hz.
- backend -> drone: `heartbeat` (>= 2 Hz) and `drone_cmd` (takeoff, go_to, land, stop, set_led, inject_fault).
- Faults (#39): `inject_fault` switches on a simulated hardware fault; it is reported in `telemetry.faults`,
  broken sensors read null. Smoke cells (`set_smoke`) make the ranger noisy and the flow deck drop out.

Safety, done here on the drone side so it also works when the link is gone:
- Failsafe: no heartbeat on its socket for 2 s -> that drone lands by itself, the others keep flying.
- Geofence: go_to targets outside the building or above 2.4 m are rejected.

The swarm keeps flying while disconnected; each socket reconnects with its own backoff.
"""

import asyncio
import json
import logging
import math
from pathlib import Path

import websockets

from .sim import Swarm
from .sim import faults as fl
from .sim.decks import FlowDeck, Grid, LedDeck, MultiRanger
from .sim.flight_core import FLYING, IDLE, LANDED, LANDING, STOPPED, TAKEOFF

log = logging.getLogger("bridge")

TELEMETRY_HZ = 20
HEARTBEAT_TIMEOUT_S = 2.0
FAILSAFE_DESCENT_SPEED = 0.8   # m/s
MAX_HEIGHT = 2.4               # m, geofence ceiling
DEFAULT_MAP = Path(__file__).resolve().parent.parent / "shared" / "map.json"

# flight core hl_state -> contract hlState
HL_STATE = {
    IDLE: "IDLE",
    TAKEOFF: "TAKING_OFF",
    FLYING: "FLYING",
    LANDING: "LANDING",
    LANDED: "LANDED",
    STOPPED: "LANDED",  # motors off
}


def load_map(path=DEFAULT_MAP):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def spawn_points(docks, count):
    """One drone per dock (on the dock console). Extra drones stand on the floor under a dock."""
    points = []
    for i in range(count):
        dock = docks[i % len(docks)]
        row = i // len(docks)
        if row == 0:
            points.append((dock["x"], dock["y"], dock["z"]))
        else:
            points.append((dock["x"], dock["y"] + 0.4 * row, 0.0))
    return points


class Geofence:
    """Building bounding box (from the map) plus a height limit."""

    def __init__(self, width_m, depth_m, max_height=MAX_HEIGHT):
        self.width_m = width_m
        self.depth_m = depth_m
        self.max_height = max_height

    @classmethod
    def from_map(cls, building):
        return cls(building["width"] * building["cellSize"], building["height"] * building["cellSize"])

    def violation(self, x, y, z):
        """Returns why (x, y, z) is not allowed, or None when it is."""
        if not (0.0 <= x <= self.width_m and 0.0 <= y <= self.depth_m):
            return f"({x:.2f}, {y:.2f}) is outside the building (0..{self.width_m:g} x 0..{self.depth_m:g} m)"
        if not 0.0 <= z <= self.max_height:
            return f"height {z:.2f} m is outside 0..{self.max_height:g} m"
        return None


class CommandRejected(Exception):
    """A drone_cmd that is valid JSON but not allowed (geofence, no heartbeat, wrong state)."""


class DroneBridge:
    def __init__(self, url, swarm: Swarm, geofence: Geofence, grid: Grid, time_scale=1):
        self.url = url
        # demo fast-forward: physics steps per telemetry tick (1 = real time, 3 = the sim runs 3x faster)
        self.time_scale = max(1, int(time_scale))
        self.swarm = swarm
        self.geofence = geofence
        self.ws = {d.id: None for d in swarm}  # drone id -> its own socket (None while disconnected)
        self.grid = grid
        self.rangers = {d.id: MultiRanger(seed=1000 + i) for i, d in enumerate(swarm)}
        self.flow = {d.id: FlowDeck(seed=i) for i, d in enumerate(swarm)}
        self.smoke = {}  # (cx, cy) -> intensity of the smoke in that cell
        self.leds = {d.id: LedDeck() for d in swarm}
        self.last_heartbeat = {d.id: -math.inf for d in swarm}
        self._link_lost = {d.id: True for d in swarm}

    def set_smoke(self, hazards):
        """Smoke cells from state.hazards ({"cell": [cx, cy], "type": "smoke", "intensity": 0..1, ...}).
        Replaces the previous smoke; only dense smoke (intensity >= 0.5) disturbs the decks."""
        self.smoke = {tuple(h["cell"]): float(h["intensity"]) for h in hazards
                      if h.get("type") == "smoke" and float(h["intensity"]) >= fl.SMOKE_MIN_INTENSITY}

    def smoke_at(self, x, y):
        g = self.grid
        cell = (math.floor((x - g.origin_x) / g.cell_size), math.floor((y - g.origin_y) / g.cell_size))
        return self.smoke.get(cell, 0.0)

    # ------------------------------------------------------------ main loops

    async def run(self):
        tasks = [asyncio.create_task(self._sim_loop())]
        tasks += [asyncio.create_task(self._connect_loop(d.id)) for d in self.swarm]
        try:
            await asyncio.gather(*tasks)
        finally:
            for task in tasks:
                task.cancel()

    async def _connect_loop(self, drone_id):
        """Keeps the socket of one drone open, with its own reconnect backoff."""
        backoff = 0.5
        while True:
            try:
                async with websockets.connect(self.url, open_timeout=3) as ws:
                    log.info("%s: connected to %s", drone_id, self.url)
                    backoff = 0.5
                    await ws.send(json.dumps({"type": "hello", "ids": [drone_id]}))
                    self.ws[drone_id] = ws
                    async for raw in ws:
                        self._on_message(drone_id, raw)
                log.warning("%s: connection closed by backend", drone_id)
            except (OSError, asyncio.TimeoutError, websockets.exceptions.WebSocketException) as e:
                log.warning("%s: no connection to %s (%s), retry in %.1f s",
                            drone_id, self.url, e or type(e).__name__, backoff)
            finally:
                self.ws[drone_id] = None
            await asyncio.sleep(backoff)
            backoff = min(backoff * 2, 5.0)

    async def _sim_loop(self):
        """Steps the swarm in real time and sends telemetry, connected or not."""
        loop = asyncio.get_running_loop()
        dt = 1.0 / TELEMETRY_HZ
        next_tick = loop.time()
        while True:
            for _ in range(self.time_scale):
                self.swarm.step(dt)
            self._watchdog(loop.time())
            for drone in self.swarm:
                ws = self.ws[drone.id]
                if ws is None:
                    continue
                try:
                    await ws.send(json.dumps(self.telemetry(drone)))
                except websockets.exceptions.ConnectionClosed:
                    pass  # that drone's connect loop handles reconnecting
            next_tick += dt
            delay = next_tick - loop.time()
            if delay < -0.5:  # fell far behind (debugger, slow machine): don't try to catch up
                next_tick = loop.time()
                delay = 0.0
            await asyncio.sleep(max(0.0, delay))

    # -------------------------------------------------------------- failsafe

    def _watchdog(self, now):
        for drone in self.swarm:
            lost = now - self.last_heartbeat[drone.id] > HEARTBEAT_TIMEOUT_S
            if lost and not self._link_lost[drone.id]:
                log.warning("%s: no heartbeat for %.0f s, link lost", drone.id, HEARTBEAT_TIMEOUT_S)
            self._link_lost[drone.id] = lost
            if lost and drone.hl_state in (TAKEOFF, FLYING):
                z = float(drone.body.pos[2])
                drone.land(0.0, max(1.5, z / FAILSAFE_DESCENT_SPEED))
                log.warning("%s: failsafe, landing from %.2f m", drone.id, z)

    # -------------------------------------------------------------- messages

    def _on_message(self, drone_id, raw):
        try:
            msg = json.loads(raw)
        except (TypeError, ValueError):
            log.warning("ignored non-JSON message: %r", raw[:80])
            return
        kind = msg.get("type")
        if kind == "heartbeat":
            self._on_heartbeat(drone_id)
        elif kind == "drone_cmd":
            self._on_drone_cmd(drone_id, msg)
        else:
            log.debug("ignored message type %r", kind)

    def _on_heartbeat(self, drone_id):
        """A heartbeat on a drone's own socket keeps only that drone alive."""
        if self._link_lost[drone_id]:
            log.info("%s: heartbeat ok", drone_id)
            self._link_lost[drone_id] = False
        self.last_heartbeat[drone_id] = asyncio.get_running_loop().time()

    def _on_drone_cmd(self, socket_id, msg):
        drone_id, cmd, args = msg.get("id"), msg.get("cmd"), msg.get("args") or {}
        if drone_id != socket_id:
            log.warning("%s: ignored drone_cmd for %r on this socket", socket_id, drone_id)
            return
        drone = self.swarm.drones[drone_id]
        try:
            self.execute(drone, cmd, args)
            log.info("%s: %s %s", drone_id, cmd, args)
        except CommandRejected as e:
            log.warning("%s: %s rejected: %s", drone_id, cmd, e)
        except (TypeError, ValueError, KeyError) as e:
            log.warning("%s: bad %s args %s (%s)", drone_id, cmd, args, e)

    def execute(self, drone, cmd, args):
        """Runs one drone_cmd on the flight core. Raises CommandRejected when it is not allowed."""
        state = HL_STATE[drone.hl_state]
        if cmd == "takeoff":
            height = float(args["height"])
            if self._link_lost[drone.id]:
                raise CommandRejected("no heartbeat")
            if not 0.0 < height <= MAX_HEIGHT:
                raise CommandRejected(f"geofence, height {height:.2f} m is outside 0..{MAX_HEIGHT:g} m")
            if not drone.takeoff(height, float(args.get("duration", 2.0))):
                raise CommandRejected(f"drone is {state}")
        elif cmd == "go_to":
            x, y, z = float(args["x"]), float(args["y"]), float(args["z"])
            reason = self.geofence.violation(x, y, z)
            if reason:
                raise CommandRejected(f"geofence, {reason}")
            yaw = math.radians(float(args["yaw"])) if args.get("yaw") is not None else None
            if not drone.go_to(x, y, z, yaw, float(args.get("duration", 2.0))):
                raise CommandRejected(f"drone is {state}")
        elif cmd == "land":
            if not drone.land(float(args.get("height", 0.0)), float(args.get("duration", 2.0))):
                raise CommandRejected(f"drone is {state}")
        elif cmd == "stop":
            drone.stop()
        elif cmd == "set_led":
            self.leds[drone.id].set(args["rgb"])
        elif cmd == "inject_fault":
            fault = args["fault"]
            if fault not in fl.FAULT_NAMES:
                raise CommandRejected(f"unknown fault {fault!r}")
            drone.inject_fault(fault)
        else:
            raise CommandRejected(f"unknown cmd {cmd!r}")

    # ------------------------------------------------------------- telemetry

    def telemetry(self, drone):
        b = drone.body
        pose = (float(b.pos[0]), float(b.pos[1]), float(b.pos[2]), math.degrees(drone.yaw))
        smoke = self.smoke_at(pose[0], pose[1]) if self.smoke else 0.0
        ranger = self._ranger_reading(drone, pose, smoke)
        flow_z = None if fl.FLOW in drone.faults else self.flow[drone.id].read(pose, floor_z=b.ground_z, smoke=smoke)
        x, y, z = (round(v, 3) for v in pose[:3])
        z = round(z + drone.flow_drift, 3)  # without a Flow deck the height estimate drifts
        vx, vy, vz = (round(float(v), 3) for v in b.vel)
        return {
            "type": "telemetry",
            "id": drone.id,
            "x": x, "y": y, "z": z,
            "vx": vx, "vy": vy, "vz": vz,
            "yaw": round(math.degrees(drone.yaw), 1),
            "battery": round(drone.battery, 3),
            "ranger": ranger,
            "flowZ": flow_z,
            "hlState": HL_STATE[drone.hl_state],
            "led": self.leds[drone.id].color,
            "faults": drone.fault_labels(),
        }

    def _ranger_reading(self, drone, pose, smoke):
        """Multi-ranger values with the broken directions applied: null, or frozen at the last good value."""
        reading = self.rangers[drone.id].read(pose, self.grid, smoke=smoke)
        for direction, mode in drone.ranger_failed.items():
            if mode == fl.RANGER_STUCK:
                reading[direction] = drone.ranger_stuck.setdefault(direction, reading[direction])
            else:
                reading[direction] = None
        return reading
