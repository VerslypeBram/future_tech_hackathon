import 'package:drone_app/data/mock_world.dart';
import 'package:drone_app/models/models.dart';
import 'package:flutter_test/flutter_test.dart';

void run(MockWorld w, double seconds, {bool Function()? until}) {
  for (var t = 0.0; t < seconds; t += 0.1) {
    w.step(0.1);
    if (until?.call() ?? false) return;
  }
}

void main() {
  test('mock map follows the contract layout', () {
    final m = MockWorld().map;
    expect(m.cells.length, m.width * m.height);
    for (final e in m.exits) {
      expect(m.cellAt(e[0], e[1]), CellType.exit);
    }
    expect(m.docks.every((d) => d.z == 2.2), isTrue);
  });

  test('starts in PRE_MAPPING: nothing known, drones docked, no alarm', () {
    final w = MockWorld();
    run(w, 30);
    final s = w.state;
    expect(s.phase, Phase.preMapping);
    expect(s.knownCells, isEmpty);
    expect(s.coverage, 0);
    expect(s.drones.every((d) => d.mode == DroneMode.docked), isTrue);
    expect(s.hazards, isEmpty);
  });

  test('skipToReady: building mapped and approved, before any fire', () {
    final w = MockWorld()..skipToReady();
    final s = w.state;
    expect(s.phase, Phase.readyForEmergency);
    expect(s.coverage, greaterThan(0.9));
    expect(s.drones.every((d) => d.mode == DroneMode.docked), isTrue);
    expect(s.hazards, isEmpty);
    expect(s.persons.every((p) => !p.discovered), isTrue);

    // The full scan cloud comes first, as one reset batch.
    final scan = w.takeScan();
    expect(scan.reset, isTrue);
    expect(scan.length, greaterThan(5000));
    expect(scan.points.length % 3, 0);
  });

  test('scan points lie on walls, floor or ceiling', () {
    final w = MockWorld()..skipToReady();
    final pts = w.takeScan().points;
    final m = w.map;
    var onWall = 0;
    for (var i = 0; i < pts.length; i += 3) {
      final x = pts[i], y = pts[i + 1], z = pts[i + 2];
      if (z.abs() < 0.08 || (z - MockWorld.ceiling).abs() < 0.08) continue;
      final cx = (x / m.cellSize).floor().clamp(0, m.width - 1);
      final cy = (y / m.cellSize).floor().clamp(0, m.height - 1);
      final near = [for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) (cx + dx, cy + dy)]
          .where((c) => c.$1 >= 0 && c.$2 >= 0 && c.$1 < m.width && c.$2 < m.height)
          .any((c) => const [CellType.wall, CellType.window].contains(m.cellAt(c.$1, c.$2)));
      expect(near, isTrue, reason: 'point ($x, $y, $z) not near a wall');
      onWall++;
    }
    expect(onWall, greaterThan(1000));
  });

  test('alarm: fire and persons are only discovered by the drones', () {
    final w = MockWorld(autoAlarmAfter: 1)..skipToReady();
    run(w, 1.5);
    var s = w.state;
    expect(s.phase, Phase.alarm);
    expect(s.hazards.where((h) => h.type == HazardType.fire), isNotEmpty);
    expect(s.hazards.every((h) => !h.discovered), isTrue);

    run(w, 120, until: () => w.state.persons.every((p) => p.discovered));
    s = w.state;
    expect(s.persons.every((p) => p.discovered), isTrue);
    expect(s.hazards.any((h) => h.type == HazardType.fire && h.discovered), isTrue);
    expect(s.hazards.where((h) => h.type == HazardType.fire).length, greaterThan(1), reason: 'fire spreads');
    final alerts = w.takeAlerts();
    expect(alerts.where((a) => a.text.startsWith('Persoon gevonden')).length, 2);

    // No new scan points during the emergency: the map was made beforehand.
    w.takeScan();
    run(w, 2);
    expect(w.takeScan().points, isEmpty);
  });

  test('start_mapping replays the scan live, approve_map makes it ready', () {
    final w = MockWorld();
    w.takeScan();
    w.command(const Command.startMapping());
    expect(w.state.phase, Phase.mapping);
    expect(w.state.knownCells, isEmpty);
    expect(w.takeScan().reset, isTrue);

    var last = 0;
    var grew = false;
    run(w, 600, until: () {
      final n = w.state.knownCells.length;
      expect(n, greaterThanOrEqualTo(last));
      grew |= n > last;
      last = n;
      return w.state.phase == Phase.mappingComplete;
    });
    expect(grew, isTrue);
    expect(w.state.phase, Phase.mappingComplete);
    expect(w.takeScan().length, greaterThan(5000));

    w.command(const Command.approveMap());
    expect(w.state.phase, Phase.readyForEmergency);
  });

  test('reset returns to the quiet, unmapped building (PRE_MAPPING)', () {
    final w = MockWorld(autoAlarmAfter: 0.5)..skipToReady();
    run(w, 10);
    expect(w.state.phase, Phase.alarm);
    w.takeAlerts();
    w.command(const Command.reset());
    expect(w.state.phase, Phase.preMapping);
    expect(w.state.hazards, isEmpty);
    expect(w.state.knownCells, isEmpty);
    expect(w.takeScan().reset, isTrue);
    expect(w.takeAlerts().map((a) => a.text), ['Scenario gereset']);
  });

  group('phase rules match the backend PhaseMachine', () {
    String? warning(MockWorld w) =>
        w.takeAlerts().where((a) => a.level == AlertLevel.warning).map((a) => a.text).firstOrNull;

    test('approve_map and trigger_alarm are refused in PRE_MAPPING', () {
      final w = MockWorld();
      for (final t in const [Command.approveMap(), Command.triggerAlarm()]) {
        w.command(t);
        expect(w.state.phase, Phase.preMapping, reason: t.type.wire);
        expect(warning(w), 'Niet mogelijk in fase PRE_MAPPING', reason: t.type.wire);
      }
    });

    test('start_mapping is refused outside PRE_MAPPING', () {
      final w = MockWorld()..skipToReady();
      w.command(const Command.startMapping());
      expect(w.state.phase, Phase.readyForEmergency);
      expect(warning(w), 'Niet mogelijk in fase READY_FOR_EMERGENCY');
    });

    test('trigger_alarm is refused while mapping, accepted when ready', () {
      final w = MockWorld();
      w.command(const Command.startMapping());
      w.command(const Command.triggerAlarm());
      expect(w.state.phase, Phase.mapping);
      expect(warning(w), 'Niet mogelijk in fase MAPPING');

      w.skipToReady();
      w.command(const Command.triggerAlarm());
      expect(w.state.phase, Phase.alarm);
      expect(w.takeAlerts().where((a) => a.level == AlertLevel.critical), isNotEmpty);
    });

    test('success alerts like the backend', () {
      final w = MockWorld();
      w.command(const Command.startMapping());
      expect(w.takeAlerts().map((a) => a.text), contains('Mapping gestart'));
      run(w, 600, until: () => w.state.phase == Phase.mappingComplete);
      w.takeAlerts();
      w.command(const Command.approveMap());
      expect(w.takeAlerts().map((a) => a.text), ['Kaart goedgekeurd']);
    });
  });

  group('rescue: escorts and routes', () {
    MockWorld alarmed() => MockWorld()
      ..skipToReady()
      ..command(const Command.triggerAlarm());

    test('a found person is escorted along a route to an exit and ends SAFE', () {
      final w = alarmed();
      final seen = <String>{};
      final alerts = <Alert>[];
      var sawEscortRoute = false;
      run(w, 400, until: () {
        alerts.addAll(w.takeAlerts());
        final s = w.state;
        seen.addAll(s.persons.map((p) => '${p.id}:${p.status.wire}'));
        sawEscortRoute |= s.routes.any((r) => r.kind == RouteKind.escort && r.points.length >= 2);
        return s.persons.every((p) => p.status == PersonStatus.safe);
      });
      expect(seen, containsAll(['p1:TRAPPED', 'p1:ESCORTED', 'p1:SAFE', 'p2:ESCORTED', 'p2:SAFE']));
      expect(sawEscortRoute, isTrue);
      final s = w.state;
      expect(s.routes.where((r) => r.kind == RouteKind.escort), isEmpty, reason: 'route disappears at the exit');
      expect(alerts.where((a) => a.text.contains('in veiligheid')), hasLength(2));
      // The escorting drone is back on patrol afterwards.
      expect(s.drones.where((d) => d.mode == DroneMode.escortingPerson), isEmpty);
    });

    test('escort route is a walkable polyline that ends at an exit', () {
      final w = alarmed();
      RoutePath? route;
      run(w, 400, until: () {
        route = w.state.routes.where((r) => r.kind == RouteKind.escort).firstOrNull;
        return route != null;
      });
      expect(route, isNotNull);
      final m = w.map;
      final end = route!.points.last;
      expect(m.cellAt((end[0] / m.cellSize).floor(), (end[1] / m.cellSize).floor()), CellType.exit);
      for (final p in route!.points) {
        final v = m.cellAt((p[0] / m.cellSize).floor(), (p[1] / m.cellSize).floor());
        expect(v, isNot(CellType.wall));
      }
      expect(route!.droneId, isNotNull);
    });

    test('a firefighter route leads from an exit towards the discovered fire', () {
      final w = alarmed();
      RoutePath? route;
      run(w, 200, until: () {
        route = w.state.routes.where((r) => r.kind == RouteKind.firefighter).firstOrNull;
        return route != null;
      });
      expect(route, isNotNull);
      final m = w.map;
      final start = route!.points.first;
      expect(m.cellAt((start[0] / m.cellSize).floor(), (start[1] / m.cellSize).floor()), CellType.exit);
      expect(w.state.drones.any((d) => d.id == route!.droneId && d.mode == DroneMode.guidingFirefighters), isTrue);
    });

    test('firefighters enter by an exit that is not on fire, with a route you can see', () {
      final w = alarmed();
      RoutePath? route;
      // After the scripted flare-up at the east end of the corridor.
      run(w, 300, until: () {
        route = w.state.routes.where((r) => r.kind == RouteKind.firefighter).firstOrNull;
        return route != null;
      });
      expect(route, isNotNull);
      final m = w.map;
      final start = route!.points.first;
      final fires = w.state.hazards.where((h) => h.type == HazardType.fire);
      for (final f in fires) {
        final d = ((f.cell[0] + 0.5) * m.cellSize - start[0]).abs() + ((f.cell[1] + 0.5) * m.cellSize - start[1]).abs();
        expect(d, greaterThan(2.0), reason: 'route starts away from the fire, not at the burning exit');
      }
      var length = 0.0;
      for (var i = 1; i < route!.points.length; i++) {
        final a = route!.points[i - 1], b = route!.points[i];
        length += ((a[0] - b[0]).abs() + (a[1] - b[1]).abs());
      }
      expect(length, greaterThan(5), reason: 'a real route, not a dot at the exit');
    });

    test('"Route gewijzigd" (warning, targetId = drone) when the fire changes a route', () {
      final w = alarmed();
      final changed = <Alert>[];
      run(w, 600, until: () {
        changed.addAll(w.takeAlerts().where((a) => a.text == 'Route gewijzigd'));
        return changed.isNotEmpty;
      });
      expect(changed, isNotEmpty);
      expect(changed.first.level, AlertLevel.warning);
      expect(w.state.drones.map((d) => d.id), contains(changed.first.targetId));
    });

    test('no routes outside an alarm', () {
      final w = MockWorld()..skipToReady();
      run(w, 20);
      expect(w.state.routes, isEmpty);
    });
  });

  group('jury and safety commands match the backend', () {
    MockWorld alarmed() {
      final w = MockWorld()..skipToReady();
      w.command(const Command.triggerAlarm());
      run(w, 20);
      return w;
    }

    test('land_all: drones land where they are, not at the dock', () {
      final w = alarmed();
      final before = {for (final d in w.state.drones) d.id: d};
      w.command(const Command.landAll());
      run(w, 10);
      final s = w.state;
      expect(s.phase, Phase.landingAll);
      for (final d in s.drones) {
        expect(d.mode, DroneMode.landed);
        expect(d.z, 0);
        expect(d.x, closeTo(before[d.id]!.x, 0.01));
        expect(d.y, closeTo(before[d.id]!.y, 0.01));
      }
      expect(w.takeAlerts().any((a) => a.text == 'Alle drones landen'), isTrue);
    });

    test('ignite: exit cell works, wall does not, phase and alarm unchanged', () {
      final w = MockWorld()..skipToReady();
      w.takeAlerts();
      final exit = w.map.exits.first;
      w.command(Command.ignite([exit[0], exit[1]]));
      expect(w.state.hazards.any((h) => h.type == HazardType.fire && h.cell[0] == exit[0] && h.cell[1] == exit[1]), isTrue);
      expect(w.state.phase, Phase.readyForEmergency);
      expect(w.takeAlerts().single.text, 'Brand gestart op [${exit[0]},${exit[1]}]');

      w.command(const Command.ignite([0, 0])); // corner = wall
      expect(w.takeAlerts(), isEmpty);
    });

    test('cut_link: LANDING at once, LOST after 2 s, nearest drone takes over', () {
      // Cut as soon as all drones patrol, before any of them gets a task.
      final w = MockWorld()..skipToReady();
      w.command(const Command.triggerAlarm());
      run(w, 60, until: () => w.state.drones.every((d) => d.mode == DroneMode.scanning));
      expect(w.state.drones.every((d) => d.mode == DroneMode.scanning), isTrue);
      w.takeAlerts();
      w.command(const Command.cutLink('cf1'));
      var cf1 = w.state.drones.firstWhere((d) => d.id == 'cf1');
      expect(cf1.linkOk, isFalse);
      expect(cf1.mode, DroneMode.landing);
      var texts = w.takeAlerts().map((a) => a.text).toList();
      expect(texts, contains('Verbinding met cf1 verbroken'));

      run(w, 2.5);
      cf1 = w.state.drones.firstWhere((d) => d.id == 'cf1');
      expect(cf1.mode, DroneMode.lost);
      texts += w.takeAlerts().map((a) => a.text).toList();
      expect(texts.where((t) => RegExp(r'^Drone cf1 verloren, cf\d neemt over$').hasMatch(t)), hasLength(1));
    });
  });
}
