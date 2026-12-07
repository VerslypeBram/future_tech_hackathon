using System.Text.Json;

namespace Ignis.Backend.DTOs;

/// <summary>
/// Client -> server "Command" (tablet app, viewer, drone layer).
/// Type examples: see <see cref="CommandTypes"/>.
/// </summary>
public record CommandDto(string Type, string? DroneId = null, JsonElement? Payload = null);

public static class CommandTypes
{
    public const string StartMapping = "StartMapping";
    public const string ApproveMap = "ApproveMap";
    public const string StartFireAlarm = "StartFireAlarm";
    public const string StartEscort = "StartEscort";
    public const string LandAll = "LandAll";
    public const string Reset = "Reset";
}
