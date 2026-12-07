using Ignis.Backend.Interfaces;
using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.Simulation;

/// <summary>
/// "Terug naar dock" (command return_home): every flying drone stops its task, flies back along a route through the
/// building to its own wall dock, climbs onto the console and lands there (motors off = charging).
/// Talks only to <see cref="IDroneControl"/>; driven by <see cref="TickAsync"/>.
/// </summary>
public class ReturnHomeMission
{
    private sealed class State
    {
        public Queue<(double X, double Y)> Waypoints = new();
        public (double X, double Y)? Target;
        public int Ticks;
        public bool LandSent;
        public bool Docked;
    }

    private const double FlightHeight = 1.0;
    private const double PassMeters = 1.0, ReachMeters = 0.25, SettleMeters = 0.08;
    private const int StallTicks = 150;

    private readonly World _world;
    private readonly IDroneControl _control;
    private readonly IReadOnlyDictionary<string, (double X, double Y, double Z)> _homes;
    private readonly double _speed;
    private readonly Dictionary<string, State> _drones = new();

    public ReturnHomeMission(World world, IDroneControl control, IReadOnlyDictionary<string, (double X, double Y, double Z)> homes, double speed)
    {
        _world = world;
        _control = control;
        _homes = homes;
        _speed = speed;
    }

    /// <summary>Every drone that was flying is back on its dock.</summary>
    public bool AllDocked => _drones.Count > 0 && _drones.Values.All(d => d.Docked);

    public DroneMode? ModeOf(string id)
        => !_drones.TryGetValue(id, out var d) ? null : d.Docked ? DroneMode.Docked : DroneMode.Returning;

    public async Task TickAsync(IReadOnlyList<DronePose> poses, CancellationToken ct = default)
    {
        foreach (var pose in poses)
        {
            if (pose.Lost || !_homes.TryGetValue(pose.Id, out var home)) continue;

            if (!_drones.TryGetValue(pose.Id, out var d))
            {
                d = new State();
                _drones[pose.Id] = d;
                if (!pose.Airborne) { d.Docked = true; continue; } // already down
                await _control.SetLedAsync(pose.Id, "#000000", ct);
                foreach (var wp in Navigation.RouteTo(_world, (pose.X, pose.Y), (home.X, home.Y))) d.Waypoints.Enqueue(wp);
                if (d.Waypoints.Count == 0 || d.Waypoints.Last() != (home.X, home.Y)) d.Waypoints.Enqueue((home.X, home.Y));
                await NextLegAsync(pose, d, home.Z, ct);
                continue;
            }
            if (d.Docked) continue;

            d.Ticks++;
            var stalled = d.Ticks > StallTicks;
            var lastLeg = d.Waypoints.Count == 0;
            if (d.Target is { } t && !stalled
                && (Dist(pose.X, pose.Y, t.X, t.Y) > (lastLeg ? ReachMeters : PassMeters) || (lastLeg && Math.Abs(pose.Z - home.Z) > 0.2)))
                continue;
            if (!lastLeg) { await NextLegAsync(pose, d, home.Z, ct); continue; }

            if (!d.LandSent)
            {
                if (Dist(pose.X, pose.Y, home.X, home.Y) > SettleMeters && !stalled) continue;
                d.LandSent = true;
                await _control.LandAsync(pose.Id, 1.0, ct);
            }
            d.Docked = true;
        }
    }

    private async Task NextLegAsync(DronePose pose, State d, double dockZ, CancellationToken ct)
    {
        var next = d.Waypoints.Dequeue();
        d.Target = next;
        d.Ticks = 0;
        var z = d.Waypoints.Count == 0 ? dockZ : FlightHeight; // the last leg climbs onto the dock
        var dist = Dist(pose.X, pose.Y, next.X, next.Y);
        var yaw = dist < 0.05 ? pose.Yaw : Math.Atan2(next.Y - pose.Y, next.X - pose.X) * 180.0 / Math.PI;
        var duration = Math.Max(Math.Max(0.3, dist / _speed), Math.Abs(z - pose.Z) / 0.5);
        await _control.GoToAsync(pose.Id, next.X, next.Y, z, yaw, duration, ct);
    }

    private static double Dist(double ax, double ay, double bx, double by) => Math.Sqrt((ax - bx) * (ax - bx) + (ay - by) * (ay - by));
}
