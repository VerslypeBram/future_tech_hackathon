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
  Phase _phase = Phase.preMapping;
  final Set<int> _known = {};
  late List<_MockDrone> _drones;
  final Map<String, _Hz> _hazards = {}; // key: "type:index"
  late List<_MockPerson> _persons;
  final List<_Escort> _escorts = [];
  final Set<String> _lostHandled = {};
  _Guide? _guide;
  bool _flared = false;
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
    for (var i = 0; i < 6000 && _phase == Phase.mapping; i++) {
      step(0.05);
    }
    _pendingAlerts.clear();
    _setPhase(Phase.readyForEmergency);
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
      case CommandType.reset:
        reset();
        _pendingAlerts.add(const Alert(level: AlertLevel.info, text: 'Scenario gereset'));
      case CommandType.startMapping:
        if (_allowed(Phase.preMapping)) {
          _initEntities();
          _startMapping();
        }
      case CommandType.approveMap:
        if (_allowed(Phase.mappingComplete)) {
          _setPhase(Phase.readyForEmergency);
          _pendingAlerts.add(const Alert(level: AlertLevel.info, text: 'Kaart goedgekeurd'));
        }
      case CommandType.triggerAlarm:
        if (_allowed(Phase.readyForEmergency)) _alarm();
      case CommandType.ignite:
        final c = cmd.cell;
        // Like the backend: any open cell (floor, door, exit); the phase
        // does not change, the alarm is still triggered by the operator.
        if (c != null && _canIgnite(c[0], c[1])) {
          _addFire(c[1] * width + c[0], 0.5);
          _pendingAlerts.add(Alert(level: AlertLevel.warning, text: 'Brand gestart op [${c[0]},${c[1]}]'));
        }
      case CommandType.landAll:
        // Safety: every drone lands straight down where it is.
        _setPhase(Phase.landingAll);
        for (final d in _drones) {
          d.landInPlace();
        }
        _pendingAlerts.add(const Alert(level: AlertLevel.critical, text: 'Alle drones landen'));
      case CommandType.injectFault:
        _injectFault(cmd);
      case CommandType.cutLink:
        for (final d in _drones.where((d) => d.id == cmd.droneId && !d.out)) {
          d.cutLink();
          _pendingAlerts.add(Alert(level: AlertLevel.warning, text: 'Verbinding met ${d.id} verbroken', targetId: d.id));
        }
    }
  }

  /// Jury / test command `inject_fault`: breaks a part of one drone. A
  /// refusal comes back as a `COMMAND_REJECTED` alert, like the backend.
  void _injectFault(Command cmd) {
    void reject(String why) => _pendingAlerts.add(
        Alert(level: AlertLevel.warning, text: 'Commando geweigerd: $why', targetId: cmd.droneId, code: AlertCode.commandRejected));
    final d = _drones.where((d) => d.id == cmd.droneId).firstOrNull;
    if (d == null) return reject('onbekende drone ${cmd.droneId}');
    final fault = cmd.fault;
    if (fault == null) return reject('geen fout opgegeven');
    if (d.mode.isOut) return reject('${_dn(d.id)} is al uitgevallen');
    final wasFlying = d.airborne;
    d.injectFault(fault);
    if (wasFlying && d.failed) d.taskLost = true;
    final part = switch (fault) {
      InjectFault.motor => 'motor uitgevallen',
      InjectFault.ranger => 'afstandssensor kapot',
      InjectFault.flow => 'flowsensor kapot',
      InjectFault.tempSensor => 'temperatuursensor kapot',
      InjectFault.batteryDrain || InjectFault.batteryEmpty => 'batterij leeg',
    };
    final landing = d.mode == DroneMode.emergencyLanding;
    _pendingAlerts.add(Alert(
      level: landing ? AlertLevel.critical : AlertLevel.warning,
      text: '${_dn(d.id)}: $part${landing ? ', noodlanding' : ''}',
      targetId: d.id,
      code: AlertCode.droneFault,
    ));
  }

  /// True when the phase is [phase]; otherwise queues the backend's refusal.
  bool _allowed(Phase phase) {
    if (_phase == phase) return true;
    _pendingAlerts.add(Alert(level: AlertLevel.warning, text: 'Niet mogelijk in fase ${_phase.wire}'));
    return false;
  }

  void step(double dt) {
    _tick++;
    _phaseTime += dt;

    if (_phase == Phase.readyForEmergency &&
        autoAlarmAfter != null &&
        _phaseTime >= autoAlarmAfter!) {
      _alarm();
    }

    for (final d in _drones) {
      d.step(dt, spin: _phase == Phase.mapping);
      if (!d.airborne) continue;
      if (_phase == Phase.mapping) {
        _markVisible(d.x, d.y, rangerMax);
        d.rangerTimer += dt;
        while (d.rangerTimer >= 1 / rangerHz) {
          d.rangerTimer -= 1 / rangerHz;
          _sampleRangers(d);
        }
      }
    }

    _handOverLost();

    if (_phase == Phase.mapping && _drones.every((d) => d.mode == DroneMode.docked || (d.out && d.mode != DroneMode.emergencyLanding))) {
      _setPhase(Phase.mappingComplete);
      _pendingAlerts.add(const Alert(level: AlertLevel.info, text: 'Mapping voltooid: kaart klaar voor goedkeuring'));
    }

    if (_phase == Phase.alarm || _phase == Phase.landingAll) {
      _spreadTimer += dt;
      if (_spreadTimer >= 2.0) {
        _spreadTimer = 0;
        _spread();
        _replan();
      }
      _discover();
      _rescue(dt);
    } else {
      _escorts.clear();
      _guide = null;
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
            Person(id: p.id, x: p.x, y: p.y, status: p.status, discovered: p.discovered, priority: p.status == PersonStatus.safe || p.status == PersonStatus.escorted ? 0 : p.priority),
        ],
        routes: [
          for (final e in _escorts.where((e) => !e.approaching))
            RoutePath(
              id: 'r-escort-${e.person.id}',
              kind: RouteKind.escort,
              droneId: e.drone.id,
              points: [
                [e.drone.x, e.drone.y],
                ...e.wp.skip(e.next),
              ],
            ),
          if (_guide case final g?) RoutePath(id: 'r-fire', kind: RouteKind.firefighter, droneId: g.drone.id, points: g.wp),
        ],
      );

  /// A LOST drone's task goes to the nearest drone that is still flying a
  /// patrol or mapping path (light version of the backend's takeover). An
  /// escort or guide task is picked up again by [_rescue]. Retried every
  /// tick until a drone is free.
  void _handOverLost() {
    // A drone that failed in flight (fault, crash) hands over like a lost one.
    for (final lost in _drones.where((d) => (d.mode == DroneMode.lost || (d.failed && d.taskLost)) && !_lostHandled.contains(d.id))) {
      final isLost = lost.mode == DroneMode.lost;
      final what = isLost ? 'verloren' : 'uitgevallen';
      final code = isLost ? AlertCode.droneLost : AlertCode.droneFault;
      final free = _drones.where((d) => d.linkOk && d.airborne && (d.mode == DroneMode.scanning || d.mode == DroneMode.mapping)).toList();
      if (free.isEmpty) {
        if (_phase == Phase.landingAll || !_drones.any((d) => d.linkOk && d.airborne)) {
          _lostHandled.add(lost.id);
          _pendingAlerts.add(Alert(level: AlertLevel.warning, text: 'Drone ${lost.id} $what', targetId: lost.id, code: code));
        }
        continue;
      }
      final taker = free.reduce((a, b) => _d2(a, [lost.x, lost.y]) <= _d2(b, [lost.x, lost.y]) ? a : b);
      if (_phase == Phase.mapping || _phase == Phase.alarm) taker.takeOver(lost, mapping: _phase == Phase.mapping);
      _lostHandled.add(lost.id);
      _pendingAlerts.add(Alert(level: AlertLevel.warning, text: 'Drone ${lost.id} $what, ${taker.id} neemt over', targetId: lost.id, code: code));
    }
  }

  // --- scenario -------------------------------------------------------------

  void _initEntities() {
    _rng = Random(42);
    _tick = 0;
    _known.clear();
    _hazards.clear();
    _escorts.clear();
    _guide = null;
    _lostHandled.clear();
    _noExit.clear();
    _flared = false;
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
    _setPhase(Phase.preMapping);
  }

  void _startMapping({bool silent = false}) {
    _setPhase(Phase.mapping);
    for (final d in _drones) {
      d.launch(mapping: true);
    }
    if (!silent) _pendingAlerts.add(const Alert(level: AlertLevel.info, text: 'Mapping gestart'));
  }

  void _alarm() {
    if (_phase == Phase.alarm) return;
    if (!_hazards.values.any((h) => h.type == HazardType.fire)) {
      _addFire(20 * width + 34, 0.6); // the lab, at the back
    }
    _setPhase(Phase.alarm);
    _pendingAlerts.add(const Alert(level: AlertLevel.critical, text: 'Brandalarm! Drones vertrekken'));
    for (final d in _drones) {
      d.launch(mapping: false);
    }
  }

  void _setPhase(Phase p) {
    _phase = p;
    _phaseTime = 0;
  }

  double get _coverage {
    // Share of the building's cells (all of them are reachable or visible).
    return min(1.0, _known.length / (width * height));
  }

  // --- fire & smoke ---------------------------------------------------------

  void _addFire(int index, double intensity) {
    _hazards['fire:$index'] ??= _Hz(index, HazardType.fire, intensity);
  }

  /// Same rule as the backend's `Scenario.Ignite`: floor, door or exit.
  bool _canIgnite(int cx, int cy) {
    if (cx < 0 || cy < 0 || cx >= width || cy >= height) return false;
    return map.cellAt(cx, cy) == CellType.exit || _isOpen(cx, cy);
  }

  bool _isOpen(int cx, int cy) {
    if (cx < 0 || cy < 0 || cx >= width || cy >= height) return false;
    final v = map.cellAt(cx, cy);
    return v == CellType.floor || v == CellType.door;
  }

  void _spread() {
    final fires = _hazards.values.where((h) => h.type == HazardType.fire).toList();
    for (final f in fires) {
      f.intensity = min(1.0, f.intensity + 0.08);
      if (fires.length < 60 && _rng.nextDouble() < 0.6) {
        final cx = f.index % width, cy = f.index ~/ width;
        // Half of the time the fire creeps towards the lab door / corridor,
        // so it ends up cutting routes (demo of "Route gewijzigd").
        const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
        final toward = dirs.reduce((a, b) =>
            pow(cx + a[0] - 32, 2) + pow(cy + a[1] - 12, 2) <= pow(cx + b[0] - 32, 2) + pow(cy + b[1] - 12, 2) ? a : b);
        final n = _rng.nextBool() ? toward : dirs[_rng.nextInt(4)];
        if (_isOpen(cx + n[0], cy + n[1])) _addFire((cy + n[1]) * width + cx + n[0], 0.3);
      }
    }
    // Smoke: open cells within 4 steps of a fire (through doors, not walls).
    final dist = <int, int>{};
    final queue = <int>[];
    for (final f in _hazards.values.where((h) => h.type == HazardType.fire)) {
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
      final s = _hazards['smoke:$i'] ??= _Hz(i, HazardType.smoke, 0);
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
          if (h.type == HazardType.fire && !_hazards.values.any((o) => o != h && o.type == HazardType.fire && o.discovered)) {
            _pendingAlerts.add(Alert(level: AlertLevel.warning, text: 'Brand gedetecteerd in ${_roomName(cx, cy)}'));
          }
        }
      }
      for (final p in _persons.where((p) => !p.discovered)) {
        if (_withinSight(cx0, cy0, (p.x / cellSize).floor(), (p.y / cellSize).floor())) {
          p.discovered = true;
          p.discoveredAt = _phaseTime;
          final cx = (p.x / cellSize).floor(), cy = (p.y / cellSize).floor();
          _pendingAlerts.add(Alert(level: AlertLevel.critical, text: 'Persoon gevonden in ${_roomName(cx, cy)}', targetId: p.id));
        }
      }
    }
  }

  // --- rescue: escorts and firefighter guidance -----------------------------
  //
  // Same behaviour as the backend's RouteManager: a route is re-planned when
  // the fire spreads and only announced ("Route gewijzigd", warning, targetId
  // = drone) when it deviates more than [routeDeviation] from the last
  // announced one.

  static const routeDeviation = 1.5; // m
  static const guideAfter = 60.0; // s: latest moment the firefighter guide takes a drone
  static const escortDelay = 3.0; // s between "person found" and the drone arriving

  static String _dn(String id) {
    final m = RegExp(r'^cf(\d+)$').firstMatch(id);
    return m == null ? id : 'Drone ${m.group(1)}';
  }

  bool _walkable(int cx, int cy) {
    if (cx < 0 || cy < 0 || cx >= width || cy >= height) return false;
    final v = map.cellAt(cx, cy);
    return v == CellType.floor || v == CellType.door || v == CellType.exit;
  }

  /// Fire cells plus their direct neighbours: routes keep clear of these.
  Set<int> _fireZone({bool margin = true}) {
    final out = <int>{};
    for (final h in _hazards.values.where((h) => h.type == HazardType.fire)) {
      out.add(h.index);
      if (!margin) continue;
      final cx = h.index % width, cy = h.index ~/ width;
      for (final n in const [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (_walkable(cx + n[0], cy + n[1])) out.add((cy + n[1]) * width + cx + n[0]);
      }
    }
    return out;
  }

  /// Shortest walkable path from (x, y) to the nearest cell where [goal] is
  /// true, as smoothed waypoints in meters (first = the start itself).
  List<List<double>>? _plan(double x, double y, bool Function(int, int) goal, Set<int> blocked) {
    final sx = (x / cellSize).floor(), sy = (y / cellSize).floor();
    if (!_walkable(sx, sy)) return null;
    final from = <int, int>{sy * width + sx: -1};
    final queue = [sy * width + sx];
    int? end;
    for (var qi = 0; qi < queue.length; qi++) {
      final i = queue[qi];
      final cx = i % width, cy = i ~/ width;
      if (goal(cx, cy)) {
        end = i;
        break;
      }
      for (final n in const [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        final nx = cx + n[0], ny = cy + n[1];
        final ni = ny * width + nx;
        if (!_walkable(nx, ny) || from.containsKey(ni)) continue;
        if (blocked.contains(ni) && !goal(nx, ny)) continue;
        from[ni] = i;
        queue.add(ni);
      }
    }
    if (end == null) return null;
    final cells = <int>[];
    for (var i = end; i != -1; i = from[i]!) {
      cells.add(i);
    }
    final pts = [
      for (final i in cells.reversed) [_c(i % width), _c(i ~/ width)],
    ];
    pts[0] = [x, y];
    // String pulling: skip waypoints while the straight line stays walkable.
    bool clear(List<double> a, List<double> b) {
      final n = (sqrt(pow(b[0] - a[0], 2) + pow(b[1] - a[1], 2)) / (cellSize / 4)).ceil();
      for (var k = 1; k < n; k++) {
        final t = k / n;
        if (!_walkable(((a[0] + (b[0] - a[0]) * t) / cellSize).floor(), ((a[1] + (b[1] - a[1]) * t) / cellSize).floor())) {
          return false;
        }
      }
      return true;
    }

    final out = [pts.first];
    var i = 0;
    while (i < pts.length - 1) {
      var j = pts.length - 1;
      while (j > i + 1 && !clear(pts[i], pts[j])) {
        j--;
      }
      out.add(pts[j]);
      i = j;
    }
    return out;
  }

  /// Route to the nearest exit, around the fire when possible.
  List<List<double>>? _planToExit(double x, double y) {
    bool isExit(int cx, int cy) => map.cellAt(cx, cy) == CellType.exit;
    return _plan(x, y, isExit, _fireZone()) ?? _plan(x, y, isExit, const {});
  }

  /// Firefighter route: from a safe exit (not next to the fire) to a spot
  /// near the nearest discovered fire. Of the safe exits the one closest to the
  /// fire; when none is safe, the one furthest from it.
  List<List<double>>? _planGuide() {
    final fires = _hazards.values.where((h) => h.type == HazardType.fire && h.discovered).toList();
    if (fires.isEmpty) return null;
    final all = _hazards.values.where((h) => h.type == HazardType.fire).toList();
    double d2(int ex, int ey, _Hz h) => (pow(ex - h.index % width, 2) + pow(ey - h.index ~/ width, 2)).toDouble();
    double nearestFire(List<int> e) => all.map((h) => d2(e[0], e[1], h)).reduce(min);
    const safeCells = 5; // an exit closer than this to any fire is on fire
    final safe = map.exits.where((e) => nearestFire(e) >= safeCells * safeCells).toList();
    final first = fires.first;
    final exit = safe.isNotEmpty
        ? safe.reduce((a, b) => d2(a[0], a[1], first) <= d2(b[0], b[1], first) ? a : b)
        : map.exits.reduce((a, b) => nearestFire(a) >= nearestFire(b) ? a : b);
    final target = fires.reduce((a, b) => d2(exit[0], exit[1], a) <= d2(exit[0], exit[1], b) ? a : b);
    final tx = target.index % width, ty = target.index ~/ width;
    bool near(int cx, int cy) => pow(cx - tx, 2) + pow(cy - ty, 2) <= 9; // ≤ 1.5 m from the fire
    return _plan(_c(exit[0]), _c(exit[1]), near, _fireZone(margin: false).difference({target.index}));
  }

  /// Largest distance from a vertex of [to] to the polyline [from].
  static double _deviation(List<List<double>> from, List<List<double>> to) {
    double segDist(List<double> p, List<double> a, List<double> b) {
      final dx = b[0] - a[0], dy = b[1] - a[1];
      final l2 = dx * dx + dy * dy;
      final t = l2 == 0 ? 0.0 : (((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2).clamp(0.0, 1.0);
      return sqrt(pow(p[0] - (a[0] + t * dx), 2) + pow(p[1] - (a[1] + t * dy), 2));
    }

    var worst = 0.0;
    for (final p in to) {
      var best = double.infinity;
      for (var i = 0; i + 1 < from.length; i++) {
        best = min(best, segDist(p, from[i], from[i + 1]));
      }
      if (from.length == 1) best = sqrt(pow(p[0] - from[0][0], 2) + pow(p[1] - from[0][1], 2));
      worst = max(worst, best);
    }
    return worst;
  }

  /// Persons that will not follow an escort (demo / tests): they become
  /// `UNRESPONSIVE` once a drone reaches them.
  final Set<String> unresponsive = {};
  final Set<String> _noExit = {};

  void _rescue(double dt) {
    // A drone that lost its link / was sent home releases its task.
    _escorts.removeWhere((e) {
      if (e.drone.mode == DroneMode.escortingPerson) return false;
      e.person
        ..status = PersonStatus.trapped
        ..escortPending = false
        ..discoveredAt = _phaseTime;
      return true;
    });
    if (_guide != null && _guide!.drone.mode != DroneMode.guidingFirefighters) _guide = null;

    final fireKnown = _hazards.values.any((h) => h.type == HazardType.fire && h.discovered);
    // The search for persons comes first: the guide only takes a drone once
    // everyone is found (or after a while), otherwise a room is never visited.
    final searchDone = _persons.every((p) => p.discovered) || _phaseTime > guideAfter;
    if (_guide == null && fireKnown && searchDone) {
      final wp = _planGuide();
      final free = _drones.where((d) => d.mode == DroneMode.scanning && d.airborne).toList();
      if (wp != null && free.isNotEmpty) {
        final d = free.reduce((a, b) => _d2(a, wp.first) <= _d2(b, wp.first) ? a : b);
        final lead = _plan(d.x, d.y, (cx, cy) => (cx * cellSize - wp.first[0]).abs() < cellSize && (cy * cellSize - wp.first[1]).abs() < cellSize, const {});
        d.guide([...(lead ?? [[d.x, d.y]]), ...wp]);
        _guide = _Guide(d, wp);
        _pendingAlerts.add(Alert(level: AlertLevel.info, text: '${_dn(d.id)} leidt de brandweer naar de brand', targetId: d.id));
      }
    }

    // Most urgent person first (lowest priority number).
    final waiting = _persons.where((p) => p.discovered && p.status == PersonStatus.trapped && !p.escortPending && _phaseTime - p.discoveredAt >= escortDelay).toList()
      ..sort((a, b) => a.priority.compareTo(b.priority));
    for (final p in waiting) {
      final free = _drones.where((d) => d.mode == DroneMode.scanning && d.airborne).toList();
      if (free.isEmpty) break;
      final d = free.reduce((a, b) => _d2(a, [p.x, p.y]) <= _d2(b, [p.x, p.y]) ? a : b);
      final cx = (p.x / cellSize).floor(), cy = (p.y / cellSize).floor();
      final to = _plan(d.x, d.y, (x, y) => x == cx && y == cy, const {});
      if (to == null) continue;
      d.escort(to);
      p.escortPending = true;
      _escorts.add(_Escort(p, d));
      _pendingAlerts.add(Alert(level: AlertLevel.info, text: '${_dn(d.id)} gaat naar persoon ${p.id}', targetId: p.id));
    }
    for (final e in _escorts.toList()) {
      if (e.approaching) {
        if (!e.drone.idle) continue;
        if (unresponsive.contains(e.person.id)) {
          // Found, but does not follow the drone: waits for the firefighters.
          e.person
            ..status = PersonStatus.unresponsive
            ..escortPending = false;
          e.drone.resumePatrol();
          _escorts.remove(e);
          _pendingAlerts.add(Alert(level: AlertLevel.warning, text: 'Persoon ${e.person.id} reageert niet', targetId: e.person.id));
          continue;
        }
        final wp = _planToExit(e.person.x, e.person.y);
        if (wp == null) {
          e.person
            ..status = PersonStatus.trapped
            ..escortPending = false
            ..discoveredAt = _phaseTime;
          e.drone.resumePatrol();
          _escorts.remove(e);
          if (_noExit.add(e.person.id)) {
            _pendingAlerts.add(Alert(
              level: AlertLevel.critical,
              text: 'Geen veilige uitgang voor persoon ${e.person.id}',
              targetId: e.person.id,
              code: AlertCode.noSafeExit,
            ));
          }
          continue;
        }
        _noExit.remove(e.person.id);
        e.approaching = false;
        if (!_flared) {
          // Scripted beat for the demo: the fire breaks out across the east
          // end of the corridor, so the first escort has to go the other way.
          _flared = true;
          for (var cy = 10; cy <= 13; cy++) {
            _addFire(cy * width + 36, 0.7);
          }
        }
        e.person
          ..status = PersonStatus.escorted
          ..escortPending = false;
        e.wp = e.announced = wp;
        e.next = 1;
        _pendingAlerts.add(Alert(level: AlertLevel.info, text: 'Persoon ${e.person.id} wordt naar de uitgang begeleid', targetId: e.person.id));
        continue;
      }
      if (_follow(e, dt)) {
        e.person.status = PersonStatus.safe;
        e.drone.resumePatrol();
        _escorts.remove(e);
        _pendingAlerts.add(Alert(level: AlertLevel.info, text: 'Persoon ${e.person.id} is in veiligheid', targetId: e.person.id));
      }
    }
  }

  static double _d2(_MockDrone d, List<double> p) => pow(d.x - p[0], 2) + pow(d.y - p[1], 2).toDouble();

  /// Moves the escorting drone (and the person with it) along the route.
  /// True when the exit is reached.
  bool _follow(_Escort e, double dt) {
    var budget = speed * 0.9 * dt;
    final d = e.drone;
    while (budget > 0 && e.next < e.wp.length) {
      final t = e.wp[e.next];
      final dx = t[0] - d.x, dy = t[1] - d.y;
      final dist = sqrt(dx * dx + dy * dy);
      if (dist > 1e-3) d.yaw = atan2(dy, dx) * 180 / pi;
      if (dist <= budget) {
        d.x = t[0];
        d.y = t[1];
        budget -= dist;
        e.next++;
      } else {
        d.x += dx / dist * budget;
        d.y += dy / dist * budget;
        budget = 0;
      }
    }
    e.person
      ..x = d.x
      ..y = d.y;
    return e.next >= e.wp.length;
  }

  /// Re-plans every route after the fire changed; announces a route only when
  /// it deviates significantly from the last announced one.
  void _replan() {
    if (_phase != Phase.alarm) return;
    for (final e in _escorts.where((e) => !e.approaching)) {
      final fresh = _planToExit(e.drone.x, e.drone.y);
      if (fresh == null) continue;
      if (_deviation(e.announced, fresh) > routeDeviation) {
        e.wp = e.announced = fresh;
        e.next = 1;
        _pendingAlerts.add(Alert(level: AlertLevel.warning, text: 'Route gewijzigd', targetId: e.drone.id));
      }
    }
    if (_guide case final g?) {
      final fresh = _planGuide();
      if (fresh != null && _deviation(g.announced, fresh) > routeDeviation) {
        g.wp = g.announced = fresh;
        g.drone.guide(fresh);
        _pendingAlerts.add(Alert(level: AlertLevel.warning, text: 'Route gewijzigd', targetId: g.drone.id));
      }
    }
  }

  bool _withinSight(int x0, int y0, int x1, int y1) {
    final dx = (x1 - x0) * cellSize, dy = (y1 - y0) * cellSize;
    return dx * dx + dy * dy <= seeRadius * seeRadius && _lineOfSight(x0, y0, x1, y1);
  }

  String _roomName(int cx, int cy) => map.roomAt(cx, cy)?.name ?? 'het gebouw';

  Sensors _sensorsAt(_MockDrone d) {
    var temp = 21.0, co = 0.0;
    for (final h in _hazards.values) {
      final hx = _c(h.index % width), hy = _c(h.index ~/ width);
      final r2 = pow(hx - d.x, 2) + pow(hy - d.y, 2) + 1;
      if (h.type == HazardType.fire) temp += 120 * h.intensity / r2;
      if (h.type == HazardType.smoke) co += 40 * h.intensity / r2;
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
  final HazardType type;
  double intensity;
  bool discovered = false;

  _Hz(this.index, this.type, this.intensity);
}

class _MockPerson {
  final String id;
  double x, y;
  final int priority;
  bool discovered = false;
  double discoveredAt = 0; // _phaseTime when found

  PersonStatus status = PersonStatus.trapped;

  /// A drone is on its way (still `TRAPPED` on the wire).
  bool escortPending = false;

  _MockPerson(this.id, this.x, this.y, this.priority);
}

class _Escort {
  final _MockPerson person;
  final _MockDrone drone;
  bool approaching = true; // drone still flying to the person
  List<List<double>> wp = const [];
  List<List<double>> announced = const [];
  int next = 1; // index in [wp] the drone is heading to

  _Escort(this.person, this.drone);
}

class _Guide {
  final _MockDrone drone;
  List<List<double>> wp;
  List<List<double>> announced;

  _Guide(this.drone, this.wp) : announced = wp;
}

class _MockDrone {
  final String id;
  final Dock dock;
  final List<List<int>> path;

  DroneMode mode = DroneMode.docked;
  late double x = dock.x, y = dock.y, z = dock.z;
  double yaw = 90;
  double battery = 0.95;
  bool linkOk = true;

  /// Broken parts (contract `faults`), e.g. `motor_m2`, `temp_sensor`.
  final List<String> faults = [];

  /// A motor failure in flight ends in a crash instead of a soft landing.
  bool _crashOnLanding = false;

  /// The drone failed while flying: its task goes to a neighbour.
  bool taskLost = false;
  double _noLink = 0; // seconds since the link was cut
  bool _patrol = false;
  double rangerTimer = 0;
  final List<List<double>> _queue = []; // [x, y, z] targets

  _MockDrone(this.id, this.dock, this.path);

  bool get airborne => mode != DroneMode.docked && mode != DroneMode.landed && z > 0.3;

  /// Fault, emergency landing or crash: out of the mission.
  bool get failed => mode == DroneMode.fault || mode == DroneMode.crashed || mode == DroneMode.emergencyLanding;

  /// Failed or lost: takes no more tasks.
  bool get out => failed || mode == DroneMode.lost;

  /// Breaks a part. Flying: a soft emergency landing (a motor failure ends
  /// in a crash); on the ground: `FAULT`. A broken temperature sensor does
  /// not stop the flight, and a draining battery sends the drone home.
  void injectFault(InjectFault fault) {
    final onGround = !airborne;
    final part = switch (fault) {
      InjectFault.motor => 'motor_m2',
      InjectFault.ranger => 'ranger_front',
      InjectFault.flow => 'flow',
      InjectFault.tempSensor => 'temp_sensor',
      InjectFault.batteryDrain || InjectFault.batteryEmpty => 'battery',
    };
    if (!faults.contains(part)) faults.add(part);
    switch (fault) {
      case InjectFault.tempSensor:
        return;
      case InjectFault.batteryDrain:
        battery = min(battery, 0.18);
        returnHome();
        return;
      case InjectFault.batteryEmpty:
        battery = 0;
      case InjectFault.motor:
        _crashOnLanding = !onGround;
      case InjectFault.ranger || InjectFault.flow:
        break;
    }
    _patrol = false;
    _queue.clear();
    if (onGround) {
      mode = DroneMode.fault;
    } else {
      mode = DroneMode.emergencyLanding;
      _queue.add([x, y, 0]);
    }
  }

  void launch({required bool mapping}) {
    if (mode != DroneMode.docked || !linkOk) return;
    mode = DroneMode.launching;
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

  bool get idle => _queue.isEmpty;

  /// Seconds without link before a drone is LOST (backend: 2 s).
  static const lostAfter = 2.0;

  /// Fly along [pts] (meters) to a person.
  void escort(List<List<double>> pts) {
    mode = DroneMode.escortingPerson;
    _patrol = false;
    _queue
      ..clear()
      ..addAll([for (final p in pts.skip(1)) [p[0], p[1], 1.2]]);
  }

  /// Fly along [pts] to the firefighters' meeting point, then hover.
  void guide(List<List<double>> pts) {
    mode = DroneMode.guidingFirefighters;
    _patrol = false;
    _queue
      ..clear()
      ..addAll([for (final p in pts.skip(1)) [p[0], p[1], 1.2]]);
  }

  void resumePatrol() {
    mode = DroneMode.scanning;
    _patrol = true;
    _queue.clear();
    _queuePath(false);
  }

  void returnHome() {
    if (mode == DroneMode.docked || mode == DroneMode.landed || failed || !linkOk) return;
    mode = DroneMode.returning;
    _patrol = false;
    _queue
      ..clear()
      ..add([x, y, 1.2])
      ..add([dock.x, dock.y + 0.4, 1.2])
      ..add([dock.x, dock.y, dock.z]);
  }

  /// Straight down, no go_to first (backend `LandAllMission`).
  void landInPlace() {
    if (mode == DroneMode.docked || mode == DroneMode.landed || out || !linkOk) return;
    mode = DroneMode.landing;
    _patrol = false;
    _queue
      ..clear()
      ..add([x, y, 0]);
  }

  /// No heartbeat: the drone lands by itself, and counts as LOST after 2 s.
  void cutLink() {
    linkOk = false;
    _noLink = 0;
    if (mode == DroneMode.docked || mode == DroneMode.landed) return;
    mode = DroneMode.landing;
    _patrol = false;
    _queue
      ..clear()
      ..add([x, y, 0]);
  }

  /// Fly the path of a lost drone after the current one.
  void takeOver(_MockDrone lost, {required bool mapping}) {
    _patrol = !mapping;
    _queuePath(mapping);
  }

  void step(double dt, {required bool spin}) {
    if (!linkOk && mode != DroneMode.docked) {
      _noLink += dt;
      if (_noLink >= lostAfter && mode != DroneMode.lost) mode = DroneMode.lost;
    }
    if (mode == DroneMode.docked || mode == DroneMode.landed || mode == DroneMode.fault || mode == DroneMode.crashed) {
      if (mode == DroneMode.docked) battery = min(1.0, battery + 0.002 * dt);
      return;
    }
    if (!faults.contains('battery')) battery = max(0.0, battery - 0.004 * dt);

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
        if (mode == DroneMode.launching) mode = _patrol ? DroneMode.scanning : DroneMode.mapping;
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
        case DroneMode.returning:
          mode = DroneMode.docked;
          yaw = 90;
        case DroneMode.landing:
          mode = DroneMode.landed;
        case DroneMode.emergencyLanding:
          mode = _crashOnLanding ? DroneMode.crashed : DroneMode.fault;
        case DroneMode.escortingPerson || DroneMode.guidingFirefighters:
          break; // the world drives / the drone hovers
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
          DroneMode.mapping => '#00a0ff',
          DroneMode.scanning => '#ff3030',
          DroneMode.returning => '#ffaa00',
          DroneMode.launching => '#ffffff',
          DroneMode.fault || DroneMode.emergencyLanding || DroneMode.crashed => '#ff0000',
          _ => '#000000',
        },
        sensors: faults.contains('temp_sensor') ? Sensors(tempC: null, coPpm: sensors.coPpm) : sensors,
        faults: List.of(faults),
        lastSeenMs: linkOk ? 0 : (_noLink * 1000).round(),
      );
}
