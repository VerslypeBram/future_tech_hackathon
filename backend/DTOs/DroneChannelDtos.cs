using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.DTOs;

// Plain WebSocket /drones (JSON text frames). Every message has a "type" field.

/// <summary>backend -> drone. type = "drone_cmd".</summary>
public record DroneCmdDto(string Id, DroneCmdType Cmd, DroneCmdArgsDto Args)
{
    public string Type { get; init; } = "drone_cmd";
}

public record DroneCmdArgsDto(
    double? Height = null,
    double? X = null,
    double? Y = null,
    double? Z = null,
    double? Yaw = null,
    double? Duration = null,
    string? Rgb = null);

/// <summary>backend -> drone, at >= 2 Hz. type = "heartbeat".</summary>
public record HeartbeatDto(long T)
{
    public string Type { get; init; } = "heartbeat";
}

/// <summary>drone -> backend, once. type = "hello".</summary>
public record HelloDto(IReadOnlyList<string> Ids)
{
    public string Type { get; init; } = "hello";
}

/// <summary>drone -> backend, at 20 Hz. type = "telemetry".</summary>
public record TelemetryDto(
    string Id,
    double X,
    double Y,
    double Z,
    double Vx,
    double Vy,
    double Vz,
    double Yaw,
    double Battery,
    RangerDto Ranger,
    double FlowZ,
    HlState HlState,
    string Led)
{
    public string Type { get; init; } = "telemetry";
}

public record RangerDto(double Front, double Back, double Left, double Right, double Up);
