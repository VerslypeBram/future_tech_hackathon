using Ignis.Backend.DTOs;
using Ignis.Backend.Interfaces;

namespace Ignis.Backend.Simulation;

public record ExplorationOptions
{
    public double FlightHeight { get; init; } = 1.0;
    public double SpeedMetersPerSecond { get; init; } = 1.0;
    public double TakeoffDurationSeconds { get; init; } = 1.5;
    /// <summary>A waypoint counts as reached within this distance.</summary>
    public double ReachMeters { get; init; } = 0.25;
    /// <summary>A waypoint on the way (not the frontier itself) counts as reached within this distance, so the drone keeps moving.</summary>
    public double PassMeters { get; init; } = 0.7;
    /// <summary>How long a drone spins on a frontier to sweep its four ranger beams over 90 degrees.</summary>
    public double SpinSeconds { get; init; } = 1.2;
    /// <summary>Frontiers closer than this to another drone's goal are left to that drone (spreads the swarm).</summary>
    public double ClaimRadiusMeters { get; init; } = 3.0;
    /// <summary>Stay this many cells away from known walls when picking a frontier goal (0 = no margin).</summary>
    public int WallMarginCells { get; init; } = 1;
    /// <summary>Give up on a waypoint or a spin after this many ticks (a drone that is stuck or never reaches the yaw).</summary>
    public int StallTicks { get; init; } = 150;
}

/// <summary>
/// Robot-vacuum style exploration (issue #69). The drones start without a floor plan: the map is an
/// <see cref="OccupancyGrid"/> that only grows from Multi-ranger readings (<see cref="Observe"/>). Each drone flies to the
/// nearest reachable frontier (free cell next to unknown) with A* on the known-free cells only, spins there to sweep its
/// beams, and picks the next one. Drones avoid each other's frontiers. Done when no drone has a reachable frontier left.
/// Talks only to <see cref="IDroneControl"/>; no clock, driven by <see cref="TickAsync"/>.
/// </summary>
public class ExplorationMission
{
    private enum Step { Idle, Flying, Spinning }

    private sealed class DroneState
    {
        public required string Id;
        public Queue<(double X, double Y)> Waypoints = new();
        public (double X, double Y)? Target;
        public (int Cx, int Cy)? Goal;
        public Step Step;
        public double SpinUntilYaw;
        public int Ticks;
        public bool TakeoffSent;
        public bool Done;
    }

    private readonly IDroneControl _control;
    private readonly ExplorationOptions _opt;
    private readonly Dictionary<string, DroneState> _drones = new();
    /// <summary>Frontier cells a drone already went to: never picked again, so exploration always ends.</summary>
    private readonly HashSet<(int, int)> _visited = new();

    public ExplorationMission(int width, int height, double cellSize, IDroneControl control, ExplorationOptions? options = null)
    {
        Grid = new OccupancyGrid(width, height, cellSize);
        _control = control;
        _opt = options ?? new ExplorationOptions();
    }

    /// <summary>The map the drones built so far (unknown / free / wall).</summary>
    public OccupancyGrid Grid { get; }

    /// <summary>No drone has a reachable frontier left: the building is explored.</summary>
    public bool IsComplete => _drones.Count > 0 && _drones.Values.All(d => d.Done);

    public IReadOnlyList<string> DroneIds => _drones.Keys.ToList();

    public (int Cx, int Cy)? GoalOf(string droneId) => _drones.TryGetValue(droneId, out var d) ? d.Goal : null;

    public void Start(IReadOnlyList<DronePose> drones)
    {
        _drones.Clear();
        _visited.Clear();
        foreach (var p in drones.OrderBy(d => d.Id, StringComparer.Ordinal))
            _drones[p.Id] = new DroneState { Id = p.Id };
    }

    /// <summary>Feed one ranger reading per airborne drone into the map.</summary>
    public void Observe(DronePose pose, RangerDto ranger) => RangerMapper.Integrate(Grid, pose, ranger);

