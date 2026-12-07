namespace Ignis.Backend.Simulation;

/// <summary>Small path helpers shared by the missions.</summary>
public static class Navigation
{
    /// <summary>
    /// Waypoints (meters) to get from one point to another around walls, excluding the start point and ending exactly
    /// at the target. Straight to the target when the route cannot be found.
    /// </summary>
    public static IReadOnlyList<(double X, double Y)> RouteTo(World world, (double X, double Y) from, (double X, double Y) to,
        Func<int, int, double>? costFn = null)
    {
        var a = world.CellOf(from.X, from.Y);
        var b = world.CellOf(to.X, to.Y);
        if (a == b) return new[] { to };

        costFn ??= (_, _) => 1.0;
        var path = Router.FindPath(world, a, new[] { b }, costFn);
        if (path is null) return new[] { to };

        var list = PathSmoother.Smooth(world, path, costFn).Skip(1).ToList();
        if (list.Count == 0) list.Add(to); else list[^1] = to;
        return list;
    }
}
