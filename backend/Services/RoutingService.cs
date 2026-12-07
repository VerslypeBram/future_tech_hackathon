using FireDrone.Backend.Interfaces;

namespace FireDrone.Backend.Services;

/// <summary>TODO: A* / BFS over the grid, avoiding fire cells.</summary>
public class RoutingService : IRoutingService
{
    public IReadOnlyList<(int X, int Y)> RouteToExit(int startX, int startY)
        => Array.Empty<(int, int)>();
}
