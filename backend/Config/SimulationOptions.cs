namespace Ignis.Backend.Config;

/// <summary>Bound from the "Simulation" section in appsettings.json.</summary>
public class SimulationOptions
{
    /// <summary>Path to the shared map, relative to the backend folder. Falls back to the embedded map if missing.</summary>
    public string MapFile { get; set; } = "../shared/map.json";
    public int TickMs { get; set; } = 100;
    /// <summary>"explore" (default): drones map the floor from their Multi-ranger without knowing the plan (issue #69). "lanes": old fixed sweep lanes.</summary>
    public string MappingMode { get; set; } = "explore";
    /// <summary>SQLite file (relative to the backend folder) that keeps the approved map.</summary>
    public string DatabaseFile { get; set; } = "ignis.db";
    /// <summary>Simulate drones on the other floors (shared/floors). false = only the ground floor (e.g. for the demo).</summary>
    public bool SimulateOtherFloors { get; set; } = true;
}
