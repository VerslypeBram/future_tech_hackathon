using System.Text.Json;
using Ignis.Backend.DTOs;
using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.Simulation;

/// <summary>A drone on one of the other floors (x, y in that floor's own grid, like its floor plan).</summary>
public record FloorDroneState(string Id, int Floor, double X, double Y, double Z, double Yaw, DroneMode Mode, string Led);

public record FloorScanOutput(
    IReadOnlyList<FloorDroneState> Drones,
    IReadOnlyDictionary<int, int[]> KnownByFloor,
    double Coverage,
    bool Done);

/// <summary>
/// The other floors of the building (shared/floors/*.json). During MAPPING every floor gets its own drones that explore it
/// exactly like the ground floor (robot-vacuum <see cref="ExplorationMission"/> on simulated Multi-ranger readings, own
/// <see cref="World"/> and kinematic <see cref="SimFleet"/>), then fly back to where they started. Bigger floors fly a bit
/// faster so every floor finishes in about the same time. The ground floor stays with <see cref="ScenarioRunner"/>.
/// Without floor files the service is empty and <see cref="Done"/> is always true.
/// </summary>
public class FloorScanService
{
    public const int DronesPerFloor = 3;
    private const double MaxSpeedFactor = 3.0;

    private sealed class Floor
    {
        public required int Number;
        public required World World;
        public required SimFleet Fleet;
        public required List<(string Id, double X, double Y)> Homes;
        public required double Speed;
        public ExplorationMission? Mission;
        public ReturnHomeMission? Return;
        public double Coverage;
    }

    private readonly int _groundMappable;
    private readonly List<Floor> _floors = new();
    private Phase _last = Phase.PreMapping;
    private bool _paused;
    private volatile Dictionary<int, int[]>? _preload;

    public FloorScanService(MapDto ground, IReadOnlyList<(int Floor, MapDto Map)> floors, int firstDroneNumber = 4)
    {
        _groundMappable = new World(ground).MappableCount;
        var n = firstDroneNumber - 1;
        foreach (var (number, raw) in floors.OrderBy(f => f.Floor))
        {
            // the traced floor plans have rooms without a door: open one, or the drones could never get in (like the viewer mock)
            var map = raw with { Cells = OpenClosedRooms(raw.Width, raw.Height, raw.Cells) };
            var world = new World(map);
            var main = MainArea(map.Width, map.Height, map.Cells);
            var homes = new List<(string Id, double X, double Y)>();
            foreach (var (cx, cy) in StartCells(world, map, main))
            {
                var (x, y) = world.CellCenter(cx, cy);
                homes.Add(($"cf{++n}", x, y));
            }
            if (homes.Count == 0) continue;

            var fleet = new SimFleet();
            foreach (var (id, x, y) in homes) fleet.Add(id, x, y, 0);
            var factor = Math.Clamp(world.MappableCount / (double)Math.Max(1, _groundMappable), 1.0, MaxSpeedFactor);
            _floors.Add(new Floor { Number = number, World = world, Fleet = fleet, Homes = homes, Speed = ScenarioRunner.ExploreSpeed * factor });
        }
    }

    public int FloorCount => _floors.Count;

    /// <summary>Every other floor is explored and its drones are back. True when there are none.</summary>
    public bool Done => _floors.All(f => f.Mission is { IsComplete: true });

    /// <summary>Saved map from the database: start over with these cells scanned per floor (applied on the next step).</summary>
    public void Preload(Dictionary<int, int[]> knownByFloor) => _preload = knownByFloor;

    public void Reset()
    {
        foreach (var f in _floors)
        {
            f.World.ClearKnown();
            f.Mission = null;
            f.Return = null;
            f.Coverage = 0;
            foreach (var (id, x, y) in f.Homes) f.Fleet.Add(id, x, y, 0);
        }
    }

