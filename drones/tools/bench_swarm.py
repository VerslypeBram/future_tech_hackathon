"""Real-time factor of the drone sim for N drones: python drones/tools/bench_swarm.py 5 20 50 100

Real-time factor 1.0 = the sim runs as fast as real time. Must stay above 1.0 at 50+ drones.
"""
import sys
import time

from drones.sim.swarm import Swarm

DT = 0.01  # 100 Hz physics tick, same as the bridge


def bench(n, sim_seconds=2.0, core="python"):
    docks = [((i % 10) * 1.0, (i // 10) * 1.0, 0.0) for i in range(n)]
    swarm = Swarm(docks, core=core)
    for drone in swarm:
        drone.takeoff(0.5, 1.0)
    steps = int(sim_seconds / DT)
    start = time.perf_counter()
    for _ in range(steps):
        swarm.step(DT)
    wall = time.perf_counter() - start
    return sim_seconds / wall


if __name__ == "__main__":
    for n in [int(a) for a in sys.argv[1:]] or [5, 20, 50]:
        print(f"{n:4d} drones: real-time factor {bench(n):6.2f}")
