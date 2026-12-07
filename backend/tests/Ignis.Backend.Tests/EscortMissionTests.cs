using Ignis.Backend.DTOs;
using Ignis.Backend.Models.Entities;
using Ignis.Backend.Models.Enums;
using Ignis.Backend.Simulation;
using Xunit;

namespace Ignis.Backend.Tests;

public class EscortMissionTests
{
    // 24 x 12, cell 0.5 m: room A (x 1..9) with an exit in its left wall (0,5), room B (x 14..22) with an exit at (23,5),
    // a hall (x 11..12) between them, doors at x=10 and x=13.
    private static World Building()
    {
        const int w = 24, h = 12;
        var cells = new int[w * h];
        for (var y = 0; y < h; y++)
            for (var x = 0; x < w; x++)
                cells[y * w + x] = (y == 0 || y == h - 1 || x == 0 || x == w - 1 || x is 10 or 13) ? 1 : 0;
        cells[5 * w + 10] = 2; cells[6 * w + 10] = 2; cells[5 * w + 13] = 2; cells[6 * w + 13] = 2;
        cells[5 * w + 0] = 4;
        cells[5 * w + 23] = 4;
        return new World(new MapDto(w, h, 0.5, cells, new List<RoomDto>(), new List<int[]>(), new List<DockDto>()));
    }

    private static Person AddPerson(World w, int cx, int cy, bool discovered = true)
    {
        var (x, y) = w.CellCenter(cx, cy);
        var p = new Person { Id = "p1", X = x, Y = y, Discovered = discovered };
        w.Persons.Add(p);
        return p;
    }

    private static FakeFleet TwoDrones()
    {
        var fleet = new FakeFleet();
        fleet.Add("cf1", 3.0, 3.0, 1.0); // already airborne, near room A
        fleet.Add("cf2", 10.0, 3.0, 1.0); // airborne, farther away
        return fleet;
    }

    private static async Task<double> RunUntil(EscortMission mission, FakeFleet fleet, Func<bool> done, double max = 300, Action<double>? each = null)
    {
        var t = 0.0;
        while (t < max && !done())
        {
            await mission.TickAsync(0.1, fleet.Poses());
            fleet.Step(0.1);
            t += 0.1;
            each?.Invoke(t);
        }
        return t;
    }

    [Fact]
    public async Task The_nearest_free_drone_takes_the_escort_and_shows_the_escort_mode()
    {
        var world = Building();
        AddPerson(world, 6, 5);
        var fleet = TwoDrones();
        var mission = new EscortMission(world, fleet);

        var alerts = await mission.TickAsync(0.1, fleet.Poses());

        Assert.True(mission.IsEscorting("cf1"));   // (3,3) is nearer to the person than (10,3)
        Assert.False(mission.IsEscorting("cf2"));
        Assert.Equal(DroneMode.EscortingPerson, mission.ModeOf("cf1"));
        Assert.Null(mission.ModeOf("cf2"));
        Assert.Equal("p1", mission.PersonOf("cf1"));
        Assert.Contains(alerts, a => a.Text.Contains("cf1"));
    }

    [Fact]
    public async Task Undiscovered_or_not_trapped_persons_are_ignored()
    {
        var world = Building();
        AddPerson(world, 6, 5, discovered: false);
        var fleet = TwoDrones();
        var mission = new EscortMission(world, fleet);

        await mission.TickAsync(0.1, fleet.Poses());

        Assert.Equal(0, mission.ActiveEscorts);
    }

    [Fact]
    public async Task Grounded_drones_are_not_used()
    {
        var world = Building();
        AddPerson(world, 6, 5);
        var fleet = new FakeFleet();
        fleet.Add("cf1", 3.0, 3.0, 2.2); // docked
        var mission = new EscortMission(world, fleet);

        await mission.TickAsync(0.1, fleet.Poses());

        Assert.Equal(0, mission.ActiveEscorts);
    }

    [Fact]
    public async Task The_person_is_led_to_the_exit_becomes_safe_and_the_drone_returns_to_its_dock()
    {
        var world = Building();
        var person = AddPerson(world, 6, 5);
        var fleet = TwoDrones();
        var mission = new EscortMission(world, fleet);

        var t = await RunUntil(mission, fleet, () => person.Status == PersonStatus.Safe && !mission.IsEscorting("cf1"));

        Assert.Equal(PersonStatus.Safe, person.Status);
        Assert.True(t < 300, "should finish");
        Assert.InRange(person.X, 0.0, 1.0);   // left exit (0,5) -> x about 0.25
        Assert.Contains("led cf1 #ffffff", fleet.Log);   // guide light on while leading
        Assert.Contains("led cf1 #000000", fleet.Log);   // and off again
        var home = fleet.Poses().Single(p => p.Id == "cf1");
        Assert.InRange(Math.Sqrt(Math.Pow(home.X - 3.0, 2) + Math.Pow(home.Y - 3.0, 2)), 0, 0.5);
    }

    [Fact]
    public async Task The_drone_stays_ahead_and_the_person_waits_for_it()
    {
        var world = Building();
        var person = AddPerson(world, 8, 5);
        var fleet = TwoDrones();
        var mission = new EscortMission(world, fleet);

        var maxGap = 0.0;
        var movedWhileFar = false;
        var lastPos = (person.X, person.Y);
        await RunUntil(mission, fleet, () => person.Status == PersonStatus.Safe, each: _ =>
        {
            var drone = fleet.Poses().Single(p => p.Id == "cf1");
            var gap = Math.Sqrt(Math.Pow(drone.X - person.X, 2) + Math.Pow(drone.Y - person.Y, 2));
            if (person.Status == PersonStatus.Escorted)
            {
                maxGap = Math.Max(maxGap, gap);
                var moved = Math.Abs(person.X - lastPos.X) + Math.Abs(person.Y - lastPos.Y) > 1e-9;
                if (moved && gap > 2.6) movedWhileFar = true; // the person walked although the drone was far away
            }
            lastPos = (person.X, person.Y);
        });

        Assert.Equal(PersonStatus.Safe, person.Status);
        Assert.True(maxGap < 3.5, $"drone and person drifted {maxGap:0.0} m apart");
        Assert.False(movedWhileFar);
    }

