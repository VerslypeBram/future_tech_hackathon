import 'package:drone_app/data/mock_source.dart';
import 'package:drone_app/data/mock_world.dart';
import 'package:drone_app/data/signalr_source.dart';
import 'package:drone_app/main.dart';
import 'package:drone_app/models/models.dart';
import 'package:drone_app/state/alert_log.dart';
import 'package:drone_app/state/connection.dart';
import 'package:drone_app/state/persons.dart';
import 'package:drone_app/state/providers.dart';
import 'package:drone_app/ui/home/home_screen.dart';
import 'package:drone_app/ui/labels.dart';
import 'package:drone_app/ui/widgets/drone_card.dart';
import 'package:drone_app/ui/widgets/jury_controls.dart';
import 'package:drone_app/ui/widgets/person_list.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Issue #44: connection loss and drone faults.

void run(MockWorld w, double seconds, {bool Function()? until}) {
  for (var t = 0.0; t < seconds; t += 0.1) {
    w.step(0.1);
    if (until?.call() ?? false) return;
  }
}

/// A world in the alarm phase with cf1 and cf2 in the air.
MockWorld flyingWorld() {
  final w = MockWorld()..skipToReady();
  w.command(const Command.triggerAlarm());
  run(w, 40, until: () => w.state.drones.where((d) => d.mode == DroneMode.scanning).length >= 2);
  return w;
}

Drone byId(MockWorld w, String id) => w.state.drones.firstWhere((d) => d.id == id);

Drone drone({DroneMode mode = DroneMode.mapping, List<String> faults = const [], double battery = 0.9, Sensors sensors = const Sensors(tempC: 21, coPpm: 0)}) =>
    Drone(id: 'cf1', mode: mode, x: 1, y: 1, z: 1, battery: battery, faults: faults, sensors: sensors);

Future<void> pumpBox(WidgetTester t, Widget child, {double width = 360}) async {
  await t.pumpWidget(MaterialApp(
    theme: DroneApp.theme,
    home: Scaffold(body: Align(alignment: Alignment.topCenter, child: SizedBox(width: width, child: child))),
  ));
}

Future<MockDataSource> pumpHome(WidgetTester t) async {
  SharedPreferences.setMockInitialValues({});
  final prefs = await SharedPreferences.getInstance();
  t.view.physicalSize = const Size(1280, 800);
  t.view.devicePixelRatio = 1;
  addTearDown(t.view.reset);
  final src = MockDataSource()..world.skipToReady();
  await t.pumpWidget(ProviderScope(
    overrides: [
      sharedPreferencesProvider.overrideWithValue(prefs),
      dataSourceProvider.overrideWith((ref) {
        ref.onDispose(src.dispose);
        src.connect();
        return src;
      }),
    ],
    child: MaterialApp(theme: DroneApp.theme, home: const HomeScreen(threeD: Placeholder())),
  ));
  await t.pump(const Duration(milliseconds: 300));
  return src;
}

ProviderContainer containerOf(WidgetTester t) => ProviderScope.containerOf(t.element(find.byType(HomeScreen)));

