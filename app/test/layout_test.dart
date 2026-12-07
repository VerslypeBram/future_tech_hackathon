import 'package:drone_app/data/mock_source.dart';
import 'package:drone_app/main.dart';
import 'package:drone_app/models/models.dart';
import 'package:drone_app/state/providers.dart';
import 'package:drone_app/state/selection.dart';
import 'package:drone_app/ui/widgets/person_list.dart';
import 'package:drone_app/ui/home/home_screen.dart';
import 'package:drone_app/ui/settings_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Tablet landscape/portrait and phone-ish sizes: no RenderFlex overflows.
const sizes = [Size(1280, 800), Size(1024, 768), Size(800, 1280), Size(600, 900), Size(400, 800)];

Future<void> pumpApp(WidgetTester t, Size size, Widget home, {double textScale = 1}) async {
  SharedPreferences.setMockInitialValues({});
  final prefs = await SharedPreferences.getInstance();
  t.view.physicalSize = size;
  t.view.devicePixelRatio = 1;
  addTearDown(t.view.reset);
  await t.pumpWidget(ProviderScope(
    overrides: [sharedPreferencesProvider.overrideWithValue(prefs)],
    child: MaterialApp(
      theme: DroneApp.theme,
      home: home,
      builder: (context, child) => MediaQuery(
        data: MediaQuery.of(context).copyWith(textScaler: TextScaler.linear(textScale)),
        child: child!,
      ),
    ),
  ));
  await t.pump(const Duration(milliseconds: 300));
}

void main() {
  // Design system §9: text scaling up to 130 % without breaking layout.
  for (final size in [const Size(1280, 800), const Size(800, 1280)]) {
    testWidgets('home at 130 % text, ${size.width.toInt()}x${size.height.toInt()}', (t) async {
      await pumpApp(t, size, const HomeScreen(threeD: Placeholder()), textScale: 1.3);
      expect(t.takeException(), isNull);
      await t.pumpWidget(const SizedBox());
    });
  }

  for (final size in sizes) {
    testWidgets('emergency view has no overflow at ${size.width.toInt()}x${size.height.toInt()}', (t) async {
      await pumpApp(t, size, const HomeScreen(threeD: Placeholder()));
      final c = ProviderScope.containerOf(t.element(find.byType(HomeScreen)));
      final src = c.read(dataSourceProvider) as MockDataSource;
      src.skipToReady();
      await src.send(const Command.triggerAlarm());
      // Let the drones find the persons too.
      for (var i = 0; i < 40; i++) {
        await t.pump(const Duration(milliseconds: 500));
      }
      expect(find.textContaining('ALARM'), findsOneWidget);
      expect(find.text('Vast'), findsOneWidget);
      expect(t.takeException(), isNull);
      await t.pumpWidget(const SizedBox());
    });

    testWidgets('emergency: person list, routes and highlight at ${size.width.toInt()}x${size.height.toInt()}', (t) async {
      await pumpApp(t, size, const HomeScreen(threeD: Placeholder()));
      final c = ProviderScope.containerOf(t.element(find.byType(HomeScreen)));
      final src = c.read(dataSourceProvider) as MockDataSource;
      src.skipToReady();
      await src.send(const Command.triggerAlarm());
      // Persons found, escort under way (routes on the map).
      for (var i = 0; i < 24; i++) {
        await t.pump(const Duration(milliseconds: 500));
      }
      expect(src.lastState!.routes, isNotEmpty);
      final wide = size.width >= HomeScreen.wideFrom;
      if (wide) {
        await t.tap(find.text('Vast'));
      } else {
        await t.tap(find.text('Personen'));
      }
      await t.pump(const Duration(milliseconds: 300));
      expect(find.byType(PersonRow), findsWidgets);
      await t.tap(find.byType(PersonRow).first);
      await t.pump(const Duration(milliseconds: 300));
      expect(c.read(selectedTargetProvider), isNotNull);
      await t.tap(find.text('2D'));
      await t.pump(const Duration(milliseconds: 300));
      expect(t.takeException(), isNull);
      await t.pumpWidget(const SizedBox());
    });

    testWidgets('home has no overflow at ${size.width.toInt()}x${size.height.toInt()}', (t) async {
      await pumpApp(t, size, const HomeScreen(threeD: Placeholder()));
      expect(t.takeException(), isNull);
      // 2D view too.
      await t.tap(find.text('2D'));
      await t.pump(const Duration(milliseconds: 300));
      expect(t.takeException(), isNull);
      await t.pumpWidget(const SizedBox()); // stop the mock timer
    });

    testWidgets('settings has no overflow at ${size.width.toInt()}x${size.height.toInt()}', (t) async {
      await pumpApp(t, size, const SettingsScreen());
      expect(t.takeException(), isNull);
    });
  }
}
