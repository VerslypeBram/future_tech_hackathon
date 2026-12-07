using Ignis.Backend.DTOs;
using Ignis.Backend.Models.Entities;
using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.Simulation;

/// <summary>
/// The simulated truth of the building: grid, hazards per cell (fire / smoke / heat / gas with an
/// intensity 0..1), persons and the scenario phase.
/// Pure logic: no SignalR, no DI, no clock. Not thread-safe; the caller serializes access.
/// Spread logic, the phase machine and the scenario build on top of this (issue #8).
/// </summary>
public class World : IGrid
{
    public static readonly HazardType[] HazardTypes = Enum.GetValues<HazardType>();

    private readonly CellType[] _cells;
    private readonly Dictionary<HazardType, double[]> _intensity = new();
    private readonly Dictionary<HazardType, bool[]> _discovered = new();

    public World(MapDto map)
    {
        if (map.Cells.Length != map.Width * map.Height)
            throw new ArgumentException("map.cells length must be width * height", nameof(map));

        Width = map.Width;
        Height = map.Height;
        CellSize = map.CellSize;
        // Outside (5) is solid for the simulation: it cannot be walked, flown or seen through, and it is not part of the mappable building
        _cells = map.Cells.Select(c => (CellType)c == CellType.Outside ? CellType.Wall : (CellType)c).ToArray();

        foreach (var type in HazardTypes)
        {
            _intensity[type] = new double[Width * Height];
            _discovered[type] = new bool[Width * Height];
        }

        // Mappable = open cells + walls that touch an open cell (the part of the building a ranger can see)
        _mappable = new bool[Width * Height];
        for (var cy = 0; cy < Height; cy++)
        {
            for (var cx = 0; cx < Width; cx++)
            {
                var mappable = IsOpen(cx, cy)
                    || IsOpen(cx + 1, cy) || IsOpen(cx - 1, cy) || IsOpen(cx, cy + 1) || IsOpen(cx, cy - 1);
                _mappable[Index(cx, cy)] = mappable;
                if (mappable) MappableCount++;
            }
        }
    }

    private readonly bool[] _mappable;
    private readonly HashSet<int> _known = new();
    private int _knownMappable;

    public int Width { get; }
    public int Height { get; }
    public double CellSize { get; }

    public Phase Phase { get; set; } = Phase.PreMapping;
    public List<Person> Persons { get; } = new();

    // --- Grid ------------------------------------------------------------

    public bool InBounds(int cx, int cy) => cx >= 0 && cy >= 0 && cx < Width && cy < Height;

    public int Index(int cx, int cy) => cy * Width + cx;

    public CellType CellAt(int cx, int cy) => _cells[Index(cx, cy)];

    /// <summary>Anything that is not a wall (floor, door, window, exit).</summary>
    /// <summary>Can a person or drone path go through this cell (floor, door, exit; not walls or windows).</summary>
    public bool IsWalkable(int cx, int cy)
        => InBounds(cx, cy) && CellAt(cx, cy) is CellType.Floor or CellType.Door or CellType.Exit;

    public bool IsOpen(int cx, int cy) => InBounds(cx, cy) && CellAt(cx, cy) != CellType.Wall;

    /// <summary>Cell center in meters (contract: ((cx+0.5)*cellSize, (cy+0.5)*cellSize)).</summary>
    public (double X, double Y) CellCenter(int cx, int cy) => ((cx + 0.5) * CellSize, (cy + 0.5) * CellSize);

    public (int Cx, int Cy) CellOf(double x, double y) => ((int)Math.Floor(x / CellSize), (int)Math.Floor(y / CellSize));

    // --- Mapping (known cells / coverage) ---------------------------------

    /// <summary>Number of cells that count for coverage (open cells + walls next to them).</summary>
    public int MappableCount { get; }

    /// <summary>Cell indices (row-major) seen by the simulated Multi-ranger, ascending.</summary>
    public IReadOnlyList<int> KnownCells => _known.OrderBy(i => i).ToList();

    public int KnownCount => _known.Count;

    /// <summary>Fraction 0..1 of the mappable cells that have been seen.</summary>
    public double Coverage => MappableCount == 0 ? 0 : (double)_knownMappable / MappableCount;

