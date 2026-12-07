using Ignis.Backend.DTOs;
using Ignis.Backend.Models.Entities;
using Ignis.Backend.Models.Enums;
using Ignis.Backend.Simulation;
using Xunit;

namespace Ignis.Backend.Tests;

public class AlarmMissionTests
{
    // 24 x 12, cell 0.5 m: room A (x 1..9), room B (x 14..22), a hall between them (x 11..12) with doors.
    private static (World World, MapDto Map) Building()
    {
        const int w = 24, h = 12;
        var cells = new int[w * h];
        for (var y = 0; y < h; y++)
            for (var x = 0; x < w; x++)
                cells[y * w + x] = (y == 0 || y == h - 1 || x == 0 || x == w - 1 || x is 10 or 13) ? 1 : 0;
        cells[5 * w + 10] = 2; cells[6 * w + 10] = 2; cells[5 * w + 13] = 2; cells[6 * w + 13] = 2;

        List<int[]> Block(int x0, int x1) =>
            Enumerable.Range(x0, x1 - x0 + 1).SelectMany(x => Enumerable.Range(1, h - 2).Select(y => new[] { x, y })).ToList();

        var map = new MapDto(w, h, 0.5, cells,
            new List<RoomDto>
            {
                new("roomA", "Lokaal A", Block(1, 9)),
                new("roomB", "Lokaal B", Block(14, 22)),
                new("hall", "Gang", Block(11, 12))
            },
            new List<int[]>(), new List<DockDto>());
        return (new World(map), map);
    }

    private static async Task<double> Run(World world, FakeFleet fleet, AlarmMission mission, Detection? detection = null, double max = 300)
    {
        var t = 0.0;
        while (t < max && !mission.Done)
        {
            var poses = fleet.Poses();
            detection?.Detect(world, poses);
            await mission.TickAsync(poses);
            fleet.Step(0.1);
            t += 0.1;
        }
        detection?.Detect(world, fleet.Poses());
        return t;
    }

    [Fact]
    public async Task All_drones_take_off_first_and_show_launching_then_scanning()
    {
        var (world, map) = Building();
        var fleet = new FakeFleet();
        fleet.Add("cf1", 2.0, 3.0, 2.2);
        fleet.Add("cf2", 20.0, 3.0, 2.2);
        var mission = new AlarmMission(world, map, fleet);
        mission.Start(fleet.Poses());

        await mission.TickAsync(fleet.Poses());

        Assert.Equal(new[] { "takeoff cf1", "takeoff cf2" }, fleet.Log.OrderBy(l => l).ToArray());
        Assert.Equal(DroneMode.Launching, mission.ModeOf("cf1", airborne: fleet.Poses()[0].Airborne));

        fleet.Step(2.0);
        Assert.Equal(DroneMode.Scanning, mission.ModeOf("cf1", airborne: fleet.Poses()[0].Airborne));
    }

    [Fact]
    public void Rooms_are_divided_over_the_drones_and_every_room_has_an_owner()
    {
        var (world, map) = Building();
        var fleet = new FakeFleet();
        fleet.Add("cf1", 2.0, 3.0, 2.2);
        fleet.Add("cf2", 20.0, 3.0, 2.2);
        var mission = new AlarmMission(world, map, fleet);

        mission.Start(fleet.Poses());

        var all = mission.DroneIds.SelectMany(mission.ZonesOf).OrderBy(z => z).ToList();
        Assert.Equal(new[] { "hall", "roomA", "roomB" }, all);                  // each room exactly once
        Assert.All(mission.DroneIds, id => Assert.NotEmpty(mission.ZonesOf(id))); // nobody sits idle
    }

    [Fact]
    public void Search_points_lie_inside_their_rooms_and_routes_do_not_cross_walls()
    {
        var (world, map) = Building();
        var fleet = new FakeFleet();
        fleet.Add("cf1", 2.0, 3.0, 2.2);
        var mission = new AlarmMission(world, map, fleet);
        mission.Start(fleet.Poses());

        var prev = (X: 2.0, Y: 3.0);
        foreach (var p in mission.Plan("cf1"))
        {
            for (var t = 0.0; t <= 1.0; t += 0.02)
            {
                var (cx, cy) = world.CellOf(prev.X + (p.X - prev.X) * t, prev.Y + (p.Y - prev.Y) * t);
                Assert.True(world.IsWalkable(cx, cy), $"segment to ({p.X:0.0},{p.Y:0.0}) crosses a wall");
            }
            prev = p;
        }

        // all three rooms have at least one search point
        foreach (var room in map.Rooms)
            Assert.Contains(mission.Plan("cf1"), p =>
            {
                var (cx, cy) = world.CellOf(p.X, p.Y);
                return room.Cells.Any(c => c[0] == cx && c[1] == cy);
            });
    }

