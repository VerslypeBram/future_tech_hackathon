using Ignis.Backend.Interfaces;
using Ignis.Backend.Models.Entities;
using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.Workers;

/// <summary>
/// Only registered with `dotnet run -- --mock`.
/// One fake drone "cf1" flies a loop through the hallway so viewer/app can connect immediately.
/// </summary>
public class MockDroneWorker : BackgroundService
{
    private const string DroneId = "cf1";
    private const double CenterX = 10.0, CenterY = 6.0; // middle of the hallway (meters)
    private const double RadiusX = 8.5, RadiusY = 0.35;
    private const double Height = 1.0;
    private const double LoopSeconds = 20.0;

    private readonly ISimulationStateRepository _state;

    public MockDroneWorker(ISimulationStateRepository state) => _state = state;

    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMilliseconds(50)); // 20 Hz like real telemetry
        var started = DateTime.UtcNow;

        while (await timer.WaitForNextTickAsync(ct))
        {
            var t = (DateTime.UtcNow - started).TotalSeconds;
            var angle = 2 * Math.PI * t / LoopSeconds;

            var x = CenterX + RadiusX * Math.Cos(angle);
            var y = CenterY + RadiusY * Math.Sin(angle);
            var dx = -RadiusX * Math.Sin(angle);
            var dy = RadiusY * Math.Cos(angle);
            var yaw = Math.Atan2(dy, dx) * 180 / Math.PI;
            var battery = Math.Max(0.2, 1.0 - t / 3600.0);

            _state.Mutate(w =>
            {
                var drone = w.Drones.FirstOrDefault(d => d.Id == DroneId);
                if (drone is null)
                {
                    drone = new Drone { Id = DroneId };
                    w.Drones.Add(drone);
                }
                drone.Mode = DroneMode.Mapping;
                drone.X = x;
                drone.Y = y;
                drone.Z = Height;
                drone.Yaw = yaw;
                drone.Battery = battery;
                drone.Led = "#00ff00";
                drone.LinkOk = true;
            });
        }
    }
}
