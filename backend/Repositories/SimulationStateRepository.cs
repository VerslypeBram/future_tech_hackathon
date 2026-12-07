using Ignis.Backend.DTOs;
using Ignis.Backend.Interfaces;
using Ignis.Backend.Models.Entities;
using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.Repositories;

public class SimulationStateRepository : ISimulationStateRepository
{
    private readonly object _lock = new();
    private readonly List<Drone> _drones = new();
    private readonly List<FireCell> _fire = new();
    private readonly List<Person> _persons = new();
    private ScenarioPhase _phase = ScenarioPhase.Idle;
    private bool _mapApproved;

    public ScenarioPhase Phase { get { lock (_lock) return _phase; } }
    public bool MapApproved { get { lock (_lock) return _mapApproved; } }

    public void SetPhase(ScenarioPhase phase) { lock (_lock) _phase = phase; }
    public void SetMapApproved(bool approved) { lock (_lock) _mapApproved = approved; }

    public void UpsertDrone(DroneTelemetryDto t)
    {
        lock (_lock)
        {
            var drone = _drones.FirstOrDefault(d => d.Id == t.DroneId);
            if (drone is null)
            {
                drone = new Drone { Id = t.DroneId };
                _drones.Add(drone);
            }
            drone.X = t.X;
            drone.Y = t.Y;
            drone.Z = t.Z;
            drone.Battery = t.Battery;
            drone.State = t.State;
        }
    }

    public void Mutate(Action<List<Drone>, List<FireCell>, List<Person>> mutate)
    {
        lock (_lock) mutate(_drones, _fire, _persons);
    }

    public void Reset()
    {
        lock (_lock)
        {
            _phase = ScenarioPhase.Idle;
            _mapApproved = false;
            _fire.Clear();
            _persons.Clear();
        }
    }

    public SimulationStateDto Snapshot(long tick)
    {
        lock (_lock)
        {
            return new SimulationStateDto(
                tick,
                DateTimeOffset.UtcNow,
                _phase,
                _mapApproved,
                _drones.Select(d => new DroneDto(d.Id, d.X, d.Y, d.Z, d.Battery, d.State)).ToList(),
                _fire.Select(f => new FireCellDto(f.X, f.Y, f.Intensity, f.Smoke)).ToList(),
                _persons.Select(p => new PersonDto(p.Id, p.X, p.Y, p.Detected, p.Evacuated)).ToList());
        }
    }
}
