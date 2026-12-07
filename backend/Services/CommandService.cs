using Ignis.Backend.DTOs;
using Ignis.Backend.Interfaces;
using Ignis.Backend.Models.Entities;
using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.Services;

/// <summary>Command dispatcher. Phase changes are real, the rest are stubs (logs) for now.</summary>
public class CommandService : ICommandService
{
    private readonly ISimulationStateRepository _state;
    private readonly ILogger<CommandService> _logger;

    public CommandService(ISimulationStateRepository state, ILogger<CommandService> logger)
    {
        _state = state;
        _logger = logger;
    }

    public AlertDto? Handle(CommandDto cmd)
    {
        _logger.LogInformation("Command {Type} cell={Cell} drone={DroneId}",
            cmd.Type, cmd.Cell is null ? "-" : string.Join(",", cmd.Cell), cmd.DroneId ?? "-");

        switch (cmd.Type)
        {
            case CommandType.StartMapping:
                _state.SetPhase(Phase.Mapping);
                return new AlertDto(AlertLevel.Info, "Mapping gestart");

            case CommandType.ApproveMap:
                _state.SetPhase(Phase.ReadyForEmergency);
                return new AlertDto(AlertLevel.Info, "Kaart goedgekeurd");

            case CommandType.TriggerAlarm:
                _state.SetPhase(Phase.Alarm);
                return new AlertDto(AlertLevel.Critical, "Brandalarm!");

            case CommandType.Ignite:
                if (cmd.Cell is not { Length: 2 }) return null;
                _state.Mutate(w => w.Hazards.Add(new Hazard
                {
                    CellX = cmd.Cell[0], CellY = cmd.Cell[1], Type = HazardType.Fire, Intensity = 0.5
                }));
                return new AlertDto(AlertLevel.Warning, $"Brand gestart op [{cmd.Cell[0]},{cmd.Cell[1]}]");

            case CommandType.LandAll:
                _state.SetPhase(Phase.LandingAll);
                // TODO (#11): send drone_cmd land to every drone over /drones
                return new AlertDto(AlertLevel.Critical, "Alle drones landen");

            case CommandType.CutLink:
                if (cmd.DroneId is null) return null;
                _state.Mutate(w =>
                {
                    var d = w.Drones.FirstOrDefault(x => x.Id == cmd.DroneId);
                    if (d is not null) d.LinkOk = false;
                });
                // TODO (#7): stop heartbeat for this drone
                return new AlertDto(AlertLevel.Warning, $"Verbinding met {cmd.DroneId} verbroken", cmd.DroneId);

            case CommandType.Reset:
                _state.Reset();
                return new AlertDto(AlertLevel.Info, "Scenario gereset");

            default:
                return null;
        }
    }
}
