using Ignis.Backend.DTOs;
using Ignis.Backend.Interfaces;
using Ignis.Backend.Models.Entities;
using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.Services;

public class DroneRegistry : IDroneRegistry
{
    private sealed class Entry
    {
        public TelemetryDto? Telemetry;
        public DateTimeOffset? LastSeen;
        public DateTimeOffset? CutAt;
    }

    private readonly object _lock = new();
    private readonly Dictionary<string, Entry> _entries = new();
    private readonly ISimulationStateRepository _state;
    private readonly TimeProvider _time;

    public DroneRegistry(ISimulationStateRepository state, TimeProvider? time = null)
    {
        _state = state;
        _time = time ?? TimeProvider.System;
    }

    public void Register(string id)
    {
        lock (_lock) GetOrAdd(id);
        _state.Mutate(w => GetOrAddDrone(w, id));
    }

    public void ApplyTelemetry(TelemetryDto t)
    {
        bool cut;
        lock (_lock)
        {
            var e = GetOrAdd(t.Id);
            e.Telemetry = t;
            e.LastSeen = _time.GetUtcNow();
            cut = e.CutAt is not null;
        }

        _state.Mutate(w =>
        {
            var d = GetOrAddDrone(w, t.Id);
            d.X = t.X;
            d.Y = t.Y;
            d.Z = t.Z;
            d.Yaw = t.Yaw;
            d.Battery = t.Battery;
            d.Led = t.Led;
            d.Ranger = t.Ranger;
            if (cut) return; // sweep owns linkOk / LOST for a cut drone
            d.LinkOk = true;
            d.Mode = MapMode(d.Mode, t.HlState);
        });
    }

    public void CutLink(string id)
    {
        lock (_lock)
        {
            var e = GetOrAdd(id);
            e.CutAt ??= _time.GetUtcNow();
        }
        _state.Mutate(w => GetOrAddDrone(w, id).LinkOk = false);
    }

    public void RestoreAllLinks()
    {
        lock (_lock)
        {
            foreach (var e in _entries.Values) e.CutAt = null;
        }
    }

    public bool IsHeartbeatCut(string id)
    {
        lock (_lock) return _entries.TryGetValue(id, out var e) && e.CutAt is not null;
    }

    public DroneLinkInfo? Get(string id)
    {
        lock (_lock) return _entries.TryGetValue(id, out var e) ? ToInfo(id, e, _time.GetUtcNow()) : null;
    }

    public IReadOnlyList<DroneLinkInfo> GetAll()
    {
        lock (_lock)
        {
            var now = _time.GetUtcNow();
            return _entries.Select(kv => ToInfo(kv.Key, kv.Value, now)).ToList();
        }
    }

    public void Sweep()
    {
        var infos = GetAll();
        if (infos.Count == 0) return;

        _state.Mutate(w =>
        {
            foreach (var info in infos)
            {
                var d = w.Drones.FirstOrDefault(x => x.Id == info.Id);
                if (d is null) continue;
                d.LinkOk = info.LinkOk;
                if (info.Lost) d.Mode = DroneMode.Lost;
            }
        });
    }

    private static DroneLinkInfo ToInfo(string id, Entry e, DateTimeOffset now)
    {
        var silent = e.LastSeen is { } seen && now - seen > IDroneRegistry.LostAfter;
        var cutLong = e.CutAt is { } cut && now - cut > IDroneRegistry.LostAfter;
        var lost = silent || cutLong;
        var linkOk = e.LastSeen is not null && e.CutAt is null && !silent;
        return new DroneLinkInfo(id, e.Telemetry, linkOk, lost, e.CutAt is not null, e.LastSeen);
    }

    private Entry GetOrAdd(string id)
    {
        if (!_entries.TryGetValue(id, out var e)) _entries[id] = e = new Entry();
        return e;
    }

    private static Drone GetOrAddDrone(WorldState w, string id)
    {
        var d = w.Drones.FirstOrDefault(x => x.Id == id);
        if (d is null)
        {
            d = new Drone { Id = id };
            w.Drones.Add(d);
        }
        return d;
    }

    /// <summary>High-level state -> contract drone mode. Later scenario logic may refine the mode while flying.</summary>
    private static DroneMode MapMode(DroneMode current, HlState hl) => hl switch
    {
        HlState.TakingOff => DroneMode.Launching,
        HlState.Landing => DroneMode.Landing,
        HlState.Landed => current == DroneMode.Docked ? DroneMode.Docked : DroneMode.Landed,
        HlState.Flying => current is DroneMode.Docked or DroneMode.Launching or DroneMode.Landing
            or DroneMode.Landed or DroneMode.Lost ? DroneMode.Mapping : current,
        _ => current == DroneMode.Lost ? DroneMode.Docked : current // IDLE
    };
}
