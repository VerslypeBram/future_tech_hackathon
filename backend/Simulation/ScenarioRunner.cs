using System.Collections.Concurrent;
using Ignis.Backend.DTOs;
using Ignis.Backend.Interfaces;
using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.Simulation;

/// <summary>What one simulation step produced; the worker copies it into the shared state.</summary>
public record RunnerOutput(
    IReadOnlyList<AlertDto> Alerts,
    bool MappingComplete,
    double Coverage,
    IReadOnlyList<int> KnownCells,
    IReadOnlyList<HazardDto> Hazards,
    IReadOnlyList<PersonDto> Persons,
    IReadOnlyList<RouteDto> Routes,
    IReadOnlyDictionary<string, DroneMode> Modes,
    IReadOnlyDictionary<string, SensorReading> Sensors)
{
    public static readonly RunnerOutput Empty = new(
        Array.Empty<AlertDto>(), false, 0, Array.Empty<int>(), Array.Empty<HazardDto>(), Array.Empty<PersonDto>(),
        Array.Empty<RouteDto>(), new Dictionary<string, DroneMode>(), new Dictionary<string, SensorReading>());
}

/// <summary>
/// Runs the whole scenario on top of the <see cref="Scenario"/> world and the missions, one step per sim tick:
/// MAPPING: mapping lanes + coverage (then asks for MAPPING_COMPLETE);
/// ALARM: fire/smoke/heat/gas spread, detection + alerts, search zones, escorts, battery/lost hand-over, door beacons.
/// It only talks to <see cref="IDroneControl"/>, so it works with the mock drones and with real drones alike.
/// Thread-safe for the commands <see cref="Ignite"/>, <see cref="Extinguish"/> and <see cref="Reset"/> (applied at the start of the next step).
/// </summary>
public class ScenarioRunner
{
    /// <summary>Demo speed of the simulated drones (m/s); the real building is 60 m wide, so a Crazyflie-realistic 1 m/s would take too long for the jury.</summary>
    public const double DroneSpeed = 3.0;

    /// <summary>Exploration flies faster than the rest of the demo so the whole floor is mapped within the pitch (m/s).</summary>
    public const double ExploreSpeed = 4.5;

    /// <summary>
    /// "Mapped" for the demo. On the real floor plan ~3 % (glass facade, wall backs) cannot be seen from the floor, so 99 % is
    /// out of reach (the gap filling gets to ~97 % in 7 minutes); 95 % is reached in about half the time.
    /// </summary>
    public const double MappingTargetCoverage = 0.95;

    /// <summary>
    /// The real building has ~5000 floor cells (the default fire speed was tuned for a 40 x 24 test map): with the default the whole
    /// floor burned within ~3 minutes and every exit was cut off. A slower fire keeps the 3-minute pitch watchable.
    /// </summary>
    public static readonly HazardOptions DemoHazards = new() { FireIntervalSeconds = 8.0 };

    private readonly MapDto _map;
    private readonly IDroneControl _control;
    private readonly int _seed;
    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly ConcurrentQueue<(int Cx, int Cy)> _ignites = new();
    private volatile bool _resetRequested;
    private volatile bool _returnRequested;
    private volatile bool _resumeRequested;
    private volatile int[]? _preload;
    private ReturnHomeMission? _returnHome;
    private volatile bool _extinguishRequested;

    private readonly Dictionary<string, (double X, double Y, double Z)> _homes = new();
    private readonly SensorModel _sensors = new();
    private Scenario? _scenario;
    private MappingScanner _scanner = new();
    private Detection _detection = new();
    private AlertBuilder _alertBuilder;
    private PriorityService _priority = new();
    private MappingMission? _mapping;
    private ExplorationMission? _exploration;
    private readonly bool _explore;
    private volatile ExploredMapDto? _explored;
    /// <summary>Explore mode: fraction of what a Multi-ranger can see at all (glass facade and the outside behind it excluded).</summary>
    private double? _exploreCoverage;
    private AlarmMission? _alarm;
    private EscortMission? _escort;
    private BatteryMonitor? _battery;
    private FireDoorBeaconMission? _beacon;
    private bool _mappingReported;
    private Phase _lastPhase = Phase.PreMapping;

    /// <summary>Set when the scenario could not be built from the map (e.g. rooms "room3"/"lab" are missing).</summary>
    public string? Error { get; private set; }

