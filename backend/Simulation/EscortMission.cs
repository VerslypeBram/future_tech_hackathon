using Ignis.Backend.DTOs;
using Ignis.Backend.Interfaces;
using Ignis.Backend.Models.Entities;
using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.Simulation;

public record EscortMissionOptions
{
    public double FlightHeight { get; init; } = 1.0;
    public double DroneSpeed { get; init; } = 1.5;
    /// <summary>How far the drone flies ahead of the person.</summary>
    public double LeadMeters { get; init; } = 1.5;
    /// <summary>Walking speed of the simulated person.</summary>
    public double PersonSpeed { get; init; } = 1.0;
    public double ReachMeters { get; init; } = 0.3;
    /// <summary>LED while leading a person ("follow me"). The ring itself points down on the real drone.</summary>
    public string GuideLed { get; init; } = "#ffffff";
    public string OffLed { get; init; } = "#000000";
    /// <summary>Drones below this battery level (0..1) are not given a job.</summary>
    public double LowBattery { get; init; } = 0.20;
}

/// <summary>
/// Escort autonomy. When a person is discovered (and trapped), the nearest free, airborne drone takes the job:
/// it flies to the person, then leads along the civilian route to the best exit, flying ahead of the person. The
/// simulated person follows the path and only moves while the drone waits at its lead point. At the exit the person is
/// SAFE and the drone flies back to where it came from (its dock). The route is re-planned when hazards change.
/// Talks only to <see cref="IDroneControl"/>; pure logic, driven by <see cref="TickAsync"/>.
/// </summary>
public class EscortMission
{
    private enum Phase { Approach, Lead, Return }

    private sealed class Escort
    {
        public required Person Person;
        public required string DroneId;
        public Phase Phase = Phase.Approach;
        public Queue<(double X, double Y)> Waypoints = new();
        public (double X, double Y)? Target;
        public bool RouteBuilt;
        public List<(double X, double Y)> Path = new();
        public double Length;
        public double S; // distance the person has covered along Path
        public (double X, double Y)? LastCommand;
        public bool Blocked;
    }

    private readonly World _world;
    private readonly IDroneControl _control;
    private readonly EscortMissionOptions _opt;
    private readonly Func<string, bool> _isAvailable;
    private readonly Dictionary<string, Escort> _byDrone = new();
    private readonly Dictionary<string, (double X, double Y, double Z)> _home = new();
    private long _seenHazardVersion = -1;

    /// <param name="isAvailable">Extra filter for drones that may be taken from their current task (default: any).</param>
    public EscortMission(World world, IDroneControl control, EscortMissionOptions? options = null, Func<string, bool>? isAvailable = null)
    {
        _world = world;
        _control = control;
        _opt = options ?? new EscortMissionOptions();
        _isAvailable = isAvailable ?? (_ => true);
    }

    public bool IsEscorting(string droneId) => _byDrone.ContainsKey(droneId);
    public int ActiveEscorts => _byDrone.Values.Count(e => e.Phase != Phase.Return);

    /// <summary>The drone is flying back to its dock.</summary>
    public bool IsReturning(string droneId) => _byDrone.TryGetValue(droneId, out var e) && e.Phase == Phase.Return;

    /// <summary>Mode the drone should show while it is on an escort job (null when it has none).</summary>
    public DroneMode? ModeOf(string droneId)
        => !_byDrone.TryGetValue(droneId, out var e)
            ? null
            : e.Phase == Phase.Return ? DroneMode.Returning : DroneMode.EscortingPerson;

    /// <summary>Where the drone returns to after a job (default: the first position seen = the dock).</summary>
    public void SetHome(string droneId, double x, double y, double z) => _home[droneId] = (x, y, z);

