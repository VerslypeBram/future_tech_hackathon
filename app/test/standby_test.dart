import 'package:drone_app/data/mock_source.dart';
import 'package:drone_app/main.dart';
import 'package:drone_app/models/models.dart';
import 'package:drone_app/state/providers.dart';
import 'package:drone_app/state/alert_log.dart';
import 'package:drone_app/ui/home_screen.dart';
import 'package:drone_app/ui/labels.dart';
import 'package:drone_app/ui/theme/theme.dart';
import 'package:drone_app/ui/widgets/action_bar.dart';
import 'package:drone_app/ui/widgets/drone_card.dart';
import 'package:drone_app/ui/widgets/ds_widgets.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

const phases = ['PRE_MAPPING', 'MAPPING', 'MAPPING_COMPLETE', 'READY_FOR_EMERGENCY', 'ALARM', 'LANDING_ALL'];
const modes = [
  'DOCKED', 'LAUNCHING', 'MAPPING', 'SCANNING', 'ESCORTING_PERSON', 'GUIDING_FIREFIGHTERS', //
  'WINDOW_INSPECTION', 'RETURNING', 'LANDING', 'LANDED', 'LOST',
];

Future<void> pumpBox(WidgetTester t, Widget child, {double width = 800}) async {
  await t.pumpWidget(MaterialApp(
    theme: DroneApp.theme,
    home: Scaffold(body: Align(alignment: Alignment.topCenter, child: SizedBox(width: width, child: child))),
  ));
}

Drone drone({double battery = 0.9, bool linkOk = true, double tempC = 21, double coPpm = 0}) => Drone(
      id: 'cf2',
      mode: 'ESCORTING_PERSON',
      x: 0,
      y: 0,
      z: 1,
      battery: battery,
      linkOk: linkOk,
      sensors: Sensors(tempC: tempC, coPpm: coPpm),
    );

