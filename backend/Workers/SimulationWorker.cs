using FireDrone.Backend.Config;
using FireDrone.Backend.Hubs;
using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.Options;

namespace FireDrone.Backend.Workers;

/// <summary>Sim tick loop: advance fire/smoke, run detection, broadcast state.</summary>
public class SimulationWorker : BackgroundService
{
    private readonly IHubContext<SimulationHub> _hub;
    private readonly SimulationOptions _options;

    public SimulationWorker(IHubContext<SimulationHub> hub, IOptions<SimulationOptions> options)
    {
        _hub = hub;
        _options = options.Value;
    }

    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            // TODO: tick services, then _hub.Clients.All.SendAsync("State", dto, ct)
            await Task.Delay(_options.TickMs, ct);
        }
    }
}
