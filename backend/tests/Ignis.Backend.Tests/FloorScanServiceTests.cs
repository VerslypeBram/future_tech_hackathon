using Ignis.Backend.DTOs;
using Ignis.Backend.Models.Enums;
using Ignis.Backend.Simulation;
using Xunit;

namespace Ignis.Backend.Tests;

public class FloorScanServiceTests
{
    private static MapDto Hall(int w = 30, int h = 16)
    {
        var cells = new int[w * h];
        for (var y = 0; y < h; y++)
            for (var x = 0; x < w; x++)
                cells[y * w + x] = x == 0 || y == 0 || x == w - 1 || y == h - 1 ? 1 : 0;
        return new MapDto(w, h, 0.5, cells, Array.Empty<RoomDto>(), new List<int[]> { new[] { 2, 2 }, new[] { w - 3, h - 3 } }, Array.Empty<DockDto>());
    }

    [Fact]
    public async Task Every_other_floor_gets_its_own_drones_that_explore_it_and_come_back()
    {
        var service = new FloorScanService(Hall(), new List<(int, MapDto)> { (1, Hall()), (2, Hall()) });
        Assert.Equal(2, service.FloorCount);

        FloorScanOutput last = await service.StepAsync(0.1, Phase.Mapping, 0.0);
        Assert.Equal(2 * FloorScanService.DronesPerFloor, last.Drones.Count);
        Assert.Equal(new[] { "cf4", "cf5", "cf6" }, last.Drones.Where(d => d.Floor == 1).Select(d => d.Id).ToArray());

        for (var i = 0; i < 9000 && !last.Drones.All(d => d.Mode == DroneMode.Docked && service.Done); i++)
            last = await service.StepAsync(0.1, i < 6000 ? Phase.Mapping : Phase.MappingComplete, 0.0);

        Assert.True(service.Done, "the floors must be explored");
        Assert.All(last.Drones, d => Assert.Equal(DroneMode.Docked, d.Mode));
        Assert.True(last.KnownByFloor[1].Length > 300);
        Assert.True(last.KnownByFloor[2].Length > 300);
    }

    [Fact]
    public async Task Back_to_PRE_MAPPING_resets_the_floors()
    {
        var service = new FloorScanService(Hall(), new List<(int, MapDto)> { (1, Hall()) });
        FloorScanOutput o = FloorScanOutputEmpty;
        for (var i = 0; i < 80; i++) o = await service.StepAsync(0.1, Phase.Mapping, 0.0);
        Assert.NotEmpty(o.KnownByFloor[1]);

        var after = await service.StepAsync(0.1, Phase.PreMapping, 0.0);
        Assert.Empty(after.KnownByFloor[1]);
        Assert.False(service.Done);
    }

    [Fact]
    public async Task Without_other_floors_it_is_done_and_empty()
    {
        var service = new FloorScanService(Hall(), Array.Empty<(int, MapDto)>());
        var o = await service.StepAsync(0.1, Phase.Mapping, 0.5);
        Assert.True(o.Done);
        Assert.Empty(o.Drones);
    }

    private static readonly FloorScanOutput FloorScanOutputEmpty =
        new(Array.Empty<FloorDroneState>(), new Dictionary<int, int[]>(), 0, false);
}