    public async Task TickAsync(IReadOnlyList<DronePose> poses, CancellationToken ct = default)
    {
        if (_drones.Count == 0) return;

        foreach (var pose in poses.OrderBy(p => p.Id, StringComparer.Ordinal))
        {
            if (!_drones.TryGetValue(pose.Id, out var d) || d.Done) continue;
            if (pose.Lost) continue;

            if (!pose.Airborne)
            {
                if (!d.TakeoffSent)
                {
                    d.TakeoffSent = true;
                    await _control.TakeoffAsync(d.Id, _opt.FlightHeight, _opt.TakeoffDurationSeconds, ct);
                }
                continue;
            }

            d.Ticks++;
            var stalled = d.Ticks > _opt.StallTicks;
            switch (d.Step)
            {
                case Step.Flying:
                    var reach = d.Waypoints.Count > 0 ? _opt.PassMeters : _opt.ReachMeters;
                    if (d.Target is { } t && Distance(pose.X, pose.Y, t.X, t.Y) > reach && !stalled)
                    {
                        // the goal got explored on the way (by this or another drone): replan right away
                        if (d.Goal is { } g && !Grid.IsFrontier(g.Cx, g.Cy)) break;
                        continue;
                    }
                    if (d.Waypoints.Count > 0)
                    {
                        await FlyToAsync(d, pose, d.Waypoints.Dequeue(), ct);
                        continue;
                    }
                    // arrived on the frontier: spin 90 degrees so the four beams sweep the full circle
                    d.Step = Step.Spinning;
                    d.Ticks = 0;
                    d.SpinUntilYaw = pose.Yaw + 90;
                    await _control.GoToAsync(d.Id, pose.X, pose.Y, _opt.FlightHeight, d.SpinUntilYaw, _opt.SpinSeconds, ct);
                    continue;

                case Step.Spinning:
                    if (Math.Abs(NormalizeDeg(pose.Yaw - d.SpinUntilYaw)) > 5 && !stalled) continue;
                    break;
            }

            // Idle (or just finished): pick the next frontier
            switch (await PlanNextAsync(d, pose, ct))
            {
                case Plan.Nothing: d.Done = true; d.Step = Step.Idle; break;
                case Plan.Wait: d.Step = Step.Idle; break; // the rest is claimed by other drones: hover and retry next tick
            }
        }
    }

    private enum Plan { Planned, Wait, Nothing }

    private async Task<Plan> PlanNextAsync(DroneState d, DronePose pose, CancellationToken ct)
    {
        if (d.Goal is { } old) _visited.Add(old);
        d.Waypoints.Clear();
        d.Goal = null;
        d.Target = null;

        var claimRadius = (int)Math.Ceiling(_opt.ClaimRadiusMeters / Grid.CellSize);
        var claimed = _drones.Values.Where(o => o != d && o.Goal is not null).Select(o => o.Goal!.Value).ToList();

        var frontiers = new List<(int Cx, int Cy)>();
        var fallback = new List<(int Cx, int Cy)>();
        var anyClaimed = false;
        for (var cy = 0; cy < Grid.Height; cy++)
            for (var cx = 0; cx < Grid.Width; cx++)
            {
                if (!Grid.IsFrontier(cx, cy) || _visited.Contains((cx, cy))) continue;
                if (claimed.Any(c => Math.Max(Math.Abs(c.Cx - cx), Math.Abs(c.Cy - cy)) <= claimRadius)) { anyClaimed = true; continue; }
                (NearWall(cx, cy) ? fallback : frontiers).Add((cx, cy));
            }
        if (frontiers.Count == 0) (frontiers, fallback) = (fallback, new List<(int Cx, int Cy)>());
        if (frontiers.Count == 0) return anyClaimed ? Plan.Wait : Plan.Nothing;

        var start = Grid.CellOf(pose.X, pose.Y);
        Grid.Set(start.Cx, start.Cy, Occupancy.Free);

        // shortest path only over the known-free cells: the drones never use the real floor plan
        var path = NearestGoal(start, frontiers);
        if (path is null)
        {
            // unreachable frontiers (seen through a gap the drone cannot fly) are given up; try the ones next to walls
            foreach (var f in frontiers) _visited.Add(f);
            path = NearestGoal(start, fallback);
        }
        if (path is null)
        {
            foreach (var f in fallback) _visited.Add(f);
            return anyClaimed ? Plan.Wait : Plan.Nothing;
        }

        d.Goal = path.Goal;
        foreach (var wp in Simplify(path.Cells)) d.Waypoints.Enqueue(wp);
        if (d.Waypoints.Count == 0) d.Waypoints.Enqueue(Grid.CellCenter(path.Goal.Cx, path.Goal.Cy));
        d.Step = Step.Flying;
        await FlyToAsync(d, pose, d.Waypoints.Dequeue(), ct);
        return Plan.Planned;
    }

    private static readonly (int Dx, int Dy)[] Moves =
        { (0, -1), (1, 0), (0, 1), (-1, 0), (1, -1), (1, 1), (-1, 1), (-1, -1) };