    [Fact]
    public async Task The_search_finds_a_trapped_person_in_the_far_room()
    {
        var (world, map) = Building();
        var (px, py) = world.CellCenter(20, 8);
        var person = new Person { Id = "p1", X = px, Y = py };
        world.Persons.Add(person);

        var fleet = new FakeFleet();
        fleet.Add("cf1", 2.0, 3.0, 2.2);
        fleet.Add("cf2", 4.0, 3.0, 2.2);
        var mission = new AlarmMission(world, map, fleet);
        mission.Start(fleet.Poses());

        var seconds = await Run(world, fleet, mission, new Detection(3.0));

        Assert.True(mission.Done, $"not finished after {seconds:0}s");
        Assert.True(person.Discovered);
    }

    [Fact]
    public async Task Nothing_happens_before_the_mission_is_started()
    {
        var (world, map) = Building();
        var fleet = new FakeFleet();
        fleet.Add("cf1", 2.0, 3.0, 2.2);
        var mission = new AlarmMission(world, map, fleet);

        await mission.TickAsync(fleet.Poses());

        Assert.Empty(fleet.Log);
        Assert.False(mission.Done);
    }

    [Fact]
    public async Task A_drone_with_a_low_battery_returns_and_another_drone_searches_its_rooms()
    {
        var (world, map) = Building();
        var fleet = new FakeFleet();
        fleet.Add("cf1", 2.0, 3.0, 1.0);
        fleet.Add("cf2", 20.0, 3.0, 1.0);
        var alarm = new AlarmMission(world, map, fleet);
        var escort = new EscortMission(world, fleet);
        var battery = new BatteryMonitor(escort, alarm);
        alarm.Start(fleet.Poses());

        var t = 0.0;
        var low = false;
        while (t < 300 && !(alarm.Done && !escort.IsReturning("cf1")))
        {
            if (t > 2 && !low) { fleet.SetBattery("cf1", 0.15); low = true; }
            var poses = fleet.Poses();
            await battery.TickAsync(poses);
            await escort.TickAsync(0.1, poses);
            await alarm.TickAsync(poses);
            fleet.Step(0.1);
            t += 0.1;
        }

        Assert.True(alarm.Done);
        Assert.Empty(alarm.ZonesOf("cf1"));
        Assert.Equal(new[] { "hall", "roomA", "roomB" }, alarm.ZonesOf("cf2").OrderBy(z => z).ToArray());
        Assert.Contains("cf1", battery.Recalled);
        var cf1 = fleet.Poses().First(p => p.Id == "cf1");
        Assert.True(Math.Abs(cf1.X - 2.0) < 0.5 && Math.Abs(cf1.Y - 3.0) < 0.5); // back at its dock
    }

    [Fact]
    public async Task A_lost_drone_gives_a_warning_alert_that_names_the_drone_that_takes_over()
    {
        var (world, map) = Building();
        var fleet = new FakeFleet();
        fleet.Add("cf3", 2.0, 3.0, 1.0);
        fleet.Add("cf4", 20.0, 3.0, 1.0);
        var alarm = new AlarmMission(world, map, fleet);
        var monitor = new BatteryMonitor(new EscortMission(world, fleet), alarm);
        alarm.Start(fleet.Poses());

        var poses = fleet.Poses().Select(p => p.Id == "cf3" ? p with { Lost = true } : p).ToList();
        var alerts = await monitor.TickAsync(poses);

        var alert = Assert.Single(alerts);
        Assert.Equal(AlertLevel.Warning, alert.Level);
        Assert.Equal("Drone cf3 verloren, cf4 neemt over", alert.Text);
        Assert.Equal("cf3", alert.TargetId);

        Assert.Empty(await monitor.TickAsync(poses)); // only once per lost drone
    }
}
