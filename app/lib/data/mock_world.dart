import 'dart:math';

import '../models/models.dart';

/// Local stand-in for the backend, so the app works without it.
/// This is NOT the real simulation (that lives in /drones and /backend);
/// it only plays the same scenario in the same contract format.
///
/// Scenario (phase rules as in `backend/Simulation/PhaseMachine.cs`):
/// 1. Start: PRE_MAPPING, nothing known yet, drones in their docks.
/// 2. `start_mapping` (only in PRE_MAPPING) runs the mapping flight live
///    (the map and point cloud grow), ending in MAPPING_COMPLETE.
/// 3. `approve_map` (only in MAPPING_COMPLETE) → READY_FOR_EMERGENCY.
/// 4. `trigger_alarm` (only in READY_FOR_EMERGENCY), or [autoAlarmAfter]
///    seconds in READY: a fire starts in the lab, phase ALARM, drones launch
///    and patrol the rooms. Fire and smoke spread; hazards and persons only
///    become `discovered` when a drone sees them.
/// A command that is not allowed in the current phase changes nothing and
/// raises a warning alert, like the backend does.
///
/// Scan points come from simulated Multi-ranger (front/back/left/right/up)
/// and Flow deck (down) distance sensors at 20 Hz, like a real Crazyflie.
///
/// Pure and deterministic: call [step] with a time delta, read [state].
class MockWorld {
  static const width = 40;
  static const height = 24;
  static const cellSize = 0.5;
  static const ceiling = 2.6; // m
  static const speed = 1.2; // m/s
  static const rangerMax = 4.0; // m, VL53L1x range
  static const rangerHz = 20.0;
  static const rangerNoise = 0.015; // m (std dev)
  static const seeRadius = 4.0; // m, detection range for fire / persons

  /// Seconds in READY_FOR_EMERGENCY before the fire starts by itself
  /// (null = only on command, the default).
  final double? autoAlarmAfter;

  late final MapData map = _buildMap();

  late Random _rng;
  int _tick = 0;
  double _phaseTime = 0;
  String _phase = 'PRE_MAPPING';
  final Set<int> _known = {};
  late List<_MockDrone> _drones;
  final Map<String, _Hz> _hazards = {}; // key: "type:index"
  late List<_MockPerson> _persons;
  final List<Alert> _pendingAlerts = [];
  double _spreadTimer = 0;

  final List<double> _cloud = [];
  final List<double> _newPoints = [];
  bool _cloudReset = true;

  MockWorld({this.autoAlarmAfter}) {
    reset();
  }

  // --- public API -----------------------------------------------------------

  /// Back to the start of the scenario: nothing mapped, drones docked.
  void reset() => _initEntities();

  /// Mock-only shortcut: runs the mapping flight in fast-forward and approves
  /// the map, so the scenario is READY_FOR_EMERGENCY with a full point cloud.
  void skipToReady() {
    _initEntities();
    _startMapping(silent: true);
    for (var i = 0; i < 6000 && _phase == 'MAPPING'; i++) {
      step(0.05);
    }
    _pendingAlerts.clear();
    _setPhase('READY_FOR_EMERGENCY');
    _tick = 0;
    _cloudReset = true;
    _newPoints.clear();
  }

  /// Alerts produced since the last call.
  List<Alert> takeAlerts() {
    final a = List<Alert>.of(_pendingAlerts);
    _pendingAlerts.clear();
    return a;
  }

  /// Scan points (flat x,y,z list) since the last call. When `reset` is true
  /// the receiver must drop its cloud first; `points` is then the full cloud.
  ScanBatch takeScan() {
    final ScanBatch b;
    if (_cloudReset) {
      b = ScanBatch(reset: true, points: List.of(_cloud));
    } else {
      b = ScanBatch(reset: false, points: List.of(_newPoints));
    }
    _cloudReset = false;
    _newPoints.clear();
    return b;
  }

