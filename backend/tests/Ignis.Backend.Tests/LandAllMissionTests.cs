using Ignis.Backend.Models.Enums;
using Ignis.Backend.Simulation;
using Xunit;

namespace Ignis.Backend.Tests;

public class LandAllMissionTests
{
    [Fact]
    public async Task Every_airborne_drone_lands_at_its_current_position()
    {
        var fleet = new FakeFleet();
        fleet.Add("cf1", 3, 4, 1.0);
        fleet.Add("cf2", 7, 2, 1.0);
        fleet.Add("cf3", 1, 1, 0.0); // still on the dock
        var mission = new LandAllMission(fleet, 1.0);

        await mission.TriggerAsync(fleet.Poses());
        for (var i = 0; i < 30; i++) fleet.Step(0.1);

        Assert.Equal(new[] { "cf1", "cf2" }, mission.Landing.OrderBy(i => i).ToArray());
        Assert.DoesNotContain(fleet.Log, l => l.StartsWith("go_to"));
        Assert.DoesNotContain("land cf3", fleet.Log);
        var poses = fleet.Poses().ToDictionary(p => p.Id);
        Assert.Equal(3, poses["cf1"].X, 3); Assert.Equal(4, poses["cf1"].Y, 3);
        Assert.Equal(7, poses["cf2"].X, 3); Assert.Equal(2, poses["cf2"].Y, 3);
        Assert.True(mission.Done(fleet.Poses()));
        Assert.Equal(DroneMode.Landing, mission.ModeOf("cf1"));
    }

    [Fact]
    public async Task Triggering_twice_sends_land_only_once_per_drone()
    {
        var fleet = new FakeFleet();
        fleet.Add("cf1", 3, 4, 1.0);
        var mission = new LandAllMission(fleet);

        await mission.TriggerAsync(fleet.Poses());
        await mission.TriggerAsync(fleet.Poses());

        Assert.Single(fleet.Log, l => l == "land cf1");
    }
}
