using Ignis.Backend.DTOs;
using Ignis.Backend.Models.Entities;
using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.Interfaces;

/// <summary>Live, thread-safe world state (the single source of truth).</summary>
public interface ISimulationStateRepository
{
    Phase Phase { get; }

    void SetPhase(Phase phase);
    void ApplyTelemetry(TelemetryDto telemetry);

    /// <summary>Run a mutation under the state lock (used by sim services each tick).</summary>
    void Mutate(Action<WorldState> mutate);

    void Reset();
    StateDto Snapshot(long tick);
}

/// <summary>Mutable world state, only touched inside Mutate().</summary>
public class WorldState
{
    public Phase Phase { get; set; } = Phase.PreMapping;
    public double Coverage { get; set; }
    public HashSet<int> KnownCells { get; } = new();
    public List<Drone> Drones { get; } = new();
    public List<Hazard> Hazards { get; } = new();
    public List<Person> Persons { get; } = new();
    public List<RoutePath> Routes { get; } = new();
    public Dictionary<int, int[]> KnownByFloor { get; } = new();
    public bool Paused { get; set; }
}
