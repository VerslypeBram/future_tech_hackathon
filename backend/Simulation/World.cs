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
public class World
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
        _cells = map.Cells.Select(c => (CellType)c).ToArray();

        foreach (var type in HazardTypes)
        {
            _intensity[type] = new double[Width * Height];
            _discovered[type] = new bool[Width * Height];
        }
    }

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
    public bool IsOpen(int cx, int cy) => InBounds(cx, cy) && CellAt(cx, cy) != CellType.Wall;

    /// <summary>Cell center in meters (contract: ((cx+0.5)*cellSize, (cy+0.5)*cellSize)).</summary>
    public (double X, double Y) CellCenter(int cx, int cy) => ((cx + 0.5) * CellSize, (cy + 0.5) * CellSize);

    public (int Cx, int Cy) CellOf(double x, double y) => ((int)Math.Floor(x / CellSize), (int)Math.Floor(y / CellSize));

    // --- Hazards ---------------------------------------------------------

    /// <summary>Intensity 0..1 of one hazard type in a cell (0 = none, also out of bounds).</summary>
    public double GetIntensity(HazardType type, int cx, int cy)
        => InBounds(cx, cy) ? _intensity[type][Index(cx, cy)] : 0;

    /// <summary>Set the intensity (clamped to 0..1). Hazards cannot exist inside walls.</summary>
    public void SetIntensity(HazardType type, int cx, int cy, double intensity)
    {
        if (!IsOpen(cx, cy)) return;
        _intensity[type][Index(cx, cy)] = Math.Clamp(intensity, 0, 1);
    }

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

    /// <summary>Remove all hazards (used by reset).</summary>
    public void ClearHazards()
    {
        foreach (var type in HazardTypes)
        {
            Array.Clear(_intensity[type]);
            Array.Clear(_discovered[type]);
        }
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
