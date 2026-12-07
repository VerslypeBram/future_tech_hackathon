namespace Ignis.Backend.Config;

/// <summary>Bound from the "Simulation" section in appsettings.json.</summary>
public class SimulationOptions
{
    /// <summary>Path to the shared map, relative to the backend folder. Falls back to the embedded map if missing.</summary>
    public string MapFile { get; set; } = "../shared/map.json";
    public int TickMs { get; set; } = 100;
}
