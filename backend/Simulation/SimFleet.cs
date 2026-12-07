using Ignis.Backend.Interfaces;

namespace Ignis.Backend.Simulation;

/// <summary>
/// Tiny in-process kinematic drones (take off, glide linearly to go_to targets, land) for the floors that have no
/// real or mock drone connection. The missions talk to it through <see cref="IDroneControl"/> like to real drones.
/// Not thread-safe: drive it from one loop (<see cref="Step"/> + <see cref="Poses"/>).
/// </summary>
public class SimFleet : IDroneControl
{
    private sealed class D
    {
        public double X, Y, Z, Yaw;
        public double TX, TY, TZ, TYaw, Left;
        public string Led = "#000000";
    }

    private readonly Dictionary<string, D> _d = new();

    public void Add(string id, double x, double y, double z) => _d[id] = new D { X = x, Y = y, Z = z, TX = x, TY = y, TZ = z };

    public IReadOnlyList<DronePose> Poses()
        => _d.Select(kv => new DronePose(kv.Key, kv.Value.X, kv.Value.Y, kv.Value.Z, kv.Value.Z > 0.5, kv.Value.Yaw)).ToList();

    public string LedOf(string id) => _d.TryGetValue(id, out var d) ? d.Led : "#000000";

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
        if (!_d.TryGetValue(id, out var d)) return;
        d.TX = x; d.TY = y; d.TZ = z; d.TYaw = yaw; d.Left = Math.Max(0.01, duration);
    }

    public Task TakeoffAsync(string id, double height = 1, double duration = 2, CancellationToken ct = default)
    { if (_d.TryGetValue(id, out var d)) Move(id, d.X, d.Y, height, d.Yaw, duration); return Task.CompletedTask; }

    public Task GoToAsync(string id, double x, double y, double z, double yaw = 0, double duration = 2, CancellationToken ct = default)
    { Move(id, x, y, z, yaw, duration); return Task.CompletedTask; }

    public Task LandAsync(string id, double duration = 2, CancellationToken ct = default)
    { if (_d.TryGetValue(id, out var d)) Move(id, d.X, d.Y, 0, d.Yaw, duration); return Task.CompletedTask; }

    public Task StopAsync(string id, CancellationToken ct = default)
    { if (_d.TryGetValue(id, out var d)) { d.TX = d.X; d.TY = d.Y; d.TZ = d.Z; d.Left = 0; } return Task.CompletedTask; }

    public Task SetLedAsync(string id, string rgb, CancellationToken ct = default)
    { if (_d.TryGetValue(id, out var d)) d.Led = rgb; return Task.CompletedTask; }
}
