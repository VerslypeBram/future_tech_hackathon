import 'dart:ui' as ui;

import 'package:drone_app/data/data_source.dart';
import 'package:drone_app/data/mock_world.dart';
import 'package:drone_app/main.dart';
import 'package:drone_app/models/models.dart';
import 'package:drone_app/state/alert_effects.dart';
import 'package:drone_app/state/alert_log.dart';
import 'package:drone_app/state/persons.dart';
import 'package:drone_app/state/providers.dart';
import 'package:drone_app/state/selection.dart';
import 'package:drone_app/ui/floorplan_painter.dart';
import 'package:drone_app/ui/widgets/effects.dart';
import 'package:drone_app/ui/widgets/person_list.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

class FakeSource extends DroneDataSource {
  @override
  Future<void> connect() async {}

  @override
  Future<void> send(Command cmd) async {}
}

class FakeSound implements AlertSound {
  int plays = 0;

  @override
  Future<void> playCritical() async => plays++;

  @override
  void dispose() {}
}

Person person(String id, PersonStatus status, int priority, {bool discovered = true, double x = 5, double y = 5}) =>
    Person(id: id, x: x, y: y, status: status, discovered: discovered, priority: priority);

StateData stateWith(List<Person> persons, {List<RoutePath> routes = const [], Phase phase = Phase.alarm}) =>
    StateData(tick: 1, phase: phase, persons: persons, routes: routes);

Future<ProviderContainer> container({FakeSource? source, FakeSound? sound}) async {
  SharedPreferences.setMockInitialValues({});
  final prefs = await SharedPreferences.getInstance();
  final c = ProviderContainer(overrides: [
    sharedPreferencesProvider.overrideWithValue(prefs),
    dataSourceProvider.overrideWithValue(source ?? FakeSource()),
    if (sound != null) alertSoundProvider.overrideWithValue(sound),
  ]);
  addTearDown(c.dispose);
  return c;
}

