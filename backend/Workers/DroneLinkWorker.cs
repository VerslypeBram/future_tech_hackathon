using Ignis.Backend.Interfaces;

namespace Ignis.Backend.Workers;

/// <summary>Every 200 ms: update linkOk / LOST (2 s without telemetry) in the world state.</summary>
public class DroneLinkWorker : BackgroundService
{
    private readonly IDroneRegistry _registry;

    public DroneLinkWorker(IDroneRegistry registry) => _registry = registry;

    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMilliseconds(200));
        while (await timer.WaitForNextTickAsync(ct))
            _registry.Sweep();
    }
}