    public async Task<FloorScanOutput> StepAsync(double dt, Phase phase, double groundCoverage, CancellationToken ct = default)
        => await StepAsync(dt, phase, groundCoverage, false, ct);

    /// <summary>paused: "terug naar dock" during mapping, every drone flies home; when it goes false they explore on.</summary>
    public async Task<FloorScanOutput> StepAsync(double dt, Phase phase, double groundCoverage, bool paused, CancellationToken ct = default)
    {
        if (phase == Phase.PreMapping && _last != Phase.PreMapping) Reset();
        _last = phase;
        if (_preload is { } preload)
        {
            _preload = null;
            Reset();
            foreach (var f in _floors)
            {
                if (!preload.TryGetValue(f.Number, out var cells)) continue;
                foreach (var i in cells) f.World.MarkKnown(i % f.World.Width, i / f.World.Width);
                f.Coverage = f.World.Coverage;
            }
        }
        if (paused != _paused)
        {
            _paused = paused;
            foreach (var f in _floors)
            {
                if (paused)
                    f.Return = new ReturnHomeMission(f.World, f.Fleet, f.Homes.ToDictionary(h => h.Id, h => (h.X, h.Y, 0.0)), f.Speed);
                else
                {
                    f.Return = null;
                    f.Mission?.Resume();
                }
            }
        }

        foreach (var f in _floors)
        {
            f.Fleet.Step(dt);
            var poses = f.Fleet.Poses();

            if (phase == Phase.Mapping && f.Mission is null)
            {
                f.Mission = new ExplorationMission(f.World.Width, f.World.Height, f.World.CellSize, f.Fleet,
                    new ExplorationOptions { SpeedMetersPerSecond = f.Speed });
                f.Mission.Start(poses);
            }
            if (f.Return is not null)
            {
                await f.Return.TickAsync(poses, ct);
                continue;
            }
            if (f.Mission is null || phase is not (Phase.Mapping or Phase.MappingComplete or Phase.ReadyForEmergency)) continue;

            foreach (var p in poses.Where(p => p.Airborne))
                f.Mission.Observe(p, RangerMapper.Simulate(f.World, p.X, p.Y, p.Z, p.Yaw));
            await f.Mission.TickAsync(poses, ct);
            Sync(f);
        }

        return Output(groundCoverage);
    }

    /// <summary>Same display rules as the ground floor: what the rangers saw, plus the walls around the explored space.</summary>
    private static void Sync(Floor f)
    {
        var world = f.World;
        var grid = f.Mission!.Grid;
        int visible = 0, visibleKnown = 0;
        for (var cy = 0; cy < grid.Height; cy++)
            for (var cx = 0; cx < grid.Width; cx++)
            {
                var o = grid.Get(cx, cy);
                if (o != Occupancy.Unknown) world.MarkKnown(cx, cy);
                if (o == Occupancy.Free)
                    for (var dy = -1; dy <= 1; dy++)
                        for (var dx = -1; dx <= 1; dx++)
                            if (world.InBounds(cx + dx, cy + dy)) world.MarkKnown(cx + dx, cy + dy);
                var canSee = world.IsWalkable(cx, cy) || world.IsWalkable(cx + 1, cy) || world.IsWalkable(cx - 1, cy)
                             || world.IsWalkable(cx, cy + 1) || world.IsWalkable(cx, cy - 1);
                if (!canSee) continue;
                visible++;
                if (o != Occupancy.Unknown) visibleKnown++;
            }
        f.Coverage = visible == 0 ? 0 : (double)visibleKnown / visible;
    }

