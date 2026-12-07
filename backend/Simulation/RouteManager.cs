using Ignis.Backend.DTOs;
using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.Simulation;

/// <summary>A route the system keeps up to date: an escort out of the building, or a way in for firefighters.</summary>
public record RouteRequest(
    string Id,
    RouteKind Kind,
    string DroneId,
    RouteProfile Profile,
    double StartX,
    double StartY,
    /// <summary>Fixed goal cell. Null = the best free exit.</summary>
    (int Cx, int Cy)? Goal = null);

public record RouteManagerOptions
{
    /// <summary>A route "changes significantly" when it deviates more than this many meters from the announced one.</summary>
    public double DeviationMeters { get; init; } = 1.5;
    public bool KnownHazardsOnly { get; init; } = false;
}

/// <summary>
/// Holds the active routes and keeps them current. Call <see cref="Tick"/> every sim tick (it only recomputes when
/// the hazards changed or a start moved to another cell), or <see cref="Recompute"/> to force it.
/// Emits "Route gewijzigd" when a route changes significantly (other exit, or a clearly different way).
/// Pure logic: no SignalR, no clock.
/// </summary>
public class RouteManager
{
    private sealed class Entry
    {
        public required RouteRequest Request;
        public IReadOnlyList<(double X, double Y)> Points = Array.Empty<(double, double)>();
        public IReadOnlyList<(double X, double Y)>? Announced; // last route the operator was told about
        public (int Cx, int Cy)? GoalCell;
        public bool Blocked;
        public (int, int) StartCell;
    }

    private readonly World _world;
    private readonly RouteManagerOptions _opt;
    private readonly Dictionary<string, Entry> _routes = new();
    private long _seenHazardVersion = -1;

    public RouteManager(World world, RouteManagerOptions? options = null)
    {
        _world = world;
        _opt = options ?? new RouteManagerOptions();
    }

    public int Count => _routes.Count;
    public bool Contains(string id) => _routes.ContainsKey(id);

    /// <summary>Add (or replace) a route and compute it right away. Not announced as a change.</summary>
    public void Add(RouteRequest request)
    {
        var entry = new Entry { Request = request };
        _routes[request.Id] = entry;
        Compute(entry);
        entry.Announced = entry.Blocked ? null : entry.Points;
    }

    public bool Remove(string id) => _routes.Remove(id);

    public void Clear()
    {
        _routes.Clear();
        _seenHazardVersion = -1;
    }

    /// <summary>The escorted person / guided drone moved: next Tick re-plans from here.</summary>
    public void MoveStart(string id, double x, double y)
    {
        if (_routes.TryGetValue(id, out var e)) e.Request = e.Request with { StartX = x, StartY = y };
    }

    /// <summary>Recompute only if hazards changed or a start moved into another cell.</summary>
    public IReadOnlyList<AlertDto> Tick()
    {
        var moved = _routes.Values.Any(e => _world.CellOf(e.Request.StartX, e.Request.StartY) != e.StartCell);
        if (!moved && _world.HazardVersion == _seenHazardVersion) return Array.Empty<AlertDto>();
        return Recompute();
    }

    /// <summary>Recompute every route. Returns alerts for routes that changed significantly or got blocked.</summary>
    public IReadOnlyList<AlertDto> Recompute()
    {
        _seenHazardVersion = _world.HazardVersion;
        var alerts = new List<AlertDto>();

        foreach (var entry in _routes.Values.OrderBy(e => e.Request.Id, StringComparer.Ordinal))
        {
            var wasBlocked = entry.Blocked;
            var oldGoal = entry.GoalCell;
            Compute(entry);

            if (entry.Blocked)
            {
                if (!wasBlocked)
                    alerts.Add(new AlertDto(AlertLevel.Critical, "Route geblokkeerd", entry.Request.DroneId));
                continue;
            }

            if (entry.Announced is null || wasBlocked)
            {
                // a route exists again after being blocked: that is a change worth telling
                if (wasBlocked) alerts.Add(new AlertDto(AlertLevel.Warning, "Route gewijzigd", entry.Request.DroneId));
                entry.Announced = entry.Points;
                continue;
            }

            var otherExit = oldGoal != entry.GoalCell;
            if (otherExit || Deviation(entry.Announced, entry.Points) > _opt.DeviationMeters)
            {
                alerts.Add(new AlertDto(AlertLevel.Warning, "Route gewijzigd", entry.Request.DroneId));
                entry.Announced = entry.Points;
            }
        }

        return alerts;
    }

