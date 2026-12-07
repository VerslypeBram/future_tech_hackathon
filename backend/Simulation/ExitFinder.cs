using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.Simulation;

/// <summary>Best exit = the cheapest reachable one among all free exits. Pure logic.</summary>
public static class ExitFinder
{
    /// <summary>All exit cells of the building (cells of type Exit), row-major.</summary>
    public static IReadOnlyList<(int Cx, int Cy)> Exits(World world)
    {
        var list = new List<(int, int)>();
        for (var cy = 0; cy < world.Height; cy++)
            for (var cx = 0; cx < world.Width; cx++)
                if (world.CellAt(cx, cy) == CellType.Exit) list.Add((cx, cy));
        return list;
    }

    /// <summary>Exits that are not blocked by the cost profile (an exit on fire is not free).</summary>
    public static IReadOnlyList<(int Cx, int Cy)> FreeExits(World world, Func<int, int, double> costFn)
        => Exits(world).Where(e => !double.IsPositiveInfinity(costFn(e.Cx, e.Cy))).ToList();

    /// <summary>
    /// Cheapest path from start to any free exit, or null when there is no free, reachable exit.
    /// Use RouteProfile.Civilian for escorts and RouteProfile.Firefighter for guiding firefighters out.
    /// </summary>
    public static PathResult? FindBestExit(World world, (int Cx, int Cy) start, RouteProfile profile, bool knownOnly = false)
    {
        var cost = CostProfiles.For(world, profile, knownOnly);
        var exits = FreeExits(world, cost);
        return exits.Count == 0 ? null : Router.FindPath(world, start, exits, cost);
    }
}
