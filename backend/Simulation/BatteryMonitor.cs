using Ignis.Backend.DTOs;
using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.Simulation;

/// <summary>
/// Battery rule: a drone below the threshold (20 %) goes back to its dock (RETURNING) and another drone takes over
/// its task: an escort is handed to the nearest free drone, the remaining search zones go to the least busy drone.
/// If nobody can take over yet, the drone keeps working and the check is repeated every tick.
/// </summary>
public class BatteryMonitor
{
    private readonly EscortMission _escort;
    private readonly AlarmMission? _alarm;
    private readonly double _threshold;
    private readonly HashSet<string> _handled = new();
    private readonly HashSet<string> _lostHandled = new();

    public BatteryMonitor(EscortMission escort, AlarmMission? alarm = null, double threshold = 0.20)
    {
        _escort = escort;
        _alarm = alarm;
        _threshold = threshold;
    }

    /// <summary>Drones that were recalled and have not been recharged since.</summary>
    public IReadOnlyCollection<string> Recalled => _handled;

    /// <summary>Drones that were LOST and whose task has been handed over.</summary>
    public IReadOnlyCollection<string> LostHandled => _lostHandled;

    public async Task<IReadOnlyList<AlertDto>> TickAsync(IReadOnlyList<DronePose> poses, CancellationToken ct = default)
    {
        var alerts = new List<AlertDto>();
        await HandleLostAsync(poses, alerts, ct);
        _handled.RemoveWhere(id => poses.Any(p => p.Id == id && p.Battery >= _threshold)); // recharged

        foreach (var pose in poses.Where(p => p.Airborne && !p.Lost && p.Battery < _threshold && !_handled.Contains(p.Id)).OrderBy(p => p.Id, StringComparer.Ordinal))
        {
            var low = poses.Where(p => p.Battery < _threshold || p.Lost).Select(p => p.Id).ToHashSet();

            // 1) hand over the search zones (if it is searching), 2) hand over an escort / send it home
            if (_alarm is not null && !_escort.IsEscorting(pose.Id) && !_alarm.Reassign(pose.Id, poses, low)) continue;
            if (!await _escort.RecallAsync(pose.Id, poses, ct)) continue;

            _handled.Add(pose.Id);
            alerts.Add(new AlertDto(AlertLevel.Warning, $"{pose.Id}: accu {pose.Battery:P0}, keert terug naar de dock", pose.Id));
        }
        return alerts;
    }

    /// <summary>A LOST drone: its search zones / escort go to the nearest free drone (nothing is sent to the lost drone).</summary>
    private async Task HandleLostAsync(IReadOnlyList<DronePose> poses, List<AlertDto> alerts, CancellationToken ct)
    {
        _lostHandled.RemoveWhere(id => !poses.Any(p => p.Id == id && p.Lost)); // link is back

        foreach (var pose in poses.Where(p => p.Lost && !_lostHandled.Contains(p.Id)).OrderBy(p => p.Id, StringComparer.Ordinal))
        {
            var unavailable = poses.Where(p => p.Battery < _threshold || p.Lost).Select(p => p.Id).ToHashSet();

            string? taker;
            if (_escort.IsEscorting(pose.Id)) taker = await _escort.HandOverAsync(pose.Id, poses, ct);
            else taker = _alarm?.ReassignTo(pose.Id, poses, unavailable) ?? (_alarm is null ? "" : null);
            if (taker is null) continue; // nobody free yet: try again next tick

            _lostHandled.Add(pose.Id);
            alerts.Add(new AlertDto(AlertLevel.Warning,
                taker.Length > 0 ? $"Drone {pose.Id} verloren, {taker} neemt over" : $"Drone {pose.Id} verloren",
                pose.Id));
        }
    }
}
