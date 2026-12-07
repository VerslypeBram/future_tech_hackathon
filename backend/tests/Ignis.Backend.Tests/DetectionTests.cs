using Ignis.Backend.DTOs;
using Ignis.Backend.Models.Entities;
using Ignis.Backend.Models.Enums;
using Ignis.Backend.Simulation;
using Xunit;

namespace Ignis.Backend.Tests;

public class DetectionTests
{
    // 12 x 5, cell 1 m, wall column at x=6, two rooms: x 1..5 and x 7..10
    //  1 1 1 1 1 1 1 1 1 1 1 1
    //  1 0 0 0 0 0 1 0 0 0 0 1
    //  1 0 0 0 0 0 1 0 0 0 0 1
    //  1 0 0 0 0 0 1 0 0 0 0 1
    //  1 1 1 1 1 1 1 1 1 1 1 1
    private static World TwoRooms(int wallCell = 1)
    {
        var cells = new int[12 * 5];
        for (var y = 0; y < 5; y++)
            for (var x = 0; x < 12; x++)
                cells[y * 12 + x] = (y == 0 || y == 4 || x == 0 || x == 11 || x == 6) ? 1 : 0;
        if (wallCell != 1) // make the divider see-through at the middle row (e.g. window)
            cells[2 * 12 + 6] = wallCell;
        return new World(new MapDto(12, 5, 1.0, cells, new List<RoomDto>(), new List<int[]>(), new List<DockDto>()));
    }

    private static Person PersonAt(World w, int cx, int cy)
    {
        var (x, y) = w.CellCenter(cx, cy);
        var p = new Person { Id = $"p{w.Persons.Count + 1}", X = x, Y = y };
        w.Persons.Add(p);
        return p;
    }

    private static DronePose Drone(World w, int cx, int cy, bool airborne = true)
    {
        var (x, y) = w.CellCenter(cx, cy);
        return new DronePose("cf1", x, y, 1.0, airborne);
    }

    private readonly Detection _detection = new(3.0);

    [Fact]
    public void Person_in_the_same_room_is_discovered()
    {
        var w = TwoRooms();
        var p = PersonAt(w, 4, 2);

        var result = _detection.Detect(w, new[] { Drone(w, 2, 2) });

        Assert.True(p.Discovered);
        Assert.Contains(p, result.NewPersons);
    }

    [Fact]
    public void Person_behind_a_wall_is_not_discovered()
    {
        var w = TwoRooms();
        var p = PersonAt(w, 7, 2); // other room, 2 m away from a drone at x=5

        var result = _detection.Detect(w, new[] { Drone(w, 5, 2) });

        Assert.False(p.Discovered);
        Assert.True(result.IsEmpty);
    }

    [Fact]
    public void See_through_cells_do_not_block_the_view()
    {
        var w = TwoRooms(wallCell: (int)CellType.Window);
        var p = PersonAt(w, 7, 2);

        _detection.Detect(w, new[] { Drone(w, 5, 2) });

        Assert.True(p.Discovered);
    }

    [Fact]
    public void Person_out_of_range_is_not_discovered_until_the_drone_comes_closer()
    {
        var w = TwoRooms();
        var p = PersonAt(w, 5, 2);

        _detection.Detect(w, new[] { Drone(w, 1, 2) }); // 4 m away
        Assert.False(p.Discovered);

        _detection.Detect(w, new[] { Drone(w, 3, 2) });  // 2 m away
        Assert.True(p.Discovered);
    }

    [Fact]
    public void Grounded_drones_detect_nothing()
    {
        var w = TwoRooms();
        var p = PersonAt(w, 3, 2);

        _detection.Detect(w, new[] { Drone(w, 2, 2, airborne: false) });

        Assert.False(p.Discovered);
    }

    [Fact]
    public void Hazards_in_view_become_discovered_and_behind_walls_do_not()
    {
        var w = TwoRooms();
        w.SetIntensity(HazardType.Fire, 4, 2, 0.7);   // same room
        w.SetIntensity(HazardType.Smoke, 8, 2, 0.4);  // other room

        var result = _detection.Detect(w, new[] { Drone(w, 2, 2) });

        Assert.True(w.IsDiscovered(HazardType.Fire, 4, 2));
        Assert.False(w.IsDiscovered(HazardType.Smoke, 8, 2));
        Assert.Contains((HazardType.Fire, 4, 2), result.NewHazards);
    }

    [Fact]
    public void Things_are_reported_only_once()
    {
        var w = TwoRooms();
        PersonAt(w, 4, 2);
        w.SetIntensity(HazardType.Fire, 3, 2, 0.5);
        var drone = Drone(w, 2, 2);

        var first = _detection.Detect(w, new[] { drone });
        var second = _detection.Detect(w, new[] { drone });

        Assert.False(first.IsEmpty);
        Assert.True(second.IsEmpty);
    }

    [Fact]
    public void Line_of_sight_is_blocked_by_walls_and_corners()
    {
        var w = TwoRooms();
        Assert.True(w.HasLineOfSight(1.5, 2.5, 4.5, 2.5));
        Assert.False(w.HasLineOfSight(5.5, 2.5, 7.5, 2.5));   // through the divider
        Assert.False(w.HasLineOfSight(1.5, 1.5, 9.5, 3.5));   // diagonal through the divider
        Assert.False(w.HasLineOfSight(0.5, 0.5, 2.5, 2.5));   // starts inside a wall
    }
}
