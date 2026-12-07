using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.DTOs;

/// <summary>
/// Hub "Command" (client -> server).
/// cell only for ignite ([cx, cy]), droneId only for cut_link.
/// </summary>
public record CommandDto(CommandType Type, int[]? Cell = null, string? DroneId = null);