  void command(Command cmd) {
    switch (cmd.type) {
      case 'reset':
        reset();
        _pendingAlerts.add(const Alert(level: 'info', text: 'Scenario gereset'));
      case 'start_mapping':
        if (_allowed('PRE_MAPPING')) {
          _initEntities();
          _startMapping();
        }
      case 'approve_map':
        if (_allowed('MAPPING_COMPLETE')) {
          _setPhase('READY_FOR_EMERGENCY');
          _pendingAlerts.add(const Alert(level: 'info', text: 'Kaart goedgekeurd'));
        }
      case 'trigger_alarm':
        if (_allowed('READY_FOR_EMERGENCY')) _alarm();
      case 'ignite':
        final c = cmd.cell;
        if (c != null && _isOpen(c[0], c[1])) {
          _addFire(c[1] * width + c[0], 0.5);
          if (_phase == 'READY_FOR_EMERGENCY') _alarm();
        }
      case 'land_all':
        _setPhase('LANDING_ALL');
        for (final d in _drones) {
          d.returnHome();
        }
      case 'cut_link':
        for (final d in _drones.where((d) => d.id == cmd.droneId)) {
          d.cutLink();
          _pendingAlerts.add(Alert(level: 'warning', text: 'Verbinding met ${d.id} verbroken: drone landt', targetId: d.id));
        }
    }
  }

  /// True when the phase is [phase]; otherwise queues the backend's refusal.
  bool _allowed(String phase) {
    if (_phase == phase) return true;
    _pendingAlerts.add(Alert(level: 'warning', text: 'Niet mogelijk in fase $_phase'));
    return false;
  }

  void step(double dt) {
    _tick++;
    _phaseTime += dt;

    if (_phase == 'READY_FOR_EMERGENCY' &&
        autoAlarmAfter != null &&
        _phaseTime >= autoAlarmAfter!) {
      _alarm();
    }

    for (final d in _drones) {
      d.step(dt, spin: _phase == 'MAPPING');
      if (!d.airborne) continue;
      if (_phase == 'MAPPING') {
        _markVisible(d.x, d.y, rangerMax);
        d.rangerTimer += dt;
        while (d.rangerTimer >= 1 / rangerHz) {
          d.rangerTimer -= 1 / rangerHz;
          _sampleRangers(d);
        }
      }
    }

    if (_phase == 'MAPPING' && _drones.every((d) => d.mode == 'DOCKED')) {
      _setPhase('MAPPING_COMPLETE');
      _pendingAlerts.add(const Alert(level: 'info', text: 'Mapping voltooid: kaart klaar voor goedkeuring'));
    }

    if (_phase == 'ALARM' || _phase == 'LANDING_ALL') {
      _spreadTimer += dt;
      if (_spreadTimer >= 2.0) {
        _spreadTimer = 0;
        _spread();
      }
      _discover();
    }
  }

  StateData get state => StateData(
        tick: _tick,
        phase: _phase,
        coverage: _coverage,
        knownCells: Set.of(_known),
        drones: [for (final d in _drones) d.toDrone(_sensorsAt(d))],
        hazards: [
          for (final h in _hazards.values)
            Hazard(cell: [h.index % width, h.index ~/ width], type: h.type, intensity: h.intensity, discovered: h.discovered),
        ],
        persons: [
          for (final p in _persons)
            Person(id: p.id, x: p.x, y: p.y, status: 'TRAPPED', discovered: p.discovered, priority: p.priority),
        ],
      );

  // --- scenario -------------------------------------------------------------

  void _initEntities() {
    _rng = Random(42);
    _tick = 0;
    _known.clear();
    _hazards.clear();
    _pendingAlerts.clear();
    _cloud.clear();
    _newPoints.clear();
    _cloudReset = true;
    _spreadTimer = 0;
    _drones = [
      for (var i = 0; i < map.docks.length; i++)
        _MockDrone('cf${i + 1}', map.docks[i], _paths[i]),
    ];
    _persons = [
      _MockPerson('p1', _c(35), _c(4), 1),
      _MockPerson('p2', _c(17), _c(20), 2),
    ];
    _setPhase('PRE_MAPPING');
  }

  void _startMapping({bool silent = false}) {
    _setPhase('MAPPING');
    for (final d in _drones) {
      d.launch(mapping: true);
    }
    if (!silent) _pendingAlerts.add(const Alert(level: 'info', text: 'Mapping gestart'));
  }