    /// <summary>The route still ahead of the person while the drone leads (for state.routes); empty otherwise.</summary>
    public IReadOnlyList<(double X, double Y)> RouteOf(string droneId)
    {
        if (!_byDrone.TryGetValue(droneId, out var e) || e.Phase != Phase.Lead || e.Path.Count == 0) return Array.Empty<(double, double)>();
        var points = new List<(double X, double Y)> { PointAt(e, e.S) };
        var acc = 0.0;
        for (var i = 1; i < e.Path.Count; i++)
        {
            acc += Distance(e.Path[i - 1], e.Path[i]);
            if (acc > e.S + 1e-9) points.Add(e.Path[i]);
        }
        return points;
    }

    /// <summary>The person a drone is escorting.</summary>
    public string? PersonOf(string droneId)
        => _byDrone.TryGetValue(droneId, out var e) && e.Phase != Phase.Return ? e.Person.Id : null;

    public async Task<IReadOnlyList<AlertDto>> TickAsync(double dtSeconds, IReadOnlyList<DronePose> poses, CancellationToken ct = default)
    {
        var alerts = new List<AlertDto>();
        var byId = poses.ToDictionary(p => p.Id);
        foreach (var p in poses) _home.TryAdd(p.Id, (p.X, p.Y, p.Z)); // the first position we see = the dock

        var hazardsChanged = _world.HazardVersion != _seenHazardVersion;
        _seenHazardVersion = _world.HazardVersion;

        await AssignAsync(poses, alerts, ct);

        foreach (var escort in _byDrone.Values.ToList())
        {
            if (!byId.TryGetValue(escort.DroneId, out var pose)) continue;
            switch (escort.Phase)
            {
                case Phase.Approach: await ApproachAsync(escort, pose, ct); break;
                case Phase.Lead: await LeadAsync(escort, pose, dtSeconds, hazardsChanged, alerts, ct); break;
                case Phase.Return: await ReturnAsync(escort, pose, ct); break;
            }
        }

        return alerts;
    }

    // --- battery -------------------------------------------------------------

    /// <summary>
    /// The drone must go home (low battery). If it is busy with a person, the nearest free drone with enough battery
    /// takes over that person (flies to them and leads on); the person is not abandoned. When nobody is free the
    /// drone keeps going and this returns false (try again later). Idle drones simply fly home.
    /// </summary>
    public async Task<bool> RecallAsync(string droneId, IReadOnlyList<DronePose> poses, CancellationToken ct = default)
    {
        var pose = poses.FirstOrDefault(p => p.Id == droneId);
        if (pose is null) return false;

        if (_byDrone.TryGetValue(droneId, out var job))
        {
            if (job.Phase == Phase.Return) return true; // already on its way home
            if (await TakeOverAsync(job, droneId, poses, ct) is null) return false;
            await _control.SetLedAsync(droneId, _opt.OffLed, ct);
        }

        _byDrone[droneId] = new Escort { Person = new Person(), DroneId = droneId, Phase = Phase.Return };
        return true;
    }

    /// <summary>
    /// The drone is LOST (link gone, it lands by itself): its escort goes to the nearest free drone. Nothing is sent to
    /// the lost drone. Returns the id of the drone that takes over, null when nobody is free (try again later),
    /// or "" when the drone had no escort job.
    /// </summary>
    public async Task<string?> HandOverAsync(string droneId, IReadOnlyList<DronePose> poses, CancellationToken ct = default)
    {
        if (!_byDrone.TryGetValue(droneId, out var job)) return "";
        if (job.Phase == Phase.Return) { _byDrone.Remove(droneId); return ""; } // nothing to hand over

        return await TakeOverAsync(job, droneId, poses, ct);
    }

    private async Task<string?> TakeOverAsync(Escort job, string droneId, IReadOnlyList<DronePose> poses, CancellationToken ct)
    {
        var replacement = poses
            .Where(d => d.Airborne && !d.Lost && d.Id != droneId && d.Battery >= _opt.LowBattery && !_byDrone.ContainsKey(d.Id) && _isAvailable(d.Id))
            .OrderBy(d => Distance((d.X, d.Y), (job.Person.X, job.Person.Y)))
            .ThenBy(d => d.Id, StringComparer.Ordinal)
            .FirstOrDefault();
        if (replacement is null) return null;

        // the new drone starts again with the approach; the person stays where they are
        _byDrone.Remove(droneId);
        _byDrone[replacement.Id] = new Escort { Person = job.Person, DroneId = replacement.Id };
        await Task.CompletedTask;
        return replacement.Id;
    }

