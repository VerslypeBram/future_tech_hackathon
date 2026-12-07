namespace FireDrone.Backend.Interfaces;

public interface IRoutingService
{
    /// <summary>Grid path from start to nearest safe exit (avoids fire).</summary>
    IReadOnlyList<(int X, int Y)> RouteToExit(int startX, int startY);
}
