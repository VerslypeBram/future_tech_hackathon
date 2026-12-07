using Ignis.Backend.DTOs;
using Ignis.Backend.Models.Enums;
using Ignis.Backend.Simulation;
using Xunit;

namespace Ignis.Backend.Tests;

public class CostProfileTests
{
    private static World Open(int width = 9, int height = 5)
    {
        var cells = new int[width * height];
        return new World(new MapDto(width, height, 1.0, cells, new List<RoomDto>(), new List<int[]>(), new List<DockDto>()));
    }

    [Theory]
    [InlineData(RouteProfile.Civilian)]
    [InlineData(RouteProfile.Firefighter)]
    public void Clear_cells_cost_one_and_fire_is_always_blocked(RouteProfile profile)
    {
        var w = Open();
        w.SetIntensity(HazardType.Fire, 3, 2, 0.2);
        var cost = CostProfiles.For(w, profile);

        Assert.Equal(1.0, cost(0, 0));
        Assert.True(double.IsPositiveInfinity(cost(3, 2)));
    }

    [Fact]
    public void Civilian_pays_much_more_for_smoke_and_heat_than_a_firefighter()
    {
        var w = Open();
        w.SetIntensity(HazardType.Smoke, 1, 1, 0.5);
        w.SetIntensity(HazardType.Heat, 2, 1, 0.5);

        var civ = CostProfiles.For(w, RouteProfile.Civilian);
        var ff = CostProfiles.For(w, RouteProfile.Firefighter);

        Assert.True(civ(1, 1) > ff(1, 1) * 2.5);
        Assert.True(civ(2, 1) > ff(2, 1) * 3);
        Assert.True(civ(1, 1) > 5);
    }

    [Fact]
    public void Light_smoke_is_cheap_for_firefighters_but_heavy_smoke_is_not()
    {
        var w = Open();
        w.SetIntensity(HazardType.Smoke, 1, 1, 0.1);
        w.SetIntensity(HazardType.Smoke, 2, 1, 1.0);
        var ff = CostProfiles.For(w, RouteProfile.Firefighter);

        Assert.InRange(ff(1, 1), 1.0, 1.3);
        Assert.True(ff(2, 1) > 5);
    }

    [Fact]
    public void Cost_grows_with_intensity()
    {
        var w = Open();
        w.SetIntensity(HazardType.Smoke, 1, 1, 0.2);
        w.SetIntensity(HazardType.Smoke, 2, 1, 0.8);
        var cost = CostProfiles.For(w, RouteProfile.Civilian);

        Assert.True(cost(2, 1) > cost(1, 1));
        Assert.True(cost(1, 1) > 1.0);
    }

    [Fact]
    public void Known_only_ignores_hazards_that_are_not_discovered()
    {
        var w = Open();
        w.SetIntensity(HazardType.Fire, 4, 2, 1.0);
        w.SetIntensity(HazardType.Smoke, 5, 2, 0.9);
        w.MarkDiscovered(HazardType.Smoke, 5, 2);

        var known = CostProfiles.For(w, RouteProfile.Civilian, knownOnly: true);
        var truth = CostProfiles.For(w, RouteProfile.Civilian);

        Assert.Equal(1.0, known(4, 2));                            // undiscovered fire is not known
        Assert.True(double.IsPositiveInfinity(truth(4, 2)));
        Assert.True(known(5, 2) > 1.0);                            // discovered smoke counts
    }

    [Fact]
    public void Civilians_detour_around_smoke_but_firefighters_take_the_short_way()
    {
        var w = Open(11, 5);
        for (var y = 1; y <= 3; y++) w.SetIntensity(HazardType.Smoke, 5, y, 0.3); // light smoke in the middle rows

        var civ = Router.FindPath(w, (0, 2), new[] { (10, 2) }, CostProfiles.For(w, RouteProfile.Civilian))!;
        var ff = Router.FindPath(w, (0, 2), new[] { (10, 2) }, CostProfiles.For(w, RouteProfile.Firefighter))!;

        Assert.DoesNotContain(civ.Cells, c => c.Cx == 5 && c.Cy is >= 1 and <= 3); // goes around via row 0 or 4
        Assert.Contains(ff.Cells, c => c.Cx == 5 && c.Cy == 2);                     // straight through
        Assert.True(civ.Cells.Count >= ff.Cells.Count);
    }
}
