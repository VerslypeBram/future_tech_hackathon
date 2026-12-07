using Ignis.Backend.Interfaces;

namespace Ignis.Backend.Services;

/// <summary>TODO (#9): A* over the grid with hazard costs.</summary>
public class RoutingService : IRoutingService
{
    public IReadOnlyList<(int X, int Y)> RouteToExit(int startX, int startY)
        => Array.Empty<(int, int)>();
}
