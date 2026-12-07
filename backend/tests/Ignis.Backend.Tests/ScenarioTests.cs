using System.Text.Json;
using Ignis.Backend.DTOs;
using Ignis.Backend.Models.Enums;
using Ignis.Backend.Simulation;
using Xunit;

namespace Ignis.Backend.Tests;

public class ScenarioTests
{
    private static MapDto FallbackMap()
    {
        using var stream = typeof(Program).Assembly.GetManifestResourceStream("Ignis.Backend.fallback-map.json")!;
        return JsonSerializer.Deserialize<MapDto>(stream, new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
    }

    private static bool InRoom(MapDto map, string id, int cx, int cy)
        => map.Rooms.Single(r => r.Id == id).Cells.Any(c => c[0] == cx && c[1] == cy);

    [Fact]
    public void Person_p1_is_trapped_in_room_3()
    {
        var map = FallbackMap();
        var s = new Scenario(map, 42);

        var p = Assert.Single(s.World.Persons);
        Assert.Equal("p1", p.Id);
        Assert.Equal(PersonStatus.Trapped, p.Status);
        Assert.False(p.Discovered);

        var (cx, cy) = s.World.CellOf(p.X, p.Y);
        Assert.True(InRoom(map, "room3", cx, cy));
    }

    [Fact]
    public void Fire_starts_at_the_back_of_the_lab_when_the_alarm_goes_off()
    {
        var map = FallbackMap();
        var s = new Scenario(map, 42);

        Assert.Empty(s.World.Hazards(HazardType.Fire)); // nothing burns before the alarm
        Assert.True(InRoom(map, "lab", s.FireStartCell.Cx, s.FireStartCell.Cy));

        s.StartFire();
        var fire = Assert.Single(s.World.Hazards(HazardType.Fire));
        Assert.Equal((s.FireStartCell.Cx, s.FireStartCell.Cy), (fire.Cx, fire.Cy));
    }

    [Fact]
    public void Scenario_is_deterministic_for_the_same_seed()
    {
        string Run(int seed)
        {
            var s = new Scenario(FallbackMap(), seed);
            s.StartFire();
            s.Hazards.Advance(60);
            return JsonSerializer.Serialize(s.World.ToHazardDtos());
        }

        Assert.Equal(Run(7), Run(7));
    }

    [Fact]
    public void Missing_rooms_give_a_clear_error()
    {
        var map = FallbackMap() with { Rooms = new List<RoomDto>() };
        var ex = Assert.Throws<InvalidOperationException>(() => new Scenario(map, 1));
        Assert.Contains("room3", ex.Message);
    }
}
