using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.DTOs;

/// <summary>Snapshot broadcast as "State" at 10 Hz to all clients.</summary>
public record SimulationStateDto(
    long Tick,
    DateTimeOffset Timestamp,
    ScenarioPhase Phase,
    bool MapApproved,
    IReadOnlyList<DroneDto> Drones,
    IReadOnlyList<FireCellDto> Fire,
    IReadOnlyList<PersonDto> Persons);

public record DroneDto(string Id, double X, double Y, double Z, double Battery, string State);

public record FireCellDto(int X, int Y, double Intensity, double Smoke);

public record PersonDto(string Id, double X, double Y, bool Detected, bool Evacuated);
