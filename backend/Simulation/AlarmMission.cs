using Ignis.Backend.DTOs;
using Ignis.Backend.Interfaces;
using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.Simulation;

public record AlarmMissionOptions
{
    public double FlightHeight { get; init; } = 1.0;
    public double SpeedMetersPerSecond { get; init; } = 1.5;
    public double TakeoffDurationSeconds { get; init; } = 1.5;
    public double ReachMeters { get; init; } = 0.25;
    /// <summary>Search points inside a room are about this far apart (the detection range is ~3 m).</summary>
    public double SearchPointSpacingMeters { get; init; } = 3.0;
}

/// <summary>
/// Alarm autonomy: every drone takes off from its dock (LAUNCHING), then gets search zones (SCANNING).
/// A zone is a room of the map; rooms are divided over the drones (largest first, to the drone with the
/// least work so far) and searched via a few points along the room, so the detection sees everything.
/// Talks only to <see cref="IDroneControl"/>; driven by <see cref="TickAsync"/> with the current poses.
/// </summary>
public class AlarmMission
{
    private sealed class DroneState
    {
        public required string Id;
        public (double X, double Y) Start;
        public List<string> Rooms = new();
        public Queue<(double X, double Y)> Waypoints = new();
        public (double X, double Y)? Target;
        public bool TakeoffSent;
        public bool Done;
        public double Load;
    }

    private readonly World _world;
    private readonly MapDto _map;
    private readonly IDroneControl _control;
    private readonly AlarmMissionOptions _opt;
    private readonly Dictionary<string, DroneState> _drones = new();

    public AlarmMission(World world, MapDto map, IDroneControl control, AlarmMissionOptions? options = null)
    {
        _world = world;
        _map = map;
        _control = control;
        _opt = options ?? new AlarmMissionOptions();
    }

    public IReadOnlyList<string> DroneIds => _drones.Keys.OrderBy(i => i, StringComparer.Ordinal).ToList();

    /// <summary>All search zones have been flown by every drone.</summary>
    public bool Done => _drones.Count > 0 && _drones.Values.All(d => d.Done);

    /// <summary>The drone has flown all of its zones (or has none / is unknown): it has nothing left to search.</summary>
    public bool IsFinished(string droneId) => !_drones.TryGetValue(droneId, out var d) || d.Done;

    /// <summary>The rooms (zones) assigned to a drone, in search order.</summary>
    public IReadOnlyList<string> ZonesOf(string droneId)
        => _drones.TryGetValue(droneId, out var d) ? d.Rooms : Array.Empty<string>();

    /// <summary>Mode the drone should show: LAUNCHING until airborne, then SCANNING.</summary>
    public DroneMode ModeOf(string droneId, bool airborne)
        => !airborne ? DroneMode.Launching : DroneMode.Scanning;

    /// <summary>Remaining planned waypoints of a drone (meters), for tests and debugging.</summary>
    public IReadOnlyList<(double X, double Y)> Plan(string droneId)
        => _drones.TryGetValue(droneId, out var d)
            ? (d.Target is { } t ? new[] { t } : Array.Empty<(double, double)>()).Concat(d.Waypoints).ToList()
            : Array.Empty<(double, double)>();

    /// <summary>Divide the rooms over the drones. Call once when the alarm goes off.</summary>
    public void Start(IReadOnlyList<DronePose> drones)
    {
        _drones.Clear();
        foreach (var p in drones.OrderBy(d => d.Id, StringComparer.Ordinal))
            _drones[p.Id] = new DroneState { Id = p.Id, Start = (p.X, p.Y) };
        if (_drones.Count == 0) return;

        // biggest rooms first, each to the drone with the least work (travel + search) so far
        var rooms = _map.Rooms.OrderByDescending(r => r.Cells.Count).ThenBy(r => r.Id, StringComparer.Ordinal).ToList();
        var position = _drones.ToDictionary(kv => kv.Key, kv => kv.Value.Start);

        foreach (var room in rooms)
        {
            var points = SearchPoints(room);
            if (points.Count == 0) continue;

            var best = _drones.Values
                .OrderBy(d => d.Load + Distance(position[d.Id], points[0])).ThenBy(d => d.Id, StringComparer.Ordinal)
                .First();

            foreach (var p in points)
            {
                foreach (var wp in Navigation.RouteTo(_world, position[best.Id], p))
                {
                    best.Load += Distance(position[best.Id], wp);
                    best.Waypoints.Enqueue(wp);
                    position[best.Id] = wp;
                }
            }
            best.Rooms.Add(room.Id);
        }

        foreach (var d in _drones.Values)
            if (d.Waypoints.Count == 0) d.Done = true;
    }

