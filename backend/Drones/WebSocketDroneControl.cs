using Ignis.Backend.DTOs;
using Ignis.Backend.Interfaces;
using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.Drones;

/// <summary>IDroneControl over the /drones WebSocket (drone_cmd frames).</summary>
public class WebSocketDroneControl : IDroneControl
{
    private readonly DroneConnectionManager _connections;
    private readonly ILogger<WebSocketDroneControl> _logger;

    public WebSocketDroneControl(DroneConnectionManager connections, ILogger<WebSocketDroneControl> logger)
    {
        _connections = connections;
        _logger = logger;
    }

    public Task TakeoffAsync(string id, double height = 1.0, double duration = 2.0, CancellationToken ct = default)
        => Send(id, DroneCmdType.Takeoff, new DroneCmdArgsDto(Height: height, Duration: duration), ct);

    public Task GoToAsync(string id, double x, double y, double z, double yaw = 0, double duration = 2.0, CancellationToken ct = default)
        => Send(id, DroneCmdType.GoTo, new DroneCmdArgsDto(X: x, Y: y, Z: z, Yaw: yaw, Duration: duration), ct);

    public Task LandAsync(string id, double duration = 2.0, CancellationToken ct = default)
        => Send(id, DroneCmdType.Land, new DroneCmdArgsDto(Duration: duration), ct);

    public Task StopAsync(string id, CancellationToken ct = default)
        => Send(id, DroneCmdType.Stop, new DroneCmdArgsDto(), ct);

    public Task SetLedAsync(string id, string rgb, CancellationToken ct = default)
        => Send(id, DroneCmdType.SetLed, new DroneCmdArgsDto(Rgb: rgb), ct);

    private async Task Send(string id, DroneCmdType cmd, DroneCmdArgsDto args, CancellationToken ct)
    {
        var ok = await _connections.SendToDroneAsync(id, new DroneCmdDto(id, cmd, args), ct);
        if (!ok) _logger.LogWarning("drone_cmd {Cmd} for {Id}: no /drones connection", cmd, id);
    }
}
