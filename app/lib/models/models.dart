// Data models for the shared contract (map / state / alert / command).
// Manual JSON parsing: no code generation needed.

double _d(Object? v, [double fallback = 0]) =>
    v is num ? v.toDouble() : fallback;

int _i(Object? v, [int fallback = 0]) => v is num ? v.toInt() : fallback;

List<int> _cell(Object? v) {
  final l = (v as List?) ?? const [0, 0];
  return [_i(l[0]), _i(l[1])];
}

/// Cell values in [MapData.cells].
abstract final class CellType {
  static const floor = 0;
  static const wall = 1;
  static const door = 2;
  static const window = 3;
  static const exit = 4;
}

class Room {
  final String id;
  final String name;
  final List<List<int>> cells;

  const Room({required this.id, required this.name, required this.cells});

  Map<String, dynamic> toJson() => {'id': id, 'name': name, 'cells': cells};

  factory Room.fromJson(Map<String, dynamic> j) => Room(
        id: j['id'] as String? ?? '',
        name: j['name'] as String? ?? '',
        cells: ((j['cells'] as List?) ?? const []).map(_cell).toList(),
      );
}

class Dock {
  final String id;
  final double x, y, z;

  const Dock({required this.id, required this.x, required this.y, required this.z});

  Map<String, dynamic> toJson() => {'id': id, 'x': x, 'y': y, 'z': z};

  factory Dock.fromJson(Map<String, dynamic> j) => Dock(
        id: j['id'] as String? ?? '',
        x: _d(j['x']),
        y: _d(j['y']),
        z: _d(j['z']),
      );
}

/// Ground-truth grid. The app only *draws* the cells listed in
/// [StateData.knownCells], so the floorplan grows while drones scan.
class MapData {
  final int width;
  final int height;
  final double cellSize;
  final List<int> cells; // row-major: index = cy * width + cx
  final List<Room> rooms;
  final List<List<int>> exits;
  final List<Dock> docks;

  const MapData({
    required this.width,
    required this.height,
    required this.cellSize,
    required this.cells,
    this.rooms = const [],
    this.exits = const [],
    this.docks = const [],
  });

  int cellAt(int cx, int cy) => cells[cy * width + cx];

  Map<String, dynamic> toJson() => {
        'width': width,
        'height': height,
        'cellSize': cellSize,
        'cells': cells,
        'rooms': [for (final r in rooms) r.toJson()],
        'exits': exits,
        'docks': [for (final d in docks) d.toJson()],
      };

  factory MapData.fromJson(Map<String, dynamic> j) => MapData(
        width: _i(j['width']),
        height: _i(j['height']),
        cellSize: _d(j['cellSize'], 0.5),
        cells: ((j['cells'] as List?) ?? const []).map((e) => _i(e)).toList(),
        rooms: ((j['rooms'] as List?) ?? const [])
            .map((e) => Room.fromJson(Map<String, dynamic>.from(e as Map)))
            .toList(),
        exits: ((j['exits'] as List?) ?? const []).map(_cell).toList(),
        docks: ((j['docks'] as List?) ?? const [])
            .map((e) => Dock.fromJson(Map<String, dynamic>.from(e as Map)))
            .toList(),
      );
}

/// Sensor readings. A value is `null` when the sensor is broken: show "—",
/// never a made-up number.
class Sensors {
  final double? tempC;
  final double? coPpm;

  const Sensors({this.tempC = 0, this.coPpm = 0});

  Map<String, dynamic> toJson() => {'tempC': tempC, 'coPpm': coPpm};

  factory Sensors.fromJson(Map<String, dynamic>? j) => j == null
      ? const Sensors()
      : Sensors(
          tempC: j.containsKey('tempC') && j['tempC'] == null ? null : _d(j['tempC']),
          coPpm: j.containsKey('coPpm') && j['coPpm'] == null ? null : _d(j['coPpm']),
        );
}

class Drone {
  final String id;
  final String mode;
  final double x, y, z;
  final double yaw; // degrees, 0 = +x
  final double battery; // 0..1
  final String led; // #rrggbb
  final bool linkOk;
  final Sensors sensors;

