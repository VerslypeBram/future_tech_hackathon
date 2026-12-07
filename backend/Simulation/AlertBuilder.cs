using Ignis.Backend.DTOs;
using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.Simulation;

/// <summary>
/// Turns new detections into operator alerts (Dutch texts, contract format). Pure logic.
/// - person found: critical "Persoon gevonden in &lt;kamer&gt;" (targetId = person id)
/// - fire found:   warning  "Brand gedetecteerd in &lt;kamer&gt;" (targetId = room id), once per room
/// </summary>
public class AlertBuilder
{
    public const string UnknownPlace = "onbekende zone";

    private readonly double _cellSize;
    private readonly Dictionary<(int Cx, int Cy), RoomDto> _roomOfCell = new();
    private readonly HashSet<string> _fireAlertedRooms = new();

    public AlertBuilder(MapDto map)
    {
        _cellSize = map.CellSize;
        foreach (var room in map.Rooms)
            foreach (var c in room.Cells)
                _roomOfCell.TryAdd((c[0], c[1]), room);
    }

    public IReadOnlyList<AlertDto> FromDetection(DetectionResult result)
    {
        var alerts = new List<AlertDto>();

        foreach (var person in result.NewPersons)
        {
            var room = RoomAt((int)Math.Floor(person.X / _cellSize), (int)Math.Floor(person.Y / _cellSize));
            alerts.Add(new AlertDto(AlertLevel.Critical, $"Persoon gevonden in {room?.Name ?? UnknownPlace}", person.Id));
        }

        foreach (var (type, cx, cy) in result.NewHazards)
        {
            if (type != HazardType.Fire) continue;

            var room = RoomAt(cx, cy);
            var key = room?.Id ?? UnknownPlace;
            if (!_fireAlertedRooms.Add(key)) continue; // one fire alert per room

            alerts.Add(new AlertDto(AlertLevel.Warning, $"Brand gedetecteerd in {room?.Name ?? UnknownPlace}", room?.Id));
        }

        return alerts;
    }

    /// <summary>Forget which rooms already raised a fire alert (used by reset).</summary>
    public void Reset() => _fireAlertedRooms.Clear();

    private RoomDto? RoomAt(int cx, int cy) => _roomOfCell.TryGetValue((cx, cy), out var r) ? r : null;
}
