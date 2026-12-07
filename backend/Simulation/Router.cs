namespace Ignis.Backend.Simulation;

/// <summary>The minimum the router needs to know about a grid.</summary>
public interface IGrid
{
    int Width { get; }
    int Height { get; }
    bool IsWalkable(int cx, int cy);
}

/// <summary>A found path: cells from start to goal, its total cost, and the goal that was reached.</summary>
public record PathResult(IReadOnlyList<(int Cx, int Cy)> Cells, double Cost, (int Cx, int Cy) Goal);

/// <summary>
/// A* on the grid: 8-connected, no corner cutting (a diagonal step needs both orthogonal neighbours to be passable).
/// Pure C#, no dependencies.
/// </summary>
public static class Router
{
    private const double Diagonal = 1.4142135623730951;

    private static readonly (int Dx, int Dy)[] Moves =
    {
        (0, -1), (1, 0), (0, 1), (-1, 0),     // orthogonal first, so ties prefer straight lines
        (1, -1), (1, 1), (-1, 1), (-1, -1)
    };

    /// <summary>
    /// Cheapest path from start to the cheapest reachable goal.
    /// costFn(cx, cy) is the cost multiplier of entering a cell: 1 = normal, higher = worse,
    /// double.PositiveInfinity = blocked. Values below 1 are treated as 1 (keeps A* optimal).
    /// The start cell is always allowed, even if costFn blocks it (a person already standing in smoke).
    /// Returns null when no goal can be reached.
    /// </summary>
    public static PathResult? FindPath(
        IGrid grid,
        (int Cx, int Cy) start,
        IReadOnlyList<(int Cx, int Cy)> goals,
        Func<int, int, double> costFn)
    {
        if (goals.Count == 0 || !InBounds(grid, start.Cx, start.Cy)) return null;

        var w = grid.Width;
        var goalSet = new HashSet<int>(goals.Where(g => InBounds(grid, g.Cx, g.Cy)).Select(g => g.Cy * w + g.Cx));
        if (goalSet.Count == 0) return null;

        var n = w * grid.Height;
        var g = new double[n];
        Array.Fill(g, double.PositiveInfinity);
        var cameFrom = new int[n];
        Array.Fill(cameFrom, -1);
        var closed = new bool[n];

        var startIdx = start.Cy * w + start.Cx;
        g[startIdx] = 0;

        var open = new PriorityQueue<int, (double F, int Index)>();
        open.Enqueue(startIdx, (Heuristic(start.Cx, start.Cy, goals), startIdx));

        while (open.Count > 0)
        {
            var current = open.Dequeue();
            if (closed[current]) continue;
            closed[current] = true;

            if (goalSet.Contains(current)) return Build(cameFrom, current, g[current], w);

            int cx = current % w, cy = current / w;
            foreach (var (dx, dy) in Moves)
            {
                int nx = cx + dx, ny = cy + dy;
                if (!Passable(grid, costFn, nx, ny, out var cost)) continue;

                var diagonal = dx != 0 && dy != 0;
                if (diagonal && !(Passable(grid, costFn, cx + dx, cy, out _) && Passable(grid, costFn, cx, cy + dy, out _)))
                    continue; // no corner cutting

                var next = ny * w + nx;
                if (closed[next]) continue;

                var tentative = g[current] + (diagonal ? Diagonal : 1.0) * cost;
                if (tentative >= g[next]) continue;

                g[next] = tentative;
                cameFrom[next] = current;
                open.Enqueue(next, (tentative + Heuristic(nx, ny, goals), next));
            }
        }

        return null;
    }

    private static bool InBounds(IGrid grid, int cx, int cy) => cx >= 0 && cy >= 0 && cx < grid.Width && cy < grid.Height;

    private static bool Passable(IGrid grid, Func<int, int, double> costFn, int cx, int cy, out double cost)
    {
        cost = 1;
        if (!InBounds(grid, cx, cy) || !grid.IsWalkable(cx, cy)) return false;
        var c = costFn(cx, cy);
        if (double.IsNaN(c) || double.IsPositiveInfinity(c)) return false;
        cost = Math.Max(1.0, c);
        return true;
    }

    /// <summary>Octile distance to the nearest goal (admissible because every step costs at least its length).</summary>
    private static double Heuristic(int cx, int cy, IReadOnlyList<(int Cx, int Cy)> goals)
    {
        var best = double.PositiveInfinity;
        foreach (var (gx, gy) in goals)
        {
            double dx = Math.Abs(gx - cx), dy = Math.Abs(gy - cy);
            var d = (dx + dy) + (Diagonal - 2) * Math.Min(dx, dy);
            if (d < best) best = d;
        }
        return best;
    }

    private static PathResult Build(int[] cameFrom, int goalIdx, double cost, int width)
    {
        var cells = new List<(int, int)>();
        for (var i = goalIdx; i != -1; i = cameFrom[i]) cells.Add((i % width, i / width));
        cells.Reverse();
        return new PathResult(cells, cost, (goalIdx % width, goalIdx / width));
    }
}
