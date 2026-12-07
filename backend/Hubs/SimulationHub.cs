using FireDrone.Backend.DTOs;
using Microsoft.AspNetCore.SignalR;

namespace FireDrone.Backend.Hubs;

/// <summary>
/// One hub for viewer, tablet app and drone layer.
/// Server -> client: "State" (SimulationStateDto).
/// Client -> server: methods below.
/// </summary>
public class SimulationHub : Hub
{
    public Task SendTelemetry(DroneTelemetryDto telemetry)
    {
        // TODO: update drone state in repository
        return Task.CompletedTask;
    }

    public Task LandAll()
        => Clients.All.SendAsync("LandAll");
}