    /// <summary>
    /// Dijkstra from start over free cells (8-connected, no corner cutting) to the nearest of the goals.
    /// Same rules as <see cref="Router"/>, but without a per-goal heuristic (there can be hundreds of frontiers).
    /// </summary>
    private PathResult? NearestGoal((int Cx, int Cy) start, List<(int Cx, int Cy)> goals)
    {
        if (goals.Count == 0 || !Grid.InBounds(start.Cx, start.Cy)) return null;
        var w = Grid.Width;
        var goalSet = new HashSet<int>(goals.Select(g => g.Cy * w + g.Cx));
        var dist = new double[w * Grid.Height];
        Array.Fill(dist, double.PositiveInfinity);
        var from = new int[w * Grid.Height];
        Array.Fill(from, -1);
        var open = new PriorityQueue<int, double>();
        var s0 = start.Cy * w + start.Cx;
        dist[s0] = 0;
        open.Enqueue(s0, 0);
        while (open.TryDequeue(out var cur, out var dcur))
        {
            if (dcur > dist[cur]) continue;
            if (goalSet.Contains(cur))
            {
                var cells = new List<(int, int)>();
                for (var i = cur; i != -1; i = from[i]) cells.Add((i % w, i / w));
                cells.Reverse();
                return new PathResult(cells, dcur, (cur % w, cur / w));
            }
            int cx = cur % w, cy = cur / w;
            foreach (var (dx, dy) in Moves)
            {
                int nx = cx + dx, ny = cy + dy;
                if (!Grid.IsWalkable(nx, ny)) continue;
                var diagonal = dx != 0 && dy != 0;
                if (diagonal && !(Grid.IsWalkable(cx + dx, cy) && Grid.IsWalkable(cx, cy + dy))) continue;
                var next = ny * w + nx;
                var nd = dcur + (diagonal ? 1.4142135623730951 : 1.0);
                if (nd >= dist[next]) continue;
                dist[next] = nd;
                from[next] = cur;
                open.Enqueue(next, nd);
            }
        }
        return null;
    }

    private async Task FlyToAsync(DroneState d, DronePose pose, (double X, double Y) next, CancellationToken ct)
    {
        d.Target = next;
        d.Ticks = 0;
        var dist = Distance(pose.X, pose.Y, next.X, next.Y);
        var yaw = dist < 0.05 ? pose.Yaw : Math.Atan2(next.Y - pose.Y, next.X - pose.X) * 180.0 / Math.PI;
        var duration = Math.Max(0.3, dist / _opt.SpeedMetersPerSecond);
        await _control.GoToAsync(d.Id, next.X, next.Y, _opt.FlightHeight, yaw, duration, ct);
    }

    private bool NearWall(int cx, int cy)
    {
        for (var dy = -_opt.WallMarginCells; dy <= _opt.WallMarginCells; dy++)
            for (var dx = -_opt.WallMarginCells; dx <= _opt.WallMarginCells; dx++)
                if (Grid.InBounds(cx + dx, cy + dy) && Grid.Get(cx + dx, cy + dy) == Occupancy.Wall) return true;
        return false;
    }

    /// <summary>
    /// Cell path -> as few straight legs as possible (string pulling), only over cells the drones know are free,
    /// with some side clearance. Skips the start cell. Fewer waypoints = fewer stops = faster mapping.
    /// </summary>
    private List<(double X, double Y)> Simplify(IReadOnlyList<(int Cx, int Cy)> cells)
    {
        var list = new List<(double X, double Y)>();
        var anchor = 0;
        while (anchor < cells.Count - 1)
        {
            var next = anchor + 1;
            for (var j = cells.Count - 1; j > anchor + 1; j--)
                if (ClearLine(cells[anchor], cells[j])) { next = j; break; }
            list.Add(Grid.CellCenter(cells[next].Cx, cells[next].Cy));
            anchor = next;
        }
        return list;
    }

    /// <summary>Straight line between two cell centers stays on known-free cells (0.3 cell clearance on both sides).</summary>
    private bool ClearLine((int Cx, int Cy) a, (int Cx, int Cy) b)
    {
        double ax = a.Cx + 0.5, ay = a.Cy + 0.5, bx = b.Cx + 0.5, by = b.Cy + 0.5;
        double dx = bx - ax, dy = by - ay;
        var len = Math.Sqrt(dx * dx + dy * dy);
        if (len < 1e-9) return true;
        double nx = -dy / len * 0.3, ny = dx / len * 0.3;
        var steps = (int)Math.Ceiling(len / 0.1);
        for (var i = 0; i <= steps; i++)
        {
            double x = ax + dx * i / steps, y = ay + dy * i / steps;
            if (!Grid.IsWalkable((int)Math.Floor(x), (int)Math.Floor(y))) return false;
            if (!Grid.IsWalkable((int)Math.Floor(x + nx), (int)Math.Floor(y + ny))) return false;
            if (!Grid.IsWalkable((int)Math.Floor(x - nx), (int)Math.Floor(y - ny))) return false;
        }
        return true;
    }

    private static double NormalizeDeg(double a)
    {
        a %= 360;
        if (a > 180) a -= 360;
        if (a < -180) a += 360;
        return a;
    }

    private static double Distance(double ax, double ay, double bx, double by)
        => Math.Sqrt((ax - bx) * (ax - bx) + (ay - by) * (ay - by));
}
