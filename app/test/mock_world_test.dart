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
    expect(s.phase, 'PRE_MAPPING');
    expect(s.knownCells, isEmpty);
    expect(s.coverage, 0);
    expect(s.drones.every((d) => d.mode == 'DOCKED'), isTrue);
    expect(s.hazards, isEmpty);
  });

  test('skipToReady: building mapped and approved, before any fire', () {
    final w = MockWorld()..skipToReady();
    final s = w.state;
    expect(s.phase, 'READY_FOR_EMERGENCY');
    expect(s.coverage, greaterThan(0.9));
    expect(s.drones.every((d) => d.mode == 'DOCKED'), isTrue);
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
    expect(s.phase, 'ALARM');
    expect(s.hazards.where((h) => h.type == 'fire'), isNotEmpty);
    expect(s.hazards.every((h) => !h.discovered), isTrue);

    run(w, 120, until: () => w.state.persons.every((p) => p.discovered));
    s = w.state;
    expect(s.persons.every((p) => p.discovered), isTrue);
    expect(s.hazards.any((h) => h.type == 'fire' && h.discovered), isTrue);
    expect(s.hazards.where((h) => h.type == 'fire').length, greaterThan(1), reason: 'fire spreads');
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
    w.command(const Command('start_mapping'));
    expect(w.state.phase, 'MAPPING');
    expect(w.state.knownCells, isEmpty);
    expect(w.takeScan().reset, isTrue);

    var last = 0;
    var grew = false;
    run(w, 600, until: () {
      final n = w.state.knownCells.length;
      expect(n, greaterThanOrEqualTo(last));
      grew |= n > last;
      last = n;
      return w.state.phase == 'MAPPING_COMPLETE';
    });
    expect(grew, isTrue);
    expect(w.state.phase, 'MAPPING_COMPLETE');
    expect(w.takeScan().length, greaterThan(5000));

    w.command(const Command('approve_map'));
    expect(w.state.phase, 'READY_FOR_EMERGENCY');
  });

  test('reset returns to the quiet, unmapped building (PRE_MAPPING)', () {
    final w = MockWorld(autoAlarmAfter: 0.5)..skipToReady();
    run(w, 10);
    expect(w.state.phase, 'ALARM');
    w.takeAlerts();
    w.command(const Command('reset'));
    expect(w.state.phase, 'PRE_MAPPING');
    expect(w.state.hazards, isEmpty);
    expect(w.state.knownCells, isEmpty);
    expect(w.takeScan().reset, isTrue);
    expect(w.takeAlerts().map((a) => a.text), ['Scenario gereset']);
  });

  group('phase rules match the backend PhaseMachine', () {
    String? warning(MockWorld w) =>
        w.takeAlerts().where((a) => a.level == 'warning').map((a) => a.text).firstOrNull;

    test('approve_map and trigger_alarm are refused in PRE_MAPPING', () {
      final w = MockWorld();
      for (final t in ['approve_map', 'trigger_alarm']) {
        w.command(Command(t));
        expect(w.state.phase, 'PRE_MAPPING', reason: t);
        expect(warning(w), 'Niet mogelijk in fase PRE_MAPPING', reason: t);
      }
    });

    test('start_mapping is refused outside PRE_MAPPING', () {
      final w = MockWorld()..skipToReady();
      w.command(const Command('start_mapping'));
      expect(w.state.phase, 'READY_FOR_EMERGENCY');
      expect(warning(w), 'Niet mogelijk in fase READY_FOR_EMERGENCY');
    });

    test('trigger_alarm is refused while mapping, accepted when ready', () {
      final w = MockWorld();
      w.command(const Command('start_mapping'));
      w.command(const Command('trigger_alarm'));
      expect(w.state.phase, 'MAPPING');
      expect(warning(w), 'Niet mogelijk in fase MAPPING');

      w.skipToReady();
      w.command(const Command('trigger_alarm'));
      expect(w.state.phase, 'ALARM');
      expect(w.takeAlerts().where((a) => a.level == 'critical'), isNotEmpty);
    });

    test('success alerts like the backend', () {
      final w = MockWorld();
      w.command(const Command('start_mapping'));
      expect(w.takeAlerts().map((a) => a.text), contains('Mapping gestart'));
      run(w, 600, until: () => w.state.phase == 'MAPPING_COMPLETE');
      w.takeAlerts();
      w.command(const Command('approve_map'));
      expect(w.takeAlerts().map((a) => a.text), ['Kaart goedgekeurd']);
    });
  });
}
