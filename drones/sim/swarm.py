"""Swarm: N simulated Crazyflies in one process, stepped together."""

from .flight_core import make_flight_core
from .params import DEFAULT_PARAMS


class Swarm:
    def __init__(self, docks, core="auto", params=DEFAULT_PARAMS, id_prefix="cf"):
        """docks: list of (x, y, z) dock positions; one drone starts on each dock."""
        self.drones = {}
        for i, dock in enumerate(docks, start=1):
            drone_id = f"{id_prefix}{i}"
            self.drones[drone_id] = make_flight_core(drone_id, dock, core=core, params=params, dock=dock)
        self.t = 0.0

    def __getitem__(self, drone_id):
        return self.drones[drone_id]

    def __iter__(self):
        return iter(self.drones.values())

    def __len__(self):
        return len(self.drones)

    def step(self, dt):
        for drone in self.drones.values():
            drone.step(dt)
        self.t += dt

    def states(self):
        return [drone.state() for drone in self.drones.values()]

    def stop_all(self):
        for drone in self.drones.values():
            drone.stop()

    def land_all(self, duration=2.0):
        for drone in self.drones.values():
            drone.land(0.0, duration)