    /// <summary>Part of the building a ranger can ever see (open cells + the walls next to them).</summary>
    public bool IsMappable(int cx, int cy) => InBounds(cx, cy) && _mappable[Index(cx, cy)];

    public bool IsKnown(int cx, int cy) => InBounds(cx, cy) && _known.Contains(Index(cx, cy));

    /// <summary>Mark a cell as seen. Returns true if it was new.</summary>
    public bool MarkKnown(int cx, int cy)
    {
        if (!InBounds(cx, cy)) return false;
        var i = Index(cx, cy);
        if (!_known.Add(i)) return false;
        if (_mappable[i]) _knownMappable++;
        return true;
    }

    public void ClearKnown()
    {
        _known.Clear();
        _knownMappable = 0;
    }

    /// <summary>
    /// Cast a ray from (x, y) in meters along angleRad for at most maxDist meters, calling visit for every cell it
    /// passes. Stops at the first wall (that wall cell is visited too). Returns true if a wall was hit.
    /// </summary>
    public bool CastRay(double x, double y, double angleRad, double maxDist, Action<int, int>? visit = null)
    {
        var (cx, cy) = CellOf(x, y);
        if (!InBounds(cx, cy) || CellAt(cx, cy) == CellType.Wall) return false;
        visit?.Invoke(cx, cy);

        double ax = x / CellSize, ay = y / CellSize;
        double dx = Math.Cos(angleRad), dy = Math.Sin(angleRad);
        var maxT = maxDist / CellSize; // dx, dy form a unit vector, so t is in grid units
        int stepX = Math.Abs(dx) < 1e-12 ? 0 : Math.Sign(dx), stepY = Math.Abs(dy) < 1e-12 ? 0 : Math.Sign(dy);
        var tDeltaX = stepX != 0 ? 1.0 / Math.Abs(dx) : double.PositiveInfinity;
        var tDeltaY = stepY != 0 ? 1.0 / Math.Abs(dy) : double.PositiveInfinity;
        var tMaxX = stepX > 0 ? (cx + 1 - ax) / dx : stepX < 0 ? (ax - cx) / -dx : double.PositiveInfinity;
        var tMaxY = stepY > 0 ? (cy + 1 - ay) / dy : stepY < 0 ? (ay - cy) / -dy : double.PositiveInfinity;

        while (true)
        {
            if (tMaxX <= tMaxY)
            {
                if (tMaxX > maxT) return false;
                cx += stepX;
                tMaxX += tDeltaX;
            }
            else
            {
                if (tMaxY > maxT) return false;
                cy += stepY;
                tMaxY += tDeltaY;
            }

            if (!InBounds(cx, cy)) return false;
            visit?.Invoke(cx, cy);
            if (CellAt(cx, cy) == CellType.Wall) return true;
        }
    }

    // --- Line of sight ----------------------------------------------------

    /// <summary>
    /// Grid raycast between two points in meters (floor plane). Walls block; floor, doors, windows and exits
    /// are see-through. The start cell must not be a wall. A ray that touches a wall corner is blocked.
    /// </summary>
    public bool HasLineOfSight(double x0, double y0, double x1, double y1)
    {
        var (sx, sy) = CellOf(x0, y0);
        var (ex, ey) = CellOf(x1, y1);
        if (!InBounds(sx, sy) || !InBounds(ex, ey)) return false;
        if (CellAt(sx, sy) == CellType.Wall) return false;

        // work in grid units
        double ax = x0 / CellSize, ay = y0 / CellSize;
        double dx = x1 / CellSize - ax, dy = y1 / CellSize - ay;
        int cx = sx, cy = sy;
        int stepX = Math.Sign(dx), stepY = Math.Sign(dy);
        var tDeltaX = dx != 0 ? Math.Abs(1.0 / dx) : double.PositiveInfinity;
        var tDeltaY = dy != 0 ? Math.Abs(1.0 / dy) : double.PositiveInfinity;
        var tMaxX = dx > 0 ? (cx + 1 - ax) / dx : dx < 0 ? (ax - cx) / -dx : double.PositiveInfinity;
        var tMaxY = dy > 0 ? (cy + 1 - ay) / dy : dy < 0 ? (ay - cy) / -dy : double.PositiveInfinity;

        for (var guard = Width + Height + 4; guard > 0 && (cx != ex || cy != ey); guard--)
        {
            const double eps = 1e-12;
            if (Math.Abs(tMaxX - tMaxY) < eps)
            {
                // passes exactly through a corner: blocked if either side cell is a wall
                if (IsWall(cx + stepX, cy) || IsWall(cx, cy + stepY)) return false;
                cx += stepX; cy += stepY;
                tMaxX += tDeltaX; tMaxY += tDeltaY;
            }
            else if (tMaxX < tMaxY)
            {
                cx += stepX;
                tMaxX += tDeltaX;
            }
            else
            {
                cy += stepY;
                tMaxY += tDeltaY;
            }

            if (cx == ex && cy == ey) return true;
            if (IsWall(cx, cy)) return false;
        }

        return cx == ex && cy == ey;
    }

