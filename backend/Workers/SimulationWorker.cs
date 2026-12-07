using Ignis.Backend.Config;
using Ignis.Backend.Hubs;
using Ignis.Backend.Interfaces;
using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.Options;

namespace Ignis.Backend.Workers;

/// <summary>Sim tick loop (10 Hz): advance fire/smoke, run detection, broadcast "State".</summary>
public class SimulationWorker : BackgroundService
{
    private readonly IHubContext<SimulationHub> _hub;
    private readonly ISimulationStateRepository _state;
    private readonly SimulationOptions _options;
    private readonly ILogger<SimulationWorker> _logger;

    public SimulationWorker(
        IHubContext<SimulationHub> hub,
        ISimulationStateRepository state,
        IOptions<SimulationOptions> options,
        ILogger<SimulationWorker> logger)
    {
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
                // TODO (#8-#11): tick fire/smoke spread, detection, routing here
                var snapshot = _state.Snapshot(tick);
                await _hub.Clients.All.SendAsync("State", snapshot, ct);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                _logger.LogError(ex, "Tick {Tick} failed", tick);
            }
        }
    }
}
