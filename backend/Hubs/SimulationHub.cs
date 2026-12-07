using Ignis.Backend.DTOs;
using Ignis.Backend.Interfaces;
using Microsoft.AspNetCore.SignalR;

namespace Ignis.Backend.Hubs;

/// <summary>
/// Hub at /hub for viewer + tablet app (shared contract).
/// Server -> client: "Map" (MapDto, once on connect), "State" (StateDto, 10 Hz), "Alert" (AlertDto).
/// Client -> server: Command(CommandDto).
/// (SendTelemetry is a dev helper; real drones use the /drones WebSocket.)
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
        var alert = _commands.Handle(command);
        if (alert is not null)
        {
            await Clients.All.SendAsync("Alert", alert);
        }
    }

    public Task SendTelemetry(TelemetryDto telemetry)
    {
        _state.ApplyTelemetry(telemetry);
        return Task.CompletedTask;
    }
}
