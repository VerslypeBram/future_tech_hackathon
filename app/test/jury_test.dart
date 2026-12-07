import 'package:drone_app/data/mock_source.dart';
import 'package:drone_app/main.dart';
import 'package:drone_app/models/models.dart';
import 'package:drone_app/state/jury.dart';
import 'package:drone_app/state/providers.dart';
import 'package:drone_app/ui/floorplan_painter.dart';
import 'package:drone_app/ui/floorplan_view.dart';
import 'package:drone_app/ui/home/home_screen.dart';
import 'package:drone_app/ui/widgets/ds_widgets.dart';
import 'package:drone_app/ui/widgets/jury_controls.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Mock source that remembers what the app sent.
class RecordingSource extends MockDataSource {
  final sent = <Command>[];

  @override
  Future<void> send(Command cmd) {
    sent.add(cmd);
    return super.send(cmd);
  }
}

Future<RecordingSource> pumpHome(WidgetTester t, {void Function(RecordingSource)? setup}) async {
  SharedPreferences.setMockInitialValues({});
  final prefs = await SharedPreferences.getInstance();
  t.view.physicalSize = const Size(1280, 800);
  t.view.devicePixelRatio = 1;
  addTearDown(t.view.reset);
  final src = RecordingSource();
  setup?.call(src);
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

Future<void> hold(WidgetTester t, Finder f) async {
  final g = await t.startGesture(t.getCenter(f));
  await t.pump();
  await t.pump(const Duration(milliseconds: 1100));
  await g.up();
  await t.pump(const Duration(milliseconds: 300));
}

void main() {
  test('FloorplanLayout: cell → screen → cell', () {
    final map = MockDataSource().world.map;
    const size = Size(900, 600);
    final layout = FloorplanLayout.of(map, size)!;
    for (final (cx, cy) in [(0, 0), (10, 4), (map.width - 1, map.height - 1)]) {
      final center = layout.toScreen((cx + 0.5) * map.cellSize, (cy + 0.5) * map.cellSize);
      expect(layout.cellAt(center), [cx, cy]);
    }
    expect(layout.cellAt(const Offset(1, 1)), isNull, reason: 'outside the map');
  });

  test('canIgniteCell follows the backend: floor, door and exit only', () {
    final map = MockDataSource().world.map;
    expect(canIgniteCell(map, 0, 0), isFalse); // wall
    expect(canIgniteCell(map, -1, 3), isFalse);
    final exit = map.exits.first;
    expect(canIgniteCell(map, exit[0], exit[1]), isTrue);
    expect(canIgniteCell(map, map.rooms.first.cells.first[0], map.rooms.first.cells.first[1]), isTrue);
  });

  testWidgets('ignite mode: a tap on the 2D map sends ignite with that cell', (t) async {
    final src = await pumpHome(t, setup: (s) => s.world.skipToReady());
    await t.tap(find.text('2D'));
    await t.pump(const Duration(milliseconds: 300));
    final cell = src.world.map.rooms.first.cells.first;
    final rect = t.getRect(find.byType(FloorplanView));
    final layout = FloorplanLayout.of(src.world.map, rect.size)!;
    final at = rect.topLeft + layout.toScreen((cell[0] + 0.5) * src.world.map.cellSize, (cell[1] + 0.5) * src.world.map.cellSize);

    await t.tapAt(at);
    await t.pump(const Duration(milliseconds: 100));
    expect(src.sent, isEmpty, reason: 'ignite mode is off');

    await t.tap(find.byTooltip('Brand stichten: tik op de kaart'));
    await t.pump(const Duration(milliseconds: 300));
    expect(find.text('Tik op de kaart om brand te starten'), findsOneWidget);

    await t.tapAt(at);
    await t.pump(const Duration(milliseconds: 200)); // ripple running
    expect(src.sent.map((c) => c.toJson()), [
      {'type': 'ignite', 'cell': cell},
    ]);
    expect(t.takeException(), isNull);

    // A wall does nothing; the mode stays on for the next fire.
    final wall = rect.topLeft + layout.toScreen(0.25, 0.25);
    await t.tapAt(wall);
    await t.pump(const Duration(milliseconds: 100));
    expect(src.sent, hasLength(1));
    expect(find.text('Tik op de kaart om brand te starten'), findsOneWidget);
    await t.pump(const Duration(seconds: 1));
    await t.pumpWidget(const SizedBox());
  });

  testWidgets('ignite toggle only exists once the map is approved', (t) async {
    await pumpHome(t);
    expect(find.byType(IgniteToggle), findsNothing);
    await t.pumpWidget(const SizedBox());
  });

  testWidgets('Land all: hold 1 s while a drone flies sends land_all', (t) async {
    final src = await pumpHome(t, setup: (s) => s.world.command(const Command.startMapping()));
    await t.pump(const Duration(seconds: 1));
    expect(find.byType(LandAllButton), findsOneWidget);
    expect(find.text('Alarm starten'), findsNothing);

    // A short tap is not enough.
    await t.tap(find.byType(LandAllButton));
    await t.pump(const Duration(milliseconds: 300));
    expect(src.sent.where((c) => c.type == CommandType.landAll), isEmpty);

    await hold(t, find.byType(HoldButton));
    expect(src.sent.where((c) => c.type == CommandType.landAll), hasLength(1));
    await t.pump(const Duration(seconds: 1));
    await t.pumpWidget(const SizedBox());
  });

  testWidgets('Land all stays in the emergency bar, Drones opens the cards', (t) async {
    final src = await pumpHome(t, setup: (s) {
      s.world.skipToReady();
      s.world.command(const Command.triggerAlarm());
    });
    await t.pump(const Duration(seconds: 2));
    expect(find.byType(LandAllButton), findsOneWidget);
    await t.tap(find.text('Drones'));
    await t.pump(const Duration(milliseconds: 300));
    expect(find.byType(CutLinkMenu), findsAtLeastNWidgets(2));
    await hold(t, find.byType(HoldButton));
    expect(src.sent.map((c) => c.type), contains(CommandType.landAll));
    await t.pump(const Duration(seconds: 1));
    await t.pumpWidget(const SizedBox());
  });

  /// Picks the menu item of the first drone card (the popup route itself is
  /// covered by the isolated menu test below).
  Future<void> chooseCutLink(WidgetTester t) async {
    final menu = t.widget<PopupMenuButton<Object>>(find.descendant(of: find.byType(CutLinkMenu).first, matching: find.byType(PopupMenuButton<Object>)));
    menu.onSelected!('cut_link');
    await t.pump(const Duration(milliseconds: 300));
  }

  testWidgets('Cut link: confirm dialog → cut_link with the drone id', (t) async {
    final src = await pumpHome(t, setup: (s) => s.world.command(const Command.startMapping()));
    await t.pump(const Duration(seconds: 1));
    await chooseCutLink(t);
    expect(find.text('Verbinding met Drone 1 verbreken?'), findsOneWidget);

    await t.tap(find.text('Annuleren'));
    await t.pump(const Duration(milliseconds: 300));
    expect(src.sent.where((c) => c.type == CommandType.cutLink), isEmpty);

    await chooseCutLink(t);
    await t.tap(find.text('Verbreken'));
    await t.pump(const Duration(milliseconds: 300));
    expect(src.sent.where((c) => c.type == CommandType.cutLink).map((c) => c.droneId), ['cf1']);
    await t.pump(const Duration(seconds: 1));
    await t.pumpWidget(const SizedBox());
  });

  testWidgets('Cut link menu item: enabled for a flying drone, disabled when docked or lost', (t) async {
    Drone d(DroneMode mode, {bool linkOk = true}) => Drone(id: 'cf1', mode: mode, x: 0, y: 0, z: 1, battery: 1, linkOk: linkOk, sensors: const Sensors(tempC: 20, coPpm: 0));
    expect(CutLinkMenu.canCut(d(DroneMode.mapping)), isTrue);
    expect(CutLinkMenu.canCut(d(DroneMode.docked)), isFalse);
    expect(CutLinkMenu.canCut(d(DroneMode.landed)), isFalse);
    expect(CutLinkMenu.canCut(d(DroneMode.lost, linkOk: false)), isFalse);
    expect(CutLinkMenu.canCut(d(DroneMode.scanning, linkOk: false)), isFalse);
  });

  testWidgets('Cut link menu opens and its item can be tapped', (t) async {
    await t.pumpWidget(ProviderScope(
      child: MaterialApp(
        theme: DroneApp.theme,
        home: const Scaffold(
          body: Align(
            alignment: Alignment.topRight,
            child: CutLinkMenu(Drone(id: 'cf1', mode: DroneMode.mapping, x: 0, y: 0, z: 1, battery: 1, linkOk: true, sensors: Sensors(tempC: 20, coPpm: 0))),
          ),
        ),
      ),
    ));
    await t.tap(find.byType(CutLinkMenu));
    await t.pumpAndSettle();
    await t.tap(find.text('Verbinding verbreken'));
    await t.pumpAndSettle();
    expect(find.text('Verbinding met Drone 1 verbreken?'), findsOneWidget);
    expect(t.takeException(), isNull);
  });

  testWidgets('hidden reset: long-press on the title, confirm, reset sent', (t) async {
    final src = await pumpHome(t, setup: (s) => s.world.skipToReady());
    await t.tap(find.byType(PhaseBanner), warnIfMissed: false);
    await t.pump(const Duration(milliseconds: 300));
    expect(find.text('Scenario resetten?'), findsNothing, reason: 'a plain tap does nothing');

    await t.longPress(find.byType(PhaseBanner));
    await t.pump(const Duration(milliseconds: 300));
    expect(find.text('Scenario resetten?'), findsOneWidget);
    await t.tap(find.text('Annuleren'));
    await t.pump(const Duration(milliseconds: 300));
    expect(src.sent, isEmpty);

    await t.longPress(find.byType(PhaseBanner));
    await t.pump(const Duration(milliseconds: 300));
    await t.tap(find.text('Resetten'));
    await t.pump(const Duration(milliseconds: 300));
    expect(src.sent.map((c) => c.type), [CommandType.reset]);
    expect(find.text('Niet gemapt'), findsOneWidget);
    await t.pump(const Duration(seconds: 1));
    await t.pumpWidget(const SizedBox());
  });
}
