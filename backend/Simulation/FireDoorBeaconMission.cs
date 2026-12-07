using Ignis.Backend.DTOs;
using Ignis.Backend.Interfaces;
using Ignis.Backend.Models.Enums;

namespace Ignis.Backend.Simulation;

public record FireDoorBeaconOptions
{
    public double FlightHeight { get; init; } = 1.5;
    public double DroneSpeed { get; init; } = 1.5;
    public double ReachMeters { get; init; } = 0.25;
    /// <summary>How far in front of the door (in cells, on the side away from the fire) the drone hovers.</summary>
    public int StandOffCells { get; init; } = 2;
    public string LightColor { get; init; } = "#ffffff";
    public string OffLed { get; init; } = "#000000";
    public double LowBattery { get; init; } = 0.20;
}

/// <summary>
/// A drone with nothing left to do hangs in front of the door of a room on fire and shines its light, so the firefighters
/// see where the fire is. For every room with a discovered fire, every door of that room gets one free drone: it flies
/// to a spot a bit outside the door (on the side away from the fire), turns towards the door and turns its light on.
/// Mode GUIDING_FIREFIGHTERS while it does this. Lowest priority: only drones that pass <c>isAvailable</c> (see
/// <see cref="WhenIdle"/>) are used, a drone is released when another task claims it or its link is lost (another free drone
/// takes the door), and it flies home when its door is no longer on a burning room.
/// Talks only to <see cref="IDroneControl"/>; pure logic driven by <see cref="TickAsync"/>.
/// </summary>
public class FireDoorBeaconMission
{
    /// <summary>A door of a burning room and the spot where a drone hovers in front of it.</summary>
    public sealed record Slot(string Key, string RoomId, string RoomName, (int Cx, int Cy) Door, (double X, double Y) Hover, double YawDegrees);

    private sealed class Hover
    {
        public required Slot Slot;
        public bool Arrived;
    }

    private readonly World _world;
    private readonly MapDto _map;
    private readonly IDroneControl _control;
    private readonly FireDoorBeaconOptions _opt;
    private readonly Func<string, bool> _isAvailable;
    private readonly Dictionary<string, Hover> _byDrone = new();
    private readonly Dictionary<string, (double X, double Y, double Z)> _home = new();
    private readonly Dictionary<string, Queue<(double X, double Y)>> _returning = new();
    private readonly Dictionary<string, (double X, double Y)?> _returnTarget = new();
    private List<Slot> _slots = new();
    private long _seenHazardVersion = -1;

    public FireDoorBeaconMission(World world, MapDto map, IDroneControl control, FireDoorBeaconOptions? options = null, Func<string, bool>? isAvailable = null)
    {
        _world = world;
        _map = map;
        _control = control;
        _opt = options ?? new FireDoorBeaconOptions();
        _isAvailable = isAvailable ?? (_ => true);
    }

    /// <summary>
    /// "Only when the drone has nothing else to do": its search zones are done (<see cref="AlarmMission.IsFinished"/>)
    /// and it is not escorting (or flying home from an escort).
    /// </summary>
    public static Func<string, bool> WhenIdle(AlarmMission? alarm, EscortMission? escort)
        => id => (alarm?.IsFinished(id) ?? true) && !(escort?.IsEscorting(id) ?? false);

    /// <summary>Where the drone returns to when its door is no longer needed (default: the first position seen = the dock).</summary>
    public void SetHome(string droneId, double x, double y, double z) => _home[droneId] = (x, y, z);

    /// <summary>The doors of burning rooms that need a drone, in the order they get one.</summary>
    public IReadOnlyList<Slot> Slots => _slots;

    /// <summary>The slot (door) a drone is hanging in front of, or null.</summary>
    public Slot? SlotOf(string droneId) => _byDrone.TryGetValue(droneId, out var h) ? h.Slot : null;

    /// <summary>The drone is at its spot in front of the door with its light on.</summary>
    public bool IsShining(string droneId) => _byDrone.TryGetValue(droneId, out var h) && h.Arrived;

    public bool IsReturning(string droneId) => _returning.ContainsKey(droneId);

    public DroneMode? ModeOf(string droneId)
        => _byDrone.ContainsKey(droneId) ? DroneMode.GuidingFirefighters
         : _returning.ContainsKey(droneId) ? DroneMode.Returning
         : null;