    // --- assignment ----------------------------------------------------------

    private async Task AssignAsync(IReadOnlyList<DronePose> poses, List<AlertDto> alerts, CancellationToken ct)
    {
        var waiting = _world.Persons
            .Where(p => p.Discovered && p.Status == PersonStatus.Trapped && _byDrone.Values.All(e => e.Person != p || e.Phase == Phase.Return))
            .OrderBy(p => p.Priority == 0 ? int.MaxValue : p.Priority).ThenBy(p => p.Id, StringComparer.Ordinal)
            .ToList();

        foreach (var person in waiting)
        {
            var drone = poses
                .Where(d => d.Airborne && !d.Lost && d.Battery >= _opt.LowBattery && !_byDrone.ContainsKey(d.Id) && _isAvailable(d.Id))
                .OrderBy(d => Math.Sqrt((d.X - person.X) * (d.X - person.X) + (d.Y - person.Y) * (d.Y - person.Y)))
                .ThenBy(d => d.Id, StringComparer.Ordinal)
                .FirstOrDefault();
            if (drone is null) break; // no free drone: the others wait

            _byDrone[drone.Id] = new Escort { Person = person, DroneId = drone.Id };
            alerts.Add(new AlertDto(AlertLevel.Info, $"{drone.Id} begeleidt persoon {person.Id}", person.Id));
            await Task.CompletedTask;
        }
    }

    // --- phases --------------------------------------------------------------

    private async Task ApproachAsync(Escort e, DronePose pose, CancellationToken ct)
    {
        var person = (e.Person.X, e.Person.Y);

        if (!e.RouteBuilt)
        {
            e.RouteBuilt = true;
            foreach (var wp in Navigation.RouteTo(_world, (pose.X, pose.Y), person, CostProfiles.For(_world, RouteProfile.Civilian)))
                e.Waypoints.Enqueue(wp);
        }

        var close = Distance((pose.X, pose.Y), person) < 1.0;
        var reached = e.Target is { } t && Distance((pose.X, pose.Y), t) <= _opt.ReachMeters;

        if (close || (e.Target is null || reached) && e.Waypoints.Count == 0)
        {
            e.Phase = Phase.Lead;
            e.Person.Status = PersonStatus.Escorted;
            e.Target = null;
            e.RouteBuilt = false;
            await _control.SetLedAsync(e.DroneId, _opt.GuideLed, ct);
            return;
        }

        if (e.Target is null || reached)
        {
            var next = e.Waypoints.Dequeue();
            e.Target = next;
            await GoToAsync(e.DroneId, pose, next, _opt.FlightHeight, ct);
        }
    }

    private async Task LeadAsync(Escort e, DronePose pose, double dt, bool hazardsChanged, List<AlertDto> alerts, CancellationToken ct)
    {
        if (e.Path.Count == 0 || hazardsChanged || e.Blocked)
        {
            if (!PlanPath(e)) { e.Blocked = true; return; } // sealed in: the drone waits and retries when hazards change
            e.Blocked = false;
            e.LastCommand = null;
        }

        // the drone flies LeadMeters ahead of the person
        var leadPoint = PointAt(e, Math.Min(e.S + _opt.LeadMeters, e.Length));
        if (e.LastCommand is not { } last || Distance(last, leadPoint) > 0.15)
        {
            e.LastCommand = leadPoint;
            await GoToAsync(e.DroneId, pose, leadPoint, _opt.FlightHeight, ct);
        }

        // the person only walks while the drone waits at its lead point
        if (Distance((pose.X, pose.Y), leadPoint) <= _opt.ReachMeters)
        {
            e.S = Math.Min(e.Length, e.S + _opt.PersonSpeed * dt);
            var (px, py) = PointAt(e, e.S);
            e.Person.X = px;
            e.Person.Y = py;
        }

        if (e.S >= e.Length - 1e-6)
        {
            e.Person.Status = PersonStatus.Safe;
            e.Phase = Phase.Return;
            e.RouteBuilt = false;
            e.Target = null;
            await _control.SetLedAsync(e.DroneId, _opt.OffLed, ct);
            alerts.Add(new AlertDto(AlertLevel.Info, $"Persoon {e.Person.Id} is veilig buiten", e.Person.Id));
        }
    }

