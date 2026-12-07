using Ignis.Backend.DTOs;
using Ignis.Backend.Simulation;
using Xunit;

namespace Ignis.Backend.Tests;

/// <summary>Issue #69: map the floor from ranger data, like a robot vacuum, without knowing the floor plan.</summary>
public class ExplorationMissionTests
{
    // 24 x 12, cell 0.5 m: two rooms (x 1..9, x 14..22) joined by a hall row y 5..6, with doors (same as MappingMissionTests)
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

    [Fact]
    public void Beam_marks_free_cells_and_the_wall_it_hits()
    {
        var grid = new OccupancyGrid(10, 3, 0.5);
        // from (0.25, 0.75) along +x, wall at 2.0 m -> cells 0..3 free, cell 4 wall, beyond unknown
        grid.IntegrateBeam(0.25, 0.75, 0, 1.75, RangerMapper.MaxRange);
        for (var cx = 0; cx <= 3; cx++) Assert.Equal(Occupancy.Free, grid.Get(cx, 1));
        Assert.Equal(Occupancy.Wall, grid.Get(4, 1));
        Assert.Equal(Occupancy.Unknown, grid.Get(5, 1));
        Assert.Equal(Occupancy.Unknown, grid.Get(0, 0));
    }

    [Fact]
    public void Max_range_beam_marks_no_wall()
    {
        var grid = new OccupancyGrid(20, 3, 0.5);
        grid.IntegrateBeam(0.25, 0.75, 0, RangerMapper.MaxRange, RangerMapper.MaxRange);
        for (var cx = 0; cx < 20; cx++) Assert.NotEqual(Occupancy.Wall, grid.Get(cx, 1));
        Assert.Equal(Occupancy.Free, grid.Get(6, 1));
    }

    [Fact]
    public void Simulated_ranger_measures_distance_to_walls_in_the_yaw_frame()
    {
        var world = Building();
        // drone at (2.0, 2.0) in the left room (row 4, away from the doors); outer walls x=0 / y=0 / y=11, inner wall from x=10 (5.0 m)
        var r = RangerMapper.Simulate(world, 2.0, 2.0, 1.0, 0);
        Assert.InRange(r.Front, 2.95, 3.05);  // +x to x = 5.0 m
        Assert.InRange(r.Back, 1.45, 1.55);   // -x to x = 0.5 m
        Assert.InRange(r.Left, 3.45, 3.55);   // +y (counter-clockwise) to y = 5.5 m
        Assert.InRange(r.Right, 1.45, 1.55);  // -y to y = 0.5 m

        // rotate 90 degrees: front now looks along +y
        var r90 = RangerMapper.Simulate(world, 2.0, 2.0, 1.0, 90);
        Assert.InRange(r90.Front, 3.45, 3.55);
        Assert.InRange(r90.Right, 2.95, 3.05);
    }

    [Fact]
    public void Ranger_reading_fills_the_grid_around_the_drone()
    {
        var world = Building();
        var grid = new OccupancyGrid(world.Width, world.Height, world.CellSize);
        var pose = new DronePose("cf1", 2.0, 2.0, 1.0, true, 0);
        RangerMapper.Integrate(grid, pose, RangerMapper.Simulate(world, pose.X, pose.Y, pose.Z, pose.Yaw));

        Assert.Equal(Occupancy.Free, grid.Get(4, 4));   // the drone's own cell
        Assert.Equal(Occupancy.Free, grid.Get(9, 4));   // last floor cell in front
        Assert.Equal(Occupancy.Wall, grid.Get(10, 4));  // inner wall in front
        Assert.Equal(Occupancy.Wall, grid.Get(0, 4));   // outer wall behind
        Assert.Equal(Occupancy.Unknown, grid.Get(16, 4)); // other room: never seen
    }

    [Fact]
    public async Task Drones_take_off_first_without_a_floor_plan()
    {
        var fleet = new FakeFleet();
        fleet.Add("cf1", 2.0, 3.0, 2.2);
        var mission = new ExplorationMission(24, 12, 0.5, fleet);
        mission.Start(fleet.Poses());

        await mission.TickAsync(fleet.Poses());
        Assert.Equal(new[] { "takeoff cf1" }, fleet.Log);
        Assert.False(mission.IsComplete);
    }

