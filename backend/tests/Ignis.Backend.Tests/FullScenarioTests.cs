using System.Text.Json;
using Ignis.Backend.DTOs;
using Ignis.Backend.Drones;
using Ignis.Backend.Interfaces;
using Ignis.Backend.Models.Enums;
using Ignis.Backend.Simulation;
using Xunit;

namespace Ignis.Backend.Tests;

/// <summary>Mapping -> alarm -> escort on the real fallback map with the real MockDroneControl and a manual clock.</summary>
public class FullScenarioTests
{
    private sealed class ManualTime : TimeProvider
    {
        private DateTimeOffset _now = new(2026, 1, 1, 0, 0, 0, TimeSpan.Zero);
        public override DateTimeOffset GetUtcNow() => _now;
        public void Advance(double seconds) => _now = _now.AddSeconds(seconds);
    }

    private sealed class NullRegistry : IDroneRegistry
    {
        public void Register(string id) { }
        public void ApplyTelemetry(TelemetryDto telemetry) { }
        public void CutLink(string id) { }
        public void RestoreAllLinks() { }
        public bool IsHeartbeatCut(string id) => false;
        public DroneLinkInfo? Get(string id) => null;
        public IReadOnlyList<DroneLinkInfo> GetAll() => Array.Empty<DroneLinkInfo>();
        public void Sweep() { }
    }

    private const double Dt = 0.1;

