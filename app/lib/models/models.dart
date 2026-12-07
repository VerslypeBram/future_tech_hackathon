// Data models for the shared contract (map / state / alert / command).
// Manual JSON parsing: no code generation needed. Contract strings become
// enums at this edge (see enums.dart); nothing past here compares strings.

import 'enums.dart';

export 'enums.dart';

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

  /// Optional drawing-only fields from the backend map (`outline`, `walls`,
  /// `stairs`, `floor`, `originX`, `originY`), passed through untouched to the
  /// 3D view; the app itself never reads them.
  final Map<String, Object?> visual;

  static const visualKeys = ['outline', 'walls', 'stairs', 'floor', 'originX', 'originY'];

  const MapData({
    required this.width,
    required this.height,
    required this.cellSize,
    required this.cells,
    this.rooms = const [],
    this.exits = const [],
    this.docks = const [],
    this.visual = const {},
  });

  int cellAt(int cx, int cy) => cells[cy * width + cx];

  /// The room that contains cell ([cx], [cy]), or null (outside every room).
  Room? roomAt(int cx, int cy) {
    for (final r in rooms) {
      for (final c in r.cells) {
        if (c[0] == cx && c[1] == cy) return r;
      }
    }
    return null;
  }

  Map<String, dynamic> toJson() => {
        'width': width,
        'height': height,
        'cellSize': cellSize,
        'cells': cells,
        'rooms': [for (final r in rooms) r.toJson()],
        'exits': exits,
        'docks': [for (final d in docks) d.toJson()],
        ...visual,
      };

  factory MapData.fromJson(Map<String, dynamic> j) => MapData(
        width: _i(j['width']),
        height: _i(j['height']),
        cellSize: _d(j['cellSize'], 0.5),
        cells: ((j['cells'] as List?) ?? const []).map(_i).toList(),
        rooms: ((j['rooms'] as List?) ?? const [])
            .map((e) => Room.fromJson(Map<String, dynamic>.from(e as Map)))
            .toList(),
        exits: ((j['exits'] as List?) ?? const []).map(_cell).toList(),
        docks: ((j['docks'] as List?) ?? const [])
            .map((e) => Dock.fromJson(Map<String, dynamic>.from(e as Map)))
            .toList(),
        visual: {
          for (final k in visualKeys)
            if (j[k] != null) k: j[k],
        },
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
  final DroneMode mode;

  /// The raw `mode` when it is [DroneMode.unknown] (shown as is).
  final String? unknownMode;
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
    this.unknownMode,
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
        'mode': unknownMode ?? mode.wire,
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

  factory Drone.fromJson(Map<String, dynamic> j) {
    final raw = j['mode'] as String? ?? DroneMode.docked.wire;
    final mode = DroneMode.fromWire(raw);
    return Drone(
      id: j['id'] as String? ?? '',
      mode: mode,
      unknownMode: mode == DroneMode.unknown ? raw : null,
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
}

class Hazard {
  final List<int> cell;
  final HazardType type;
  final double intensity;
  final bool discovered;

  const Hazard({
    required this.cell,
    required this.type,
    this.intensity = 1,
    this.discovered = false,
  });

  Map<String, dynamic> toJson() =>
      {'cell': cell, 'type': type.wire, 'intensity': intensity, 'discovered': discovered};

  factory Hazard.fromJson(Map<String, dynamic> j) => Hazard(
        cell: _cell(j['cell']),
        type: HazardType.fromWire(j['type'] as String? ?? HazardType.fire.wire),
        intensity: _d(j['intensity'], 1),
        discovered: j['discovered'] as bool? ?? false,
      );
}

class Person {
  final String id;
  final double x, y;
  final PersonStatus status;
  final bool discovered;
  final int priority;

  const Person({
    required this.id,
    required this.x,
    required this.y,
    this.status = PersonStatus.trapped,
    this.discovered = false,
    this.priority = 1,
  });

  Map<String, dynamic> toJson() => {
        'id': id,
        'x': x,
        'y': y,
        'status': status.wire,
        'discovered': discovered,
        'priority': priority,
      };

  factory Person.fromJson(Map<String, dynamic> j) => Person(
        id: j['id'] as String? ?? '',
        x: _d(j['x']),
        y: _d(j['y']),
        status: PersonStatus.fromWire(j['status'] as String? ?? PersonStatus.trapped.wire),
        discovered: j['discovered'] as bool? ?? false,
        priority: _i(j['priority'], 1),
      );
}

class RoutePath {
  final String id;
  final RouteKind kind;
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
        'kind': kind.wire,
        if (droneId != null) 'droneId': droneId,
        'points': points,
      };

  factory RoutePath.fromJson(Map<String, dynamic> j) => RoutePath(
        id: j['id'] as String? ?? '',
        kind: RouteKind.fromWire(j['kind'] as String? ?? RouteKind.escort.wire),
        droneId: j['droneId'] as String?,
        points: ((j['points'] as List?) ?? const [])
            .map((p) => [_d((p as List)[0]), _d(p[1])])
            .toList(),
      );
}

class StateData {
  final int tick;
  final Phase phase;

  /// The raw `phase` when it is [Phase.unknown] (shown as is).
  final String? unknownPhase;
  final double coverage;
  final Set<int> knownCells;
  final List<Drone> drones;
  final List<Hazard> hazards;
  final List<Person> persons;
  final List<RoutePath> routes;

  const StateData({
    required this.tick,
    required this.phase,
    this.unknownPhase,
    this.coverage = 0,
    this.knownCells = const {},
    this.drones = const [],
    this.hazards = const [],
    this.persons = const [],
    this.routes = const [],
  });

  Map<String, dynamic> toJson() => {
        'tick': tick,
        'phase': unknownPhase ?? phase.wire,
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
    final rawPhase = j['phase'] as String? ?? Phase.preMapping.wire;
    final phase = Phase.fromWire(rawPhase);
    return StateData(
      tick: _i(j['tick']),
      phase: phase,
      unknownPhase: phase == Phase.unknown ? rawPhase : null,
      coverage: _d(j['coverage']),
      knownCells: ((j['knownCells'] as List?) ?? const []).map(_i).toSet(),
      drones: list('drones', Drone.fromJson),
      hazards: list('hazards', Hazard.fromJson),
      persons: list('persons', Person.fromJson),
      routes: list('routes', RoutePath.fromJson),
    );
  }
}

class Alert {
  final AlertLevel level;
  final String text;
  final String? targetId;

  /// Machine-readable kind (contract #38). Null from older backends and for
  /// codes this app does not know.
  final AlertCode? code;

  const Alert({required this.level, required this.text, this.targetId, this.code});

  bool get critical => level == AlertLevel.critical;

  /// A refused command is feedback, not an emergency: always a small toast
  /// (`warning`), never the red critical banner.
  ///
  /// `NO_SAFE_EXIT` is always critical (banner, flash and sound), also when
  /// the backend sends a lower level.
  Alert get normalized {
    final AlertLevel? fixed = switch (code) {
      AlertCode.commandRejected when critical => AlertLevel.warning,
      AlertCode.noSafeExit when !critical => AlertLevel.critical,
      _ => null,
    };
    return fixed == null ? this : Alert(level: fixed, text: text, targetId: targetId, code: code);
  }

  factory Alert.fromJson(Map<String, dynamic> j) => Alert(
        level: AlertLevel.fromWire(j['level'] as String?),
        text: j['text'] as String? ?? '',
        targetId: j['targetId'] as String?,
        code: AlertCode.fromWire(j['code'] as String?),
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
        points: ((j['points'] as List?) ?? const []).map(_d).toList(),
      );
}

/// Client → server command. One named constructor per type, so a command
/// always carries exactly the fields its type needs.
class Command {
  final CommandType type;
  final List<int>? cell; // only for ignite
  final String? droneId; // only for cut_link and inject_fault
  final InjectFault? fault; // only for inject_fault

  const Command._(this.type, {this.cell, this.droneId, this.fault});

  const Command.startMapping() : this._(CommandType.startMapping);
  const Command.approveMap() : this._(CommandType.approveMap);
  const Command.triggerAlarm() : this._(CommandType.triggerAlarm);
  const Command.landAll() : this._(CommandType.landAll);
  const Command.reset() : this._(CommandType.reset);
  const Command.ignite(List<int> cell) : this._(CommandType.ignite, cell: cell);
  const Command.cutLink(String droneId) : this._(CommandType.cutLink, droneId: droneId);
  const Command.injectFault(String droneId, InjectFault fault)
      : this._(CommandType.injectFault, droneId: droneId, fault: fault);

  Map<String, dynamic> toJson() => {
        'type': type.wire,
        if (cell != null) 'cell': cell,
        if (droneId != null) 'droneId': droneId,
        if (fault != null) 'fault': fault!.wire,
      };
}