  /// Broken parts, e.g. `motor_m2`, `ranger_front`, `flow`, `temp_sensor`,
  /// `battery` (contract #38). Empty when the backend does not send it.
  final List<String> faults;

  /// Milliseconds since the last telemetry from this drone (contract #38).
  final int? lastSeenMs;

  const Drone({
    required this.id,
    required this.mode,
    required this.x,
    required this.y,
    required this.z,
    this.yaw = 0,
    this.battery = 1,
    this.led = '#000000',
    this.linkOk = true,
    this.sensors = const Sensors(),
    this.faults = const [],
    this.lastSeenMs,
  });

  Map<String, dynamic> toJson() => {
        'id': id,
        'mode': mode,
        'x': x,
        'y': y,
        'z': z,
        'yaw': yaw,
        'battery': battery,
        'led': led,
        'linkOk': linkOk,
        'sensors': sensors.toJson(),
        'faults': faults,
        if (lastSeenMs != null) 'lastSeenMs': lastSeenMs,
      };

  factory Drone.fromJson(Map<String, dynamic> j) => Drone(
        id: j['id'] as String? ?? '',
        mode: j['mode'] as String? ?? 'DOCKED',
        x: _d(j['x']),
        y: _d(j['y']),
        z: _d(j['z']),
        yaw: _d(j['yaw']),
        battery: _d(j['battery'], 1),
        led: j['led'] as String? ?? '#000000',
        linkOk: j['linkOk'] as bool? ?? true,
        sensors: Sensors.fromJson(
            j['sensors'] == null ? null : Map<String, dynamic>.from(j['sensors'] as Map)),
        faults: ((j['faults'] as List?) ?? const []).map((e) => '$e').toList(),
        lastSeenMs: j['lastSeenMs'] is num ? (j['lastSeenMs'] as num).toInt() : null,
      );
}

class Hazard {
  final List<int> cell;
  final String type; // fire | smoke | heat | gas
  final double intensity;
  final bool discovered;

  const Hazard({
    required this.cell,
    required this.type,
    this.intensity = 1,
    this.discovered = false,
  });

  Map<String, dynamic> toJson() =>
      {'cell': cell, 'type': type, 'intensity': intensity, 'discovered': discovered};

  factory Hazard.fromJson(Map<String, dynamic> j) => Hazard(
        cell: _cell(j['cell']),
        type: j['type'] as String? ?? 'fire',
        intensity: _d(j['intensity'], 1),
        discovered: j['discovered'] as bool? ?? false,
      );
}

class Person {
  final String id;
  final double x, y;
  final String status; // TRAPPED | ESCORTED | SAFE | UNRESPONSIVE
  final bool discovered;
  final int priority;

  const Person({
    required this.id,
    required this.x,
    required this.y,
    this.status = 'TRAPPED',
    this.discovered = false,
    this.priority = 1,
  });

  Map<String, dynamic> toJson() => {
        'id': id,
        'x': x,
        'y': y,
        'status': status,
        'discovered': discovered,
        'priority': priority,
      };

  factory Person.fromJson(Map<String, dynamic> j) => Person(
        id: j['id'] as String? ?? '',
        x: _d(j['x']),
        y: _d(j['y']),
        status: j['status'] as String? ?? 'TRAPPED',
        discovered: j['discovered'] as bool? ?? false,
        priority: _i(j['priority'], 1),
      );
}

class RoutePath {
  final String id;
  final String kind; // escort | firefighter
  final String? droneId;
  final List<List<double>> points;

  const RoutePath({
    required this.id,
    required this.kind,
    this.droneId,
    this.points = const [],
  });

  Map<String, dynamic> toJson() => {
        'id': id,
        'kind': kind,
        if (droneId != null) 'droneId': droneId,
        'points': points,
      };

  factory RoutePath.fromJson(Map<String, dynamic> j) => RoutePath(
        id: j['id'] as String? ?? '',
        kind: j['kind'] as String? ?? 'escort',
        droneId: j['droneId'] as String?,
        points: ((j['points'] as List?) ?? const [])
            .map((p) => [_d((p as List)[0]), _d(p[1])])
            .toList(),
      );
}