    [Fact]
    public async Task Fire_on_the_route_sends_the_person_to_the_other_exit()
    {
        var world = Building();
        var person = AddPerson(world, 6, 5);
        var fleet = TwoDrones();
        var mission = new EscortMission(world, fleet);

        var blocked = false;
        await RunUntil(mission, fleet, () => person.Status == PersonStatus.Safe, each: t =>
        {
            if (!blocked && person.Status == PersonStatus.Escorted)
            {
                blocked = true; // as soon as the escort starts: seal the left exit
                foreach (var cy in new[] { 4, 5, 6 }) world.SetIntensity(HazardType.Fire, 1, cy, 0.8);
            }
        });

        Assert.Equal(PersonStatus.Safe, person.Status);
        Assert.True(person.X > 10.0, $"person ended at x={person.X:0.0}, expected the right exit");
    }

    [Fact]
    public async Task A_second_person_gets_the_second_drone_and_a_third_waits()
    {
        var world = Building();
        AddPerson(world, 6, 5);
        var (x, y) = world.CellCenter(5, 8);
        world.Persons.Add(new Person { Id = "p2", X = x, Y = y, Discovered = true });
        var (x3, y3) = world.CellCenter(17, 8);
        world.Persons.Add(new Person { Id = "p3", X = x3, Y = y3, Discovered = true });
        var fleet = TwoDrones();
        var mission = new EscortMission(world, fleet);

        await mission.TickAsync(0.1, fleet.Poses());

        Assert.Equal(2, mission.ActiveEscorts);
        Assert.Equal(PersonStatus.Trapped, world.Persons[2].Status); // p3 has to wait for a free drone
    }

    [Fact]
    public async Task Low_battery_hands_the_person_to_another_drone_and_the_first_one_flies_home()
    {
        var world = Building();
        var person = AddPerson(world, 6, 5);
        var fleet = TwoDrones();
        var mission = new EscortMission(world, fleet);
        var battery = new BatteryMonitor(mission);

        var low = false;
        var t = 0.0;
        while (t < 300 && person.Status != PersonStatus.Safe)
        {
            if (t > 3 && !low) { fleet.SetBattery("cf1", 0.1); low = true; }
            var poses = fleet.Poses();
            await battery.TickAsync(poses);
            await mission.TickAsync(0.1, poses);
            fleet.Step(0.1);
            t += 0.1;
        }

        Assert.Equal(PersonStatus.Safe, person.Status);
        Assert.Contains("cf1", battery.Recalled);

        for (var i = 0; i < 1500 && mission.ActiveEscorts + (mission.IsReturning("cf1") ? 1 : 0) > 0; i++)
        {
            var poses = fleet.Poses();
            await battery.TickAsync(poses);
            await mission.TickAsync(0.1, poses);
            fleet.Step(0.1);
        }
        var cf1 = fleet.Poses().First(p => p.Id == "cf1");
        Assert.True(Math.Abs(cf1.X - 3.0) < 0.5 && Math.Abs(cf1.Y - 3.0) < 0.5); // cf1 is back at its dock
    }

    [Fact]
    public async Task Without_a_free_drone_the_low_battery_drone_keeps_the_person_company()
    {
        var world = Building();
        AddPerson(world, 6, 5);
        var fleet = new FakeFleet();
        fleet.Add("cf1", 3.0, 3.0, 1.0);
        var mission = new EscortMission(world, fleet);
        var battery = new BatteryMonitor(mission);

        await mission.TickAsync(0.1, fleet.Poses());
        fleet.SetBattery("cf1", 0.1);
        await battery.TickAsync(fleet.Poses());

        Assert.True(mission.IsEscorting("cf1"));
        Assert.False(mission.IsReturning("cf1"));
        Assert.Empty(battery.Recalled);
    }

    [Fact]
    public async Task A_drone_with_a_low_battery_is_not_given_a_new_person()
    {
        var world = Building();
        AddPerson(world, 6, 5);
        var fleet = TwoDrones();
        fleet.SetBattery("cf1", 0.1); // the nearest drone is nearly empty
        var mission = new EscortMission(world, fleet);

        await mission.TickAsync(0.1, fleet.Poses());

        Assert.False(mission.IsEscorting("cf1"));
        Assert.True(mission.IsEscorting("cf2"));
    }

    [Fact]
    public async Task An_idle_drone_with_a_low_battery_simply_flies_home()
    {
        var world = Building();
        var fleet = TwoDrones();
        var mission = new EscortMission(world, fleet);
        var battery = new BatteryMonitor(mission);
        await mission.TickAsync(0.1, fleet.Poses()); // remembers the home positions
        fleet.Add("cf3", 3.0, 3.0, 1.0);
        await mission.TickAsync(0.1, fleet.Poses());

        fleet.SetBattery("cf3", 0.1);
        await battery.TickAsync(fleet.Poses());

        Assert.True(mission.IsReturning("cf3"));
        Assert.Equal(DroneMode.Returning, mission.ModeOf("cf3"));
        Assert.Contains("cf3", battery.Recalled);
    }
}
