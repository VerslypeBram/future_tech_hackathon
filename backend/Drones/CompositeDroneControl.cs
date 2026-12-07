using Ignis.Backend.Interfaces;

namespace Ignis.Backend.Drones;

/// <summary>Routes a command to the mock drone if the id is a mock drone, else to the real /drones socket.</summary>
public class CompositeDroneControl : IDroneControl
{
    private readonly WebSocketDroneControl _real;
    private readonly MockDroneControl? _mock;

    public CompositeDroneControl(WebSocketDroneControl real, MockDroneControl? mock = null)
    {
        _real = real;
        _mock = mock;
    }

    private IDroneControl For(string id) => _mock is not null && _mock.Owns(id) ? _mock : _real;

    public Task TakeoffAsync(string id, double height = 1.0, double duration = 2.0, CancellationToken ct = default)
        => For(id).TakeoffAsync(id, height, duration, ct);
    public Task GoToAsync(string id, double x, double y, double z, double yaw = 0, double duration = 2.0, CancellationToken ct = default)
        => For(id).GoToAsync(id, x, y, z, yaw, duration, ct);
    public Task LandAsync(string id, double duration = 2.0, CancellationToken ct = default)
        => For(id).LandAsync(id, duration, ct);
    public Task StopAsync(string id, CancellationToken ct = default) => For(id).StopAsync(id, ct);
    public Task SetLedAsync(string id, string rgb, CancellationToken ct = default) => For(id).SetLedAsync(id, rgb, ct);
}
