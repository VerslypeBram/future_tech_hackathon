using Ignis.Backend.Interfaces;

namespace Ignis.Backend.Workers;

/// <summary>Sends "heartbeat" to all drones at 5 Hz (contract: >= 2 Hz); skips drones with a cut link.</summary>
public class HeartbeatWorker : BackgroundService
{
    private static readonly TimeSpan Interval = TimeSpan.FromMilliseconds(200); // 5 Hz

    private readonly IEnumerable<IHeartbeatTarget> _targets;
    private readonly IDroneRegistry _registry;
    private readonly ILogger<HeartbeatWorker> _logger;

    public HeartbeatWorker(IEnumerable<IHeartbeatTarget> targets, IDroneRegistry registry, ILogger<HeartbeatWorker> logger)
    {
        _targets = targets;
        _registry = registry;
        _logger = logger;
    }

    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        using var timer = new PeriodicTimer(Interval);
        long t = 0;
        while (await timer.WaitForNextTickAsync(ct))
        {
            t++;
            foreach (var target in _targets)
            {
                try { await target.SendHeartbeatAsync(t, _registry.IsHeartbeatCut, ct); }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    _logger.LogWarning(ex, "Heartbeat failed");
                }
            }
        }
    }
}