void main() {
  group('labels', () {
    test('every phase and drone mode has its own Dutch label', () {
      final p = phases.map((x) => phaseStyle(x).label).toSet();
      final m = modes.map((x) => droneModeStyle(x).label).toSet();
      expect(p.length, phases.length);
      expect(m.length, modes.length);
      expect(phaseStyle('NEW_PHASE').label, 'NEW_PHASE');
      expect(droneModeStyle('NEW_MODE').label, 'NEW_MODE');
    });

    test('phase banner colors from issue #18', () {
      expect(phaseStyle('PRE_MAPPING').color, AppColors.inkTertiary);
      expect(phaseStyle('MAPPING').color, AppColors.primary);
      expect(phaseStyle('MAPPING_COMPLETE').color, AppColors.warning);
      expect(phaseStyle('READY_FOR_EMERGENCY').color, AppColors.success);
      expect(phaseStyle('ALARM').color, AppColors.critical);
      expect(phaseStyle('MAPPING', coverage: 0.426).hint, '43 % gekarteerd');
    });

    test('drone names', () {
      expect(droneName('cf3'), 'Drone 3');
      expect(droneName('alpha'), 'alpha');
    });
  });

  group('drone card', () {
    testWidgets('shows name, mode, battery, link and sensors', (t) async {
      await pumpBox(t, DroneCard(drone: drone(tempC: 24.4, coPpm: 12)), width: 320);
      expect(find.text('Drone 2'), findsOneWidget);
      expect(find.text('cf2'), findsOneWidget);
      expect(find.text('Begeleiden'), findsOneWidget);
      expect(find.text('90 %'), findsOneWidget);
      expect(find.text('Verbonden'), findsOneWidget);
      expect(find.text('24 °C'), findsOneWidget);
      expect(find.text('12 ppm CO'), findsOneWidget);
      expect(t.takeException(), isNull);
    });

    testWidgets('link lost is shown with a label, not only a color', (t) async {
      await pumpBox(t, DroneCard(drone: drone(linkOk: false)), width: 320);
      expect(find.text('Geen verbinding'), findsOneWidget);
    });

    test('battery: warning below 30 %, critical below 15 %', () {
      expect(BatteryBar.colorFor(0.31), AppColors.ink);
      expect(BatteryBar.colorFor(0.29), AppColors.warning);
      expect(BatteryBar.colorFor(0.14), AppColors.critical);
    });

    test('sensor thresholds', () {
      expect(DroneCard.levelColor(21, DroneCard.tempLimits), AppColors.inkSecondary);
      expect(DroneCard.levelColor(45, DroneCard.tempLimits), AppColors.warning);
      expect(DroneCard.levelColor(180, DroneCard.coLimits), AppColors.critical);
    });
  });

  group('action bar', () {
    bool enabled(WidgetTester t, String label) =>
        t.widget<ButtonStyleButton>(find.ancestor(of: find.text(label), matching: find.byWidgetPredicate((w) => w is ButtonStyleButton))).enabled;

    // Step button: (label, enabled) per phase.
    const steps = {
      'PRE_MAPPING': ('Mappen starten', true),
      'MAPPING': ('Karteren… 42 %', false),
      'MAPPING_COMPLETE': ('Kaart goedkeuren', true),
      'READY_FOR_EMERGENCY': ('Kaart goedgekeurd', false),
      'ALARM': ('Wachten op data', false),
      null: ('Wachten op data', false),
    };
    for (final MapEntry(key: phase, value: (label, on)) in steps.entries) {
      testWidgets('step button and alarm per phase: $phase', (t) async {
        await pumpBox(t, StandbyActionBar(phase: phase, coverage: 0.42, onCommand: (_) {}), width: 1000);
        expect(enabled(t, label), on);
        final hold = t.widget<HoldButton>(find.byType(HoldButton));
        expect(hold.onConfirmed != null, phase == 'READY_FOR_EMERGENCY');
      });
    }

    testWidgets('start mapping sends start_mapping', (t) async {
      final sent = <String>[];
      await pumpBox(t, StandbyActionBar(phase: 'PRE_MAPPING', onCommand: (c) => sent.add(c.type)));
      await t.tap(find.text('Mappen starten'));
      expect(sent, ['start_mapping']);
      await t.pump(StandbyActionBar.busyTimeout);
    });

    testWidgets('approve map sends approve_map, then waits for the phase', (t) async {
      final sent = <String>[];
      await pumpBox(t, StandbyActionBar(phase: 'MAPPING_COMPLETE', onCommand: (c) => sent.add(c.type)));
      await t.tap(find.text('Kaart goedkeuren'));
      await t.pump();
      expect(sent, ['approve_map']);
      expect(enabled(t, 'Kaart goedkeuren'), isFalse, reason: 'busy until the phase changes');
      await t.pump(StandbyActionBar.busyTimeout);
      expect(enabled(t, 'Kaart goedkeuren'), isTrue, reason: 'busy times out');
    });

    testWidgets('alarm needs a 1 s hold; a tap does nothing', (t) async {
      final sent = <String>[];
      await pumpBox(t, StandbyActionBar(phase: 'READY_FOR_EMERGENCY', onCommand: (c) => sent.add(c.type)));
      await t.tap(find.byType(HoldButton));
      await t.pump(const Duration(seconds: 2));
      expect(sent, isEmpty);

      // Released too early: nothing.
      var g = await t.startGesture(t.getCenter(find.byType(HoldButton)));
      await t.pump(); // the animation clock starts on this frame
      await t.pump(const Duration(milliseconds: 600));
      await g.up();
      await t.pump(const Duration(seconds: 1));
      expect(sent, isEmpty);

      g = await t.startGesture(t.getCenter(find.byType(HoldButton)));
      await t.pump();
      await t.pump(const Duration(milliseconds: 1001));
      await g.up();
      await t.pump();
      expect(sent, ['trigger_alarm']);
    });

    testWidgets('no overflow on a narrow screen at 130 % text', (t) async {
      await t.pumpWidget(MaterialApp(
        theme: DroneApp.theme,
        home: MediaQuery(
          data: const MediaQueryData(textScaler: TextScaler.linear(1.3)),
          child: Scaffold(body: SizedBox(width: 360, child: StandbyActionBar(phase: 'PRE_MAPPING', onCommand: (_) {}))),
        ),
      ));
      expect(t.takeException(), isNull);
    });
  });

  testWidgets('mock demo flow: map → approve → hold alarm → emergency view', (t) async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    t.view.physicalSize = const Size(1280, 800);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(ProviderScope(
      overrides: [sharedPreferencesProvider.overrideWithValue(prefs)],
      child: MaterialApp(theme: DroneApp.theme, home: const HomeScreen(threeD: Placeholder())),
    ));
    await t.pump(const Duration(milliseconds: 300));

    expect(find.text('Niet gekarteerd'), findsOneWidget);
    expect(find.byType(DroneCard), findsNWidgets(3));

    await t.tap(find.text('Mappen starten'));
    await t.pump(const Duration(milliseconds: 300));
    expect(find.text('Karteren'), findsOneWidget);
    expect(find.text('LOG'), findsOneWidget);
    expect(find.text('1'), findsOneWidget, reason: '"Mapping gestart" is unread: count badge next to Log');

    // Wait for the mapping flight to finish (mock time).
    for (var i = 0; i < 600 && find.text('Kaart wacht op goedkeuring').evaluate().isEmpty; i++) {
      await t.pump(const Duration(seconds: 1));
    }
    expect(find.text('Kaart wacht op goedkeuring'), findsOneWidget);
    expect(t.takeException(), isNull);

    await t.tap(find.text('Kaart goedkeuren'));
    await t.pump(const Duration(milliseconds: 300));
    expect(find.text('Klaar voor noodgeval'), findsOneWidget);

    final g = await t.startGesture(t.getCenter(find.byType(HoldButton)));
    await t.pump(); // the animation clock starts on this frame
    await t.pump(const Duration(milliseconds: 1100));
    await g.up();
    await t.pump(const Duration(milliseconds: 400));
    expect(find.textContaining('ALARM ·'), findsOneWidget);
    expect(find.byType(StandbyActionBar), findsNothing);
    expect(t.takeException(), isNull);

    // Critical alert stays until acknowledged.
    expect(find.text('Brandalarm! Drones vertrekken'), findsOneWidget);
    await t.pump(const Duration(seconds: 10));
    expect(find.text('Brandalarm! Drones vertrekken'), findsOneWidget);
    await t.pump(); // let the banner finish growing for a newly found person
    await t.pump(const Duration(milliseconds: 300));
    final row = find.ancestor(of: find.text('Brandalarm! Drones vertrekken'), matching: find.byType(Row)).first;
    await t.tap(find.descendant(of: row, matching: find.text('BEVESTIGEN')));
    await t.pump(const Duration(milliseconds: 300));
    expect(find.text('Brandalarm! Drones vertrekken'), findsNothing);

    await t.pumpWidget(const SizedBox()); // stop the mock timer
  });

  testWidgets('fullscreen hides the standby chrome and comes back', (t) async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    t.view.physicalSize = const Size(1280, 800);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(ProviderScope(
      overrides: [sharedPreferencesProvider.overrideWithValue(prefs)],
      child: MaterialApp(theme: DroneApp.theme, home: const HomeScreen(threeD: Placeholder())),
    ));
    await t.pump(const Duration(milliseconds: 300));

    await t.tap(find.byTooltip('Kaart op volledig scherm'));
    await t.pump(); // the mode animation starts on this frame
    await t.pump(const Duration(milliseconds: 400));
    expect(find.byType(StandbyActionBar), findsNothing);
    expect(find.byType(DroneCard), findsNothing);
    expect(find.text('Niet gekarteerd'), findsOneWidget, reason: 'phase chip on the map');
    expect(t.takeException(), isNull);

    await t.tap(find.byTooltip('Volledig scherm sluiten'));
    await t.pump(const Duration(milliseconds: 400));
    expect(find.byType(StandbyActionBar), findsOneWidget);
    expect(find.byType(DroneCard), findsNWidgets(3));

    await t.pumpWidget(const SizedBox()); // stop the mock timer
  });

  test('alert log: newest first, critical stays open until acknowledged', () {
    final c = ProviderContainer(overrides: [alertStreamProvider.overrideWith((ref) => const Stream.empty())]);
    addTearDown(c.dispose);
    final n = c.read(alertLogProvider.notifier);
    for (final (level, text) in const [('critical', 'c1'), ('info', 'i1'), ('critical', 'c2'), ('critical', 'c3'), ('critical', 'c4')]) {
      n.push(Alert(level: level, text: text));
    }
    final log = c.read(alertLogProvider);
    expect(log.map((e) => e.alert.text), ['c4', 'c3', 'c2', 'i1', 'c1']);
    expect(openCriticals(log).map((e) => e.alert.text), ['c4', 'c3', 'c2'], reason: 'max 3 in the banner');

    n.acknowledge(log.first.id);
    expect(openCriticals(c.read(alertLogProvider)).map((e) => e.alert.text), ['c3', 'c2', 'c1']);
    expect(c.read(alertLogProvider).length, 5, reason: 'acknowledged ones stay in the log');
  });

  testWidgets('phone: tab bar switches screens, alarm jumps to the map', (t) async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    t.view.physicalSize = const Size(400, 800);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(ProviderScope(
      overrides: [sharedPreferencesProvider.overrideWithValue(prefs)],
      child: MaterialApp(theme: DroneApp.theme, home: const HomeScreen(threeD: Placeholder())),
    ));
    await t.pump(const Duration(milliseconds: 300));
    final src = ProviderScope.containerOf(t.element(find.byType(HomeScreen))).read(dataSourceProvider) as MockDataSource;

    expect(find.byType(DroneCard), findsNothing, reason: 'map tab first');
    await t.tap(find.text('Drones'));
    await t.pump();
    expect(find.byType(DroneCard), findsWidgets);
    await t.tap(find.text('Overzicht'));
    await t.pump();
    expect(find.text('Gem. batterij'), findsOneWidget);
    expect(t.takeException(), isNull);

    src.skipToReady();
    await t.pump();
    await src.send(const Command('trigger_alarm'));
    await t.pump();
    await t.pump(const Duration(milliseconds: 400));
    expect(find.text('Gem. batterij'), findsNothing, reason: 'back on the map');
    expect(find.text('Brandalarm! Drones vertrekken'), findsOneWidget, reason: 'critical banner');

    await t.tap(find.text('Log'));
    await t.pump();
    expect(find.textContaining('KRITIEK'), findsWidgets);
    expect(t.takeException(), isNull);

    await t.pumpWidget(const SizedBox()); // stop the mock timer
  });
}
