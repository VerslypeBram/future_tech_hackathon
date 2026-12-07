using System.Text.Json;
using Ignis.Backend.DTOs;
using Ignis.Backend.Models.Enums;
using Ignis.Backend.Simulation;
using Xunit;

namespace Ignis.Backend.Tests;

public class ExitFinderTests
{
    /// <summary>A 21-wide hall with an exit at both ends: E at x=0 and x=20.</summary>
    private static World Hall()
    {
        const int w = 21, h = 3;
        var cells = new int[w * h];
        for (var x = 0; x < w; x++) { cells[x] = 1; cells[2 * w + x] = 1; }
        cells[w + 0] = 4;
        cells[w + 20] = 4;
        return new World(new MapDto(w, h, 1.0, cells, new List<RoomDto>(), new List<int[]>(), new List<DockDto>()));
    }

    [Fact]
    public void Lists_all_exits()
    {
        Assert.Equal(new[] { (0, 1), (20, 1) }, ExitFinder.Exits(Hall()));
    }

    [Fact]
    public void Picks_the_nearest_exit_when_everything_is_free()
    {
        var w = Hall();

        var left = ExitFinder.FindBestExit(w, (4, 1), RouteProfile.Civilian)!;
        var right = ExitFinder.FindBestExit(w, (15, 1), RouteProfile.Civilian)!;

        Assert.Equal((0, 1), left.Goal);
        Assert.Equal((20, 1), right.Goal);
    }

    [Fact]
    public void An_exit_on_fire_is_not_free_so_the_other_exit_is_used()
    {
        var w = Hall();
        w.SetIntensity(HazardType.Fire, 0, 1, 0.5);

        var path = ExitFinder.FindBestExit(w, (4, 1), RouteProfile.Civilian)!;

        Assert.Equal((20, 1), path.Goal);
        Assert.Single(ExitFinder.FreeExits(w, CostProfiles.For(w, RouteProfile.Civilian)));
    }

    [Fact]
    public void Heavy_smoke_makes_the_far_exit_cheaper_than_the_near_one()
    {
        var w = Hall();
        for (var x = 1; x <= 3; x++) w.SetIntensity(HazardType.Smoke, x, 1, 0.9); // smoke between start and left exit

        var civ = ExitFinder.FindBestExit(w, (5, 1), RouteProfile.Civilian)!;

        Assert.Equal((20, 1), civ.Goal);
    }

    [Fact]
    public void Returns_null_when_no_exit_is_free_or_reachable()
    {
        var w = Hall();
        w.SetIntensity(HazardType.Fire, 0, 1, 1);
        w.SetIntensity(HazardType.Fire, 20, 1, 1);
        Assert.Null(ExitFinder.FindBestExit(w, (10, 1), RouteProfile.Civilian));

        var walled = Hall();
        walled.SetIntensity(HazardType.Fire, 9, 1, 1); // fire in the corridor cuts the hall in two
        var path = ExitFinder.FindBestExit(walled, (5, 1), RouteProfile.Civilian)!;
        Assert.Equal((0, 1), path.Goal); // still reaches the exit on its own side
        walled.SetIntensity(HazardType.Fire, 4, 1, 1);
        walled.SetIntensity(HazardType.Fire, 6, 1, 1);
        Assert.Null(ExitFinder.FindBestExit(walled, (5, 1), RouteProfile.Civilian)); // sealed in
    }

    [Fact]
    public void Works_on_the_real_fallback_map_with_its_two_exits()
    {
        using var stream = typeof(Program).Assembly.GetManifestResourceStream("Ignis.Backend.fallback-map.json")!;
        var map = JsonSerializer.Deserialize<MapDto>(stream, new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
        var scenario = new Scenario(map, 1);
        var (px, py) = scenario.World.CellOf(scenario.World.Persons[0].X, scenario.World.Persons[0].Y);

        var path = ExitFinder.FindBestExit(scenario.World, (px, py), RouteProfile.Civilian);

        Assert.NotNull(path);
        Assert.Contains(path!.Goal, new[] { (0, 12), (39, 12) });
    }
}
