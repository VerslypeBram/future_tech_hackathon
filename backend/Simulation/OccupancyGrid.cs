namespace Ignis.Backend.Simulation;

public enum Occupancy : byte { Unknown = 0, Free = 1, Wall = 2 }

/// <summary>
/// The map as the drones build it themselves (issue #69): every cell starts Unknown and becomes Free or Wall from
/// Multi-ranger beams. Exploration plans only on this grid, never on the real floor plan.
/// Walkable for the router = Free.
/// </summary>
public class OccupancyGrid : IGrid
{
    private readonly Occupancy[] _cells;

    public OccupancyGrid(int width, int height, double cellSize)
    {
        Width = width;
        Height = height;
        CellSize = cellSize;
        _cells = new Occupancy[width * height];
    }

    public int Width { get; }
    public int Height { get; }
    public double CellSize { get; }

    public bool InBounds(int cx, int cy) => cx >= 0 && cy >= 0 && cx < Width && cy < Height;

    public Occupancy Get(int cx, int cy) => InBounds(cx, cy) ? _cells[cy * Width + cx] : Occupancy.Wall;

    public bool IsWalkable(int cx, int cy) => Get(cx, cy) == Occupancy.Free;

    public bool IsKnown(int cx, int cy) => InBounds(cx, cy) && _cells[cy * Width + cx] != Occupancy.Unknown;

    /// <summary>
    /// Set an unknown cell. The first observation wins: a cell a beam flew through stays free (so a beam that grazes a
    /// door frame cannot close the door), and a wall stays a wall.
    /// </summary>
    public bool Set(int cx, int cy, Occupancy value)
    {
        if (!InBounds(cx, cy) || value == Occupancy.Unknown) return false;
        var i = cy * Width + cx;
        if (_cells[i] != Occupancy.Unknown) return false;
        _cells[i] = value;
        return true;
    }

    /// <summary>A frontier: a free cell with an unknown 4-neighbour (the edge of what has been explored).</summary>
    public bool IsFrontier(int cx, int cy)
        => IsWalkable(cx, cy)
           && (IsUnknownInside(cx + 1, cy) || IsUnknownInside(cx - 1, cy) || IsUnknownInside(cx, cy + 1) || IsUnknownInside(cx, cy - 1));

    private bool IsUnknownInside(int cx, int cy) => InBounds(cx, cy) && _cells[cy * Width + cx] == Occupancy.Unknown;

    public (int Cx, int Cy) CellOf(double x, double y) => ((int)Math.Floor(x / CellSize), (int)Math.Floor(y / CellSize));

    public (double X, double Y) CellCenter(int cx, int cy) => ((cx + 0.5) * CellSize, (cy + 0.5) * CellSize);

    /// <summary>
    /// One ranger beam from (x, y) along angleRad: cells up to the measured range become free; if the beam hit something
    /// (range &lt; maxRange) the cell at the end becomes a wall. This is all a real Multi-ranger gives you.
    /// </summary>
    public void IntegrateBeam(double x, double y, double angleRad, double range, double maxRange)
    {
        if (range < 0 || double.IsNaN(range)) return;
        var hit = range < maxRange - 1e-6;
        var r = Math.Min(range, maxRange);
        double dx = Math.Cos(angleRad), dy = Math.Sin(angleRad);
        var step = CellSize * 0.25;
        var (lastX, lastY) = (int.MinValue, int.MinValue);
        // free cells: stop a little before the hit point, so the cell that holds the wall is not marked free
        for (var t = 0.0; t < r - step; t += step)
        {
            var c = CellOf(x + dx * t, y + dy * t);
            if (c.Cx == lastX && c.Cy == lastY) continue;
            (lastX, lastY) = c;
            Set(c.Cx, c.Cy, Occupancy.Free);
        }
        if (hit)
        {
            // just past the hit point: inside the blocking cell (a bigger step could slip into a neighbour at corners)
            var end = CellOf(x + dx * (r + 0.01), y + dy * (r + 0.01));
            Set(end.Cx, end.Cy, Occupancy.Wall);
        }
    }
}
