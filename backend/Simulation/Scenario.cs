using Ignis.Backend.DTOs;
using Ignis.Backend.Models.Entities;
using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.Simulation;

/// <summary>
/// The scripted demo scenario on top of a <see cref="World"/>: the fire starts in the back lab,
/// person p1 is trapped in room 3. Fully deterministic for a given map + seed (pure logic, no clock).
/// </summary>
public class Scenario
{
    public const string PersonId = "p1";

    public Scenario(MapDto map, int seed, HazardOptions? hazardOptions = null)
    {
        Map = map;
        Seed = seed;
        World = new World(map);
        Hazards = new HazardSimulation(World, seed, hazardOptions);

        var room3 = FindRoom(map, "room3", "lokaal 3");
        // the fire starts in the lab; a map without one (e.g. the real building) uses the classroom farthest from room 3
        var lab = TryFindRoom(map, "lab", "labo", "lab") ?? FarthestClassroom(map, room3);

        // p1: the room 3 cell closest to the room's centre
        _personCell = CenterCell(room3);

        // Fire start: the lab cell furthest from every door/exit = the back of the lab
        FireStartCell = BackOfRoom(map, lab);

        PlacePersons();
    }

    private readonly (int Cx, int Cy) _personCell;

    private void PlacePersons()
    {
        World.Persons.Clear();
        var (x, y) = World.CellCenter(_personCell.Cx, _personCell.Cy);
        World.Persons.Add(new Person { Id = PersonId, X = x, Y = y, Status = PersonStatus.Trapped, Priority = 1 });
    }

    public MapDto Map { get; }
    public int Seed { get; }
    public World World { get; }
    public HazardSimulation Hazards { get; }

    /// <summary>[cx, cy] where the fire starts.</summary>
    public (int Cx, int Cy) FireStartCell { get; }

    public const double FireStartIntensity = 0.5;

    /// <summary>Light the scripted fire (the moment of the alarm).</summary>
    public void StartFire()
        => World.SetIntensity(HazardType.Fire, FireStartCell.Cx, FireStartCell.Cy, FireStartIntensity);

    /// <summary>
    /// Live ignition (the operator's "ignite" command): start a fire on any open floor/door/exit cell, at any time.
    /// Returns false for walls, windows and cells outside the grid. An already burning cell is left as it is.
    /// </summary>
    public bool Ignite(int cx, int cy)
    {
        if (!World.InBounds(cx, cy)) return false;
        if (World.CellAt(cx, cy) is not (CellType.Floor or CellType.Door or CellType.Exit)) return false;
        if (!World.HasHazard(HazardType.Fire, cx, cy))
            World.SetIntensity(HazardType.Fire, cx, cy, FireStartIntensity);
        return true;
    }

    /// <summary>
    /// The operator's "extinguish" command: every fire is out, and the heat around it with it. Smoke that is already
    /// there clears by itself. Door beacons see no burning room any more and fly home.
    /// </summary>
    public void Extinguish()
    {
        World.ClearHazard(HazardType.Fire);
        World.ClearHazard(HazardType.Heat);
    }

    /// <summary>
    /// Restore the initial scenario: phase PRE_MAPPING, no hazards, p1 trapped in room 3 again, and the RNG back at
    /// its seed. Same seed => same course afterwards, every time.
    /// </summary>
    public void Reset()
    {
        World.ClearHazards();
        World.ClearKnown();
        World.Phase = Phase.PreMapping;
        PlacePersons();
        Hazards.Reset();
    }

    // --- Room helpers ------------------------------------------------------

    private static RoomDto? TryFindRoom(MapDto map, string id, params string[] nameHints)
        => map.Rooms.FirstOrDefault(r => r.Id.Equals(id, StringComparison.OrdinalIgnoreCase))
           ?? map.Rooms.FirstOrDefault(r => nameHints.Any(h => r.Name.Contains(h, StringComparison.OrdinalIgnoreCase)));

    /// <summary>The room (not a corridor/hall) whose centre is farthest from the given room; ties by id.</summary>
    private static RoomDto FarthestClassroom(MapDto map, RoomDto from)
    {
        var (fx, fy) = CenterCell(from);
        var candidates = map.Rooms.Where(r => r.Id != from.Id && r.Cells.Count > 0
            && (r.Id.StartsWith("room", StringComparison.OrdinalIgnoreCase) || r.Name.Contains("lokaal", StringComparison.OrdinalIgnoreCase)));
        var best = candidates.OrderBy(r => r.Id, StringComparer.Ordinal)
            .MaxBy(r => { var (cx, cy) = CenterCell(r); return (cx - fx) * (cx - fx) + (cy - fy) * (cy - fy); });
        return best ?? throw new InvalidOperationException("Scenario needs at least two classrooms in the map");
    }

    private static RoomDto FindRoom(MapDto map, string id, params string[] nameHints)
    {
        var room = TryFindRoom(map, id, nameHints);
        return room ?? throw new InvalidOperationException($"Scenario needs a room '{id}' ({string.Join(", ", nameHints)}) in the map");
    }

    private static (int Cx, int Cy) CenterCell(RoomDto room)
    {
        var mx = room.Cells.Average(c => c[0]);
        var my = room.Cells.Average(c => c[1]);
        var best = room.Cells
            .OrderBy(c => c[1]).ThenBy(c => c[0]) // row-major, so ties are deterministic
            .MinBy(c => (c[0] - mx) * (c[0] - mx) + (c[1] - my) * (c[1] - my))!;
        return (best[0], best[1]);
    }

    private static (int Cx, int Cy) BackOfRoom(MapDto map, RoomDto room)
    {
        var doors = new List<(int X, int Y)>();
        for (var i = 0; i < map.Cells.Length; i++)
            if (map.Cells[i] is (int)CellType.Door or (int)CellType.Exit)
                doors.Add((i % map.Width, i / map.Width));

        int Dist(int[] c) => doors.Count == 0 ? 0 : doors.Min(d => Math.Abs(d.X - c[0]) + Math.Abs(d.Y - c[1]));

        var best = room.Cells
            .OrderBy(c => c[1]).ThenBy(c => c[0])
            .MaxBy(Dist)!; // MaxBy returns the first maximum -> deterministic
        return (best[0], best[1]);
    }
}
