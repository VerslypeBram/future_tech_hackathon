using FireDrone.Backend.Models.Entities;
using FireDrone.Backend.Models.Enums;

namespace FireDrone.Backend.DTOs;

/// <summary>Snapshot pushed to viewer + tablet app on every tick.</summary>
public record SimulationStateDto(
    ScenarioPhase Phase,
    IReadOnlyList<Drone> Drones,
    IReadOnlyList<FireCell> Fire,
    IReadOnlyList<Person> Persons);