    /// <summary>The active routes in the contract format (state.routes).</summary>
    public IReadOnlyList<RouteDto> Routes()
        => _routes.Values
            .Where(e => !e.Blocked && e.Points.Count > 0)
            .OrderBy(e => e.Request.Id, StringComparer.Ordinal)
            .Select(e => new RouteDto(e.Request.Id, e.Request.Kind, e.Request.DroneId,
                e.Points.Select(p => new[] { p.X, p.Y }).ToList()))
            .ToList();

    // --- internals ---------------------------------------------------------

    private void Compute(Entry e)
    {
        var req = e.Request;
        var start = _world.CellOf(req.StartX, req.StartY);
        e.StartCell = start;

        var cost = CostProfiles.For(_world, req.Profile, _opt.KnownHazardsOnly);
        PathResult? path;
        if (req.Goal is { } goal)
            path = double.IsPositiveInfinity(cost(goal.Cx, goal.Cy))
                ? null
                : Router.FindPath(_world, start, new[] { goal }, cost);
        else
            path = ExitFinder.FindBestExit(_world, start, req.Profile, _opt.KnownHazardsOnly);

        if (path is null)
        {
            e.Blocked = true;
            e.Points = Array.Empty<(double, double)>();
            e.GoalCell = null;
            return;
        }

        e.Blocked = false;
        e.GoalCell = path.Goal;
        e.Points = PathSmoother.Smooth(_world, path, cost);
    }

    /// <summary>Largest distance (meters) from a point of one route to the other route, both directions.</summary>
    public static double Deviation(IReadOnlyList<(double X, double Y)> a, IReadOnlyList<(double X, double Y)> b)
        => Math.Max(MaxDistanceTo(a, b), MaxDistanceTo(b, a));

    private static double MaxDistanceTo(IReadOnlyList<(double X, double Y)> from, IReadOnlyList<(double X, double Y)> to)
    {
        if (from.Count == 0 || to.Count == 0) return double.PositiveInfinity;
        var max = 0.0;
        foreach (var p in Sample(from))
            max = Math.Max(max, DistanceToPolyline(p, to));
        return max;
    }

    private static IEnumerable<(double X, double Y)> Sample(IReadOnlyList<(double X, double Y)> line)
    {
        yield return line[0];
        for (var i = 1; i < line.Count; i++)
        {
            double dx = line[i].X - line[i - 1].X, dy = line[i].Y - line[i - 1].Y;
            var steps = Math.Max(1, (int)Math.Ceiling(Math.Sqrt(dx * dx + dy * dy) / 0.25));
            for (var s = 1; s <= steps; s++)
                yield return (line[i - 1].X + dx * s / steps, line[i - 1].Y + dy * s / steps);
        }
    }

    private static double DistanceToPolyline((double X, double Y) p, IReadOnlyList<(double X, double Y)> line)
    {
        if (line.Count == 1) return Dist(p, line[0]);
        var best = double.PositiveInfinity;
        for (var i = 1; i < line.Count; i++)
        {
            var (ax, ay) = line[i - 1];
            var (bx, by) = line[i];
            double dx = bx - ax, dy = by - ay;
            var len2 = dx * dx + dy * dy;
            var t = len2 < 1e-12 ? 0 : Math.Clamp(((p.X - ax) * dx + (p.Y - ay) * dy) / len2, 0, 1);
            best = Math.Min(best, Dist(p, (ax + dx * t, ay + dy * t)));
        }
        return best;
    }

    private static double Dist((double X, double Y) a, (double X, double Y) b)
        => Math.Sqrt((a.X - b.X) * (a.X - b.X) + (a.Y - b.Y) * (a.Y - b.Y));
}