    private async Task ReturnAsync(Escort e, DronePose pose, CancellationToken ct)
    {
        var home = _home.TryGetValue(e.DroneId, out var h) ? h : (X: pose.X, Y: pose.Y, Z: pose.Z);

        if (!e.RouteBuilt)
        {
            e.RouteBuilt = true;
            foreach (var wp in Navigation.RouteTo(_world, (pose.X, pose.Y), (home.X, home.Y)))
                e.Waypoints.Enqueue(wp);
        }

        var reached = e.Target is { } t && Distance((pose.X, pose.Y), t) <= _opt.ReachMeters;
        if (e.Target is null || reached)
        {
            if (e.Waypoints.Count == 0)
            {
                _byDrone.Remove(e.DroneId); // back at the dock: free again
                return;
            }
            var next = e.Waypoints.Dequeue();
            e.Target = next;
            var z = e.Waypoints.Count == 0 ? home.Z : _opt.FlightHeight; // the last leg climbs back onto the dock
            await GoToAsync(e.DroneId, pose, next, z, ct);
        }
    }

    // --- helpers -------------------------------------------------------------

    /// <summary>Plan (or re-plan) the civilian route from where the person stands to the best free exit.</summary>
    private bool PlanPath(Escort e)
    {
        var start = _world.CellOf(e.Person.X, e.Person.Y);
        var path = ExitFinder.FindBestExit(_world, start, RouteProfile.Civilian);
        if (path is null) return false;

        var cost = CostProfiles.For(_world, RouteProfile.Civilian);
        var points = PathSmoother.Smooth(_world, path, cost).ToList();
        points[0] = (e.Person.X, e.Person.Y); // start exactly at the person

        e.Path = points;
        e.S = 0;
        e.Length = 0;
        for (var i = 1; i < points.Count; i++) e.Length += Distance(points[i - 1], points[i]);
        return true;
    }

    private static (double X, double Y) PointAt(Escort e, double s)
    {
        if (e.Path.Count == 0) return (e.Person.X, e.Person.Y);
        var remaining = Math.Clamp(s, 0, e.Length);
        for (var i = 1; i < e.Path.Count; i++)
        {
            var seg = Distance(e.Path[i - 1], e.Path[i]);
            if (remaining <= seg || i == e.Path.Count - 1)
            {
                var f = seg < 1e-9 ? 1 : Math.Min(1, remaining / seg);
                return (e.Path[i - 1].X + (e.Path[i].X - e.Path[i - 1].X) * f,
                        e.Path[i - 1].Y + (e.Path[i].Y - e.Path[i - 1].Y) * f);
            }
            remaining -= seg;
        }
        return e.Path[^1];
    }

    private Task GoToAsync(string id, DronePose pose, (double X, double Y) target, double z, CancellationToken ct)
    {
        var dist = Distance((pose.X, pose.Y), target);
        var yaw = Math.Atan2(target.Y - pose.Y, target.X - pose.X) * 180.0 / Math.PI;
        return _control.GoToAsync(id, target.X, target.Y, z, yaw, Math.Max(0.3, dist / _opt.DroneSpeed), ct);
    }

    private static double Distance((double X, double Y) a, (double X, double Y) b)
        => Math.Sqrt((a.X - b.X) * (a.X - b.X) + (a.Y - b.Y) * (a.Y - b.Y));
}