class StateData {
  final int tick;
  final String phase;
  final double coverage;
  final Set<int> knownCells;
  final List<Drone> drones;
  final List<Hazard> hazards;
  final List<Person> persons;
  final List<RoutePath> routes;

  const StateData({
    required this.tick,
    required this.phase,
    this.coverage = 0,
    this.knownCells = const {},
    this.drones = const [],
    this.hazards = const [],
    this.persons = const [],
    this.routes = const [],
  });

  Map<String, dynamic> toJson() => {
        'tick': tick,
        'phase': phase,
        'coverage': coverage,
        'knownCells': knownCells.toList(),
        'drones': [for (final d in drones) d.toJson()],
        'hazards': [for (final h in hazards) h.toJson()],
        'persons': [for (final p in persons) p.toJson()],
        'routes': [for (final r in routes) r.toJson()],
      };

  factory StateData.fromJson(Map<String, dynamic> j) {
    List<T> list<T>(String key, T Function(Map<String, dynamic>) f) =>
        ((j[key] as List?) ?? const [])
            .map((e) => f(Map<String, dynamic>.from(e as Map)))
            .toList();
    return StateData(
      tick: _i(j['tick']),
      phase: j['phase'] as String? ?? 'PRE_MAPPING',
      coverage: _d(j['coverage']),
      knownCells: ((j['knownCells'] as List?) ?? const []).map((e) => _i(e)).toSet(),
      drones: list('drones', Drone.fromJson),
      hazards: list('hazards', Hazard.fromJson),
      persons: list('persons', Person.fromJson),
      routes: list('routes', RoutePath.fromJson),
    );
  }
}

class Alert {
  final String level; // info | warning | critical
  final String text;
  final String? targetId;

  /// Machine-readable kind (contract #38): `DRONE_FAULT`, `DRONE_LOST`,
  /// `NO_SAFE_EXIT`, `COMMAND_REJECTED`. Null from older backends.
  final String? code;

  const Alert({required this.level, required this.text, this.targetId, this.code});

  /// A refused command is feedback, not an emergency: always a small toast
  /// (`warning`), never the red critical banner.
  ///
  /// `NO_SAFE_EXIT` is always critical (banner, flash and sound), also when
  /// the backend sends a lower level.
  Alert get normalized {
    if (code == 'COMMAND_REJECTED' && level == 'critical') {
      return Alert(level: 'warning', text: text, targetId: targetId, code: code);
    }
    if (code == 'NO_SAFE_EXIT' && level != 'critical') {
      return Alert(level: 'critical', text: text, targetId: targetId, code: code);
    }
    return this;
  }

  factory Alert.fromJson(Map<String, dynamic> j) => Alert(
        level: j['level'] as String? ?? 'info',
        text: j['text'] as String? ?? '',
        targetId: j['targetId'] as String?,
        code: j['code'] as String?,
      );
}

/// Scan point cloud from the drones' distance sensors (proposed contract
/// addition, server → client `ScanPoints`).
///
/// `points` is a flat list `[x0, y0, z0, x1, y1, z1, …]` in world meters.
/// `reset: true` → drop the current cloud first (sent on connect with the
/// full cloud, and when mapping restarts); otherwise only new points.
class ScanBatch {
  final bool reset;
  final List<double> points;

  const ScanBatch({required this.reset, required this.points});

  int get length => points.length ~/ 3;

  factory ScanBatch.fromJson(Map<String, dynamic> j) => ScanBatch(
        reset: j['reset'] as bool? ?? false,
        points: ((j['points'] as List?) ?? const []).map((e) => _d(e)).toList(),
      );
}

/// Client → server command.
class Command {
  final String type; // start_mapping | approve_map | trigger_alarm | ignite | land_all | cut_link | inject_fault | reset
  final List<int>? cell; // only for ignite
  final String? droneId; // only for cut_link and inject_fault
  final String? fault; // only for inject_fault: motor | ranger | flow | temp_sensor | battery_drain | battery_empty

  const Command(this.type, {this.cell, this.droneId, this.fault});

  Map<String, dynamic> toJson() => {
        'type': type,
        if (cell != null) 'cell': cell,
        if (droneId != null) 'droneId': droneId,
        if (fault != null) 'fault': fault,
      };
}
