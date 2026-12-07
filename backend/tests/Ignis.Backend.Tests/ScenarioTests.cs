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

public class ScenarioIgniteResetTests
{
    private static MapDto FallbackMap()
    {
        using var stream = typeof(Program).Assembly.GetManifestResourceStream("Ignis.Backend.fallback-map.json")!;
        return JsonSerializer.Deserialize<MapDto>(stream, new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
    }

    private static string Fingerprint(Scenario s) => JsonSerializer.Serialize(new
    {
        h = s.World.ToHazardDtos(),
        p = s.World.ToPersonDtos(),
        phase = s.World.Phase
    });

    [Fact]
    public void Ignite_adds_fire_on_open_cells_anywhere_and_rejects_walls()
    {
        var s = new Scenario(FallbackMap(), 1);

        Assert.True(s.Ignite(5, 5));            // inside room 1
        Assert.True(s.World.HasHazard(HazardType.Fire, 5, 5));
        Assert.False(s.Ignite(0, 0));           // wall corner
        Assert.False(s.Ignite(-3, 4));          // outside
        Assert.False(s.World.HasHazard(HazardType.Fire, 0, 0));
    }

    [Fact]
    public void Ignited_fire_spreads_while_live()
    {
        var s = new Scenario(FallbackMap(), 1);
        s.Ignite(5, 5);
        var before = s.World.Hazards(HazardType.Fire).Count();
        s.Hazards.Advance(30);
        Assert.True(s.World.Hazards(HazardType.Fire).Count() > before);
    }

    [Fact]
    public void Extinguish_puts_out_every_fire_and_its_heat()
    {
        var s = new Scenario(FallbackMap(), 1);
        s.Ignite(5, 5);
        s.Hazards.Advance(30);
        Assert.NotEmpty(s.World.Hazards(HazardType.Fire));
        var version = s.World.HazardVersion;

        s.Extinguish();

        Assert.Empty(s.World.Hazards(HazardType.Fire));
        Assert.Empty(s.World.Hazards(HazardType.Heat));
        Assert.True(s.World.HazardVersion > version);
        s.Hazards.Advance(30); // nothing left to spread or heat up
        Assert.Empty(s.World.Hazards(HazardType.Fire));
        Assert.Empty(s.World.Hazards(HazardType.Heat));
    }

    [Fact]
    public void Reset_restores_the_initial_scenario()
    {
        var s = new Scenario(FallbackMap(), 9);
        var initial = Fingerprint(s);

        s.World.Phase = Phase.Alarm;
        s.StartFire();
        s.Ignite(5, 5);
        s.World.Persons[0].Status = PersonStatus.Escorted;
        s.Hazards.Advance(45);
        Assert.NotEqual(initial, Fingerprint(s));

        s.Reset();
        Assert.Equal(initial, Fingerprint(s));
    }

    [Fact]
    public void After_reset_the_course_is_identical_to_a_fresh_run()
    {
        string Run(Scenario s)
        {
            s.StartFire();
            s.Hazards.Advance(60);
            return Fingerprint(s);
        }

        var fresh = Run(new Scenario(FallbackMap(), 9));

        var s2 = new Scenario(FallbackMap(), 9);
        s2.StartFire();
        s2.Ignite(5, 5);
        s2.Hazards.Advance(37.3); // dirty the RNG and timers
        s2.Reset();

        Assert.Equal(fresh, Run(s2));
    }
}