    private FloorScanOutput Output(double groundCoverage)
    {
        var drones = new List<FloorDroneState>();
        var known = new Dictionary<int, int[]>();
        var total = (double)_groundMappable;
        var sum = groundCoverage * _groundMappable;
        foreach (var f in _floors)
        {
            known[f.Number] = f.World.KnownCells.ToArray();
            total += f.World.MappableCount;
            sum += f.Coverage * f.World.MappableCount;
            foreach (var p in f.Fleet.Poses())
            {
                var mode = f.Return?.ModeOf(p.Id) ?? f.Mission?.ModeOf(p.Id) ?? (p.Airborne ? DroneMode.Mapping : DroneMode.Docked);
                drones.Add(new FloorDroneState(p.Id, f.Number, p.X, p.Y, p.Z, p.Yaw, mode, f.Fleet.LedOf(p.Id)));
            }
        }
        return new FloorScanOutput(drones, known, total <= 0 ? 0 : sum / total, Done);
    }

    /// <summary>Where the drones of a floor start: its docks if it has any, otherwise next to its exits/stairs, then the middle.</summary>
    private static IEnumerable<(int Cx, int Cy)> StartCells(World world, MapDto map, bool[] main)
    {
        var picks = new List<(int Cx, int Cy)>();
        void Add(int cx, int cy)
        {
            if (picks.Count >= DronesPerFloor) return;
            var c = NearestWalkable(world, cx, cy, picks, main);
            if (c is { } cell) picks.Add(cell);
        }
        foreach (var d in map.Docks) Add((int)Math.Floor(d.X / map.CellSize), (int)Math.Floor(d.Y / map.CellSize));
        foreach (var e in map.Exits) Add(e[0], e[1]);
        Add(map.Width / 2, map.Height / 2);
        Add(map.Width / 3, map.Height / 2);
        Add(map.Width * 2 / 3, map.Height / 2);
        return picks;
    }

    /// <summary>Nearest walkable cell, at least 2 cells away from the drones already placed.</summary>
    private static (int Cx, int Cy)? NearestWalkable(World w, int cx, int cy, List<(int Cx, int Cy)> taken, bool[] main)
    {
        for (var r = 0; r < 80; r++)
            for (var dy = -r; dy <= r; dy++)
                for (var dx = -r; dx <= r; dx++)
                {
                    if (Math.Max(Math.Abs(dx), Math.Abs(dy)) != r) continue;
                    int x = cx + dx, y = cy + dy;
                    if (w.IsWalkable(x, y) && main[y * w.Width + x] && taken.All(t => Math.Max(Math.Abs(t.Cx - x), Math.Abs(t.Cy - y)) >= 2)) return (x, y);
                }
        return null;
    }

    private static bool Walk(int c) => c is (int)CellType.Floor or (int)CellType.Door or (int)CellType.Exit;

    /// <summary>Connected walkable areas (4-neighbours): component id per cell (-1 = not walkable) and the size of each.</summary>
    private static (int[] Comp, List<int> Sizes) Components(int w, int h, int[] cells)
    {
        var comp = new int[w * h];
        Array.Fill(comp, -1);
        var sizes = new List<int>();
        var queue = new Queue<int>();
        for (var i = 0; i < cells.Length; i++)
        {
            if (comp[i] >= 0 || !Walk(cells[i])) continue;
            var k = sizes.Count;
            comp[i] = k; queue.Enqueue(i);
            var n = 0;
            while (queue.Count > 0)
            {
                var j = queue.Dequeue(); n++;
                int x = j % w, y = j / w;
                foreach (var (nx, ny) in new[] { (x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1) })
                {
                    if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
                    var ni = ny * w + nx;
                    if (comp[ni] < 0 && Walk(cells[ni])) { comp[ni] = k; queue.Enqueue(ni); }
                }
            }
            sizes.Add(n);
        }
        return (comp, sizes);
    }

    /// <summary>The cells of the biggest connected walkable area (where the drones start).</summary>
    private static bool[] MainArea(int w, int h, int[] cells)
    {
        var (comp, sizes) = Components(w, h, cells);
        var main = new bool[w * h];
        if (sizes.Count == 0) return main;
        var big = sizes.IndexOf(sizes.Max());
        for (var i = 0; i < main.Length; i++) main[i] = comp[i] == big;
        return main;
    }

