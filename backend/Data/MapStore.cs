using System.Text.Json;
using Microsoft.Data.Sqlite;

namespace Ignis.Backend.Data;

/// <summary>The approved map as saved in the database: what the drones scanned, per floor.</summary>
public record SavedMap(DateTimeOffset SavedAt, double Coverage, int[] KnownCells, Dictionary<int, int[]> KnownByFloor);

/// <summary>
/// SQLite storage (file ignis.db next to the backend, path from Simulation:DatabaseFile). Keeps the last approved map, so
/// after a restart or a reset the building does not have to be mapped again; "clear_map" deletes it.
/// </summary>
public class MapStore
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private readonly string _connection;
    private readonly ILogger<MapStore>? _logger;
    private readonly object _lock = new();

    public MapStore(string databaseFile, ILogger<MapStore>? logger = null)
    {
        _connection = new SqliteConnectionStringBuilder { DataSource = databaseFile }.ToString();
        _logger = logger;
        Execute("""
            CREATE TABLE IF NOT EXISTS saved_map (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                saved_at TEXT NOT NULL,
                coverage REAL NOT NULL,
                known_cells TEXT NOT NULL,
                known_by_floor TEXT NOT NULL
            );
            """);
    }

    public void Save(SavedMap map)
    {
        try
        {
            lock (_lock)
            {
                using var db = Open();
                using var cmd = db.CreateCommand();
                cmd.CommandText = """
                    INSERT INTO saved_map (id, saved_at, coverage, known_cells, known_by_floor) VALUES (1, $at, $cov, $known, $floors)
                    ON CONFLICT(id) DO UPDATE SET saved_at = $at, coverage = $cov, known_cells = $known, known_by_floor = $floors;
                    """;
                cmd.Parameters.AddWithValue("$at", map.SavedAt.ToString("O"));
                cmd.Parameters.AddWithValue("$cov", map.Coverage);
                cmd.Parameters.AddWithValue("$known", JsonSerializer.Serialize(map.KnownCells, Json));
                cmd.Parameters.AddWithValue("$floors", JsonSerializer.Serialize(map.KnownByFloor, Json));
                cmd.ExecuteNonQuery();
            }
            _logger?.LogInformation("Map saved ({Cells} cells, coverage {Coverage:P0})", map.KnownCells.Length, map.Coverage);
        }
        catch (Exception ex) { _logger?.LogError(ex, "Map could not be saved"); }
    }

    public SavedMap? Load()
    {
        try
        {
            lock (_lock)
            {
                using var db = Open();
                using var cmd = db.CreateCommand();
                cmd.CommandText = "SELECT saved_at, coverage, known_cells, known_by_floor FROM saved_map WHERE id = 1";
                using var r = cmd.ExecuteReader();
                if (!r.Read()) return null;
                return new SavedMap(
                    DateTimeOffset.Parse(r.GetString(0)),
                    r.GetDouble(1),
                    JsonSerializer.Deserialize<int[]>(r.GetString(2), Json) ?? Array.Empty<int>(),
                    JsonSerializer.Deserialize<Dictionary<int, int[]>>(r.GetString(3), Json) ?? new());
            }
        }
        catch (Exception ex)
        {
            _logger?.LogError(ex, "Saved map could not be read");
            return null;
        }
    }

    public void Clear() => Execute("DELETE FROM saved_map;");

    private void Execute(string sql)
    {
        try
        {
            lock (_lock)
            {
                using var db = Open();
                using var cmd = db.CreateCommand();
                cmd.CommandText = sql;
                cmd.ExecuteNonQuery();
            }
        }
        catch (Exception ex) { _logger?.LogError(ex, "Database error"); }
    }

    private SqliteConnection Open()
    {
        var db = new SqliteConnection(_connection);
        db.Open();
        return db;
    }
}