    [Fact]
    public async Task Exploration_maps_both_rooms_without_the_real_map()
    {
        var world = Building();
        var fleet = new FakeFleet();
        fleet.Add("cf1", 2.0, 3.0, 2.2);
        fleet.Add("cf2", 3.0, 3.0, 2.2);
        // the mission only gets the grid size: it never sees the world
        var mission = new ExplorationMission(world.Width, world.Height, world.CellSize, fleet,
            new ExplorationOptions { SpeedMetersPerSecond = 2.0 });
        mission.Start(fleet.Poses());

        var t = 0.0;
        while (t < 600 && !mission.IsComplete)
        {
            var poses = fleet.Poses();
            foreach (var p in poses.Where(p => p.Airborne))
                mission.Observe(p, RangerMapper.Simulate(world, p.X, p.Y, p.Z, p.Yaw));
            await mission.TickAsync(poses);
            fleet.Step(0.1);
            t += 0.1;
        }

        Assert.True(mission.IsComplete, $"exploration did not finish in {t:0}s");

        // score the explored grid against the simulated building
        for (var cy = 0; cy < world.Height; cy++)
            for (var cx = 0; cx < world.Width; cx++)
                if (mission.Grid.IsKnown(cx, cy)) world.MarkKnown(cx, cy);
        Assert.True(world.Coverage >= 0.95, $"coverage {world.Coverage:0.00}");

        // the right room (behind the doors) was reached through the hall, and its far wall is a wall
        Assert.Equal(Occupancy.Free, mission.Grid.Get(18, 6));
        Assert.Equal(Occupancy.Wall, mission.Grid.Get(23, 6));

        // nothing the drones marked free is a wall in reality
        for (var cy = 0; cy < world.Height; cy++)
            for (var cx = 0; cx < world.Width; cx++)
                if (mission.Grid.Get(cx, cy) == Occupancy.Free) Assert.True(world.IsWalkable(cx, cy), $"({cx},{cy}) marked free");
    }

    [Fact]
    public async Task After_exploring_every_drone_flies_back_onto_its_dock()
    {
        var world = Building();
        var fleet = new FakeFleet();
        fleet.Add("cf1", 2.0, 3.0, 2.2);
        fleet.Add("cf2", 3.0, 3.0, 2.2);
        var mission = new ExplorationMission(world.Width, world.Height, world.CellSize, fleet,
            new ExplorationOptions { SpeedMetersPerSecond = 2.0 });
        mission.Start(fleet.Poses());

        var sawReturning = false;
        var t = 0.0;
        while (t < 900 && !mission.AllDocked)
        {
            var poses = fleet.Poses();
            foreach (var p in poses.Where(p => p.Airborne))
                mission.Observe(p, RangerMapper.Simulate(world, p.X, p.Y, p.Z, p.Yaw));
            await mission.TickAsync(poses);
            sawReturning |= mission.ModeOf("cf1") == Models.Enums.DroneMode.Returning || mission.ModeOf("cf2") == Models.Enums.DroneMode.Returning;
            fleet.Step(0.1);
            t += 0.1;
        }

        Assert.True(mission.IsComplete, "exploration did not finish");
        Assert.True(mission.AllDocked, $"drones not back on their docks after {t:0}s");
        Assert.True(sawReturning, "the drones must show RETURNING on the way back");
        var cf1 = fleet.Poses().Single(p => p.Id == "cf1");
        var cf2 = fleet.Poses().Single(p => p.Id == "cf2");
        Assert.InRange(Math.Abs(cf1.X - 2.0) + Math.Abs(cf1.Y - 3.0), 0, 0.5);
        Assert.InRange(Math.Abs(cf2.X - 3.0) + Math.Abs(cf2.Y - 3.0), 0, 0.5);
        Assert.Contains("land cf1", fleet.Log); // lands on its dock to charge
        Assert.Equal(Models.Enums.DroneMode.Docked, mission.ModeOf("cf1"));
        Assert.Equal(Models.Enums.DroneMode.Docked, mission.ModeOf("cf2"));
    }

    private static MapDto FallbackMap()
    {
        using var stream = typeof(Program).Assembly.GetManifestResourceStream("Ignis.Backend.fallback-map.json")!;
        return System.Text.Json.JsonSerializer.Deserialize<MapDto>(stream, new System.Text.Json.JsonSerializerOptions(System.Text.Json.JsonSerializerDefaults.Web))!;
    }

    [Fact]
    public async Task Runner_in_explore_mode_maps_the_demo_floor_from_the_rangers()
    {
        var map = FallbackMap();
        var fleet = new FakeFleet();
        for (var i = 0; i < map.Docks.Count; i++) fleet.Add($"cf{i + 1}", map.Docks[i].X, map.Docks[i].Y, 2.2);
        var runner = new ScenarioRunner(map, fleet, explore: true);
        Assert.Null(runner.Error);

        RunnerOutput last = RunnerOutput.Empty;
        var complete = false;
        var t = 0.0;
        for (; t < 900 && !complete; t += 0.1)
        {
            last = await runner.StepAsync(0.1, Models.Enums.Phase.Mapping, fleet.Poses());
            complete |= last.MappingComplete;
            fleet.Step(0.1);
        }

        Assert.True(complete, $"mapping not complete after {t:0}s, coverage {last.Coverage:0.00}");
        Assert.True(last.Coverage >= 0.9, $"coverage {last.Coverage:0.00}");
        Assert.NotEmpty(last.KnownCells);
        Assert.NotNull(runner.ExploredMap);
        Assert.Contains(runner.ExploredMap!.Cells, c => c == (int)Occupancy.Wall);
    }
}