void main() {
  setUpAll(() async {
    SharedPreferences.setMockInitialValues({});
    _prefs = await SharedPreferences.getInstance();
  });

  group('contract fields', () {
    test('drone faults, lastSeenMs and a broken sensor (null) are parsed', () {
      final d = Drone.fromJson({
        'id': 'cf1',
        'mode': 'FAULT',
        'x': 1,
        'y': 2,
        'z': 0,
        'faults': ['motor_m2', 'temp_sensor'],
        'lastSeenMs': 1500,
        'sensors': {'tempC': null, 'coPpm': 3},
      });
      expect(d.faults, ['motor_m2', 'temp_sensor']);
      expect(d.lastSeenMs, 1500);
      expect(d.sensors.tempC, isNull);
      expect(d.sensors.coPpm, 3);
    });

    test('older backends: no faults, sensors default to 0', () {
      final d = Drone.fromJson({'id': 'cf1', 'mode': 'MAPPING', 'x': 0, 'y': 0, 'z': 1, 'sensors': <String, dynamic>{}});
      expect(d.faults, isEmpty);
      expect(d.lastSeenMs, isNull);
      expect(d.sensors.tempC, 0);
    });

    test('alert code and the inject_fault command', () {
      expect(Alert.fromJson({'level': 'warning', 'text': 'x', 'code': 'DRONE_FAULT'}).code, AlertCode.droneFault);
      expect(const Command.injectFault('cf1', InjectFault.motor).toJson(),
          {'type': 'inject_fault', 'droneId': 'cf1', 'fault': 'motor'});
    });

    test('COMMAND_REJECTED is never critical, NO_SAFE_EXIT always is', () {
      const rejected = Alert(level: AlertLevel.critical, text: 'x', code: AlertCode.commandRejected);
      const noExit = Alert(level: AlertLevel.warning, text: 'x', code: AlertCode.noSafeExit);
      expect(rejected.normalized.level, AlertLevel.warning);
      expect(noExit.normalized.level, AlertLevel.critical);
      expect(const Alert(level: AlertLevel.info, text: 'x').normalized.level, AlertLevel.info);
    });
  });

  group('mock faults', () {
    test('motor failure in flight: emergency landing, then crashed; task is handed over', () {
      final w = flyingWorld();
      w.command(const Command.injectFault('cf1', InjectFault.motor));
      expect(byId(w, 'cf1').mode, DroneMode.emergencyLanding);
      expect(byId(w, 'cf1').faults, contains('motor_m2'));
      run(w, 20, until: () => byId(w, 'cf1').mode == DroneMode.crashed);
      final d = byId(w, 'cf1');
      expect(d.mode, DroneMode.crashed);
      expect(d.z, 0);
      final alerts = w.takeAlerts();
      expect(alerts.where((a) => a.code == AlertCode.droneFault && a.level == AlertLevel.critical), isNotEmpty);
      expect(alerts.any((a) => a.code == AlertCode.droneFault && a.text.contains('neemt over')), isTrue);
      // It stays where it fell.
      final (x, y) = (d.x, d.y);
      run(w, 5);
      expect((byId(w, 'cf1').x, byId(w, 'cf1').y), (x, y));
    });

    test('ranger and battery faults land softly into FAULT', () {
      for (final fault in [InjectFault.ranger, InjectFault.flow, InjectFault.batteryEmpty]) {
        final w = flyingWorld();
        w.command(Command.injectFault('cf1', fault));
        run(w, 20, until: () => byId(w, 'cf1').mode == DroneMode.fault);
        expect(byId(w, 'cf1').mode, DroneMode.fault, reason: fault.wire);
        expect(byId(w, 'cf1').faults, isNotEmpty);
      }
    });

    test('temperature sensor: drone keeps flying, reading is null', () {
      final w = flyingWorld();
      w.command(const Command.injectFault('cf1', InjectFault.tempSensor));
      run(w, 2);
      final d = byId(w, 'cf1');
      expect(d.mode, DroneMode.scanning);
      expect(d.faults, ['temp_sensor']);
      expect(d.sensors.tempC, isNull);
      expect(d.sensors.coPpm, isNotNull);
    });

    test('docked drone: FAULT, never launches; reset clears it', () {
      final w = MockWorld()..skipToReady();
      w.command(const Command.injectFault('cf2', InjectFault.motor));
      expect(byId(w, 'cf2').mode, DroneMode.fault);
      w.command(const Command.triggerAlarm());
      run(w, 20);
      expect(byId(w, 'cf2').mode, DroneMode.fault);
      expect(w.state.drones.where((d) => d.id != 'cf2').any((d) => d.mode == DroneMode.scanning), isTrue);
      w.command(const Command.reset());
      expect(w.state.drones.every((d) => d.faults.isEmpty), isTrue);
    });

    test('refusals come back as COMMAND_REJECTED', () {
      final w = flyingWorld();
      w.takeAlerts();
      w.command(const Command.injectFault('nope', InjectFault.motor));
      w.command(const Command.injectFault('cf1', InjectFault.motor));
      run(w, 20, until: () => byId(w, 'cf1').mode == DroneMode.crashed);
      w.takeAlerts();
      w.command(const Command.injectFault('cf1', InjectFault.flow));
      final codes = w.takeAlerts().map((a) => a.code).toList();
      expect(codes, [AlertCode.commandRejected]);
    });

    test('unresponsive person stays on the list and is not escorted', () {
      final w = MockWorld()..skipToReady();
      w.unresponsive.add('p1');
      w.command(const Command.triggerAlarm());
      run(w, 120, until: () => w.state.persons.any((p) => p.status == PersonStatus.unresponsive));
      final p = w.state.persons.firstWhere((p) => p.id == 'p1');
      expect(p.status, PersonStatus.unresponsive);
      run(w, 20);
      expect(w.state.persons.firstWhere((p) => p.id == 'p1').status, PersonStatus.unresponsive);
      expect(PersonStatus.unresponsive.needsRescue, isTrue);
      final ranked = rankPersons(w.state, w.map, const {});
      expect(ranked.where((e) => e.person.status == PersonStatus.unresponsive), isNotEmpty);
    });
  });

  group('fault display', () {
    test('every failure mode has its own label, color and icon', () {
      final styles = [DroneMode.fault, DroneMode.crashed, DroneMode.emergencyLanding, DroneMode.lost].map(droneModeStyle).toList();
      expect(styles.map((s) => s.label).toSet().length, 4);
      expect(styles.map((s) => s.icon).toSet().length, 4);
      expect(styles.map((s) => s.color).toSet().length, greaterThanOrEqualTo(3));
    });

    test('fault labels', () {
      expect(faultLabel('motor_m2'), 'Motor 2');
      expect(faultLabel('ranger_front'), 'Afstandssensor voor');
      expect(faultLabel('flow'), 'Flowsensor');
      expect(faultLabel('temp_sensor'), 'Temperatuursensor');
      expect(faultLabel('battery'), 'Batterij');
      expect(faultLabel('weird'), 'weird');
    });

    testWidgets('card lists the broken parts and shows — for a broken sensor', (t) async {
      await pumpBox(
        t,
        DroneCard(drone: drone(mode: DroneMode.fault, faults: ['motor_m2', 'temp_sensor'], sensors: const Sensors(tempC: null, coPpm: 4))),
      );
      expect(find.text('Storing'), findsOneWidget);
      expect(find.text('Defect: Motor 2, Temperatuursensor'), findsOneWidget);
      expect(find.text('— °C'), findsOneWidget);
      expect(find.text('4 ppm CO'), findsOneWidget);
      expect(t.takeException(), isNull);
    });

    testWidgets('crashed and emergency landing show their state', (t) async {
      await pumpBox(t, DroneCard(drone: drone(mode: DroneMode.crashed, faults: ['motor_m2'])));
      expect(find.text('Neergestort'), findsOneWidget);
      await pumpBox(t, DroneCard(drone: drone(mode: DroneMode.emergencyLanding)));
      expect(find.text('Noodlanding'), findsOneWidget);
      expect(find.text('Landt zelf na een storing'), findsOneWidget);
    });

    testWidgets('low battery warning: returning, or under 30 %', (t) async {
      await pumpBox(t, DroneCard(drone: drone(mode: DroneMode.returning, battery: 0.5)));
      expect(find.text('Batterij laag: drone keert terug'), findsOneWidget);
      await pumpBox(t, DroneCard(drone: drone(mode: DroneMode.scanning, battery: 0.2)));
      expect(find.text('Batterij laag'), findsOneWidget);
      await pumpBox(t, DroneCard(drone: drone(mode: DroneMode.scanning, battery: 0.8)));
      expect(find.textContaining('Batterij laag'), findsNothing);
    });

    test('unresponsive person has its own label and icon', () {
      final (label, _, icon) = personStatusStyle(PersonStatus.unresponsive);
      expect(label, 'Reageert niet');
      expect(icon, isNot(personStatusStyle(PersonStatus.trapped).$3));
    });
  });

  group('connection', () {
    test('a real hub that is not connected refuses commands (never queued)', () async {
      final src = SignalRDataSource('localhost:1');
      await expectLater(src.send(const Command.reset()), throwsStateError);
      await src.dispose();
    });

    testWidgets('no State for > 1 s: banner, faded map, commands disabled; stream back: all clear', (t) async {
      final src = await pumpHome(t);
      expect(find.textContaining('Verbinding verloren'), findsNothing);

      containerOf(t).read(mockPausedProvider.notifier).set(true);
      await t.pump(const Duration(milliseconds: 1500));
      expect(find.textContaining('Verbinding verloren — data verouderd ('), findsOneWidget);
      expect(containerOf(t).read(dataOutdatedProvider), isTrue);
      expect(containerOf(t).read(commandsEnabledProvider), isFalse);

      // A command is refused loudly, not queued.
      final ref = containerOf(t);
      expect(await ref.read(dataSourceProvider).send(const Command.reset()).then((_) => true, onError: (_) => false), isFalse);

      containerOf(t).read(mockPausedProvider.notifier).set(false);
      await t.pump(const Duration(milliseconds: 600));
      expect(find.textContaining('Verbinding verloren'), findsNothing);
      expect(containerOf(t).read(commandsEnabledProvider), isTrue);
      expect(src.world.state.phase, Phase.readyForEmergency);
      await t.pumpWidget(const SizedBox());
    });

    testWidgets('injected fault shows on the drone card in the app', (t) async {
      final src = await pumpHome(t);
      expect(find.text('Gedockt'), findsWidgets);
      await src.send(const Command.injectFault('cf1', InjectFault.motor));
      await t.pump(const Duration(milliseconds: 300));
      expect(find.text('Storing'), findsOneWidget);
      expect(find.text('Defect: Motor 2'), findsOneWidget);
      await t.pumpWidget(const SizedBox());
    });

    testWidgets('inject-fault menu lists the five faults and sends inject_fault', (t) async {
      final sent = <Command>[];
      SharedPreferences.setMockInitialValues({});
      final prefs = await SharedPreferences.getInstance();
      final src = _Recording(sent);
      await t.pumpWidget(ProviderScope(
        overrides: [
          sharedPreferencesProvider.overrideWithValue(prefs),
          dataSourceProvider.overrideWith((ref) {
            ref.onDispose(src.dispose);
            src.connect();
            return src;
          }),
        ],
        child: MaterialApp(theme: DroneApp.theme, home: Scaffold(body: Align(alignment: Alignment.topRight, child: CutLinkMenu(drone())))),
      ));
      await t.tap(find.byType(CutLinkMenu));
      await t.pumpAndSettle();
      for (final (_, label, _) in injectableFaults) {
        expect(find.text(label), findsOneWidget);
      }
      expect(injectableFaults.length, 5);
      await t.tap(find.text('Motor uitvallen'));
      await t.pumpAndSettle();
      expect(sent.map((c) => c.toJson()), [
        {'type': 'inject_fault', 'droneId': 'cf1', 'fault': 'motor'},
      ]);
      await t.pumpWidget(const SizedBox());
    });
  });

  group('alerts', () {
    test('a rejected command lands in the log as a warning (toast), NO_SAFE_EXIT as critical', () {
      final c = ProviderContainer(overrides: [sharedPreferencesProvider.overrideWithValue(_prefs!)]);
      addTearDown(c.dispose);
      final log = c.read(alertLogProvider.notifier);
      log.push(const Alert(level: AlertLevel.critical, text: 'nee', code: AlertCode.commandRejected));
      log.push(const Alert(level: AlertLevel.warning, text: 'geen uitgang', code: AlertCode.noSafeExit));
      final entries = c.read(alertLogProvider);
      expect(entries[1].alert.level, AlertLevel.warning);
      expect(entries[0].alert.level, AlertLevel.critical);
      expect(openCriticals(entries).map((e) => e.alert.code), [AlertCode.noSafeExit]);
    });
  });
}

SharedPreferences? _prefs;

class _Recording extends MockDataSource {
  final List<Command> sent;

  _Recording(this.sent);

  @override
  Future<void> send(Command cmd) {
    sent.add(cmd);
    return super.send(cmd);
  }
}
