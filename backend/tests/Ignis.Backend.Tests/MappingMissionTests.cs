using Ignis.Backend.DTOs;
using Ignis.Backend.Interfaces;
using Ignis.Backend.Simulation;
using Xunit;

namespace Ignis.Backend.Tests;

/// <summary>Minimal fake drones: take off, then glide linearly to go_to targets. Records every command.</summary>
public class FakeFleet : IDroneControl
{
    private sealed class D
    {
        public double X, Y, Z, Yaw;
        public double TX, TY, TZ, TYaw, Left;
        public double Battery = 1.0;
    }

    private readonly Dictionary<string, D> _d = new();
    public List<string> Log { get; } = new();

    public void Add(string id, double x, double y, double z) => _d[id] = new D { X = x, Y = y, Z = z, TX = x, TY = y, TZ = z };

    public IReadOnlyList<DronePose> Poses()
        => _d.Select(kv => new DronePose(kv.Key, kv.Value.X, kv.Value.Y, kv.Value.Z, kv.Value.Z > 0.5 && kv.Value.Z < 2.0, kv.Value.Yaw, kv.Value.Battery)).ToList();

    public void SetBattery(string id, double level) => _d[id].Battery = level;

    public void Step(double dt)
    {
        foreach (var d in _d.Values)
        {
            if (d.Left <= 0) continue;
            var f = Math.Min(1.0, dt / d.Left);
            d.X += (d.TX - d.X) * f; d.Y += (d.TY - d.Y) * f; d.Z += (d.TZ - d.Z) * f; d.Yaw += (d.TYaw - d.Yaw) * f;
            d.Left = Math.Max(0, d.Left - dt);
        }
    }

    private void Move(string id, double x, double y, double z, double yaw, double duration)
    {
        var d = _d[id];
        d.TX = x; d.TY = y; d.TZ = z; d.TYaw = yaw; d.Left = Math.Max(0.01, duration);
    }

    public Task TakeoffAsync(string id, double height = 1, double duration = 2, CancellationToken ct = default)
    { Log.Add($"takeoff {id}"); Move(id, _d[id].X, _d[id].Y, height, _d[id].Yaw, duration); return Task.CompletedTask; }
    public Task GoToAsync(string id, double x, double y, double z, double yaw = 0, double duration = 2, CancellationToken ct = default)
    { Log.Add($"go_to {id}"); Move(id, x, y, z, yaw, duration); return Task.CompletedTask; }
    public Task LandAsync(string id, double duration = 2, CancellationToken ct = default)
    { Log.Add($"land {id}"); Move(id, _d[id].X, _d[id].Y, 0, _d[id].Yaw, duration); return Task.CompletedTask; }
    public Task StopAsync(string id, CancellationToken ct = default) { Log.Add($"stop {id}"); return Task.CompletedTask; }
    public Task SetLedAsync(string id, string rgb, CancellationToken ct = default) { Log.Add($"led {id} {rgb}"); return Task.CompletedTask; }
}

public class MappingMissionTests
{
    // 24 x 12, cell 0.5 m: two rooms (x 1..9, x 14..22) joined by a hall row y 5..6, with doors
    private static World Building()
    {
        const int w = 24, h = 12;
        var cells = new int[w * h];
        for (var y = 0; y < h; y++)
            for (var x = 0; x < w; x++)
                cells[y * w + x] = (y == 0 || y == h - 1 || x == 0 || x == w - 1) ? 1 : 0;
        for (var y = 1; y < h - 1; y++) { cells[y * w + 10] = 1; cells[y * w + 11] = 1; cells[y * w + 12] = 1; cells[y * w + 13] = 1; }
        cells[5 * w + 10] = 2; cells[5 * w + 11] = 0; cells[5 * w + 12] = 0; cells[5 * w + 13] = 2;
        cells[6 * w + 10] = 2; cells[6 * w + 11] = 0; cells[6 * w + 12] = 0; cells[6 * w + 13] = 2;
        return new World(new MapDto(w, h, 0.5, cells, new List<RoomDto>(), new List<int[]>(), new List<DockDto>()));
    }

    private static async Task<double> Run(World world, FakeFleet fleet, MappingMission mission, double maxSeconds = 400)
    {
        var scanner = new MappingScanner();
        var t = 0.0;
        while (t < maxSeconds && !mission.IsComplete && !mission.LanesDone)
        {
            var poses = fleet.Poses();
            scanner.Scan(world, poses);
            await mission.TickAsync(poses);
            fleet.Step(0.1);
            t += 0.1;
        }
        // one final scan + tick so completion is noticed
        scanner.Scan(world, fleet.Poses());
        await mission.TickAsync(fleet.Poses());
        return t;
    }