  void _alarm() {
    if (_phase == 'ALARM') return;
    if (!_hazards.values.any((h) => h.type == 'fire')) {
      _addFire(20 * width + 34, 0.6); // the lab, at the back
    }
    _setPhase('ALARM');
    _pendingAlerts.add(const Alert(level: 'critical', text: 'Brandalarm! Drones vertrekken'));
    for (final d in _drones) {
      d.launch(mapping: false);
    }
  }

  void _setPhase(String p) {
    _phase = p;
    _phaseTime = 0;
  }

  double get _coverage {
    // Share of the building's cells (all of them are reachable or visible).
    return min(1.0, _known.length / (width * height));
  }

  // --- fire & smoke ---------------------------------------------------------

  void _addFire(int index, double intensity) {
    _hazards['fire:$index'] ??= _Hz(index, 'fire', intensity);
  }

  bool _isOpen(int cx, int cy) {
    if (cx < 0 || cy < 0 || cx >= width || cy >= height) return false;
    final v = map.cellAt(cx, cy);
    return v == CellType.floor || v == CellType.door;
  }

  void _spread() {
    final fires = _hazards.values.where((h) => h.type == 'fire').toList();
    for (final f in fires) {
      f.intensity = min(1.0, f.intensity + 0.08);
      if (fires.length < 30 && _rng.nextDouble() < 0.6) {
        final cx = f.index % width, cy = f.index ~/ width;
        final n = [[1, 0], [-1, 0], [0, 1], [0, -1]][_rng.nextInt(4)];
        if (_isOpen(cx + n[0], cy + n[1])) _addFire((cy + n[1]) * width + cx + n[0], 0.3);
      }
    }
    // Smoke: open cells within 4 steps of a fire (through doors, not walls).
    final dist = <int, int>{};
    final queue = <int>[];
    for (final f in _hazards.values.where((h) => h.type == 'fire')) {
      dist[f.index] = 0;
      queue.add(f.index);
    }
    for (var qi = 0; qi < queue.length; qi++) {
      final i = queue[qi];
      final d = dist[i]!;
      if (d >= 4) continue;
      final cx = i % width, cy = i ~/ width;
      for (final n in const [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        final nx = cx + n[0], ny = cy + n[1];
        final ni = ny * width + nx;
        if (_isOpen(nx, ny) && !dist.containsKey(ni)) {
          dist[ni] = d + 1;
          queue.add(ni);
        }
      }
    }
    dist.forEach((i, d) {
      if (d == 0 || (i % 2 != 0)) return; // sparse smoke markers
      final s = _hazards['smoke:$i'] ??= _Hz(i, 'smoke', 0);
      s.intensity = max(s.intensity, 0.7 - d * 0.12);
    });
  }

  void _discover() {
    for (final d in _drones.where((d) => d.airborne)) {
      final cx0 = (d.x / cellSize).floor(), cy0 = (d.y / cellSize).floor();
      for (final h in _hazards.values.where((h) => !h.discovered)) {
        final cx = h.index % width, cy = h.index ~/ width;
        if (_withinSight(cx0, cy0, cx, cy)) {
          h.discovered = true;
          if (h.type == 'fire' && !_hazards.values.any((o) => o != h && o.type == 'fire' && o.discovered)) {
            _pendingAlerts.add(Alert(level: 'warning', text: 'Brand gedetecteerd in ${_roomName(cx, cy)}'));
          }
        }
      }
      for (final p in _persons.where((p) => !p.discovered)) {
        if (_withinSight(cx0, cy0, (p.x / cellSize).floor(), (p.y / cellSize).floor())) {
          p.discovered = true;
          final cx = (p.x / cellSize).floor(), cy = (p.y / cellSize).floor();
          _pendingAlerts.add(Alert(level: 'critical', text: 'Persoon gevonden in ${_roomName(cx, cy)}', targetId: p.id));
        }
      }
    }
  }

  bool _withinSight(int x0, int y0, int x1, int y1) {
    final dx = (x1 - x0) * cellSize, dy = (y1 - y0) * cellSize;
    return dx * dx + dy * dy <= seeRadius * seeRadius && _lineOfSight(x0, y0, x1, y1);
  }

  String _roomName(int cx, int cy) {
    for (final r in map.rooms) {
      if (r.cells.any((c) => c[0] == cx && c[1] == cy)) return r.name;
    }
    return 'het gebouw';
  }

  Sensors _sensorsAt(_MockDrone d) {
    var temp = 21.0, co = 0.0;
    for (final h in _hazards.values) {
      final hx = _c(h.index % width), hy = _c(h.index ~/ width);
      final r2 = pow(hx - d.x, 2) + pow(hy - d.y, 2) + 1;
      if (h.type == 'fire') temp += 120 * h.intensity / r2;
      if (h.type == 'smoke') co += 40 * h.intensity / r2;
    }
    return Sensors(tempC: double.parse(temp.toStringAsFixed(1)), coPpm: co.roundToDouble());
  }

  // --- scanning -------------------------------------------------------------

  void _markVisible(double x, double y, double radius) {
    final cx0 = (x / cellSize).floor();
    final cy0 = (y / cellSize).floor();
    final r = (radius / cellSize).ceil();
    for (var cy = max(0, cy0 - r); cy <= min(height - 1, cy0 + r); cy++) {
      for (var cx = max(0, cx0 - r); cx <= min(width - 1, cx0 + r); cx++) {
        final dx = cx - cx0, dy = cy - cy0;
        if (dx * dx + dy * dy > r * r) continue;
        final idx = cy * width + cx;
        if (_known.contains(idx)) continue;
        if (_lineOfSight(cx0, cy0, cx, cy)) _known.add(idx);
      }
    }
  }

  /// True if no wall lies strictly between the two cells (target wall cells
  /// themselves are visible).
  bool _lineOfSight(int x0, int y0, int x1, int y1) {
    final steps = max((x1 - x0).abs(), (y1 - y0).abs());
    for (var s = 1; s < steps; s++) {
      final t = s / steps;
      final cx = (x0 + (x1 - x0) * t).round();
      final cy = (y0 + (y1 - y0) * t).round();
      final v = map.cellAt(cx, cy);
      if (v == CellType.wall || v == CellType.window) return false;
    }
    return true;
  }

  bool _solidAt(double x, double y) {
    final cx = (x / cellSize).floor(), cy = (y / cellSize).floor();
    if (cx < 0 || cy < 0 || cx >= width || cy >= height) return false;
    final v = map.cellAt(cx, cy);
    return v == CellType.wall || v == CellType.window;
  }

  double _noise() {
    // Box-Muller.
    final u = max(1e-9, _rng.nextDouble()), v = _rng.nextDouble();
    return sqrt(-2 * log(u)) * cos(2 * pi * v) * rangerNoise;
  }

  void _addPoint(double x, double y, double z) {
    final p = [x + _noise(), y + _noise(), z + _noise()];
    _cloud.addAll(p);
    _newPoints.addAll(p);
  }

  void _sampleRangers(_MockDrone d) {
    final yaw = d.yaw * pi / 180;
    for (final off in const [0.0, pi / 2, pi, 3 * pi / 2]) {
      final dx = cos(yaw + off), dy = sin(yaw + off);
      for (var t = 0.03; t <= rangerMax; t += 0.03) {
        final x = d.x + dx * t, y = d.y + dy * t;
        if (x < 0 || y < 0 || x > width * cellSize || y > height * cellSize) break;
        if (_solidAt(x, y)) {
          _addPoint(x, y, d.z);
          break;
        }
      }
    }
    if (ceiling - d.z <= rangerMax) _addPoint(d.x, d.y, ceiling); // up
    _addPoint(d.x, d.y, 0); // down (Flow deck)
  }

  // --- building -------------------------------------------------------------

  /// Cell center in meters.
  static double _c(int cell) => (cell + 0.5) * cellSize;

  // Flight paths in cell coordinates, per drone.
  static const _paths = [
    // cf1: corridor sweep, room 1 + room 4
    [[6, 11], [37, 11], [37, 12], [2, 12], [6, 11], [6, 9], [6, 5], [2, 2], [11, 2], [11, 7], [2, 7], [6, 5], [6, 9], [6, 11],
     [6, 14], [6, 17], [2, 16], [11, 16], [11, 21], [2, 21], [6, 17], [6, 14], [6, 11]],
    // cf2: room 2 + room 5
    [[20, 11], [20, 9], [20, 5], [15, 2], [24, 2], [24, 7], [15, 7], [20, 5], [20, 9], [20, 11],
     [20, 14], [20, 17], [15, 16], [24, 16], [24, 21], [15, 21], [20, 17], [20, 14], [20, 11]],
    // cf3: room 3 + lab
    [[32, 11], [32, 9], [32, 5], [28, 2], [37, 2], [37, 7], [28, 7], [32, 5], [32, 9], [32, 11],
     [32, 14], [32, 17], [28, 16], [37, 16], [37, 21], [28, 21], [32, 17], [32, 14], [32, 11]],
  ];

  static MapData _buildMap() {
    final cells = List<int>.filled(width * height, CellType.floor);
    void set(int cx, int cy, int v) => cells[cy * width + cx] = v;

    // Outer walls.
    for (var cx = 0; cx < width; cx++) {
      set(cx, 0, CellType.wall);
      set(cx, height - 1, CellType.wall);
    }
    for (var cy = 0; cy < height; cy++) {
      set(0, cy, CellType.wall);
      set(width - 1, cy, CellType.wall);
    }
    // Corridor walls (corridor = rows 10..13) and room dividers.
    for (var cx = 0; cx < width; cx++) {
      set(cx, 9, CellType.wall);
      set(cx, 14, CellType.wall);
    }
    for (final cx in [13, 26]) {
      for (var cy = 0; cy <= 9; cy++) {
        set(cx, cy, CellType.wall);
      }
      for (var cy = 14; cy < height; cy++) {
        set(cx, cy, CellType.wall);
      }
    }
    // Doors from rooms to the corridor.
    for (final cx in [6, 20, 32]) {
      set(cx, 9, CellType.door);
      set(cx, 14, CellType.door);
    }
    // Windows in the outer walls.
    for (final cx in [3, 4, 9, 10, 16, 17, 22, 23, 29, 30, 35, 36]) {
      set(cx, 0, CellType.window);
      set(cx, height - 1, CellType.window);
    }
    // Exits at both ends of the corridor.
    const exits = [[0, 12], [39, 12]];
    for (final e in exits) {
      set(e[0], e[1], CellType.exit);
    }

    List<List<int>> roomCells(int x0, int y0, int x1, int y1) => [
          for (var cy = y0; cy <= y1; cy++)
            for (var cx = x0; cx <= x1; cx++) [cx, cy],
        ];

    return MapData(
      width: width,
      height: height,
      cellSize: cellSize,
      cells: cells,
      rooms: [
        Room(id: 'room1', name: 'Lokaal 1', cells: roomCells(1, 1, 12, 8)),
        Room(id: 'room2', name: 'Lokaal 2', cells: roomCells(14, 1, 25, 8)),
        Room(id: 'room3', name: 'Lokaal 3', cells: roomCells(27, 1, 38, 8)),
        Room(id: 'room4', name: 'Lokaal 4', cells: roomCells(1, 15, 12, 22)),
        Room(id: 'room5', name: 'Lokaal 5', cells: roomCells(14, 15, 25, 22)),
        Room(id: 'lab', name: 'Labo', cells: roomCells(27, 15, 38, 22)),
        Room(id: 'corridor', name: 'Gang', cells: roomCells(1, 10, 38, 13)),
      ],
      exits: exits,
      docks: [
        for (final (i, cx) in [6, 20, 32].indexed)
          Dock(id: 'dock${i + 1}', x: _c(cx), y: 5.1, z: 2.2),
      ],
    );
  }
}

class _Hz {
  final int index;
  final String type;
  double intensity;
  bool discovered = false;

