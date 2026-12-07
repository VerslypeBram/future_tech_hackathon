using Ignis.Backend.Interfaces;

namespace Ignis.Backend.Simulation;

public record MappingMissionOptions
{
    /// <summary>Distance between two sweep lanes. The Multi-ranger sees about 4 m to the sides.</summary>
    public double LaneSpacingMeters { get; init; } = 2.0;
    public double FlightHeight { get; init; } = 1.0;
    public double SpeedMetersPerSecond { get; init; } = 1.0;
    public double TakeoffDurationSeconds { get; init; } = 1.5;
    /// <summary>A waypoint counts as reached within this distance.</summary>
    public double ReachMeters { get; init; } = 0.25;
    /// <summary>Coverage at which mapping is complete (MAPPING_COMPLETE).</summary>
    public double CompleteCoverage { get; init; } = 0.99;
    /// <summary>Gap filling: look at an unknown cell from at most this far away.</summary>
    public double FillViewMeters { get; init; } = 3.0;
}

/// <summary>
/// Mapping autonomy. The floor is cut into horizontal sweep lanes; the lanes are divided in contiguous bands over the
/// drones (drone 1 the top band, drone 2 the next, ...). Every lane is flown as a straight sweep, and the drone routes
/// (A* + smoothing, so through doors) from the end of one sweep to the start of the next.
/// Talks only to <see cref="IDroneControl"/>, so it works with mock and real drones. No clock: it is driven by
/// <see cref="TickAsync"/> with the current drone poses (call the <see cref="MappingScanner"/> in the same tick).
/// </summary>
public class MappingMission
{
    private sealed class DroneState
    {
        public required string Id;
        public Queue<(double X, double Y)> Waypoints = new();
        public (double X, double Y)? Target;
        public bool TakeoffSent;
        public bool Done;
        /// <summary>Gap filling: the spot a drone flies to in order to look at a still unknown cell, and the yaw to face it.</summary>
        public (double X, double Y)? FillView;
        public double FillYaw;
        public (int Cx, int Cy)? FillCell;
    }

    private readonly HashSet<(int Cx, int Cy)> _attempted = new();

    private readonly World _world;
    private readonly IDroneControl _control;
    private readonly MappingMissionOptions _opt;
    private readonly Dictionary<string, DroneState> _drones = new();

    public MappingMission(World world, IDroneControl control, MappingMissionOptions? options = null)
    {
        _world = world;
        _control = control;
        _opt = options ?? new MappingMissionOptions();
    }

    /// <summary>Mapping is complete: coverage reached the threshold.</summary>
    public bool IsComplete { get; private set; }

    /// <summary>Every drone has flown all of its lanes (coverage may still be below the threshold).</summary>
    public bool LanesDone => _drones.Count > 0 && _drones.Values.All(d => d.Done);

    public IReadOnlyList<string> DroneIds => _drones.Keys.ToList();

    /// <summary>The planned waypoints per drone (meters), for debugging and tests.</summary>
    public IReadOnlyList<(double X, double Y)> Plan(string droneId)
        => _drones.TryGetValue(droneId, out var d)
            ? (d.Target is { } t ? new[] { t } : Array.Empty<(double, double)>()).Concat(d.Waypoints).ToList()
            : Array.Empty<(double, double)>();

    /// <summary>Plan the lanes for these drones (uses their current positions as starting points).</summary>
    public void Start(IReadOnlyList<DronePose> drones)
    {
        _drones.Clear();
        _attempted.Clear();
        IsComplete = false;
        if (drones.Count == 0) return;

        var lanes = BuildLanes(); // top to bottom; each lane = list of sweeps (left to right)
        var ordered = drones.OrderBy(d => d.Id, StringComparer.Ordinal).ToList();

        for (var i = 0; i < ordered.Count; i++)
        {
            // contiguous band of lanes for this drone
            var from = lanes.Count * i / ordered.Count;
            var to = lanes.Count * (i + 1) / ordered.Count;
            var state = new DroneState { Id = ordered[i].Id };
            PlanDrone(state, ordered[i], lanes.Skip(from).Take(to - from).ToList(), from);
            _drones[state.Id] = state;
        }
    }

