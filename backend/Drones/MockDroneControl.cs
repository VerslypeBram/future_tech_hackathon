using Ignis.Backend.DTOs;
using Ignis.Backend.Interfaces;
using Ignis.Backend.Models.Enums;
using Ignis.Backend.Simulation;

namespace Ignis.Backend.Drones;

/// <summary>
/// In-process fake drones (only with `--mock`) so the backend works without the Python layer.
/// They move linearly to go_to targets, publish telemetry at 20 Hz into the registry,
/// and self-land when heartbeats stop (like the real drone layer).
/// </summary>
public class MockDroneControl : BackgroundService, IDroneControl, IHeartbeatTarget
{
    public static readonly string[] DefaultIds = { "cf1", "cf2", "cf3" };
    private const double VerticalSpeed = 0.5; // m/s for takeoff / land
    private static readonly TimeSpan HeartbeatTimeout = TimeSpan.FromSeconds(2);

    private sealed class Mock
    {
        public required string Id;
        public double X, Y, Z, Yaw;
        public double FromX, FromY, FromZ, FromYaw;
        public double ToX, ToY, ToZ, ToYaw;
        public DateTimeOffset MoveStart;
        public double MoveDuration;
        public HlState Hl = HlState.Idle;
        public string Led = "#000000";
        public double Battery = 1.0;
        public DateTimeOffset LastHeartbeat;
        /// <summary>Its wall dock: landing within reach of it puts the drone on the console, where it charges.</summary>
        public double DockX, DockY, DockZ;
    }

    /// <summary>Demo battery (like drones/sim): a full battery flies this long, and charges from empty to full on the dock this fast.</summary>
    private const double FlightSeconds = 1800.0, ChargeSeconds = 120.0;
    private DateTimeOffset _lastStep;

    private readonly object _lock = new();
    private readonly Dictionary<string, Mock> _drones = new();
    private readonly IDroneRegistry _registry;
    private readonly IBuildingRepository _buildings;
    private readonly TimeProvider _time;
    /// <summary>The simulated building the fake Multi-rangers measure against (like drones/sim/decks.py). Built on first use.</summary>
    private World? _sensorWorld;
    private bool _sensorWorldFailed;

    public MockDroneControl(IDroneRegistry registry, IBuildingRepository buildings, TimeProvider? time = null)
    {
        _registry = registry;
        _buildings = buildings;
        _time = time ?? TimeProvider.System;
    }

    public bool Owns(string id) { lock (_lock) return _drones.ContainsKey(id); }

    /// <summary>Add a fake drone docked at (x, y, z).</summary>
    public void AddDrone(string id, double x, double y, double z)
    {
        lock (_lock)
        {
            _drones[id] = new Mock
            {
                Id = id, X = x, Y = y, Z = z,
                ToX = x, ToY = y, ToZ = z,
                DockX = x, DockY = y, DockZ = z,
                LastHeartbeat = _time.GetUtcNow()
            };
        }
        _registry.Register(id);
    }

    // --- IDroneControl ---------------------------------------------------

    public Task TakeoffAsync(string id, double height = 1.0, double duration = 2.0, CancellationToken ct = default)
    {
        lock (_lock)
        {
            if (!_drones.TryGetValue(id, out var m)) return Task.CompletedTask;
            Begin(m, m.X, m.Y, height, m.Yaw, duration);
            m.Hl = HlState.TakingOff;
        }
        return Task.CompletedTask;
    }

    public Task GoToAsync(string id, double x, double y, double z, double yaw = 0, double duration = 2.0, CancellationToken ct = default)
    {
        lock (_lock)
        {
            if (!_drones.TryGetValue(id, out var m)) return Task.CompletedTask;
            if (m.Hl is HlState.Idle or HlState.Landed or HlState.Landing) return Task.CompletedTask; // must be airborne
            Begin(m, x, y, z, yaw, duration);
            m.Hl = HlState.Flying;
        }
        return Task.CompletedTask;
    }

    public Task LandAsync(string id, double duration = 2.0, CancellationToken ct = default)
    {
        lock (_lock)
        {
            if (!_drones.TryGetValue(id, out var m)) return Task.CompletedTask;
            StartLanding(m, duration);
        }
        return Task.CompletedTask;
    }

    public Task StopAsync(string id, CancellationToken ct = default)
    {
        lock (_lock)
        {
            if (!_drones.TryGetValue(id, out var m)) return Task.CompletedTask;
            Begin(m, m.X, m.Y, m.Z, m.Yaw, 0); // hover in place
            if (m.Hl is HlState.TakingOff or HlState.Landing) m.Hl = HlState.Flying;
        }
        return Task.CompletedTask;
    }

    public Task SetLedAsync(string id, string rgb, CancellationToken ct = default)
    {
        lock (_lock)
        {
            if (_drones.TryGetValue(id, out var m)) m.Led = rgb;
        }
        return Task.CompletedTask;
    }

    /// <summary>Current poses of the fake drones (airborne = hovering or flying above 0.5 m). For the autonomy missions and tests.</summary>
    public IReadOnlyList<Ignis.Backend.Simulation.DronePose> Poses()
    {
        lock (_lock)
            return _drones.Values.OrderBy(m => m.Id, StringComparer.Ordinal)
                .Select(m => new Ignis.Backend.Simulation.DronePose(
                    m.Id, m.X, m.Y, m.Z, m.Z > 0.5 && m.Hl is HlState.TakingOff or HlState.Flying, m.Yaw, m.Battery))
                .ToList();
    }

