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

    public Scenario(MapDto map, int seed)
    {
        Map = map;
        Seed = seed;
        World = new World(map);
        Hazards = new HazardSimulation(World, seed);

        var room3 = FindRoom(map, "room3", "lokaal 3");
        var lab = FindRoom(map, "lab", "labo", "lab");

        // p1: the room 3 cell closest to the room's centre
        var (px, py) = CenterCell(room3);
        var (x, y) = World.CellCenter(px, py);
        World.Persons.Add(new Person { Id = PersonId, X = x, Y = y, Status = PersonStatus.Trapped, Priority = 1 });

        // Fire start: the lab cell furthest from every door/exit = the back of the lab
        FireStartCell = BackOfRoom(map, lab);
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

    // --- Room helpers ------------------------------------------------------

    private static RoomDto FindRoom(MapDto map, string id, params string[] nameHints)
    {
        var room = map.Rooms.FirstOrDefault(r => r.Id.Equals(id, StringComparison.OrdinalIgnoreCase))
                   ?? map.Rooms.FirstOrDefault(r => nameHints.Any(h =>
                       r.Name.Contains(h, StringComparison.OrdinalIgnoreCase)));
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
