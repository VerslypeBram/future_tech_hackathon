using Ignis.Backend.DTOs;

namespace Ignis.Backend.Interfaces;

/// <summary>Link info per drone: latest telemetry, link state and last-seen time.</summary>
public record DroneLinkInfo(
    string Id,
    TelemetryDto? Telemetry,
    bool LinkOk,
    bool Lost,
    bool HeartbeatCut,
    DateTimeOffset? LastSeen);

public interface IDroneRegistry
{
    /// <summary>Time without telemetry (or after cut_link) after which a drone is LOST.</summary>
    static readonly TimeSpan LostAfter = TimeSpan.FromSeconds(2);

    /// <summary>Make a drone known (e.g. on "hello"); it shows up DOCKED in the state.</summary>
    void Register(string id);

    void ApplyTelemetry(TelemetryDto telemetry);

    /// <summary>Stop heartbeats to this drone; it is marked LOST after 2 s.</summary>
    void CutLink(string id);

    /// <summary>Resume heartbeats for all drones (used by reset).</summary>
    void RestoreAllLinks();

    bool IsHeartbeatCut(string id);
    DroneLinkInfo? Get(string id);
    IReadOnlyList<DroneLinkInfo> GetAll();

    /// <summary>Update linkOk / LOST in the world state. Called periodically by DroneLinkWorker.</summary>
    void Sweep();
}

/// <summary>Something that receives heartbeats (WebSocket drones, mock drones).</summary>
public interface IHeartbeatTarget
{
    Task SendHeartbeatAsync(long t, Func<string, bool> isCut, CancellationToken ct);
}
