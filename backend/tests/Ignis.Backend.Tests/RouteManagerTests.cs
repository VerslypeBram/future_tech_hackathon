using Ignis.Backend.DTOs;
using Ignis.Backend.Models.Enums;
using Ignis.Backend.Simulation;
using Xunit;

namespace Ignis.Backend.Tests;

public class RouteManagerTests
{
    /// <summary>A 31-wide, 3-high hall with an exit at both ends (x=0 and x=30), cells of 1 m.</summary>
    private static World Hall()
    {
        const int w = 31, h = 3;
        var cells = new int[w * h];
        for (var x = 0; x < w; x++) { cells[x] = 1; cells[2 * w + x] = 1; }
        cells[w + 0] = 4;
        cells[w + 30] = 4;
        return new World(new MapDto(w, h, 1.0, cells, new List<RoomDto>(), new List<int[]>(), new List<DockDto>()));
    }

    private static RouteRequest Escort(double x = 10.5, string id = "r1")
        => new(id, RouteKind.Escort, "cf2", RouteProfile.Civilian, x, 1.5);

    [Fact]
    public void Added_route_is_computed_and_exposed_in_the_contract_format()
    {
        var w = Hall();
        var rm = new RouteManager(w);

        rm.Add(Escort());

        var route = Assert.Single(rm.Routes());
        Assert.Equal("r1", route.Id);
        Assert.Equal(RouteKind.Escort, route.Kind);
        Assert.Equal("cf2", route.DroneId);
        Assert.Equal(new[] { 10.5, 1.5 }, route.Points[0]);
        Assert.Equal(new[] { 0.5, 1.5 }, route.Points[^1]); // nearest exit is on the left
    }

    [Fact]
    public void Blocking_the_corridor_flips_the_route_to_the_other_exit_and_alerts()
    {
        var w = Hall();
        var rm = new RouteManager(w);
        rm.Add(Escort());
        Assert.Equal(0.5, rm.Routes()[0].Points[^1][0]);

        // fire in the corridor between the person and the left exit
        w.SetIntensity(HazardType.Fire, 5, 1, 0.6);
        var alerts = rm.Tick();

        var alert = Assert.Single(alerts);
        Assert.Equal("Route gewijzigd", alert.Text);
        Assert.Equal(AlertLevel.Warning, alert.Level);
        Assert.Equal("cf2", alert.TargetId);
        Assert.Equal(30.5, rm.Routes()[0].Points[^1][0]); // now the right exit
    }

    [Fact]
    public void No_alert_and_no_recompute_when_nothing_changed()
    {
        var w = Hall();
        var rm = new RouteManager(w);
        rm.Add(Escort());

        Assert.Empty(rm.Tick());
        Assert.Empty(rm.Tick());
    }

    [Fact]
    public void A_small_change_does_not_alert_but_updates_the_route()
    {
        var w = Hall();
        var rm = new RouteManager(w);
        rm.Add(Escort(x: 10.5));

        // light smoke far away from the route and the same exit: nothing significant
        w.SetIntensity(HazardType.Smoke, 25, 1, 0.1);

        Assert.Empty(rm.Tick());
        Assert.Equal(0.5, rm.Routes()[0].Points[^1][0]);
    }

    [Fact]
    public void Heavy_smoke_on_the_short_side_makes_the_route_change()
    {
        var w = Hall();
        var rm = new RouteManager(w);
        rm.Add(Escort(x: 12.5));

        for (var x = 2; x <= 8; x++) w.SetIntensity(HazardType.Smoke, x, 1, 0.9);
        var alerts = rm.Tick();

        Assert.Single(alerts);
        Assert.Equal(30.5, rm.Routes()[0].Points[^1][0]);
    }

    [Fact]
    public void Fully_blocked_routes_alert_once_and_come_back_with_a_change_alert()
    {
        var w = Hall();
        var rm = new RouteManager(w);
        rm.Add(Escort(x: 15.5));

        w.SetIntensity(HazardType.Fire, 10, 1, 1);
        w.SetIntensity(HazardType.Fire, 20, 1, 1);
        var blocked = rm.Tick();
        Assert.Equal("Route geblokkeerd", Assert.Single(blocked).Text);
        Assert.Equal(AlertLevel.Critical, blocked[0].Level);
        Assert.Empty(rm.Routes());

        w.SetIntensity(HazardType.Smoke, 1, 1, 0.1); // another hazard change while still blocked: no repeat
        Assert.Empty(rm.Tick());

        w.SetIntensity(HazardType.Fire, 10, 1, 0);
        var back = rm.Tick();
        Assert.Equal("Route gewijzigd", Assert.Single(back).Text);
        Assert.Single(rm.Routes());
    }

    [Fact]
    public void Moving_the_start_replans_from_the_new_position()
    {
        var w = Hall();
        var rm = new RouteManager(w);
        rm.Add(Escort(x: 10.5));

        rm.MoveStart("r1", 20.5, 1.5); // closer to the right exit
        var alerts = rm.Tick();

        Assert.Single(alerts);
        Assert.Equal(30.5, rm.Routes()[0].Points[^1][0]);
        Assert.Equal(20.5, rm.Routes()[0].Points[0][0]);
    }

    [Fact]
    public void Fixed_goal_routes_work_and_can_be_removed()
    {
        var w = Hall();
        var rm = new RouteManager(w);
        rm.Add(new RouteRequest("f1", RouteKind.Firefighter, "cf3", RouteProfile.Firefighter, 0.5, 1.5, Goal: (12, 1)));

        Assert.Equal(new[] { 12.5, 1.5 }, rm.Routes()[0].Points[^1]);
        Assert.True(rm.Remove("f1"));
        Assert.Empty(rm.Routes());
    }

    [Fact]
    public void Deviation_is_zero_for_equal_routes_and_grows_with_the_gap()
    {
        var a = new[] { (0.0, 0.0), (10.0, 0.0) };
        var b = new[] { (0.0, 0.0), (10.0, 3.0) };

        Assert.Equal(0, RouteManager.Deviation(a, a), 6);
        Assert.True(RouteManager.Deviation(a, b) > 2.0);
    }
}