void main() {
  group('person ranking', () {
    final map = MockWorld().map;

    test('trapped by priority (0 = unranked, last), then escorted, then safe; undiscovered hidden', () {
      final s = stateWith([
        person('safe', PersonStatus.safe, 0),
        person('p3', PersonStatus.trapped, 0),
        person('esc', PersonStatus.escorted, 0),
        person('p2', PersonStatus.trapped, 2),
        person('p1', PersonStatus.trapped, 1),
        person('hidden', PersonStatus.trapped, 1, discovered: false),
      ]);
      final ids = rankPersons(s, map, const {}).map((e) => e.person.id).toList();
      expect(ids, ['p1', 'p2', 'p3', 'esc', 'safe']);
    });

    test('same priority: longest known first', () {
      final t0 = DateTime(2026, 1, 1, 12);
      final s = stateWith([person('b', PersonStatus.trapped, 0), person('a', PersonStatus.trapped, 0)]);
      final ids = rankPersons(s, map, {
        'a': PersonTiming(t0.add(const Duration(seconds: 30))),
        'b': PersonTiming(t0),
      }).map((e) => e.person.id).toList();
      expect(ids, ['b', 'a']);
    });

    test('room name from the person position', () {
      final c = map.rooms.firstWhere((r) => r.id == 'room3').cells.first;
      final x = (c[0] + 0.5) * map.cellSize, y = (c[1] + 0.5) * map.cellSize;
      expect(roomNameAt(map, x, y), 'Lokaal 3');
      expect(roomNameAt(map, -5, -5), 'het gebouw');
    });
  });

  test('time trapped: counted from discovery, frozen once not trapped, one clock per person', () async {
    final c = await container();
    final n = c.read(personTimingProvider.notifier);
    final t0 = DateTime(2026, 1, 1, 12);
    n.update([person('p1', PersonStatus.trapped, 1, discovered: false)], now: t0);
    expect(c.read(personTimingProvider), isEmpty);

    n.update([person('p1', PersonStatus.trapped, 1)], now: t0.add(const Duration(seconds: 5)));
    n.update([person('p1', PersonStatus.trapped, 1)], now: t0.add(const Duration(seconds: 50)));
    var t = c.read(personTimingProvider)['p1']!;
    expect(t.firstSeen, t0.add(const Duration(seconds: 5)), reason: 'later states do not restart the clock');
    expect(t.trappedFor(t0.add(const Duration(seconds: 65))), const Duration(minutes: 1));

    n.update([person('p1', PersonStatus.escorted, 0)], now: t0.add(const Duration(seconds: 125)));
    n.update([person('p1', PersonStatus.safe, 0)], now: t0.add(const Duration(seconds: 300)));
    t = c.read(personTimingProvider)['p1']!;
    expect(t.trappedFor(t0.add(const Duration(hours: 1))), const Duration(minutes: 2), reason: 'frozen when freed');
  });

  test('formatElapsed', () {
    expect(formatElapsed(const Duration(seconds: 5)), '0:05');
    expect(formatElapsed(const Duration(seconds: 125)), '2:05');
    expect(formatElapsed(const Duration(hours: 1, minutes: 2, seconds: 3)), '1:02:03');
  });

  group('alert effects', () {
    test('critical: sound once per 1.5 s + a flash each; info/warning: toasts', () async {
      final sound = FakeSound();
      final c = await container(sound: sound);
      c.read(alertEffectsProvider);
      final log = c.read(alertLogProvider.notifier);

      log.push(const Alert(level: AlertLevel.critical, text: 'Persoon gevonden in Lokaal 3', targetId: 'p1'));
      log.push(const Alert(level: AlertLevel.critical, text: 'Nog een'));
      expect(sound.plays, 1, reason: 'a burst of criticals plays one sound');
      expect(c.read(criticalFlashProvider), 2);
      expect(c.read(toastsProvider), isEmpty, reason: 'criticals live in the banner, not in toasts');

      log.push(const Alert(level: AlertLevel.info, text: 'Mapping gestart'));
      log.push(const Alert(level: AlertLevel.warning, text: 'Niet mogelijk in fase ALARM'));
      expect(c.read(toastsProvider).map((t) => t.alert.text), ['Mapping gestart', 'Niet mogelijk in fase ALARM']);
      expect(sound.plays, 1);
    });

    test('muted: flash only, no sound', () async {
      final sound = FakeSound();
      final c = await container(sound: sound);
      await c.read(soundEnabledProvider.notifier).set(false);
      c.read(alertEffectsProvider);
      c.read(alertLogProvider.notifier).push(const Alert(level: AlertLevel.critical, text: 'Brandalarm!'));
      expect(sound.plays, 0);
      expect(c.read(criticalFlashProvider), 1);
    });

    test('at most 3 toasts; the oldest is dropped', () async {
      final c = await container(sound: FakeSound());
      c.read(alertEffectsProvider);
      for (var i = 1; i <= 5; i++) {
        c.read(alertLogProvider.notifier).push(Alert(level: AlertLevel.info, text: 'm$i'));
      }
      expect(c.read(toastsProvider).map((t) => t.alert.text), ['m3', 'm4', 'm5']);
    });

    test('"Route gewijzigd" highlights the route of that drone', () async {
      final c = await container(sound: FakeSound());
      c.read(alertEffectsProvider);
      c.read(alertLogProvider.notifier).push(const Alert(level: AlertLevel.warning, text: 'Route gewijzigd', targetId: 'cf2'));
      expect(c.read(routeFlashProvider), 'cf2');
      expect(c.read(toastsProvider).single.alert.text, 'Route gewijzigd');
    });
  });

  group('widgets', () {
    Future<ProviderContainer> pumpList(WidgetTester t, StateData s, {Widget? child}) async {
      SharedPreferences.setMockInitialValues({});
      final prefs = await SharedPreferences.getInstance();
      final src = FakeSource()
        ..emitMap(MockWorld().map)
        ..emitState(s);
      final c = ProviderContainer(overrides: [
        sharedPreferencesProvider.overrideWithValue(prefs),
        dataSourceProvider.overrideWithValue(src),
        alertSoundProvider.overrideWithValue(FakeSound()),
      ]);
      addTearDown(c.dispose);
      await t.pumpWidget(UncontrolledProviderScope(
        container: c,
        child: MaterialApp(theme: DroneApp.theme, home: Scaffold(body: child ?? const PersonList())),
      ));
      await t.pump();
      await t.pump();
      return c;
    }

    testWidgets('person list: most urgent first with room + status, tap selects, tap again clears', (t) async {
      final room3 = MockWorld().map.rooms.firstWhere((r) => r.id == 'room3').cells.first;
      final c = await pumpList(
        t,
        stateWith([
          person('p2', PersonStatus.trapped, 2),
          person('p1', PersonStatus.trapped, 1, x: (room3[0] + 0.5) * 0.5, y: (room3[1] + 0.5) * 0.5),
          person('p3', PersonStatus.safe, 0),
        ]),
      );
      expect(find.byType(PersonRow), findsNWidgets(3));
      expect(find.text('Lokaal 3'), findsOneWidget);
      final firstRow = t.widget<PersonRow>(find.byType(PersonRow).first);
      expect(firstRow.entry.person.id, 'p1');
      expect(find.textContaining('VAST'), findsNWidgets(2));
      expect(find.textContaining('VEILIG'), findsOneWidget);

      await t.tap(find.byType(PersonRow).first);
      await t.pump();
      expect(c.read(selectedTargetProvider), 'p1');
      await t.tap(find.byType(PersonRow).first);
      await t.pump();
      expect(c.read(selectedTargetProvider), isNull);
      await t.pumpWidget(const SizedBox());
    });

    testWidgets('person list is empty until someone is discovered', (t) async {
      await pumpList(t, stateWith([person('p1', PersonStatus.trapped, 1, discovered: false)]));
      expect(find.text('Nog geen personen gevonden'), findsOneWidget);
      await t.pumpWidget(const SizedBox());
    });

    testWidgets('toasts show info/warning, tap dismisses', (t) async {
      final c = await pumpList(t, stateWith(const []), child: const ToastHost());
      c.read(toastsProvider.notifier).show(const Alert(level: AlertLevel.warning, text: 'Niet mogelijk in fase PRE_MAPPING'));
      await t.pump();
      expect(find.text('Niet mogelijk in fase PRE_MAPPING'), findsOneWidget);
      await t.tap(find.text('Niet mogelijk in fase PRE_MAPPING'));
      await t.pump();
      expect(find.text('Niet mogelijk in fase PRE_MAPPING'), findsNothing);
      await t.pumpWidget(const SizedBox());
    });

    testWidgets('critical flash shows and fades out without blocking taps', (t) async {
      var taps = 0;
      final c = await pumpList(
        t,
        stateWith(const []),
        child: Stack(children: [
          Positioned.fill(child: GestureDetector(onTap: () => taps++, child: const ColoredBox(color: Colors.white))),
          const Positioned.fill(child: CriticalFlash()),
        ]),
      );
      c.read(criticalFlashProvider.notifier).bump();
      await t.pump();
      await t.pump(const Duration(milliseconds: 300));
      await t.tapAt(const Offset(100, 100));
      expect(taps, 1);
      await t.pump(const Duration(seconds: 3));
      await t.pumpWidget(const SizedBox());
    });
  });

  test('floorplan painter draws routes, badges and the selection without errors', () {
    final world = MockWorld();
    final s = StateData(
      tick: 1,
      phase: Phase.alarm,
      knownCells: {for (var i = 0; i < world.map.cells.length; i++) i},
      persons: [person('p1', PersonStatus.trapped, 1, x: 18, y: 2)],
      routes: const [
        RoutePath(id: 'a', kind: RouteKind.escort, droneId: 'cf1', points: [[18, 2], [18, 5], [10, 5]]),
        RoutePath(id: 'b', kind: RouteKind.firefighter, droneId: 'cf2', points: [[39, 6], [20, 6]]),
      ],
    );
    for (final phase in [null, 0.4]) {
      final rec = ui.PictureRecorder();
      FloorplanPainter(
        map: world.map,
        state: s,
        drones: const [],
        emergency: true,
        selectedId: 'p1',
        flashDroneId: 'cf1',
        phase: phase,
      ).paint(Canvas(rec), const Size(800, 500));
      rec.endRecording();
    }
    expect(FloorplanPainter.routeColors[RouteKind.escort], isNot(FloorplanPainter.routeColors[RouteKind.firefighter]));
  });
}
