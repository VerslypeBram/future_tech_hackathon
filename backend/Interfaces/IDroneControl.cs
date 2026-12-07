namespace Ignis.Backend.Interfaces;

/// <summary>
/// cflib-style commands towards a drone (real over /drones, or the in-process mock).
/// Fire-and-forget: the effect is visible in telemetry.
/// </summary>
public interface IDroneControl
{
    Task TakeoffAsync(string id, double height = 1.0, double duration = 2.0, CancellationToken ct = default);
    Task GoToAsync(string id, double x, double y, double z, double yaw = 0, double duration = 2.0, CancellationToken ct = default);
    Task LandAsync(string id, double duration = 2.0, CancellationToken ct = default);
    Task StopAsync(string id, CancellationToken ct = default);
    Task SetLedAsync(string id, string rgb, CancellationToken ct = default);
}
