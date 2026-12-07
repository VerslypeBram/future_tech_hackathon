namespace Ignis.Backend.Simulation;

/// <summary>
/// Path smoothing (string pulling): turns a cell path into as few straight segments as possible.
/// A shortcut is only taken when the straight line stays clear of walls (with some side clearance, so a drone
/// does not graze corners) and does not enter an expensive cell that the original path did not use
/// (so smoothing never cuts through smoke the router deliberately avoided).
/// </summary>
public static class PathSmoother
{
    private const double SampleStep = 0.05;   // in cells
    private const double Clearance = 0.3;     // in cells, checked on both sides of the line

    /// <summary>Waypoints in meters (cell centers), first = start, last = goal.</summary>
    public static IReadOnlyList<(double X, double Y)> Smooth(World world, PathResult path, Func<int, int, double> costFn)
    {
        var cells = path.Cells;
        if (cells.Count == 0) return Array.Empty<(double, double)>();
        if (cells.Count == 1) return new[] { world.CellCenter(cells[0].Cx, cells[0].Cy) };

        var onPath = new HashSet<(int, int)>(cells.Select(c => (c.Cx, c.Cy)));
        var waypoints = new List<(double X, double Y)> { world.CellCenter(cells[0].Cx, cells[0].Cy) };

        var anchor = 0;
        while (anchor < cells.Count - 1)
        {
            // farthest cell that can be reached in a straight, clear line
            var next = anchor + 1;
            for (var j = cells.Count - 1; j > anchor + 1; j--)
            {
                if (Clear(world, cells[anchor], cells[j], costFn, onPath)) { next = j; break; }
            }

            waypoints.Add(world.CellCenter(cells[next].Cx, cells[next].Cy));
            anchor = next;
        }

        return waypoints;
    }

    /// <summary>Is the straight line between two cell centers free of walls and of extra-expensive cells?</summary>
    public static bool Clear(World world, (int Cx, int Cy) a, (int Cx, int Cy) b,
        Func<int, int, double> costFn, ISet<(int, int)> allowed)
    {
        double ax = a.Cx + 0.5, ay = a.Cy + 0.5, bx = b.Cx + 0.5, by = b.Cy + 0.5;
        double dx = bx - ax, dy = by - ay;
        var len = Math.Sqrt(dx * dx + dy * dy);
        if (len < 1e-9) return true;

        double nx = -dy / len, ny = dx / len; // unit normal for the side clearance
        var steps = (int)Math.Ceiling(len / SampleStep);

        for (var i = 0; i <= steps; i++)
        {
            var t = (double)i / steps;
            double px = ax + dx * t, py = ay + dy * t;
            foreach (var side in new[] { 0.0, Clearance, -Clearance })
            {
                int cx = (int)Math.Floor(px + nx * side), cy = (int)Math.Floor(py + ny * side);
                if (!world.IsWalkable(cx, cy)) return false;
                if (!allowed.Contains((cx, cy)) && costFn(cx, cy) > 1.0 + 1e-9) return false;
            }
        }

        return true;
    }
}
