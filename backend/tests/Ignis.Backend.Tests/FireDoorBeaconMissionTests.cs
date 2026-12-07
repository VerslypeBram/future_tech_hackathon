using Ignis.Backend.DTOs;
using Ignis.Backend.Models.Enums;
using Ignis.Backend.Simulation;
using Xunit;

namespace Ignis.Backend.Tests;

public class FireDoorBeaconMissionTests
{
    // 24 x 12, cell 0.5 m: room A (x 1..9), room B (x 14..22), hall (x 11..12), doors at x=10 and x=13 on rows 5 and 6.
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
            new List<RoomDto> { new("roomA", "Lokaal A", Block(1, 9)), new("roomB", "Lokaal B", Block(14, 22)), new("hall", "Gang", Block(11, 12)) },
            new List<int[]>(), new List<DockDto>());
        return (new World(map), map);
    }

    private static void Fire(World world, int cx, int cy, bool discovered = true)
    {
        world.SetIntensity(HazardType.Fire, cx, cy, 1.0);
        if (discovered) world.MarkDiscovered(HazardType.Fire, cx, cy);
    }

    private static FakeFleet Fleet(params (string Id, double X, double Y)[] drones)
    {
        var fleet = new FakeFleet();
        foreach (var d in drones) fleet.Add(d.Id, d.X, d.Y, 1.0);
        return fleet;
    }

    private static async Task RunAsync(FireDoorBeaconMission mission, FakeFleet fleet, double seconds, Func<double, IReadOnlyList<DronePose>>? poses = null, List<AlertDto>? alerts = null)
    {
        for (var t = 0.0; t < seconds; t += 0.1)
        {
            var p = poses?.Invoke(t) ?? fleet.Poses();
            var a = await mission.TickAsync(p);
            alerts?.AddRange(a);
            fleet.Step(0.1);
        }
    }

    [Fact]
    public async Task Drones_hang_in_front_of_the_doors_of_the_burning_room_with_their_light_on()
    {
        var (world, map) = Building();
        Fire(world, 18, 5);
        var fleet = Fleet(("cf1", 3, 3), ("cf2", 8, 3));
        var mission = new FireDoorBeaconMission(world, map, fleet);

        await RunAsync(mission, fleet, 20);

        Assert.Equal(2, mission.Slots.Count);                              // room B has two doors, both on the hall side
        Assert.All(mission.Slots, s => Assert.Equal("roomB", s.RoomId));
        var slots = new[] { mission.SlotOf("cf1"), mission.SlotOf("cf2") };
        Assert.All(slots, s => Assert.NotNull(s));
        Assert.NotEqual(slots[0]!.Key, slots[1]!.Key);                     // one drone per door
        Assert.True(mission.IsShining("cf1") && mission.IsShining("cf2"));
        Assert.Equal(DroneMode.GuidingFirefighters, mission.ModeOf("cf1"));
        Assert.Contains("led cf1 #ffffff", fleet.Log);
        Assert.Contains("led cf2 #ffffff", fleet.Log);

        // hovering outside the burning room, in the hall, a bit in front of the door (door at x=13 -> hover at x=11)
        foreach (var d in fleet.Poses())
        {
            var s = mission.SlotOf(d.Id)!;
            Assert.True(Math.Abs(d.X - s.Hover.X) < 0.3 && Math.Abs(d.Y - s.Hover.Y) < 0.3);
            Assert.True(d.X < 6.5, "drone must be outside the burning room");
        }
    }

    [Fact]
    public async Task A_fire_that_is_not_discovered_yet_gives_no_beacon()
    {
        var (world, map) = Building();
        Fire(world, 18, 5, discovered: false);
        var fleet = Fleet(("cf1", 3, 3));
        var mission = new FireDoorBeaconMission(world, map, fleet);

        await RunAsync(mission, fleet, 5);

        Assert.Empty(mission.Slots);
        Assert.Empty(fleet.Log);
    }

    [Fact]
    public async Task Only_drones_that_have_nothing_else_to_do_take_a_door()
    {
        var (world, map) = Building();
        Fire(world, 18, 5);
        var fleet = Fleet(("cf1", 3, 3), ("cf2", 8, 3));
        var busy = new HashSet<string> { "cf1" }; // cf1 is still searching or escorting
        var mission = new FireDoorBeaconMission(world, map, fleet, isAvailable: id => !busy.Contains(id));

        await RunAsync(mission, fleet, 20);

        Assert.Null(mission.SlotOf("cf1"));
        Assert.NotNull(mission.SlotOf("cf2"));
        Assert.DoesNotContain(fleet.Log, l => l.EndsWith("cf1"));
    }

    [Fact]
    public async Task When_a_drone_gets_another_task_it_lets_go_and_a_free_drone_takes_the_door()
    {
        var (world, map) = Building();
        Fire(world, 18, 5);
        var fleet = Fleet(("cf1", 3, 3), ("cf2", 8, 3), ("cf3", 20, 3));
        var busy = new HashSet<string>();
        var mission = new FireDoorBeaconMission(world, map, fleet, isAvailable: id => !busy.Contains(id));
        await RunAsync(mission, fleet, 15);
        var taken = mission.SlotOf("cf1")!.Key;

        busy.Add("cf1"); // an escort needs cf1
        await RunAsync(mission, fleet, 15);

        Assert.Null(mission.SlotOf("cf1"));
        Assert.Contains("cf3", new[] { "cf2", "cf3" }.Where(id => mission.SlotOf(id)?.Key == taken)); // another drone hangs in front of that door now
        Assert.Contains("led cf1 #000000", fleet.Log); // cf1's light is off again
    }

    [Fact]
    public async Task A_lost_drone_is_replaced_by_another_free_drone()
    {
        var (world, map) = Building();
        Fire(world, 18, 5);
        var fleet = Fleet(("cf1", 3, 3), ("cf2", 8, 3), ("cf3", 20, 3));
        var mission = new FireDoorBeaconMission(world, map, fleet);
        var alerts = new List<AlertDto>();
        await RunAsync(mission, fleet, 15, alerts: alerts);
        var key = mission.SlotOf("cf1")!.Key;

        await RunAsync(mission, fleet, 15, t => fleet.Poses().Select(p => p.Id == "cf1" ? p with { Lost = true } : p).ToList(), alerts);

        Assert.Null(mission.SlotOf("cf1"));
        Assert.DoesNotContain(alerts, a => a.Level == AlertLevel.Warning); // the warning is the BatteryMonitor's job
        Assert.Contains(alerts, a => a.Level == AlertLevel.Info && a.Text.Contains("licht de deur van Lokaal B bij"));
        Assert.Contains(new[] { "cf2", "cf3" }, id => mission.SlotOf(id)?.Key == key);
    }

    [Fact]
    public async Task When_the_fire_is_out_the_drones_turn_off_their_light_and_fly_home()
    {
        var (world, map) = Building();
        Fire(world, 18, 5);
        var fleet = Fleet(("cf1", 3, 3), ("cf2", 8, 3));
        var mission = new FireDoorBeaconMission(world, map, fleet);
        await RunAsync(mission, fleet, 20);
        Assert.True(mission.IsShining("cf1"));

        world.SetIntensity(HazardType.Fire, 18, 5, 0.0); // extinguished
        await RunAsync(mission, fleet, 40);

        Assert.Empty(mission.Slots);
        Assert.Null(mission.SlotOf("cf1"));
        Assert.Contains("led cf1 #000000", fleet.Log);
        var cf1 = fleet.Poses().Single(p => p.Id == "cf1");
        Assert.True(Math.Abs(cf1.X - 3.0) < 0.5 && Math.Abs(cf1.Y - 3.0) < 0.5);
        Assert.False(mission.IsReturning("cf1"));
    }

    [Fact]
    public async Task Docked_drones_are_not_used()
    {
        var (world, map) = Building();
        Fire(world, 18, 5);
        var fleet = new FakeFleet();
        fleet.Add("cf1", 3, 3, 2.2); // still on its dock
        var mission = new FireDoorBeaconMission(world, map, fleet);

        await RunAsync(mission, fleet, 5);

        Assert.Empty(fleet.Log);
    }

    [Fact]
    public async Task Two_burning_rooms_each_get_a_drone_before_a_room_gets_a_second_one()
    {
        var (world, map) = Building();
        Fire(world, 4, 5);   // room A
        Fire(world, 18, 5);  // room B
        var fleet = Fleet(("cf1", 6, 1), ("cf2", 6, 5));
        var mission = new FireDoorBeaconMission(world, map, fleet);

        await RunAsync(mission, fleet, 20);

        Assert.Equal(new[] { "roomA", "roomB" }, mission.BurningRooms);
        var rooms = new[] { mission.SlotOf("cf1")!.RoomId, mission.SlotOf("cf2")!.RoomId }.OrderBy(r => r).ToArray();
        Assert.Equal(new[] { "roomA", "roomB" }, rooms);
    }

    [Fact]
    public async Task A_fire_found_later_in_another_room_pulls_a_drone_over_from_the_first_room()
    {
        var (world, map) = Building();
        Fire(world, 18, 5); // room B first: both drones take its two doors
        var fleet = Fleet(("cf1", 6, 1), ("cf2", 6, 5));
        var mission = new FireDoorBeaconMission(world, map, fleet);
        await RunAsync(mission, fleet, 10);
        Assert.Equal("roomB", mission.SlotOf("cf1")!.RoomId);
        Assert.Equal("roomB", mission.SlotOf("cf2")!.RoomId);

        Fire(world, 4, 5);  // then room A
        await RunAsync(mission, fleet, 15);

        var rooms = new[] { mission.SlotOf("cf1")!.RoomId, mission.SlotOf("cf2")!.RoomId }.OrderBy(r => r).ToArray();
        Assert.Equal(new[] { "roomA", "roomB" }, rooms);
        Assert.True(mission.IsShining("cf1") && mission.IsShining("cf2"));
    }
}