    /// <param name="explore">
    /// true (default in appsettings, "Simulation:MappingMode": "explore"): the drones start without a floor plan and build the map
    /// from their Multi-ranger readings (frontier exploration, issue #69). false ("lanes"): the old fixed sweep lanes on the known map.
    /// </param>
    public ScenarioRunner(MapDto map, IDroneControl control, int seed = 42, bool explore = false)
    {
        _map = map;
        _control = control;
        _seed = seed;
        _explore = explore;
        _alertBuilder = new AlertBuilder(map);
        Initialize();
    }

    /// <summary>Live ignition from the operator ("ignite" command).</summary>
    public void Ignite(int cx, int cy) => _ignites.Enqueue((cx, cy));

    /// <summary>"Terug naar dock" (the "return_home" command): every flying drone flies back to its dock and lands there.</summary>
    public void ReturnHome() => _returnRequested = true;

    /// <summary>"Hervat" (the "resume" command) after a return_home during MAPPING: take off again and go on where they stopped.</summary>
    public void Resume() => _resumeRequested = true;

    /// <summary>Saved map from the database: these cells count as scanned (applied on the next step, after a reset).</summary>
    public void Preload(int[] knownCells) => _preload = knownCells;

    /// <summary>The drones were sent home ("terug naar dock") and wait there for "resume".</summary>
    public bool Paused => _returnHome is not null || _returnRequested;

    /// <summary>Put every fire out (the "extinguish" command), applied at the start of the next step.</summary>
    public void Extinguish() => _extinguishRequested = true;

    /// <summary>Back to the start (the "reset" command).</summary>
    public void Reset() => _resetRequested = true;

    private void Initialize()
    {
        try
        {
            _scenario = new Scenario(_map, _seed, DemoHazards);
            Error = null;
        }
        catch (Exception ex)
        {
            _scenario = null;
            Error = ex.Message;
        }
        _scanner = new MappingScanner();
        _detection = new Detection();
        _alertBuilder = new AlertBuilder(_map);
        _priority = new PriorityService();
        _mapping = null; _exploration = null; _explored = null; _exploreCoverage = null; _alarm = null; _escort = null; _battery = null; _beacon = null;
        _ffRoutes.Clear();
        _returnHome = null; _returnRequested = false; _resumeRequested = false;
        _mappingReported = false;
        while (_ignites.TryDequeue(out _)) { }
    }

