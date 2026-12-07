"""Mock backend: a tiny /drones WebSocket server to test the drone bridge without .NET.

It sends heartbeats and a scripted flight to every drone that says hello:
takeoff -> go_to -> set_led -> back above the dock -> land on the dock.
It also tries two go_to targets that the geofence must reject.

Run from the repo root, in two terminals:
    python -m drones.tools.mock_backend
    python -m drones --host localhost

Failsafe test: stop the heartbeats while the drones fly; they must land by themselves.
    python -m drones.tools.mock_backend --cut-after 7
"""

import argparse
import asyncio
import json
import math

import websockets

HEARTBEAT_HZ = 4
TELEMETRY_KEYS = {"type", "id", "x", "y", "z", "vx", "vy", "vz", "yaw", "battery",
                  "ranger", "flowZ", "hlState", "led"}
HL_STATES = {"IDLE", "TAKING_OFF", "FLYING", "LANDING", "LANDED"}
HEIGHT = 1.5


def drone_cmd(drone_id, cmd, **args):
    return {"type": "drone_cmd", "id": drone_id, "cmd": cmd, "args": args}


def script(ids, home):
    """(time in s, message) pairs. home: drone id -> (x, y, z) of its dock."""
    steps = []
    for i in ids:
        x, y, _ = home[i]
        steps += [
            (1.0, drone_cmd(i, "takeoff", height=HEIGHT, duration=2.5)),
            (5.0, drone_cmd(i, "go_to", x=x + 1.0, y=y, z=HEIGHT, yaw=90, duration=2.5)),
            (5.0, drone_cmd(i, "set_led", rgb="#ffffff")),
            (10.0, drone_cmd(i, "go_to", x=x, y=y, z=2.4, yaw=0, duration=3.0)),
            (14.0, drone_cmd(i, "land", height=0.0, duration=2.0)),
        ]
    # geofence: both must be rejected by the bridge (see its log)
    steps += [
        (8.0, drone_cmd(ids[0], "go_to", x=-5.0, y=-5.0, z=HEIGHT, duration=2.0)),
        (8.0, drone_cmd(ids[0], "go_to", x=home[ids[0]][0], y=home[ids[0]][1], z=3.0, duration=2.0)),
    ]
    return sorted(steps, key=lambda s: s[0])


class Session:
    def __init__(self, ws, cut_after):
        self.ws = ws
        self.cut_after = cut_after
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
        print(f"t={self.now():5.1f}s  heartbeats stopped (link cut)")

    async def play(self):
        end = 18.0 if self.cut_after is None else self.cut_after + 5.0
        for at, msg in script(self.ids, self.home):
            if at >= end:
                break
            if self.cut_after is not None and at >= self.cut_after:
                break  # link is cut: the backend can't reach the drones anymore
            await asyncio.sleep(max(0.0, at - self.now()))
            await self.ws.send(json.dumps(msg))
        await asyncio.sleep(max(0.0, end - self.now()))

    async def print_status(self):
        last = 0
        while True:
            await asyncio.sleep(1.0)
            rate = self.count - last
            last = self.count
            line = "  ".join(f"{m['id']} {m['hlState']:<10} z={m['z']:4.2f} {m['led']}"
                             for m in self.latest.values())
            print(f"t={self.now():5.1f}s  {rate:3d} msg/s  {line}")

    def check(self):
        ok = self.errors == 0
        print(f"\ntelemetry: {self.count} messages, {self.errors} not matching the contract")
        for i in self.ids:
            m = self.latest[i]
            if self.cut_after is None:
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
        print("RESULT:", "PASS" if ok else "FAIL")
        return ok


async def serve(port, cut_after, keep_running):
    done = asyncio.get_running_loop().create_future()

    async def handler(ws, *_):
        print("drone layer connected")
        try:
            ok = await Session(ws, cut_after).run()
        except websockets.exceptions.ConnectionClosed:
            print("drone layer disconnected")
            return
        if not keep_running and not done.done():
            done.set_result(ok)

    async with websockets.serve(handler, "0.0.0.0", port):
        print(f"mock backend on ws://localhost:{port}/drones, waiting for the drone layer...")
        return await done


def main():
    parser = argparse.ArgumentParser(description="Mock /drones backend for testing the drone bridge")
    parser.add_argument("--port", type=int, default=5000)
    parser.add_argument("--cut-after", type=float, help="stop heartbeats after this many seconds (failsafe test)")
    parser.add_argument("--keep-running", action="store_true", help="don't exit after the scripted flight")
    args = parser.parse_args()
    try:
        ok = asyncio.run(serve(args.port, args.cut_after, args.keep_running))
    except KeyboardInterrupt:
        return 0
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
