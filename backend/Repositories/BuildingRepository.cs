using System.Text.Json;
using FireDrone.Backend.Config;
using FireDrone.Backend.Interfaces;
using FireDrone.Backend.Models.Entities;
using Microsoft.Extensions.Options;

namespace FireDrone.Backend.Repositories;

/// <summary>Loads the building grid JSON once and keeps it in memory.</summary>
public class BuildingRepository : IBuildingRepository
{
    private readonly Building _building;

    public BuildingRepository(IOptions<SimulationOptions> options, IWebHostEnvironment env)
    {
        var path = Path.Combine(env.ContentRootPath, options.Value.BuildingFile);
        var json = File.ReadAllText(path);
        _building = JsonSerializer.Deserialize<Building>(json,
            new JsonSerializerOptions { PropertyNameCaseInsensitive = true }) ?? new Building();
    }

    public Building Get() => _building;
}
