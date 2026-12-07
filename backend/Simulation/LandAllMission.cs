using Ignis.Backend.Interfaces;
using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.Simulation;

/// <summary>
/// "Land all": every drone lands straight down at its current position (no go_to first),
/// so a drone never flies anywhere while landing. Drones that already stand on the floor are skipped.
/// </summary>
public class LandAllMission
{
    private readonly IDroneControl _control;
    private readonly double _landDuration;
    private readonly HashSet<string> _landing = new();

    public LandAllMission(IDroneControl control, double landDurationSeconds = 2.0)
    {
        _control = control;
        _landDuration = landDurationSeconds;
    }

    public bool Active { get; private set; }

    /// <summary>All drones that were commanded to land.</summary>
    public IReadOnlyCollection<string> Landing => _landing;

    public DroneMode? ModeOf(string droneId) => _landing.Contains(droneId) ? DroneMode.Landing : null;

    /// <summary>Sends `land` to every airborne drone, once. Calling it again only picks up newly airborne drones.</summary>
    public async Task TriggerAsync(IReadOnlyList<DronePose> poses, CancellationToken ct = default)
    {
        Active = true;
        foreach (var p in poses.OrderBy(p => p.Id, StringComparer.Ordinal))
        {
            if (!p.Airborne || _landing.Contains(p.Id)) continue;
            _landing.Add(p.Id);
            await _control.LandAsync(p.Id, _landDuration, ct);
        }
    }

    /// <summary>True when every commanded drone is down again.</summary>
    public bool Done(IReadOnlyList<DronePose> poses)
        => Active && poses.Where(p => _landing.Contains(p.Id)).All(p => !p.Airborne);

    public void Reset() { Active = false; _landing.Clear(); }
}