    public async Task<RunnerOutput> StepAsync(double dtSeconds, Phase phase, IReadOnlyList<DronePose> poses, CancellationToken ct = default)
    {
        await _gate.WaitAsync(ct);
        try
        {
            foreach (var p in poses) _homes.TryAdd(p.Id, (p.X, p.Y, p.Z));

            if (_resetRequested) { _resetRequested = false; Initialize(); }
            if (_preload is { } preload && _scenario is not null)
            {
                _preload = null;
                foreach (var i in preload) _scenario.World.MarkKnown(i % _scenario.World.Width, i / _scenario.World.Width);
                _exploreCoverage = _scenario.World.Coverage;
            }
            if (phase == Phase.PreMapping && _lastPhase != Phase.PreMapping) Initialize();
            _lastPhase = phase;
            if (_scenario is null) return RunnerOutput.Empty;

            var world = _scenario.World;
            while (_ignites.TryDequeue(out var c)) _scenario.Ignite(c.Cx, c.Cy);
            if (_extinguishRequested) { _extinguishRequested = false; _scenario.Extinguish(); }

            var alerts = new List<AlertDto>();
            var modes = new Dictionary<string, DroneMode>();
            var mappingComplete = false;

            if (_returnRequested && _returnHome is null)
            {
                _returnRequested = false;
                _returnHome = new ReturnHomeMission(world, _control, new Dictionary<string, (double, double, double)>(_homes), DroneSpeed);
            }

            if (_resumeRequested)
            {
                _resumeRequested = false;
                if (_returnHome is not null && phase == Phase.Mapping)
                {
                    _returnHome = null;
                    _exploration?.Resume(); // on the docks now: take off and explore on from the map built so far
                }
            }

            // "terug naar dock": overrides every other task. During MAPPING it is a pause ("resume" goes on), otherwise LANDING_ALL.
            if (_returnHome is not null)
            {
                await _returnHome.TickAsync(poses, ct);
                foreach (var p in poses)
                    if (_returnHome.ModeOf(p.Id) is { } rm) modes[p.Id] = rm;
            }
            else switch (phase)
            {

                case Phase.Mapping when _explore:
                    if (_exploration is null && poses.Count > 0)
                    {
                        _exploration = new ExplorationMission(world.Width, world.Height, world.CellSize, _control,
                            new ExplorationOptions { SpeedMetersPerSecond = ExploreSpeed });
                        _exploration.Start(poses);
                    }
                    if (_exploration is not null)
                    {
                        foreach (var p in poses.Where(q => q.Airborne && !q.Lost))
                            // real drones (and --mock) send their ranger in telemetry; without one (tests) simulate it like decks.py
                            _exploration.Observe(p, p.Ranger ?? RangerMapper.Simulate(world, p.X, p.Y, p.Z, p.Yaw));
                        SyncKnown(world, _exploration.Grid);
                        await _exploration.TickAsync(poses, ct);
                        // done only when no frontier is left (no holes, no half rooms)
                        if (_exploration.IsComplete && !_mappingReported) { _mappingReported = true; mappingComplete = true; }
                    }
                    break;

                // mapped: the drones that are still on their way back to the dock keep flying home
                case Phase.MappingComplete or Phase.ReadyForEmergency when _exploration is not null:
                    await _exploration.TickAsync(poses, ct);
                    break;

                case Phase.Mapping:
                    if (_mapping is null && poses.Count > 0)
                    {
                        _mapping = new MappingMission(world, _control, new MappingMissionOptions { SpeedMetersPerSecond = DroneSpeed, LaneSpacingMeters = 3.0, CompleteCoverage = MappingTargetCoverage });
                        _mapping.Start(poses);
                    }
                    if (_mapping is not null)
                    {
                        _scanner.Scan(world, poses);
                        await _mapping.TickAsync(poses, ct);
                        // LanesDone: lanes and gap filling are exhausted, the rest is not visible (e.g. glass facade)
                        if ((_mapping.IsComplete || _mapping.LanesDone) && !_mappingReported) { _mappingReported = true; mappingComplete = true; }
                    }
                    break;

                case Phase.Alarm:
                    await AlarmStepAsync(_scenario, dtSeconds, poses, alerts, modes, ct);
                    break;
            }

            if (_returnHome is null && _exploration is not null && phase is Phase.Mapping or Phase.MappingComplete or Phase.ReadyForEmergency)
                foreach (var p in poses)
                    if (_exploration.ModeOf(p.Id) is { } m) modes[p.Id] = m;

            var sensors = poses.ToDictionary(p => p.Id, p => _sensors.Read(world, p));
            return new RunnerOutput(
                alerts, mappingComplete, _exploreCoverage ?? world.Coverage, world.KnownCells,
                world.ToHazardDtos(),
                world.Persons.Select(p => new PersonDto(p.Id, p.X, p.Y, p.Status, p.Discovered, p.Priority)).ToList(),
                BuildRoutes(poses),
                modes, sensors);
        }
        finally
        {
            _gate.Release();
        }
    }

    /// <summary>The map the drones explored themselves (null before exploration started or in lane mode).</summary>
    public ExploredMapDto? ExploredMap => _explored;

    /// <summary>knownCells / coverage come from the explored grid: every cell the rangers saw (free or wall).</summary>
    private void SyncKnown(World world, OccupancyGrid grid)
    {
        var cells = new int[grid.Width * grid.Height];
        int visible = 0, visibleKnown = 0;
        for (var cy = 0; cy < grid.Height; cy++)
            for (var cx = 0; cx < grid.Width; cx++)
            {
                var o = grid.Get(cx, cy);
                cells[cy * grid.Width + cx] = (int)o;
                if (o != Occupancy.Unknown) world.MarkKnown(cx, cy);
                // display: the cells around explored space are its walls (a beam along a wall never hits it), so the
                // viewer draws every wall that borders where the drones have been, not only the spots a beam hit
                if (o == Occupancy.Free)
                    for (var dy = -1; dy <= 1; dy++)
                        for (var dx = -1; dx <= 1; dx++)
                            if (world.InBounds(cx + dx, cy + dy)) world.MarkKnown(cx + dx, cy + dy);
                // what a ranger can ever see: cells you can fly in, and whatever blocks a beam right next to them
                var canSee = world.IsWalkable(cx, cy) || world.IsWalkable(cx + 1, cy) || world.IsWalkable(cx - 1, cy)
                             || world.IsWalkable(cx, cy + 1) || world.IsWalkable(cx, cy - 1);
                if (!canSee) continue;
                visible++;
                if (o != Occupancy.Unknown) visibleKnown++;
            }
        _explored = new ExploredMapDto(grid.Width, grid.Height, grid.CellSize, cells);
        _exploreCoverage = visible == 0 ? 0 : (double)visibleKnown / visible;
    }

