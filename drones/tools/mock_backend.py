"""Mock backend: a tiny /drones WebSocket server to test the drone bridge without .NET.

The bridge opens one socket per drone. Every socket that says hello gets its own heartbeats and a
scripted flight: takeoff -> go_to -> set_led -> back above the dock -> land on the dock.
The first drone also gets two go_to targets that the geofence must reject.

Run from the repo root, in two terminals:
    python -m drones.tools.mock_backend
    python -m drones --host localhost

Failsafe test: stop the heartbeats while the drones fly; they must land by themselves.
    python -m drones.tools.mock_backend --cut-after 7

cut_link test: stop the heartbeats of one drone only; only that drone lands, the rest finish the flight.
    python -m drones.tools.mock_backend --cut-drone cf2

Fault test (#39): switch on a hardware fault in flight; the bridge must report it in telemetry.faults,
and motor, flow and battery_empty must bring the drone down.
    python -m drones.tools.mock_backend --inject cf1:flow@6
    python -m drones.tools.mock_backend --inject cf1:motor@8 --inject cf2:ranger@4
"""

import argparse
import asyncio
import json
import math

import websockets

HEARTBEAT_HZ = 4
TELEMETRY_KEYS = {"type", "id", "x", "y", "z", "vx", "vy", "vz", "yaw", "battery",
                  "ranger", "flowZ", "hlState", "led", "faults"}
HL_STATES = {"IDLE", "TAKING_OFF", "FLYING", "LANDING", "LANDED"}
HEIGHT = 1.5
GOES_DOWN = {"motor", "flow", "battery_empty"}   # faults after which the drone must be on the ground
INJECT = {}   # drone id -> [(time in s, fault)], from --inject


def drone_cmd(drone_id, cmd, **args):
    return {"type": "drone_cmd", "id": drone_id, "cmd": cmd, "args": args}


def script(i, home, geofence_test):
    """(time in s, message) pairs for drone i. home: (x, y, z) of its dock."""
    x, y, _ = home
    steps = [
        (1.0, drone_cmd(i, "takeoff", height=HEIGHT, duration=2.5)),
        (5.0, drone_cmd(i, "go_to", x=x + 1.0, y=y, z=HEIGHT, yaw=90, duration=2.5)),
        (5.0, drone_cmd(i, "set_led", rgb="#ffffff")),
        (10.0, drone_cmd(i, "go_to", x=x, y=y, z=2.4, yaw=0, duration=3.0)),
        (14.0, drone_cmd(i, "land", height=0.0, duration=2.0)),
    ]
    if geofence_test:  # both must be rejected by the bridge (see its log)
        steps += [
            (8.0, drone_cmd(i, "go_to", x=-5.0, y=-5.0, z=HEIGHT, duration=2.0)),
            (8.0, drone_cmd(i, "go_to", x=x, y=y, z=3.0, duration=2.0)),
        ]
    steps += [(at, drone_cmd(i, "inject_fault", fault=fault)) for at, fault in INJECT.get(i, [])]
    return sorted(steps, key=lambda s: s[0])


