using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.Models.Entities;

public class RoutePath
{
    public string Id { get; set; } = "";
    public RouteKind Kind { get; set; }
    public string DroneId { get; set; } = "";
    public List<double[]> Points { get; set; } = new();
}
