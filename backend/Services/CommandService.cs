using Ignis.Backend.Data;
using Ignis.Backend.DTOs;
using Ignis.Backend.Interfaces;
using Ignis.Backend.Models.Entities;
using Ignis.Backend.Models.Enums;
using Ignis.Backend.Simulation;

namespace Ignis.Backend.Services;

/// <summary>Command dispatcher. Phase changes are real, the rest are stubs (logs) for now.</summary>
public class CommandService : ICommandService
{
    private readonly ISimulationStateRepository _state;
    private readonly IDroneRegistry _registry;
    private readonly IDroneControl _drones;
    private readonly ScenarioRunner _runner;
    private readonly ILogger<CommandService> _logger;
    private readonly MapStore? _store;
    private readonly FloorScanService? _floors;

    public CommandService(
        ISimulationStateRepository state,
        IDroneRegistry registry,
        IDroneControl drones,
        ScenarioRunner runner,
        ILogger<CommandService> logger,
        MapStore? store = null,
        FloorScanService? floors = null)
    {
        _store = store;
        _floors = floors;
        _state = state;
        _registry = registry;
        _drones = drones;
        _runner = runner;
        _logger = logger;
    }

    public AlertDto? Handle(CommandDto cmd)
    {
        _logger.LogInformation("Command {Type} cell={Cell} drone={DroneId}",
            cmd.Type, cmd.Cell is null ? "-" : string.Join(",", cmd.Cell), cmd.DroneId ?? "-");

        switch (cmd.Type)
        {
            case CommandType.StartMapping:
                return Transition(PhaseEvent.StartMapping,
                    new AlertDto(AlertLevel.Info, "Mapping gestart"));

            case CommandType.ApproveMap:
            {
                var approved = Transition(PhaseEvent.ApproveMap, new AlertDto(AlertLevel.Info, "Kaart goedgekeurd en opgeslagen"));
                if (_state.Phase == Phase.ReadyForEmergency) SaveMap();
                return approved;
            }

            case CommandType.TriggerAlarm:
                return Transition(PhaseEvent.TriggerAlarm,
                    new AlertDto(AlertLevel.Critical, "Brandalarm!"));

            case CommandType.Ignite:
                if (cmd.Cell is not { Length: 2 }) return null;
                _runner.Ignite(cmd.Cell[0], cmd.Cell[1]); // lands in the world on the next tick
                // the building's fire detection raises the alarm by itself once the map is approved (no button needed)
                if (_state.Phase == Phase.ReadyForEmergency && PhaseMachine.TryTransition(_state.Phase, PhaseEvent.TriggerAlarm, out var next))
                {
                    _state.SetPhase(next);
                    return new AlertDto(AlertLevel.Critical, $"Brand gedetecteerd op [{cmd.Cell[0]},{cmd.Cell[1]}]: brandalarm!");
                }
                return new AlertDto(AlertLevel.Warning, $"Brand gestart op [{cmd.Cell[0]},{cmd.Cell[1]}]");

            case CommandType.Extinguish:
                _runner.Extinguish(); // lands in the world on the next tick
                return new AlertDto(AlertLevel.Info, "Brand geblust");

            case CommandType.LandAll:
                Transition(PhaseEvent.LandAll, null);
                foreach (var info in _registry.GetAll())
                    _ = _drones.LandAsync(info.Id);
                return new AlertDto(AlertLevel.Critical, "Alle drones landen");

            case CommandType.ReturnHome:
                // every drone flies back to its own dock, lands and charges. During MAPPING it is a pause ("resume" goes on
                // where they stopped); otherwise every task stops (LANDING_ALL) until reset.
                if (_state.Phase == Phase.Mapping)
                {
                    _runner.ReturnHome();
                    return new AlertDto(AlertLevel.Warning, "Mapping gepauzeerd: alle drones terug naar hun dock");
                }
                Transition(PhaseEvent.LandAll, null);
                _runner.ReturnHome();
                return new AlertDto(AlertLevel.Warning, "Alle drones terug naar hun dock");

            case CommandType.Resume:
                if (_state.Phase != Phase.Mapping || !_runner.Paused) return new AlertDto(AlertLevel.Warning, "Niets om te hervatten");
                _runner.Resume();
                return new AlertDto(AlertLevel.Info, "Mapping hervat: de drones gaan verder waar ze waren");

            case CommandType.CutLink:
                if (cmd.DroneId is null) return null;
                // Stops heartbeats to this drone (drone layer self-lands); LOST after 2 s without telemetry.
                _registry.CutLink(cmd.DroneId);
                return new AlertDto(AlertLevel.Warning, $"Verbinding met {cmd.DroneId} verbroken", cmd.DroneId);

            case CommandType.Reset:
                _state.Reset();
                _runner.Reset();
                _registry.RestoreAllLinks();
                // with a saved map the building does not need to be mapped again
                return RestoreSavedMap() is { } saved
                    ? new AlertDto(AlertLevel.Info, $"Scenario gereset, opgeslagen kaart van {saved.SavedAt.ToLocalTime():dd/MM HH:mm} geladen")
                    : new AlertDto(AlertLevel.Info, "Scenario gereset");

            case CommandType.ClearMap:
                _store?.Clear();
                _state.Reset();
                _runner.Reset();
                _registry.RestoreAllLinks();
                return new AlertDto(AlertLevel.Info, "Opgeslagen kaart gewist: start een nieuwe scan");

            default:
                return null;
        }
    }

