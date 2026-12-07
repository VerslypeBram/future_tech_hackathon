using System.Text.Json;
using Ignis.Backend.DTOs;
using Ignis.Backend.Models.Enums;
using Ignis.Backend.Simulation;
using Xunit;

namespace Ignis.Backend.Tests;

public class HazardSimulationTests
{
    /// <summary>One long corridor (width x 3) with a wall border; optional door column.</summary>
    private static World Corridor(int width = 30, int doorAt = -1)
    {
        var cells = new int[width * 3];
        for (var x = 0; x < width; x++) { cells[x] = 1; cells[2 * width + x] = 1; }
        for (var x = 0; x < width; x++) cells[width + x] = 0;
        cells[width] = 1; cells[width + width - 1] = 1;
        if (doorAt >= 0) cells[width + doorAt] = 2;
        return new World(new MapDto(width, 3, 0.5, cells, new List<RoomDto>(), new List<int[]>(), new List<DockDto>()));
    }

    private static int MaxX(World w, HazardType t)
        => w.Hazards(t).Select(h => h.Cx).DefaultIfEmpty(-1).Max();

    private static string Fingerprint(World w) => JsonSerializer.Serialize(w.ToHazardDtos());

    [Fact]
    public void Fire_spreads_to_neighbouring_floor_cells_every_n_seconds()
    {
        var w = Corridor();
        w.SetIntensity(HazardType.Fire, 5, 1, 0.5);
        var sim = new HazardSimulation(w, 1, new HazardOptions { FireSpreadChance = 1.0, FireIntervalSeconds = 3 });

        sim.Advance(2.9);
        Assert.Equal(5, MaxX(w, HazardType.Fire)); // nothing yet

        sim.Advance(0.2);
        Assert.Equal(6, MaxX(w, HazardType.Fire)); // one step: 1 cell further
        Assert.True(w.HasHazard(HazardType.Fire, 4, 1));
    }

    [Fact]
    public void Fire_never_enters_walls_or_windows()
    {
        var map = new MapDto(5, 5,
            0.5,
            new[]
            {
                1, 1, 1, 1, 1,
                1, 0, 0, 3, 1,
                1, 0, 0, 0, 1,
                1, 0, 0, 0, 1,
                1, 1, 1, 1, 1
            },
            new List<RoomDto>(), new List<int[]>(), new List<DockDto>());
        var w = new World(map);
        w.SetIntensity(HazardType.Fire, 1, 1, 1);
        var sim = new HazardSimulation(w, 3, new HazardOptions { FireSpreadChance = 1.0 });

        sim.Advance(120);

        foreach (var type in World.HazardTypes)
            foreach (var (cx, cy, _) in w.Hazards(type))
                Assert.NotEqual(CellType.Wall, w.CellAt(cx, cy));
        Assert.False(w.HasHazard(HazardType.Fire, 3, 1)); // window
        Assert.True(w.HasHazard(HazardType.Fire, 3, 3));  // floor reached
    }

    [Fact]
    public void Doors_slow_fire_down()
    {
        // door at x=8: with factor 0 the fire never crosses, with factor 1 it does
        var blocked = Corridor(20, doorAt: 8);
        blocked.SetIntensity(HazardType.Fire, 5, 1, 1);
        new HazardSimulation(blocked, 1, new HazardOptions { FireSpreadChance = 1.0, DoorFireFactor = 0.0 }).Advance(120);
        Assert.False(blocked.HasHazard(HazardType.Fire, 8, 1));
        Assert.False(blocked.HasHazard(HazardType.Fire, 9, 1));

        var open = Corridor(20, doorAt: 8);
        open.SetIntensity(HazardType.Fire, 5, 1, 1);
        new HazardSimulation(open, 1, new HazardOptions { FireSpreadChance = 1.0, DoorFireFactor = 1.0 }).Advance(120);
        Assert.True(open.HasHazard(HazardType.Fire, 9, 1));

        // default: a door takes longer than floor on average
        var slow = Corridor(20, doorAt: 8);
        var flat = Corridor(20);
        slow.SetIntensity(HazardType.Fire, 5, 1, 1);
        flat.SetIntensity(HazardType.Fire, 5, 1, 1);
        new HazardSimulation(slow, 7).Advance(30);
        new HazardSimulation(flat, 7).Advance(30);
        Assert.True(MaxX(slow, HazardType.Fire) <= MaxX(flat, HazardType.Fire));
    }

    [Fact]
    public void Smoke_spreads_faster_than_fire_and_gets_thinner()
    {
        var w = Corridor();
        w.SetIntensity(HazardType.Fire, 3, 1, 0.8);
        var sim = new HazardSimulation(w, 1, new HazardOptions { FireSpreadChance = 0.5 });

        sim.Advance(9);

        var fireFront = MaxX(w, HazardType.Fire);
        var smokeFront = MaxX(w, HazardType.Smoke);
        Assert.True(smokeFront > fireFront, $"smoke front {smokeFront} should pass fire front {fireFront}");
        Assert.True(w.GetIntensity(HazardType.Smoke, smokeFront, 1) < w.GetIntensity(HazardType.Smoke, 3, 1));
    }

    [Fact]
    public void Heat_surrounds_the_fire_and_fades_with_distance()
    {
        var w = Corridor();
        w.SetIntensity(HazardType.Fire, 10, 1, 1.0);
        var sim = new HazardSimulation(w, 1, new HazardOptions { FireIntervalSeconds = 1000 }); // no spread
        sim.Advance(1.0); // one smoke step -> heat updated

        var at0 = w.GetIntensity(HazardType.Heat, 10, 1);
        var at1 = w.GetIntensity(HazardType.Heat, 11, 1);
        var at3 = w.GetIntensity(HazardType.Heat, 13, 1);
        Assert.True(at0 > at1 && at1 > at3 && at3 > 0);
        Assert.Equal(0, w.GetIntensity(HazardType.Heat, 20, 1));
    }

    [Fact]
    public void Same_seed_gives_the_same_hazards_and_other_seed_differs()
    {
        string Run(int seed)
        {
            var w = Corridor(40, doorAt: 20);
            w.SetIntensity(HazardType.Fire, 5, 1, 0.5);
            new HazardSimulation(w, seed).Advance(60);
            return Fingerprint(w);
        }

        Assert.Equal(Run(42), Run(42));
        Assert.NotEqual(Run(42), Run(43));
    }

    [Fact]
    public void Advance_in_small_or_big_steps_gives_the_same_result()
    {
        string Run(double dt)
        {
            var w = Corridor(40);
            w.SetIntensity(HazardType.Fire, 5, 1, 0.5);
            var sim = new HazardSimulation(w, 5);
            for (var t = 0.0; t < 30 - 1e-9; t += dt) sim.Advance(dt);
            return Fingerprint(w);
        }

        Assert.Equal(Run(0.1), Run(1.0));
    }
}