    public async Task<IReadOnlyList<AlertDto>> TickAsync(IReadOnlyList<DronePose> poses, CancellationToken ct = default)
    {
        var alerts = new List<AlertDto>();
        foreach (var p in poses) _home.TryAdd(p.Id, (p.X, p.Y, p.Z));
        var byId = poses.ToDictionary(p => p.Id);

        if (_world.HazardVersion != _seenHazardVersion)
        {
            _seenHazardVersion = _world.HazardVersion;
            _slots = FindSlots();
        }

        // release drones: lost, claimed by another task, or their door is no longer on a burning room
        foreach (var (id, hover) in _byDrone.ToList())
        {
            var stillNeeded = _slots.Any(s => s.Key == hover.Slot.Key);
            var gone = !byId.TryGetValue(id, out var pose) || pose.Lost;
            var claimed = !gone && !_isAvailable(id);
            if (stillNeeded && !gone && !claimed) continue;

            _byDrone.Remove(id);
            if (gone) continue; // the lost-drone warning comes from the BatteryMonitor; another free drone takes the door below
            await _control.SetLedAsync(id, _opt.OffLed, ct);
            if (!claimed) _returning[id] = new Queue<(double X, double Y)>(); // door no longer needed: fly home
        }

        // give every free door a free drone (nearest first)
        foreach (var slot in _slots)
        {
            if (_byDrone.Values.Any(h => h.Slot.Key == slot.Key)) continue;
            var drone = poses
                .Where(d => d.Airborne && !d.Lost && d.Battery >= _opt.LowBattery && !_byDrone.ContainsKey(d.Id) && !_returning.ContainsKey(d.Id) && _isAvailable(d.Id))
                .OrderBy(d => Distance((d.X, d.Y), slot.Hover)).ThenBy(d => d.Id, StringComparer.Ordinal)
                .FirstOrDefault();
            if (drone is null) break;

            _byDrone[drone.Id] = new Hover { Slot = slot };
            await _control.GoToAsync(drone.Id, slot.Hover.X, slot.Hover.Y, _opt.FlightHeight, slot.YawDegrees,
                Math.Max(0.3, Distance((drone.X, drone.Y), slot.Hover) / _opt.DroneSpeed), ct);
            alerts.Add(new AlertDto(AlertLevel.Info, $"{drone.Id} licht de deur van {slot.RoomName} bij: hier is brand", drone.Id));
        }

        // rebalance: a door earlier in the list (e.g. the first door of a newly found burning room) is still free while a drone
        // hangs at a later one (e.g. the second door of another burning room): move that drone, so every burning room is shown
        while (true)
        {
            var free = _slots.FindIndex(s => !_byDrone.Values.Any(h => h.Slot.Key == s.Key));
            if (free < 0) break;
            var later = _byDrone
                .Select(kv => (Id: kv.Key, Index: _slots.FindIndex(s => s.Key == kv.Value.Slot.Key)))
                .Where(x => x.Index > free)
                .OrderByDescending(x => x.Index)
                .FirstOrDefault();
            if (later.Id is null || !byId.TryGetValue(later.Id, out var mover)) break;

            var slot = _slots[free];
            _byDrone[later.Id] = new Hover { Slot = slot };
            await _control.SetLedAsync(later.Id, _opt.OffLed, ct);
            await _control.GoToAsync(later.Id, slot.Hover.X, slot.Hover.Y, _opt.FlightHeight, slot.YawDegrees,
                Math.Max(0.3, Distance((mover.X, mover.Y), slot.Hover) / _opt.DroneSpeed), ct);
            alerts.Add(new AlertDto(AlertLevel.Info, $"{later.Id} licht de deur van {slot.RoomName} bij: hier is brand", later.Id));
        }

        // arrive: light on once in place
        foreach (var (id, hover) in _byDrone)
        {
            if (hover.Arrived || !byId.TryGetValue(id, out var pose)) continue;
            if (Distance((pose.X, pose.Y), hover.Slot.Hover) > _opt.ReachMeters) continue;
            hover.Arrived = true;
            await _control.SetLedAsync(id, _opt.LightColor, ct);
        }

        // drones that no longer have a door fly home
        foreach (var id in _returning.Keys.ToList())
            if (byId.TryGetValue(id, out var pose)) await ReturnAsync(id, pose, ct);

        return alerts;
    }

    // --- slots ---------------------------------------------------------------

    /// <summary>The rooms with a discovered fire (id order) that have at least one door slot.</summary>
    public IReadOnlyList<string> BurningRooms => _slots.Select(s => s.RoomId).Distinct().ToList();

    /// <summary>
    /// Every door of a room with a discovered fire. Interleaved per room (first door of every burning room, then the second
    /// door of every burning room, ...), so with few free drones every burning room gets a drone before a room gets a second one.
    /// </summary>
    private List<Slot> FindSlots()
    {
        var perRoom = FindSlotsPerRoom();
        var slots = new List<Slot>();
        for (var i = 0; perRoom.Any(r => i < r.Count); i++)
            foreach (var room in perRoom)
                if (i < room.Count) slots.Add(room[i]);
        return slots;
    }

