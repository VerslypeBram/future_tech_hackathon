using Ignis.Backend.DTOs;
using Ignis.Backend.Interfaces;
using Ignis.Backend.Models.Entities;
using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.Repositories;

public class SimulationStateRepository : ISimulationStateRepository
{
    private readonly object _lock = new();
    private WorldState _world = new();

    public Phase Phase { get { lock (_lock) return _world.Phase; } }

    public void SetPhase(Phase phase) { lock (_lock) _world.Phase = phase; }

    public void ApplyTelemetry(TelemetryDto t)
    {
        lock (_lock)
        {
            var drone = _world.Drones.FirstOrDefault(d => d.Id == t.Id);
            if (drone is null)
            {
                drone = new Drone { Id = t.Id };
                _world.Drones.Add(drone);
            }
            drone.X = t.X;
            drone.Y = t.Y;
            drone.Z = t.Z;
            drone.Yaw = t.Yaw;
            drone.Battery = t.Battery;
            drone.Led = t.Led;
            drone.Ranger = t.Ranger;
            drone.LinkOk = true;
        }
    }

    public void Mutate(Action<WorldState> mutate)
    {
        lock (_lock) mutate(_world);
    }

    public void Reset()
    {
        lock (_lock)
        {
            var drones = _world.Drones;
            _world = new WorldState();
            _world.Drones.AddRange(drones); // keep connected drones, reset the scenario
        }
    }

    public StateDto Snapshot(long tick)
    {
        lock (_lock)
        {
            var w = _world;
            return new StateDto(
                tick,
                w.Phase,
                w.Coverage,
                w.KnownCells.ToArray(),
                w.Drones.Select(d => new DroneStateDto(
                    d.Id, d.Mode, d.X, d.Y, d.Z, d.Yaw, d.Battery, d.Led, d.LinkOk,
                    new SensorsDto(d.TempC, d.CoPpm), d.Floor)).ToList(),
                w.Hazards.Select(h => new HazardDto(
                    new[] { h.CellX, h.CellY }, h.Type, h.Intensity, h.Discovered)).ToList(),
                w.Persons.Select(p => new PersonDto(
                    p.Id, p.X, p.Y, p.Status, p.Discovered, p.Priority)).ToList(),
                w.Routes.Select(r => new RouteDto(
                    r.Id, r.Kind, r.DroneId, r.Points.Select(pt => pt.ToArray()).ToList())).ToList(),
                w.KnownByFloor.Count == 0 ? null : w.KnownByFloor.ToDictionary(kv => kv.Key.ToString(), kv => kv.Value),
                w.Paused);
        }
    }
}
