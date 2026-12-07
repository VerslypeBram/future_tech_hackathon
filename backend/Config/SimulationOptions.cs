namespace FireDrone.Backend.Config;

/// <summary>Bound from the "Simulation" section in appsettings.json.</summary>
public class SimulationOptions
{
    public string BuildingFile { get; set; } = "Data/buildings/building.json";
    public int TickMs { get; set; } = 100;
}