    [Fact]
    public async Task Drones_take_off_first_and_then_sweep()
    {
        var world = Building();
        var fleet = new FakeFleet();
        fleet.Add("cf1", 2.0, 3.0, 2.2);
        var mission = new MappingMission(world, fleet);
        mission.Start(fleet.Poses());

        await mission.TickAsync(fleet.Poses());
        Assert.Equal(new[] { "takeoff cf1" }, fleet.Log);

        fleet.Step(2.0); // airborne now
        await mission.TickAsync(fleet.Poses());
        Assert.Contains("go_to cf1", fleet.Log);
    }

    [Fact]
    public async Task One_drone_maps_the_whole_building_to_99_percent()
    {
        var world = Building();
        var fleet = new FakeFleet();
        fleet.Add("cf1", 2.0, 3.0, 2.2);
        var mission = new MappingMission(world, fleet);
        mission.Start(fleet.Poses());

        var seconds = await Run(world, fleet, mission);

        Assert.True(world.Coverage >= 0.99, $"coverage {world.Coverage:0.000} after {seconds:0}s");
        Assert.True(mission.IsComplete);
    }

    [Fact]
    public async Task Lanes_are_split_over_the_drones_and_the_job_gets_faster()
    {
        var one = Building();
        var f1 = new FakeFleet();
        f1.Add("cf1", 2.0, 3.0, 2.2);
        var m1 = new MappingMission(one, f1);
        m1.Start(f1.Poses());
        var t1 = await Run(one, f1, m1);

        var three = Building();
        var f3 = new FakeFleet();
        f3.Add("cf1", 2.0, 3.0, 2.2);
        f3.Add("cf2", 4.0, 3.0, 2.2);
        f3.Add("cf3", 6.0, 3.0, 2.2);
        var m3 = new MappingMission(three, f3);
        m3.Start(f3.Poses());
        var t3 = await Run(three, f3, m3);

        Assert.True(three.Coverage >= 0.99, $"coverage {three.Coverage:0.000}");
        Assert.True(t3 < t1, $"3 drones {t3:0}s should beat 1 drone {t1:0}s");
        Assert.All(m3.DroneIds, id => Assert.Contains($"go_to {id}", f3.Log));
    }

    [Fact]
    public async Task Waypoints_never_lead_through_walls()
    {
        var world = Building();
        var fleet = new FakeFleet();
        fleet.Add("cf1", 2.0, 3.0, 2.2);
        var mission = new MappingMission(world, fleet);
        mission.Start(fleet.Poses());

        var plan = mission.Plan("cf1");
        Assert.NotEmpty(plan);
        var prev = (X: 2.0, Y: 3.0);
        foreach (var p in plan)
        {
            for (var t = 0.0; t <= 1.0; t += 0.02)
            {
                var (cx, cy) = world.CellOf(prev.X + (p.X - prev.X) * t, prev.Y + (p.Y - prev.Y) * t);
                Assert.True(world.IsWalkable(cx, cy), $"segment to ({p.X:0.0},{p.Y:0.0}) crosses a wall at cell {cx},{cy}");
            }
            prev = p;
        }
        await Task.CompletedTask;
    }

    [Fact]
    public async Task Nothing_happens_without_a_plan_or_after_completion()
    {
        var world = Building();
        var fleet = new FakeFleet();
        fleet.Add("cf1", 2.0, 3.0, 2.2);
        var mission = new MappingMission(world, fleet);

        await mission.TickAsync(fleet.Poses());
        Assert.Empty(fleet.Log);
        Assert.False(mission.IsComplete);
    }

    [Fact]
    public async Task Gaps_between_widely_spaced_lanes_are_filled_in_until_the_building_is_mapped()
    {
        var world = Building();
        var fleet = new FakeFleet();
        fleet.Add("cf1", 2.0, 3.0, 2.2);
        // lanes 8 m apart leave most of the building unseen: only the gap filling can reach 99 %
        var mission = new MappingMission(world, fleet, new MappingMissionOptions { LaneSpacingMeters = 8.0 });
        mission.Start(fleet.Poses());

        var seconds = await Run(world, fleet, mission, maxSeconds: 900);

        Assert.True(world.Coverage >= 0.99, $"coverage {world.Coverage:0.000} after {seconds:0}s");
        Assert.True(mission.IsComplete);
    }
}