    /// <summary>Keep the approved map (scanned cells per floor) in the database.</summary>
    private void SaveMap()
    {
        if (_store is null) return;
        SavedMap? map = null;
        _state.Mutate(w => map = new SavedMap(DateTimeOffset.UtcNow, w.Coverage, w.KnownCells.OrderBy(i => i).ToArray(),
            w.KnownByFloor.ToDictionary(kv => kv.Key, kv => kv.Value)));
        _store.Save(map!);
    }

    /// <summary>
    /// Load the saved map (at startup and after reset): its cells count as scanned and the phase is READY_FOR_EMERGENCY,
    /// so the demo can go straight to the fire. Returns null when there is no saved map.
    /// </summary>
    public SavedMap? RestoreSavedMap()
    {
        if (_store?.Load() is not { } saved) return null;
        _state.SetPhase(Phase.ReadyForEmergency);
        _state.Mutate(w =>
        {
            w.Coverage = saved.Coverage;
            w.KnownCells.Clear();
            foreach (var c in saved.KnownCells) w.KnownCells.Add(c);
            w.KnownByFloor.Clear();
            foreach (var (n, cells) in saved.KnownByFloor) w.KnownByFloor[n] = cells;
        });
        _runner.Preload(saved.KnownCells);
        _floors?.Preload(saved.KnownByFloor);
        _logger.LogInformation("Saved map from {At} loaded", saved.SavedAt);
        return saved;
    }

    /// <summary>Apply a phase event via the phase machine; returns okAlert, or a warning if not allowed now.</summary>
    private AlertDto? Transition(PhaseEvent ev, AlertDto? okAlert)
    {
        var current = _state.Phase;
        if (PhaseMachine.TryTransition(current, ev, out var next))
        {
            _state.SetPhase(next);
            return okAlert;
        }

        _logger.LogWarning("Phase event {Event} not allowed in phase {Phase}", ev, current);
        return new AlertDto(AlertLevel.Warning, $"Niet mogelijk in fase {current}");
    }

    /// <summary>MAPPING -> MAPPING_COMPLETE; raised when coverage is reached (or by the dev endpoint).</summary>
    public bool CompleteMapping()
    {
        if (!PhaseMachine.TryTransition(_state.Phase, PhaseEvent.MappingComplete, out var next)) return false;
        _state.SetPhase(next);
        return true;
    }
}
