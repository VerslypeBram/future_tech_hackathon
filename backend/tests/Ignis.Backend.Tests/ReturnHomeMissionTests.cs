using Ignis.Backend.DTOs;
using Ignis.Backend.Models.Enums;
using Ignis.Backend.Simulation;
using Xunit;

namespace Ignis.Backend.Tests;

public class ReturnHomeMissionTests
{
    private static World Hall()
    {
        const int w = 30, h = 16;
        var cells = new int[w * h];
        for (var y = 0; y < h; y++)
            for (var x = 0; x < w; x++)
                cells[y * w + x] = x == 0 || y == 0 || x == w - 1 || y == h - 1 ? 1 : 0;
        return new World(new MapDto(w, h, 0.5, cells, new List<RoomDto>(), new List<int[]>(), new List<DockDto>()));
    }

    [Fact]
    public async Task Flying_drones_fly_back_to_their_dock_and_land_there()
    {
        var fleet = new FakeFleet();
        fleet.Add("cf1", 12.0, 6.0, 1.0); // flying
        fleet.Add("cf2", 2.0, 2.0, 0.0);  // already down
        var homes = new Dictionary<string, (double X, double Y, double Z)> { ["cf1"] = (2.0, 3.0, 1.8), ["cf2"] = (2.0, 2.0, 0.0) };
        var mission = new ReturnHomeMission(Hall(), fleet, homes, 2.0);

        for (var i = 0; i < 600 && !mission.AllDocked; i++)
        {
            await mission.TickAsync(fleet.Poses());
            fleet.Step(0.1);
        }

        Assert.True(mission.AllDocked);
        Assert.Equal(DroneMode.Docked, mission.ModeOf("cf1"));
        Assert.Contains("land cf1", fleet.Log);
        Assert.DoesNotContain("land cf2", fleet.Log);
        var cf1 = fleet.Poses().Single(p => p.Id == "cf1");
        Assert.InRange(Math.Abs(cf1.X - 2.0) + Math.Abs(cf1.Y - 3.0), 0, 0.2);
    }
}