    /// <summary>
    /// Every closed area (a room the plan shows without a door) gets a door: the shortest way through its wall (at most
    /// <paramref name="maxWall"/> cells of wall or window, never through the outside) to the part that is already reachable.
    /// Tiny pockets (wall gaps of a few cells) are left alone.
    /// </summary>
    public static int[] OpenClosedRooms(int w, int h, int[] source, int maxWall = 12, int minRoomCells = 6)
    {
        var cells = (int[])source.Clone();
        var (comp, sizes) = Components(w, h, cells);
        if (sizes.Count <= 1) return cells;
        var big = sizes.IndexOf(sizes.Max());
        var connected = new HashSet<int> { big };

        foreach (var k in Enumerable.Range(0, sizes.Count).Where(k => k != big && sizes[k] >= minRoomCells).OrderByDescending(k => sizes[k]))
        {
            if (connected.Contains(k)) continue;
            // BFS from the room through wall cells until a reachable walkable cell
            var from = new Dictionary<int, int>();
            var depth = new Dictionary<int, int>();
            var queue = new Queue<int>();
            for (var i = 0; i < cells.Length; i++)
                if (comp[i] == k) { from[i] = -1; depth[i] = 0; queue.Enqueue(i); }
            var hit = -1;
            while (queue.Count > 0 && hit < 0)
            {
                var j = queue.Dequeue();
                int x = j % w, y = j / w;
                foreach (var (nx, ny) in new[] { (x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1) })
                {
                    if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
                    var ni = ny * w + nx;
                    if (from.ContainsKey(ni)) continue;
                    var c = cells[ni];
                    if (Walk(c) && comp[ni] >= 0 && comp[ni] != k && connected.Contains(comp[ni])) { from[ni] = j; hit = ni; break; }
                    if (c is not ((int)CellType.Wall or (int)CellType.Window) || depth[j] >= maxWall) continue;
                    from[ni] = j; depth[ni] = depth[j] + 1; queue.Enqueue(ni);
                }
            }
            if (hit < 0) continue;
            for (var i = from[hit]; i >= 0 && comp[i] != k; i = from[i]) cells[i] = (int)CellType.Door;
            connected.Add(k);
        }
        return cells;
    }

    /// <summary>Loads shared/floors/*.json next to the ground floor's map file (skipping the ground floor itself).</summary>
    public static FloorScanService Load(string mapFile, MapDto ground, ILogger? logger = null)
    {
        var json = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        var floors = new List<(int, MapDto)>();
        try
        {
            var groundFloor = File.Exists(mapFile) ? FloorNumber(mapFile) ?? 0 : 0;
            var dir = Path.Combine(Path.GetDirectoryName(mapFile) ?? ".", "floors");
            if (Directory.Exists(dir))
                foreach (var file in Directory.GetFiles(dir, "*.json").OrderBy(f => f, StringComparer.Ordinal))
                {
                    try
                    {
                        var number = FloorNumber(file);
                        var map = JsonSerializer.Deserialize<MapDto>(File.ReadAllText(file), json);
                        if (number is null || number == groundFloor || map is null || map.Cells.Length != map.Width * map.Height) continue;
                        floors.Add((number.Value, map));
                    }
                    catch (Exception ex) { logger?.LogWarning(ex, "Floor file {File} skipped", file); }
                }
        }
        catch (Exception ex) { logger?.LogWarning(ex, "Floors could not be loaded"); }

        var service = new FloorScanService(ground, floors, ground.Docks.Count + 1);
        logger?.LogInformation("{Count} other floors, {Drones} drones each", service.FloorCount, DronesPerFloor);
        return service;
    }

    private static int? FloorNumber(string file)
    {
        using var doc = JsonDocument.Parse(File.ReadAllText(file));
        return doc.RootElement.TryGetProperty("floor", out var f) && f.TryGetInt32(out var n) ? n : null;
    }
}