    private static MapDto FallbackMap()
    {
        using var stream = typeof(Program).Assembly.GetManifestResourceStream("Ignis.Backend.fallback-map.json")!;
        return JsonSerializer.Deserialize<MapDto>(stream, new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
    }

    private sealed class Rig
    {
        public required Scenario Scenario;
        public required MockDroneControl Drones;
        public required ManualTime Time;
        public double Seconds;
        public HashSet<string> Cut { get; } = new();
        public World World => Scenario.World;

        public async Task StepAsync()
        {
            await Drones.SendHeartbeatAsync(0, id => Cut.Contains(id), default);
            Drones.Step();
            Time.Advance(Dt);
            Seconds += Dt;
        }
    }

    private static Rig NewRig()
    {
        var map = FallbackMap();
        var time = new ManualTime();
        var drones = new MockDroneControl(new NullRegistry(), null!, time);
        for (var i = 0; i < map.Docks.Count; i++)
            drones.AddDrone($"cf{i + 1}", map.Docks[i].X, map.Docks[i].Y, map.Docks[i].Z);
        return new Rig { Scenario = new Scenario(map, 42), Drones = drones, Time = time };
    }

    private static async Task MapAsync(Rig rig, double max = 900)
    {
        var scanner = new MappingScanner();
        var mission = new MappingMission(rig.World, rig.Drones);
        rig.Drones.Step();
        mission.Start(rig.Drones.Poses());
        while (rig.Seconds < max && !mission.IsComplete)
        {
            var poses = rig.Drones.Poses();
            scanner.Scan(rig.World, poses);
            await mission.TickAsync(poses);
            await rig.StepAsync();
        }
        Assert.True(mission.IsComplete, $"mapping not complete: coverage {rig.World.Coverage:0.00} after {rig.Seconds:0}s");
    }

    [Fact]
    public async Task Mapping_with_mock_drones_reaches_99_percent_coverage()
    {
        var rig = NewRig();
        await MapAsync(rig);
        Assert.True(rig.World.Coverage >= 0.99);
    }

    [Fact]
    public async Task Alarm_then_escort_leads_person_p1_out_of_the_building()
    {
        var rig = NewRig();
        await MapAsync(rig);

        // alarm: fire starts, drones search, the person is found, a drone leads them out
        rig.Scenario.StartFire();
        var map = rig.Scenario.Map;
        var alarm = new AlarmMission(rig.World, map, rig.Drones);
        var escort = new EscortMission(rig.World, rig.Drones);
        var battery = new BatteryMonitor(escort, alarm);
        var detection = new Detection();
        rig.Drones.Step();
        alarm.Start(rig.Drones.Poses());

        var person = rig.World.Persons.Single(p => p.Id == "p1");
        var start = rig.Seconds;
        var wasEscorted = false;
        while (rig.Seconds - start < 900 && person.Status != PersonStatus.Safe)
        {
            var poses = rig.Drones.Poses();
            detection.Detect(rig.World, poses);
            rig.Scenario.Hazards.Advance(Dt);
            await battery.TickAsync(poses);
            await escort.TickAsync(Dt, poses);
            await alarm.TickAsync(poses);
            wasEscorted |= person.Status == PersonStatus.Escorted;
            await rig.StepAsync();
        }

        Assert.True(person.Discovered);
        Assert.True(wasEscorted, "the person was never escorted");
        Assert.Equal(PersonStatus.Safe, person.Status);
    }

    private static IReadOnlyList<DronePose> WithLost(IReadOnlyList<DronePose> poses, HashSet<string> lost)
        => poses.Select(p => lost.Contains(p.Id) ? p with { Lost = true } : p).ToList();

    private static async Task TakeOffAllAsync(Rig rig)
    {
        foreach (var p in rig.Drones.Poses()) await rig.Drones.TakeoffAsync(p.Id, 1.0, 1.5);
        for (var i = 0; i < 30; i++) await rig.StepAsync();
    }

    [Fact]
    public async Task A_lost_drone_hands_its_escort_to_another_drone_and_the_person_still_gets_out()
    {
        var rig = NewRig();
        await TakeOffAllAsync(rig);
        var escort = new EscortMission(rig.World, rig.Drones);
        var monitor = new BatteryMonitor(escort);
        var person = rig.World.Persons.Single(p => p.Id == "p1");
        person.Discovered = true;

        string? first = null;
        var alerts = new List<AlertDto>();
        var start = rig.Seconds;
        while (rig.Seconds - start < 900 && person.Status != PersonStatus.Safe)
        {
            var poses = WithLost(rig.Drones.Poses(), rig.Cut);
            alerts.AddRange(await monitor.TickAsync(poses));
            await escort.TickAsync(Dt, poses);
            if (first is null && poses.Select(p => escort.PersonOf(p.Id)).Any(x => x == "p1"))
            {
                first = poses.First(p => escort.PersonOf(p.Id) == "p1").Id;
                rig.Cut.Add(first); // link to the escorting drone breaks
            }
            await rig.StepAsync();
        }

        Assert.NotNull(first);
        Assert.Equal(PersonStatus.Safe, person.Status);
        var alert = Assert.Single(alerts, a => a.Level == AlertLevel.Warning && a.Text.Contains("verloren"));
        Assert.Contains($"Drone {first} verloren", alert.Text);
        Assert.Contains("neemt over", alert.Text);
        Assert.Contains(first!, monitor.LostHandled);
    }

    [Fact]
    public async Task A_lost_drone_hands_its_search_zones_to_another_drone()
    {
        var rig = NewRig();
        await TakeOffAllAsync(rig);
        var map = rig.Scenario.Map;
        var alarm = new AlarmMission(rig.World, map, rig.Drones);
        var escort = new EscortMission(rig.World, rig.Drones);
        var monitor = new BatteryMonitor(escort, alarm);
        alarm.Start(rig.Drones.Poses());
        var rooms = map.Rooms.Select(r => r.Id).OrderBy(r => r).ToArray();
        var before = alarm.ZonesOf("cf1").Count;
        Assert.True(before > 0, "cf1 should have a zone to lose");

        var alerts = new List<AlertDto>();
        var start = rig.Seconds;
        while (rig.Seconds - start < 900 && !alarm.Done)
        {
            if (rig.Seconds - start > 3) rig.Cut.Add("cf1");
            var poses = WithLost(rig.Drones.Poses(), rig.Cut);
            alerts.AddRange(await monitor.TickAsync(poses));
            await alarm.TickAsync(poses);
            await rig.StepAsync();
        }

        Assert.True(alarm.Done);
        Assert.Empty(alarm.ZonesOf("cf1"));
        var all = alarm.DroneIds.SelectMany(alarm.ZonesOf).OrderBy(z => z).ToArray();
        Assert.Equal(rooms, all); // every zone still has an owner
        Assert.Contains(alerts, a => a.Level == AlertLevel.Warning && a.Text.StartsWith("Drone cf1 verloren, ") && a.Text.EndsWith("neemt over"));
    }
}