    public async Task TickAsync(IReadOnlyList<DronePose> poses, CancellationToken ct = default)
    {
        foreach (var pose in poses)
        {
            if (!_drones.TryGetValue(pose.Id, out var d) || d.Done) continue;

            if (!pose.Airborne)
            {
                if (!d.TakeoffSent)
                {
                    d.TakeoffSent = true;
                    await _control.TakeoffAsync(d.Id, _opt.FlightHeight, _opt.TakeoffDurationSeconds, ct);
                }
                continue;
            }

            if (d.Target is { } t && Distance((pose.X, pose.Y), t) > _opt.ReachMeters) continue;

            if (d.Waypoints.Count == 0)
            {
                d.Target = null;
                d.Done = true;
                continue;
            }

            var next = d.Waypoints.Dequeue();
            d.Target = next;
            var dist = Distance((pose.X, pose.Y), next);
            var yaw = Math.Atan2(next.Y - pose.Y, next.X - pose.X) * 180.0 / Math.PI;
            await _control.GoToAsync(d.Id, next.X, next.Y, _opt.FlightHeight, yaw,
                Math.Max(0.3, dist / _opt.SpeedMetersPerSecond), ct);
        }
    }

    /// <summary>
    /// A drone leaves the search (low battery): its remaining waypoints and rooms go to the airborne drone that has the
    /// least work left. Returns false when no other drone can take over (the drone then keeps searching).
    /// </summary>
    public bool Reassign(string droneId, IReadOnlyList<DronePose> poses, IReadOnlySet<string>? excluded = null)
        => ReassignTo(droneId, poses, excluded) is not null;

    /// <summary>
    /// Like <see cref="Reassign"/> but returns who took over: the airborne drone nearest to the first open waypoint.
    /// "" when the drone had nothing left to search, null when nobody can take over.
    /// </summary>
    public string? ReassignTo(string droneId, IReadOnlyList<DronePose> poses, IReadOnlySet<string>? excluded = null)
    {
        if (!_drones.TryGetValue(droneId, out var from)) return "";
        if (from.Done) return "";

        var open = (from.Target is { } t ? new List<(double X, double Y)> { t } : new()).Concat(from.Waypoints).ToList();
        var anchor = open.Count > 0 ? open[0] : from.Start;

        var candidates = poses
            .Where(p => p.Airborne && !p.Lost && p.Id != droneId && _drones.ContainsKey(p.Id) && (excluded is null || !excluded.Contains(p.Id)))
            .Select(p => (Pose: p, State: _drones[p.Id]))
            .OrderBy(c => Distance((c.Pose.X, c.Pose.Y), anchor)).ThenBy(c => c.Pose.Id, StringComparer.Ordinal)
            .ToList();
        if (candidates.Count == 0) return null;

        var (pose, to) = candidates[0];

        var last = to.Waypoints.Count > 0 ? to.Waypoints.Last() : to.Target ?? (pose.X, pose.Y);
        if (open.Count > 0)
        {
            foreach (var wp in Navigation.RouteTo(_world, last, open[0])) to.Waypoints.Enqueue(wp);
            foreach (var wp in open) to.Waypoints.Enqueue(wp);
        }
        to.Rooms.AddRange(from.Rooms);
        to.Done = false;

        from.Waypoints.Clear();
        from.Target = null;
        from.Rooms = new();
        from.Done = true;
        return pose.Id;
    }

    // --- planning -------------------------------------------------------------

    /// <summary>A few points along the long axis of the room, each snapped to the nearest cell of the room.</summary>
    private List<(double X, double Y)> SearchPoints(RoomDto room)
    {
        if (room.Cells.Count == 0) return new();

        int minX = room.Cells.Min(c => c[0]), maxX = room.Cells.Max(c => c[0]);
        int minY = room.Cells.Min(c => c[1]), maxY = room.Cells.Max(c => c[1]);
        var (x0, y0) = _world.CellCenter(minX, minY);
        var (x1, y1) = _world.CellCenter(maxX, maxY);
        double midX = (x0 + x1) / 2, midY = (y0 + y1) / 2;

        var horizontal = (x1 - x0) >= (y1 - y0);
        var length = horizontal ? x1 - x0 : y1 - y0;
        var count = Math.Max(1, (int)Math.Ceiling(length / _opt.SearchPointSpacingMeters));

        var points = new List<(double, double)>();
        for (var i = 0; i < count; i++)
        {
            var f = (i + 0.5) / count; // evenly spread, away from the walls
            var target = horizontal ? (x0 + (x1 - x0) * f, midY) : (midX, y0 + (y1 - y0) * f);
            points.Add(Snap(room, target));
        }
        return points;
    }

    private (double X, double Y) Snap(RoomDto room, (double X, double Y) p)
    {
        var best = room.Cells
            .Where(c => _world.IsWalkable(c[0], c[1]))
            .OrderBy(c => c[1]).ThenBy(c => c[0])
            .MinBy(c => Distance(_world.CellCenter(c[0], c[1]), p));
        return best is null ? p : _world.CellCenter(best[0], best[1]);
    }

    private static double Distance((double X, double Y) a, (double X, double Y) b)
        => Math.Sqrt((a.X - b.X) * (a.X - b.X) + (a.Y - b.Y) * (a.Y - b.Y));
}
