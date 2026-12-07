using System.Diagnostics;
using System.Text.Json;
using Ignis.Backend.DTOs;
using Ignis.Backend.Models.Enums;
using Ignis.Backend.Simulation;
using Xunit;

namespace Ignis.Backend.Tests;

public class RouterPerformanceTests
{
    [Fact]
    public void A_path_on_the_40_by_24_building_takes_less_than_5_ms()
    {
        using var stream = typeof(Program).Assembly.GetManifestResourceStream("Ignis.Backend.fallback-map.json")!;
        var map = JsonSerializer.Deserialize<MapDto>(stream, new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
        var scenario = new Scenario(map, 1);
        scenario.StartFire();
        scenario.Hazards.Advance(30); // some fire, smoke and heat to cost

        var world = scenario.World;
        var start = world.CellOf(world.Persons[0].X, world.Persons[0].Y);
        var cost = CostProfiles.For(world, RouteProfile.Civilian);
        var exits = ExitFinder.FreeExits(world, cost);

        Router.FindPath(world, start, exits, cost); // warm-up (JIT)

        const int runs = 50;
        var sw = Stopwatch.StartNew();
        for (var i = 0; i < runs; i++) Router.FindPath(world, start, exits, cost);
        sw.Stop();

        var avgMs = sw.Elapsed.TotalMilliseconds / runs;
        Assert.True(avgMs < 5.0, $"average {avgMs:0.00} ms per path");
    }
}