    private bool IsWall(int cx, int cy) => !InBounds(cx, cy) || CellAt(cx, cy) == CellType.Wall;

    // --- Hazards ---------------------------------------------------------

    /// <summary>Intensity 0..1 of one hazard type in a cell (0 = none, also out of bounds).</summary>
    public double GetIntensity(HazardType type, int cx, int cy)
        => InBounds(cx, cy) ? _intensity[type][Index(cx, cy)] : 0;

    /// <summary>Set the intensity (clamped to 0..1). Hazards cannot exist inside walls.</summary>
    public void SetIntensity(HazardType type, int cx, int cy, double intensity)
    {
        if (!IsOpen(cx, cy)) return;
        var value = Math.Clamp(intensity, 0, 1);
        var i = Index(cx, cy);
        if (_intensity[type][i] == value) return;
        _intensity[type][i] = value;
        HazardVersion++;
    }

    /// <summary>Goes up every time any hazard changes (lets routing recompute only when needed).</summary>
    public long HazardVersion { get; private set; }

    /// <summary>Add to the intensity (clamped to 0..1).</summary>
    public void AddIntensity(HazardType type, int cx, int cy, double delta)
        => SetIntensity(type, cx, cy, GetIntensity(type, cx, cy) + delta);

    public bool HasHazard(HazardType type, int cx, int cy) => GetIntensity(type, cx, cy) > 0;

    public bool IsDiscovered(HazardType type, int cx, int cy)
        => InBounds(cx, cy) && _discovered[type][Index(cx, cy)];

    public void MarkDiscovered(HazardType type, int cx, int cy)
    {
        if (InBounds(cx, cy)) _discovered[type][Index(cx, cy)] = true;
    }

    /// <summary>All cells with intensity > 0 for one hazard type.</summary>
    public IEnumerable<(int Cx, int Cy, double Intensity)> Hazards(HazardType type)
    {
        var arr = _intensity[type];
        for (var i = 0; i < arr.Length; i++)
            if (arr[i] > 0) yield return (i % Width, i / Width, arr[i]);
    }

    /// <summary>Remove every hazard of one type (used to put the fire out).</summary>
    public void ClearHazard(HazardType type)
    {
        Array.Clear(_intensity[type]);
        Array.Clear(_discovered[type]);
        HazardVersion++;
    }

    /// <summary>Remove all hazards (used by reset).</summary>
    public void ClearHazards()
    {
        foreach (var type in HazardTypes)
        {
            Array.Clear(_intensity[type]);
            Array.Clear(_discovered[type]);
        }
        HazardVersion++;
    }

    // --- Contract --------------------------------------------------------

    /// <summary>Hazards in the contract format (state.hazards).</summary>
    public IReadOnlyList<HazardDto> ToHazardDtos()
    {
        var list = new List<HazardDto>();
        foreach (var type in HazardTypes)
            foreach (var (cx, cy, intensity) in Hazards(type))
                list.Add(new HazardDto(new[] { cx, cy }, type, intensity, IsDiscovered(type, cx, cy)));
        return list;
    }

    public IReadOnlyList<PersonDto> ToPersonDtos()
        => Persons.Select(p => new PersonDto(p.Id, p.X, p.Y, p.Status, p.Discovered, p.Priority)).ToList();
}
