using Ignis.Backend.DTOs;
using Ignis.Backend.Interfaces;
using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.Services;

public class CommandService : ICommandService
{
    private readonly ISimulationStateRepository _state;
    private readonly ILogger<CommandService> _logger;

    public CommandService(ISimulationStateRepository state, ILogger<CommandService> logger)
    {
        _state = state;
        _logger = logger;
    }

    public bool Handle(CommandDto command)
    {
        _logger.LogInformation("Command {Type} (drone: {DroneId})", command.Type, command.DroneId ?? "-");

        switch (command.Type)
        {
            case CommandTypes.StartMapping:
                _state.SetPhase(ScenarioPhase.Mapping);
                return true;
            case CommandTypes.ApproveMap:
                _state.SetMapApproved(true);
                return true;
            case CommandTypes.StartFireAlarm:
                _state.SetPhase(ScenarioPhase.FireAlarm);
                return true;
            case CommandTypes.StartEscort:
                _state.SetPhase(ScenarioPhase.Escort);
                return true;
            case CommandTypes.LandAll:
                // Drone layer receives the forwarded command and lands everything.
                return true;
            case CommandTypes.Reset:
                _state.Reset();
                return true;
            default:
                _logger.LogWarning("Unknown command {Type}", command.Type);
                return false;
        }
    }
}
