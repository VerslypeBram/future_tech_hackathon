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
        public World World => Scenario.World;

        public async Task StepAsync()
        {
            await Drones.SendHeartbeatAsync(0, _ => false, default);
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
}