    /// <summary>One tick: take off, hand out the next waypoint when one is reached, detect completion.</summary>
    public async Task TickAsync(IReadOnlyList<DronePose> poses, CancellationToken ct = default)
    {
        if (_drones.Count == 0 || IsComplete) return;

        if (_world.Coverage >= _opt.CompleteCoverage)
        {
            IsComplete = true;
            return;
        }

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

            if (d.Target is { } t && Distance(pose.X, pose.Y, t.X, t.Y) > _opt.ReachMeters) continue; // still flying

            if (d.Waypoints.Count == 0)
            {
                d.Target = null;
                d.FillView = null;
                d.FillCell = null;
                // the lanes are flown but the building is not mapped yet: look at the gaps (behind furniture-like corners, side rooms)
                if (!TryPlanFill(d, pose)) { d.Done = true; continue; }
            }

            var next = d.Waypoints.Dequeue();
            d.Target = next;
            var dist = Distance(pose.X, pose.Y, next.X, next.Y);
            var yaw = d.FillView is { } fv && fv == next
                ? d.FillYaw
                : Math.Atan2(next.Y - pose.Y, next.X - pose.X) * 180.0 / Math.PI;
            var duration = Math.Max(0.3, dist / _opt.SpeedMetersPerSecond);
            await _control.GoToAsync(d.Id, next.X, next.Y, _opt.FlightHeight, yaw, duration, ct);
        }
    }

    // --- gap filling ----------------------------------------------------------

    /// <summary>
    /// Pick the nearest cell that is still unknown, find a spot from which it is in plain sight (within 3 m) and fly there,
    /// facing the cell, so the Multi-ranger sees it. Every cell is tried only once (a cell that stays unseen is given up).
    /// Returns false when there is nothing left to try.
    /// </summary>
    private bool TryPlanFill(DroneState d, DronePose pose)
    {
        var unknown = new List<(int Cx, int Cy, double D)>();
        for (var cy = 0; cy < _world.Height; cy++)
            for (var cx = 0; cx < _world.Width; cx++)
            {
                if (!_world.IsMappable(cx, cy) || _world.IsKnown(cx, cy) || _attempted.Contains((cx, cy))) continue;
                var (x, y) = _world.CellCenter(cx, cy);
                unknown.Add((cx, cy, Distance(pose.X, pose.Y, x, y)));
            }
        if (unknown.Count == 0) return false;

        var claimed = _drones.Values.Where(o => o != d && o.FillCell is not null).Select(o => o.FillCell!.Value).ToList();
        var radius = (int)Math.Ceiling(_opt.FillViewMeters / _world.CellSize);

        foreach (var (cx, cy, _) in unknown.OrderBy(u => u.D).ThenBy(u => u.Cy).ThenBy(u => u.Cx))
        {
            _attempted.Add((cx, cy)); // one try per cell
            if (claimed.Any(c => Math.Max(Math.Abs(c.Cx - cx), Math.Abs(c.Cy - cy)) <= radius)) continue; // another drone is on it

            var (tx, ty) = _world.CellCenter(cx, cy);
            (double X, double Y)? best = null;
            var bestDist = double.MaxValue;
            for (var vy = cy - radius; vy <= cy + radius; vy++)
                for (var vx = cx - radius; vx <= cx + radius; vx++)
                {
                    if (!_world.IsWalkable(vx, vy)) continue;
                    var (x, y) = _world.CellCenter(vx, vy);
                    if (Distance(x, y, tx, ty) > _opt.FillViewMeters || !_world.HasLineOfSight(x, y, tx, ty)) continue;
                    var travel = Distance(pose.X, pose.Y, x, y);
                    if (travel < bestDist) { bestDist = travel; best = (x, y); }
                }
            if (best is not { } view) continue;

            d.FillCell = (cx, cy);
            d.FillView = view;
            d.FillYaw = Math.Atan2(ty - view.Y, tx - view.X) * 180.0 / Math.PI;
            var route = RouteTo((pose.X, pose.Y), view).ToList();
            if (route.Count == 0) route.Add(view);
            route[^1] = view;
            foreach (var wp in route) d.Waypoints.Enqueue(wp);
            return true;
        }
        return false;
    }

    // --- planning -------------------------------------------------------------

    private record Sweep((double X, double Y) From, (double X, double Y) To);

    /// <summary>Horizontal sweep lanes, top to bottom. Each lane lists its sweeps; odd lanes run right to left.</summary>
    private List<List<Sweep>> BuildLanes()
    {
        var step = Math.Max(1, (int)Math.Round(_opt.LaneSpacingMeters / _world.CellSize));
        var lanes = new List<List<Sweep>>();
        var laneIndex = 0;

        for (var cy = step / 2; cy < _world.Height; cy += step)
        {
            var sweeps = new List<Sweep>();
            var cx = 0;
            while (cx < _world.Width)
            {
                if (!_world.IsWalkable(cx, cy)) { cx++; continue; }
                var runStart = cx;
                while (cx < _world.Width && _world.IsWalkable(cx, cy)) cx++;
                var runEnd = cx - 1;
                if (runEnd - runStart < 1) continue; // a single cell is not worth a sweep

                var a = _world.CellCenter(runStart, cy);
                var b = _world.CellCenter(runEnd, cy);
                sweeps.Add(laneIndex % 2 == 0 ? new Sweep(a, b) : new Sweep(b, a));
            }

            if (laneIndex % 2 == 1) sweeps.Reverse(); // serpentine: odd lanes run right to left
            if (sweeps.Count > 0)
            {
                lanes.Add(sweeps);
                laneIndex++;
            }
        }

        return lanes;
    }

    private void PlanDrone(DroneState state, DronePose start, List<List<Sweep>> lanes, int _)
    {
        var position = (start.X, start.Y);
        foreach (var sweep in lanes.SelectMany(l => l))
        {
            foreach (var p in RouteTo(position, sweep.From)) state.Waypoints.Enqueue(p);
            state.Waypoints.Enqueue(sweep.To);
            position = sweep.To;
        }
    }

    /// <summary>Waypoints to get from one point to another around walls (excluding the start point itself).</summary>
    private IEnumerable<(double X, double Y)> RouteTo((double X, double Y) from, (double X, double Y) to)
    {
        var a = _world.CellOf(from.X, from.Y);
        var b = _world.CellOf(to.X, to.Y);
        if (a == b) return new[] { to };

        Func<int, int, double> free = (_, _) => 1.0;
        var path = Router.FindPath(_world, a, new[] { b }, free);
        if (path is null) return new[] { to };

        var smooth = PathSmoother.Smooth(_world, path, free);
        // first waypoint is the start cell center: skip it; end exactly at the sweep start
        var list = smooth.Skip(1).ToList();
        if (list.Count == 0) list.Add(to); else list[^1] = to;
        return list;
    }

    private static double Distance(double ax, double ay, double bx, double by)
        => Math.Sqrt((ax - bx) * (ax - bx) + (ay - by) * (ay - by));
}