    private async Task AlarmStepAsync(Scenario scenario, double dt, IReadOnlyList<DronePose> poses,
        List<AlertDto> alerts, Dictionary<string, DroneMode> modes, CancellationToken ct)
    {
        var world = scenario.World;

        if (_alarm is null && poses.Count > 0)
        {
            scenario.StartFire();
            _alarm = new AlarmMission(world, _map, _control, new AlarmMissionOptions { SpeedMetersPerSecond = DroneSpeed });
            _escort = new EscortMission(world, _control);
            _battery = new BatteryMonitor(_escort, _alarm);
            _beacon = new FireDoorBeaconMission(world, _map, _control, isAvailable: FireDoorBeaconMission.WhenIdle(_alarm, _escort));
            foreach (var (id, h) in _homes)
            {
                _escort.SetHome(id, h.X, h.Y, h.Z);
                _beacon.SetHome(id, h.X, h.Y, h.Z);
            }
            _alarm.Start(poses);
        }
        if (_alarm is null || _escort is null || _battery is null || _beacon is null) return;

        scenario.Hazards.Advance(dt);
        _priority.Update(world, dt);
        alerts.AddRange(_alertBuilder.FromDetection(_detection.Detect(world, poses)));
        alerts.AddRange(await _battery.TickAsync(poses, ct));
        alerts.AddRange(await _escort.TickAsync(dt, poses, ct));
        await _alarm.TickAsync(poses, ct);
        alerts.AddRange(await _beacon.TickAsync(poses, ct));

        foreach (var p in poses)
        {
            var mode = _escort.ModeOf(p.Id) ?? _beacon.ModeOf(p.Id) ?? (p.Lost ? (DroneMode?)null : _alarm.ModeOf(p.Id, p.Airborne));
            if (mode is { } m) modes[p.Id] = m;
        }
    }

    private IReadOnlyList<RouteDto> BuildRoutes(IReadOnlyList<DronePose> poses)
    {
        if (_escort is null) return Array.Empty<RouteDto>();
        var routes = new List<RouteDto>();
        foreach (var p in poses.OrderBy(p => p.Id, StringComparer.Ordinal))
        {
            var points = _escort.RouteOf(p.Id);
            if (points.Count >= 2)
                routes.Add(new RouteDto($"escort-{p.Id}", RouteKind.Escort, p.Id, points.Select(pt => new[] { pt.X, pt.Y }).ToList()));
        }

        // firefighters: the safest way in (firefighter cost profile) from the best exit to every drone that lights a burning
        // room's door, so the fire brigade sees where to go; recomputed when the drone moved to another cell or the fire spread
        if (_beacon is not null && _scenario is not null)
        {
            var world = _scenario.World;
            foreach (var p in poses.OrderBy(p => p.Id, StringComparer.Ordinal))
            {
                if (p.Lost || _beacon.ModeOf(p.Id) != DroneMode.GuidingFirefighters) { _ffRoutes.Remove(p.Id); continue; }
                var cell = world.CellOf(p.X, p.Y);
                if (!_ffRoutes.TryGetValue(p.Id, out var cached) || cached.Cell != cell || cached.Version != world.HazardVersion)
                {
                    var path = ExitFinder.FindBestExit(world, cell, RouteProfile.Firefighter);
                    var pts = path is null
                        ? Array.Empty<(double X, double Y)>()
                        : PathSmoother.Smooth(world, path, CostProfiles.For(world, RouteProfile.Firefighter)).Reverse().ToArray();
                    cached = (cell, world.HazardVersion, pts);
                    _ffRoutes[p.Id] = cached;
                }
                if (cached.Points.Length >= 2)
                    routes.Add(new RouteDto($"firefighter-{p.Id}", RouteKind.Firefighter, p.Id, cached.Points.Select(pt => new[] { pt.X, pt.Y }).ToList()));
            }
        }
        return routes;
    }

    private readonly Dictionary<string, ((int Cx, int Cy) Cell, long Version, (double X, double Y)[] Points)> _ffRoutes = new();
}
