using Ignis.Backend.Config;
using Ignis.Backend.Hubs;
using Ignis.Backend.DTOs;
using Ignis.Backend.Interfaces;
using Ignis.Backend.Models.Entities;
using Ignis.Backend.Models.Enums;
using Ignis.Backend.Simulation;
using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.Options;

namespace Ignis.Backend.Workers;

/// <summary>
/// Sim tick loop (10 Hz): runs the scenario (mapping, fire/smoke, detection, missions) via <see cref="ScenarioRunner"/>,
/// copies the result into the shared state, broadcasts "Alert"s and "State".
/// </summary>
public class SimulationWorker : BackgroundService
{
    private readonly IHubContext<SimulationHub> _hub;
    private readonly ISimulationStateRepository _state;
    private readonly SimulationOptions _options;
    private readonly ILogger<SimulationWorker> _logger;
    private readonly ScenarioRunner _runner;
    private readonly ICommandService _commands;
    private bool _errorLogged;

    public SimulationWorker(
        ScenarioRunner runner,
        ICommandService commands,
        IHubContext<SimulationHub> hub,
        ISimulationStateRepository state,
        IOptions<SimulationOptions> options,
        ILogger<SimulationWorker> logger)
    {
        _runner = runner;
        _commands = commands;
        _hub = hub;
        _state = state;
        _options = options.Value;
        _logger = logger;
    }

    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMilliseconds(_options.TickMs));
        long tick = 0;

        while (await timer.WaitForNextTickAsync(ct))
        {
            try
            {
                tick++;
                await RunScenarioAsync(ct);
                var snapshot = _state.Snapshot(tick);
                await _hub.Clients.All.SendAsync("State", snapshot, ct);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                _logger.LogError(ex, "Tick {Tick} failed", tick);
            }
        }
    }

    private async Task RunScenarioAsync(CancellationToken ct)
    {
        var dt = _options.TickMs / 1000.0;
        var phase = _state.Phase;

        IReadOnlyList<DronePose> poses = Array.Empty<DronePose>();
        _state.Mutate(w => poses = w.Drones.Select(ToPose).ToList());

        var result = await _runner.StepAsync(dt, phase, poses, ct);
        if (_runner.Error is { } error && !_errorLogged)
        {
            _errorLogged = true;
            _logger.LogError("Scenario could not be built from the map: {Error}", error);
        }

        _state.Mutate(w =>
        {
            w.Coverage = result.Coverage;
            w.KnownCells.Clear();
            foreach (var c in result.KnownCells) w.KnownCells.Add(c);

            w.Hazards.Clear();
            w.Hazards.AddRange(result.Hazards.Select(h => new Hazard
            {
                CellX = h.Cell[0], CellY = h.Cell[1], Type = h.Type, Intensity = h.Intensity, Discovered = h.Discovered
            }));
            w.Persons.Clear();
            w.Persons.AddRange(result.Persons.Select(p => new Person
            {
                Id = p.Id, X = p.X, Y = p.Y, Status = p.Status, Discovered = p.Discovered, Priority = p.Priority
            }));
            w.Routes.Clear();
            w.Routes.AddRange(result.Routes.Select(r => new RoutePath
            {
                Id = r.Id, Kind = r.Kind, DroneId = r.DroneId, Points = r.Points.ToList()
            }));

            foreach (var d in w.Drones)
            {
                if (result.Modes.TryGetValue(d.Id, out var mode) && d.Mode != DroneMode.Lost) d.Mode = mode;
                if (result.Sensors.TryGetValue(d.Id, out var s)) { d.TempC = s.TempC; d.CoPpm = s.CoPpm; }
            }
        });

        if (result.MappingComplete) _commands.CompleteMapping();

        foreach (var alert in result.Alerts)
            await _hub.Clients.All.SendAsync("Alert", alert, ct);
    }

    /// <summary>Drone pose for the missions. Airborne = hovering or flying (not docked, launching, landing, landed or lost).</summary>
    private static DronePose ToPose(Drone d)
    {
        var airborne = d.Z > 0.5 && d.Mode is not (DroneMode.Docked or DroneMode.Launching or DroneMode.Landing or DroneMode.Landed or DroneMode.Lost);
        return new DronePose(d.Id, d.X, d.Y, d.Z, airborne, d.Yaw, d.Battery, d.Mode == DroneMode.Lost, d.Ranger);
    }
}
