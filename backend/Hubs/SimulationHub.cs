using Ignis.Backend.DTOs;
using Ignis.Backend.Interfaces;
using Microsoft.AspNetCore.SignalR;

namespace Ignis.Backend.Hubs;

/// <summary>
/// One hub at /hub for viewer, tablet app and drone layer.
/// Server -> client:
///   "Map"     (Building)            once, on connect
///   "State"   (SimulationStateDto)  10 Hz, from SimulationWorker
///   "Command" (CommandDto)          forwarded to everyone (drone layer acts on it)
/// Client -> server:
///   Command(CommandDto)
///   SendTelemetry(DroneTelemetryDto)
/// </summary>
public class SimulationHub : Hub
{
    private readonly IBuildingRepository _buildings;
    private readonly ISimulationStateRepository _state;
    private readonly ICommandService _commands;

    public SimulationHub(IBuildingRepository buildings, ISimulationStateRepository state, ICommandService commands)
    {
        _buildings = buildings;
        _state = state;
        _commands = commands;
    }

    public override async Task OnConnectedAsync()
    {
        await Clients.Caller.SendAsync("Map", _buildings.Get());
        await base.OnConnectedAsync();
    }

    public async Task Command(CommandDto command)
    {
        if (_commands.Handle(command))
        {
            await Clients.All.SendAsync("Command", command);
        }
    }

    public Task SendTelemetry(DroneTelemetryDto telemetry)
    {
        _state.UpsertDrone(telemetry);
        return Task.CompletedTask;
    }
}