    /// <summary>Per room with a discovered fire (rooms in id order): its doors, row-major.</summary>
    private List<List<Slot>> FindSlotsPerRoom()
    {
        var result = new List<List<Slot>>();
        foreach (var room in _map.Rooms.OrderBy(r => r.Id, StringComparer.Ordinal))
        {
            var cells = room.Cells.Select(c => (Cx: c[0], Cy: c[1])).ToHashSet();
            if (!cells.Any(c => _world.IsDiscovered(HazardType.Fire, c.Cx, c.Cy) && _world.HasHazard(HazardType.Fire, c.Cx, c.Cy))) continue;

            var doors = cells
                .SelectMany(c => Neighbours(c.Cx, c.Cy).Append(c)) // a door can be part of the room or just outside it
                .Where(n => _world.InBounds(n.Cx, n.Cy) && _world.CellAt(n.Cx, n.Cy) == CellType.Door)
                .Distinct()
                .OrderBy(d => d.Cy).ThenBy(d => d.Cx);

            var slots = new List<Slot>();
            foreach (var door in doors)
            {
                var spot = HoverSpot(door, cells);
                if (spot is null) continue;
                var (dx, dy) = _world.CellCenter(door.Cx, door.Cy);
                var yaw = Math.Atan2(dy - spot.Value.Y, dx - spot.Value.X) * 180.0 / Math.PI;
                slots.Add(new Slot($"{room.Id}:{door.Cx},{door.Cy}", room.Id, room.Name, door, spot.Value, yaw));
            }
            if (slots.Count > 0) result.Add(slots);
        }
        return result;
    }

    /// <summary>The spot outside the door, away from the room: step through the door and a bit further, as far as it stays walkable.</summary>
    private (double X, double Y)? HoverSpot((int Cx, int Cy) door, HashSet<(int Cx, int Cy)> room)
    {
        // the direction away from the room: opposite of the neighbour that lies inside the room
        var inside = Neighbours(door.Cx, door.Cy).Where(room.Contains).Select(n => ((int)(door.Cx - n.Cx), (int)(door.Cy - n.Cy))).ToList();
        var directions = inside.Count > 0
            ? inside
            : Neighbours(door.Cx, door.Cy).Where(n => !room.Contains(n)).Select(n => (n.Cx - door.Cx, n.Cy - door.Cy)).ToList(); // door is part of the room

        foreach (var (ox, oy) in directions)
        {
            var (nx, ny) = (door.Cx + ox, door.Cy + oy);
            if (!_world.InBounds(nx, ny) || !_world.IsWalkable(nx, ny)) continue;

            var best = (Cx: nx, Cy: ny);
            for (var i = 2; i <= _opt.StandOffCells; i++)
            {
                var (cx, cy) = (door.Cx + ox * i, door.Cy + oy * i);
                if (!_world.InBounds(cx, cy) || !_world.IsWalkable(cx, cy) || room.Contains((cx, cy)) || _world.HasHazard(HazardType.Fire, cx, cy)) break;
                best = (cx, cy);
            }
            return _world.CellCenter(best.Cx, best.Cy);
        }
        return null;
    }

    private static IEnumerable<(int Cx, int Cy)> Neighbours(int cx, int cy)
    {
        yield return (cx, cy - 1);
        yield return (cx + 1, cy);
        yield return (cx, cy + 1);
        yield return (cx - 1, cy);
    }

    // --- going home ----------------------------------------------------------

    private async Task ReturnAsync(string id, DronePose pose, CancellationToken ct)
    {
        var home = _home.TryGetValue(id, out var h) ? h : (X: pose.X, Y: pose.Y, Z: pose.Z);
        var queue = _returning[id];
        if (!_returnTarget.ContainsKey(id))
        {
            foreach (var wp in Navigation.RouteTo(_world, (pose.X, pose.Y), (home.X, home.Y))) queue.Enqueue(wp);
            _returnTarget[id] = null;
        }

        var reached = _returnTarget[id] is { } t && Distance((pose.X, pose.Y), t) <= _opt.ReachMeters;
        if (_returnTarget[id] is null || reached)
        {
            if (queue.Count == 0) { _returning.Remove(id); _returnTarget.Remove(id); return; }
            var next = queue.Dequeue();
            _returnTarget[id] = next;
            var z = queue.Count == 0 ? home.Z : _opt.FlightHeight;
            var yaw = Math.Atan2(next.Y - pose.Y, next.X - pose.X) * 180.0 / Math.PI;
            await _control.GoToAsync(id, next.X, next.Y, z, yaw, Math.Max(0.3, Distance((pose.X, pose.Y), next) / _opt.DroneSpeed), ct);
        }
    }

    private static double Distance((double X, double Y) a, (double X, double Y) b)
        => Math.Sqrt((a.X - b.X) * (a.X - b.X) + (a.Y - b.Y) * (a.Y - b.Y));
}
