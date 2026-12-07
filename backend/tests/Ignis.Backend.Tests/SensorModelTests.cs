using Ignis.Backend.DTOs;
using Ignis.Backend.Models.Enums;
using Ignis.Backend.Simulation;
using Xunit;

namespace Ignis.Backend.Tests;

public class SensorModelTests
{
    private static World Open(int width = 30)
    {
        var cells = new int[width * 3];
        for (var x = 0; x < width; x++) { cells[x] = 1; cells[2 * width + x] = 1; }
        return new World(new MapDto(width, 3, 1.0, cells, new List<RoomDto>(), new List<int[]>(), new List<DockDto>()));
    }

    private readonly SensorModel _sensors = new();

    [Fact]
    public void Without_hazards_the_reading_is_ambient()
    {
        var r = _sensors.Read(Open(), 5.5, 1.5);
        Assert.Equal(21.0, r.TempC);
        Assert.Equal(0.0, r.CoPpm);
    }

    [Fact]
    public void Temperature_rises_closer_to_a_fire()
    {
        var w = Open();
        w.SetIntensity(HazardType.Fire, 10, 1, 1.0);
        new HazardSimulation(w, 1, new HazardOptions { FireIntervalSeconds = 1000 }).Advance(1.0); // heat around the fire

        var onFire = _sensors.Read(w, 10.5, 1.5).TempC;
        var near = _sensors.Read(w, 11.5, 1.5).TempC;
        var far = _sensors.Read(w, 13.5, 1.5).TempC;
        var away = _sensors.Read(w, 25.5, 1.5).TempC;

        Assert.True(onFire > near && near > far && far > 21.0);
        Assert.Equal(21.0, away);
    }

    [Fact]
    public void Smoke_and_gas_raise_co_and_the_values_are_capped()
    {
        var w = Open();
        w.SetIntensity(HazardType.Smoke, 5, 1, 0.5);
        w.SetIntensity(HazardType.Gas, 8, 1, 1.0);
        w.SetIntensity(HazardType.Heat, 12, 1, 1.0);
        w.SetIntensity(HazardType.Fire, 12, 1, 1.0);

        Assert.Equal(150.0, _sensors.Read(w, 5.5, 1.5).CoPpm);
        Assert.Equal(1000.0, _sensors.Read(w, 8.5, 1.5).CoPpm);
        Assert.InRange(_sensors.Read(w, 12.5, 1.5).TempC, 21.0, 250.0);
    }

    [Fact]
    public void Positions_outside_the_grid_read_ambient()
    {
        var r = _sensors.Read(Open(), -5, 99);
        Assert.Equal(21.0, r.TempC);
        Assert.Equal(0.0, r.CoPpm);
    }
}
