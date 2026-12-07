using System.Text.Json;
using Ignis.Backend.Config;
using Ignis.Backend.DTOs;
using Ignis.Backend.Interfaces;
using Microsoft.Extensions.Options;

namespace Ignis.Backend.Repositories;

/// <summary>
/// Loads the map once at startup:
/// 1. shared/map.json (path from Simulation:MapFile) if it exists and is valid,
/// 2. otherwise the embedded fallback map (Data/fallback-map.json).
/// </summary>
public class BuildingRepository : IBuildingRepository
{
    private const string FallbackResource = "Ignis.Backend.fallback-map.json";
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    private readonly MapDto _map;

    public string Source { get; }

    public BuildingRepository(
        IOptions<SimulationOptions> options,
        IWebHostEnvironment env,
        ILogger<BuildingRepository> logger)
    {
        var sharedPath = Path.GetFullPath(Path.Combine(env.ContentRootPath, options.Value.MapFile));

        if (TryLoadFile(sharedPath, logger, out var map))
        {
            _map = map;
            Source = sharedPath;
        }
        else
        {
            _map = LoadEmbedded();
            Source = "embedded fallback";
        }

        logger.LogInformation("Map loaded from {Source} ({Width}x{Height}, {Rooms} rooms)",
            Source, _map.Width, _map.Height, _map.Rooms.Count);
    }

    public MapDto Get() => _map;

    private static bool TryLoadFile(string path, ILogger logger, out MapDto map)
    {
        map = null!;
        if (!File.Exists(path))
        {
            logger.LogWarning("No shared map at {Path}, using embedded fallback", path);
            return false;
        }

        try
        {
            var parsed = JsonSerializer.Deserialize<MapDto>(File.ReadAllText(path), JsonOptions);
            if (parsed is null || parsed.Cells.Length != parsed.Width * parsed.Height)
            {
                logger.LogError("Shared map {Path} is invalid (cells != width*height), using embedded fallback", path);
                return false;
            }
            map = parsed;
            return true;
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Could not read shared map {Path}, using embedded fallback", path);
            return false;
        }
    }

    private static MapDto LoadEmbedded()
    {
        using var stream = typeof(BuildingRepository).Assembly.GetManifestResourceStream(FallbackResource)
            ?? throw new InvalidOperationException($"Embedded resource {FallbackResource} not found");
        return JsonSerializer.Deserialize<MapDto>(stream, JsonOptions)
            ?? throw new InvalidOperationException("Embedded fallback map is empty");
    }
}
