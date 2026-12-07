using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.DTOs;

/// <summary>Hub "Alert".</summary>
public record AlertDto(AlertLevel Level, string Text, string? TargetId = null);
