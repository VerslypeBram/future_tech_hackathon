using Ignis.Backend.DTOs;
using Ignis.Backend.Models.Entities;
using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.Interfaces;

/// <summary>Live, thread-safe simulation state (drones, fire, persons, phase).</summary>
public interface ISimulationStateRepository
{
    ScenarioPhase Phase { get; }
    bool MapApproved { get; }

    void SetPhase(ScenarioPhase phase);
    void SetMapApproved(bool approved);
    void UpsertDrone(DroneTelemetryDto telemetry);

    /// <summary>Run a mutation under the state lock (used by sim services each tick).</summary>
    void Mutate(Action<List<Drone>, List<FireCell>, List<Person>> mutate);

    void Reset();
    SimulationStateDto Snapshot(long tick);
}