    // --- Heartbeats ------------------------------------------------------

    public Task SendHeartbeatAsync(long t, Func<string, bool> isCut, CancellationToken ct)
    {
        var now = _time.GetUtcNow();
        lock (_lock)
        {
            foreach (var m in _drones.Values)
                if (!isCut(m.Id)) m.LastHeartbeat = now;
        }
        return Task.CompletedTask;
    }

    // --- Simulation ------------------------------------------------------

    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        var map = _buildings.Get();
        for (var i = 0; i < DefaultIds.Length && i < map.Docks.Count; i++)
        {
            var dock = map.Docks[i];
            AddDrone(DefaultIds[i], dock.X, dock.Y, dock.Z);
        }

        using var timer = new PeriodicTimer(TimeSpan.FromMilliseconds(50)); // 20 Hz
        while (await timer.WaitForNextTickAsync(ct))
            Step();
    }

    /// <summary>Advance all fake drones one tick and publish their telemetry. Public for tests.</summary>
    public void Step()
    {
        var now = _time.GetUtcNow();
        var dt = _lastStep == default ? 0 : Math.Clamp((now - _lastStep).TotalSeconds, 0, 0.5);
        _lastStep = now;
        var telemetry = new List<TelemetryDto>();

        lock (_lock)
        {
            foreach (var m in _drones.Values)
            {
                if (m.Hl is HlState.TakingOff or HlState.Flying && now - m.LastHeartbeat > HeartbeatTimeout)
                    StartLanding(m, Math.Max(1.0, m.Z / VerticalSpeed)); // link lost -> self-land

                Advance(m, now);
                // battery: drains while flying, charges while resting on its dock
                if (m.Hl is HlState.TakingOff or HlState.Flying or HlState.Landing) m.Battery -= dt / FlightSeconds;
                else if (OnDock(m)) m.Battery += dt / ChargeSeconds;
                m.Battery = Math.Clamp(m.Battery, 0, 1);
                telemetry.Add(ToTelemetry(m));
            }
        }

        foreach (var t in telemetry) _registry.ApplyTelemetry(t);
    }

    private void Begin(Mock m, double x, double y, double z, double yaw, double duration)
    {
        m.FromX = m.X; m.FromY = m.Y; m.FromZ = m.Z; m.FromYaw = m.Yaw;
        m.ToX = x; m.ToY = y; m.ToZ = z; m.ToYaw = yaw;
        m.MoveStart = _time.GetUtcNow();
        m.MoveDuration = Math.Max(0, duration);
        if (m.MoveDuration == 0) { m.X = x; m.Y = y; m.Z = z; m.Yaw = yaw; }
    }

    private void StartLanding(Mock m, double duration)
    {
        if (m.Hl is HlState.Idle or HlState.Landed) return;
        // over its dock: land on the wall console (and charge there), otherwise on the floor
        var z = Math.Abs(m.X - m.DockX) + Math.Abs(m.Y - m.DockY) <= 0.3 && m.Z >= m.DockZ - 0.3 ? m.DockZ : 0;
        Begin(m, m.X, m.Y, z, m.Yaw, duration);
        m.Hl = HlState.Landing;
    }

    private static void Advance(Mock m, DateTimeOffset now)
    {
        if (m.MoveDuration <= 0)
        {
            if (m.Hl == HlState.Landing) FinishLanding(m);
            return;
        }

        var f = Math.Clamp((now - m.MoveStart).TotalSeconds / m.MoveDuration, 0, 1);
        m.X = m.FromX + (m.ToX - m.FromX) * f;
        m.Y = m.FromY + (m.ToY - m.FromY) * f;
        m.Z = m.FromZ + (m.ToZ - m.FromZ) * f;
        m.Yaw = m.FromYaw + (m.ToYaw - m.FromYaw) * f;

        if (f < 1) return;
        m.MoveDuration = 0;
        switch (m.Hl)
        {
            case HlState.TakingOff: m.Hl = HlState.Flying; break;
            case HlState.Landing: FinishLanding(m); break;
        }
    }

    private static bool OnDock(Mock m)
        => Math.Abs(m.X - m.DockX) + Math.Abs(m.Y - m.DockY) <= 0.3 && Math.Abs(m.Z - m.DockZ) <= 0.05;

    private static void FinishLanding(Mock m)
    {
        if (!OnDock(m)) m.Z = 0;
        m.Hl = HlState.Landed;
    }

    private TelemetryDto ToTelemetry(Mock m) => new(
        m.Id, m.X, m.Y, m.Z, 0, 0, 0, m.Yaw, m.Battery,
        SimulateRanger(m), m.Z, m.Hl, m.Led);

    /// <summary>Simulated Multi-ranger: raycast on the simulated building (the backend's mapping only sees these distances).</summary>
    private RangerDto SimulateRanger(Mock m)
    {
        if (_sensorWorld is null && !_sensorWorldFailed)
        {
            try { _sensorWorld = new World(_buildings.Get()); }
            catch { _sensorWorldFailed = true; }
        }
        return _sensorWorld is null
            ? new RangerDto(RangerMapper.MaxRange, RangerMapper.MaxRange, RangerMapper.MaxRange, RangerMapper.MaxRange, 1.0)
            : RangerMapper.Simulate(_sensorWorld, m.X, m.Y, m.Z, m.Yaw);
    }
}