  _Hz(this.index, this.type, this.intensity);
}

class _MockPerson {
  final String id;
  final double x, y;
  final int priority;
  bool discovered = false;

  _MockPerson(this.id, this.x, this.y, this.priority);
}

class _MockDrone {
  final String id;
  final Dock dock;
  final List<List<int>> path;

  String mode = 'DOCKED';
  late double x = dock.x, y = dock.y, z = dock.z;
  double yaw = 90;
  double battery = 0.95;
  bool linkOk = true;
  bool _patrol = false;
  double rangerTimer = 0;
  final List<List<double>> _queue = []; // [x, y, z] targets

  _MockDrone(this.id, this.dock, this.path);

  bool get airborne => mode != 'DOCKED' && mode != 'LANDED' && z > 0.3;

  void launch({required bool mapping}) {
    if (mode != 'DOCKED' || !linkOk) return;
    mode = 'LAUNCHING';
    _patrol = !mapping;
    _queue
      ..clear()
      ..add([dock.x, dock.y + 0.4, 1.2]);
    _queuePath(mapping);
  }

  // Mapping alternates flight height (0.7 m / 1.8 m) so the rangers hit the
  // walls at different heights → a 3D point cloud instead of one slice.
  void _queuePath(bool mapping) {
    for (final (i, c) in path.indexed) {
      final z = mapping ? (i.isEven ? 0.7 : 1.8) : 1.2;
      _queue.add([MockWorld._c(c[0]), MockWorld._c(c[1]), z]);
    }
  }