class Session:
    """One drone socket."""

    def __init__(self, ws, cut_after, cut_drone, geofence_test, quiet):
        self.ws = ws
        self.cut_after = cut_after
        self.cut_drone = cut_drone
        self.geofence_test = geofence_test
        self.quiet = quiet     # only the first session prints status lines
        self.ids = []
        self.latest = {}       # id -> last telemetry
        self.home = {}         # id -> first position
        self.count = 0
        self.errors = 0
        self.landing_at = {}   # id -> time it reported LANDING after the cut
        self.t0 = None

    def now(self):
        return asyncio.get_running_loop().time() - self.t0

    async def run(self):
        hello = json.loads(await self.ws.recv())
        if hello.get("type") != "hello" or not hello.get("ids"):
            raise SystemExit(f"expected hello, got {hello}")
        self.ids = hello["ids"]
        if len(self.ids) != 1:
            print(f"  ! expected one drone per socket, got {self.ids}")
            self.errors += 1
        if self.cut_drone is not None and self.cut_drone not in self.ids:
            self.cut_after = None  # cut_link test: this socket keeps its heartbeat
        self.t0 = asyncio.get_running_loop().time()
        print(f"hello: {self.ids}")

        reader = asyncio.create_task(self.read())
        heartbeat = asyncio.create_task(self.heartbeat())
        printer = asyncio.create_task(self.print_status())
        try:
            while len(self.home) < len(self.ids):
                await asyncio.sleep(0.05)
            await self.play()
            return self.check()
        finally:
            for task in (reader, heartbeat, printer):
                task.cancel()

    async def read(self):
        async for raw in self.ws:
            msg = json.loads(raw)
            if msg.get("type") != "telemetry":
                continue
            self.count += 1
            if set(msg) != TELEMETRY_KEYS or msg["hlState"] not in HL_STATES:
                self.errors += 1
                if self.errors <= 3:
                    print(f"  ! telemetry does not match the contract: {msg}")
            self.latest[msg["id"]] = msg
            self.home.setdefault(msg["id"], (msg["x"], msg["y"], msg["z"]))
            if self.cut_after is not None and msg["hlState"] == "LANDING" and self.now() > self.cut_after:
                self.landing_at.setdefault(msg["id"], self.now())

    async def heartbeat(self):
        t = 0
        while self.cut_after is None or self.now() < self.cut_after:
            await self.ws.send(json.dumps({"type": "heartbeat", "t": t}))
            t += 1
            await asyncio.sleep(1.0 / HEARTBEAT_HZ)
        print(f"t={self.now():5.1f}s  heartbeats to {', '.join(self.ids)} stopped (link cut)")

    async def play(self):
        end = 18.0 if self.cut_after is None else self.cut_after + 5.0
        steps = [s for i in self.ids for s in script(i, self.home[i], self.geofence_test)]
        for at, msg in sorted(steps, key=lambda s: s[0]):
            if at >= end:
                break
            if self.cut_after is not None and at >= self.cut_after:
                break  # link is cut: the backend can't reach the drones anymore
            await asyncio.sleep(max(0.0, at - self.now()))
            await self.ws.send(json.dumps(msg))
        await asyncio.sleep(max(0.0, end - self.now()))

    async def print_status(self):
        while True:
            await asyncio.sleep(1.0)
            if self.quiet:
                continue
            line = "  ".join(f"{m['id']} {m['hlState']:<10} z={m['z']:4.2f}"
                             for s in SESSIONS for m in s.latest.values())
            print(f"t={self.now():5.1f}s  {line}")

    def check(self):
        ok = self.errors == 0
        for i in self.ids:
            m = self.latest[i]
            injected = {f for _, f in INJECT.get(i, [])}
            if injected:
                good = bool(m["faults"])
                if injected & GOES_DOWN:
                    good = good and m["hlState"] == "LANDED" and m["z"] < 0.15
                if "ranger" in injected:
                    good = good and m["ranger"]["front"] is None
                if "flow" in injected:
                    good = good and m["flowZ"] is None
                print(f"  [{'OK ' if good else 'BAD'}] {i}: {m['hlState']} at z={m['z']:.2f}, faults {m['faults']}")
            elif self.cut_after is None:
                hx, hy, hz = self.home[i]
                dist = math.dist((m["x"], m["y"], m["z"]), (hx, hy, hz))
                good = m["hlState"] == "LANDED" and dist < 0.1 and m["led"] == "#ffffff"
                print(f"  [{'OK ' if good else 'BAD'}] {i}: {m['hlState']}, {dist * 100:.1f} cm from its dock")
            else:
                reaction = self.landing_at.get(i, math.inf) - self.cut_after
                good = m["hlState"] == "LANDED" and m["z"] < 0.05 and reaction <= 3.0
                print(f"  [{'OK ' if good else 'BAD'}] {i}: {m['hlState']} at z={m['z']:.2f}, "
                      f"started landing {reaction:.1f} s after the cut")
            ok &= good
        return ok


SESSIONS = []


async def serve(port, cut_after, cut_drone, keep_running):
    done = asyncio.get_running_loop().create_future()
    results = {}  # session -> ok

    async def handler(ws, *_):
        session = Session(ws, cut_after, cut_drone, geofence_test=not SESSIONS, quiet=bool(SESSIONS))
        SESSIONS.append(session)
        try:
            results[session] = await session.run()
        except websockets.exceptions.ConnectionClosed:
            print(f"drone socket {session.ids} disconnected")
            return
        if len(results) == len(SESSIONS) and not keep_running and not done.done():
            total = sum(s.count for s in SESSIONS)
            errors = sum(s.errors for s in SESSIONS)
            print(f"\n{len(SESSIONS)} drone sockets, telemetry: {total} messages, {errors} not matching the contract")
            ok = all(results.values())
            print("RESULT:", "PASS" if ok else "FAIL")
            done.set_result(ok)
        await ws.wait_closed()  # keep the socket open, so the bridge doesn't reconnect as a new drone

    async with websockets.serve(handler, "0.0.0.0", port):
        print(f"mock backend on ws://localhost:{port}/drones, waiting for the drone layer...")
        return await done


def main():
    parser = argparse.ArgumentParser(description="Mock /drones backend for testing the drone bridge")
    parser.add_argument("--port", type=int, default=5000)
    parser.add_argument("--cut-after", type=float, help="stop heartbeats after this many seconds (failsafe test)")
    parser.add_argument("--cut-drone", help="cut_link test: only stop the heartbeats of this drone (default after 7 s)")
    parser.add_argument("--inject", action="append", default=[], metavar="DRONE:FAULT[@SECONDS]",
                        help="fault test: send inject_fault to a drone (default after 6 s), e.g. cf1:flow@6")
    parser.add_argument("--keep-running", action="store_true", help="don't exit after the scripted flight")
    args = parser.parse_args()
    for spec in args.inject:
        drone, _, rest = spec.partition(":")
        fault, _, at = rest.partition("@")
        if not drone or not fault:
            parser.error(f"--inject expects DRONE:FAULT[@SECONDS], got {spec!r}")
        INJECT.setdefault(drone, []).append((float(at) if at else 6.0, fault))
    try:
        cut_after = args.cut_after if args.cut_after is not None or not args.cut_drone else 7.0
        ok = asyncio.run(serve(args.port, cut_after, args.cut_drone, args.keep_running))
    except KeyboardInterrupt:
        return 0
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