  void returnHome() {
    if (mode == 'DOCKED' || mode == 'LANDED' || !linkOk) return;
    mode = 'RETURNING';
    _patrol = false;
    _queue
      ..clear()
      ..add([x, y, 1.2])
      ..add([dock.x, dock.y + 0.4, 1.2])
      ..add([dock.x, dock.y, dock.z]);
  }

  void cutLink() {
    linkOk = false;
    if (mode == 'DOCKED') return;
    mode = 'LANDING';
    _patrol = false;
    _queue
      ..clear()
      ..add([x, y, 0]);
  }

  void step(double dt, {required bool spin}) {
    if (mode == 'DOCKED' || mode == 'LANDED') {
      if (mode == 'DOCKED') battery = min(1.0, battery + 0.002 * dt);
      return;
    }
    battery = max(0.0, battery - 0.004 * dt);

    var budget = MockWorld.speed * dt;
    while (budget > 0 && _queue.isNotEmpty) {
      final t = _queue.first;
      final dx = t[0] - x, dy = t[1] - y, dz = t[2] - z;
      final dist = sqrt(dx * dx + dy * dy + dz * dz);
      if (!spin && dx.abs() + dy.abs() > 1e-3) yaw = atan2(dy, dx) * 180 / pi;
      if (dist <= budget) {
        x = t[0];
        y = t[1];
        z = t[2];
        budget -= dist;
        _queue.removeAt(0);
        if (mode == 'LAUNCHING') mode = _patrol ? 'SCANNING' : 'MAPPING';
      } else {
        x += dx / dist * budget;
        y += dy / dist * budget;
        z += dz / dist * budget;
        budget = 0;
      }
    }
    // While mapping the drone slowly turns so the 4 horizontal rangers sweep
    // all directions.
    if (spin) yaw = (yaw + 60 * dt) % 360;

    if (_queue.isEmpty) {
      switch (mode) {
        case 'RETURNING':
          mode = 'DOCKED';
          yaw = 90;
        case 'LANDING':
          mode = 'LANDED';
        case _ when _patrol:
          _queuePath(false); // keep patrolling during the alarm
        case _:
          returnHome();
      }
    }
  }

  Drone toDrone(Sensors sensors) => Drone(
        id: id,
        mode: mode,
        x: x,
        y: y,
        z: z,
        yaw: yaw,
        battery: battery,
        linkOk: linkOk,
        led: switch (mode) {
          'MAPPING' => '#00a0ff',
          'SCANNING' => '#ff3030',
          'RETURNING' => '#ffaa00',
          'LAUNCHING' => '#ffffff',
          _ => '#000000',
        },
        sensors: sensors,
      );
}
