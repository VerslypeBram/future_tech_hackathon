import 'package:drone_app/data/data_source.dart';
import 'package:drone_app/models/models.dart';
import 'package:drone_app/state/alert_log.dart';
import 'package:drone_app/state/commands.dart';
import 'package:drone_app/state/jury.dart';
import 'package:drone_app/state/mission.dart';
import 'package:drone_app/state/persons.dart';
import 'package:drone_app/state/providers.dart';
import 'package:drone_app/state/selection.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

/// A data source driven by the test: emit state by hand, record commands,
/// and refuse them while [online] is false (like the real hub).
class FakeSource extends DroneDataSource {
  final sent = <Command>[];
  bool online = true;

  @override
  Future<void> connect() async {}

  @override
  Future<void> send(Command cmd) async {
    if (!online) throw StateError('offline');
    sent.add(cmd);
  }
}

/// 4×3 cells, a wall at (0,0), room "Keuken" = (1,1) and (2,1).
const map = MapData(
  width: 4,
  height: 3,
  cellSize: 0.5,
  cells: [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  rooms: [
    Room(id: 'k', name: 'Keuken', cells: [
      [1, 1],
      [2, 1],
    ]),
  ],
);

StateData stateIn(Phase phase,
        {List<Hazard> hazards = const [], List<Drone> drones = const [], List<Person> persons = const []}) =>
    StateData(tick: 1, phase: phase, hazards: hazards, drones: drones, persons: persons);

/// A container on [src], with the streams it needs kept alive.
ProviderContainer containerOn(FakeSource src) {
  final c = ProviderContainer(overrides: [
    dataSourceProvider.overrideWithValue(src),
    alertStreamProvider.overrideWith((ref) => const Stream.empty()),
  ]);
  addTearDown(c.dispose);
  c.listen(stateProvider, (_, _) {});
  c.listen(mapProvider, (_, _) {});
  return c;
}

/// Lets the replay streams deliver.
Future<void> settle() => Future<void>.delayed(Duration.zero);

void main() {
  group('Commands (no widget needed)', () {
    test('a failed send is reported in the log and never queued', () async {
      final src = FakeSource()..online = false;
      final c = containerOn(src);
      expect(await c.read(commandsProvider).send(const Command.landAll()), isFalse);
      expect(src.sent, isEmpty);
      final log = c.read(alertLogProvider);
      expect(log.single.alert.text, 'Niet verzonden: geen verbinding');
      expect(log.single.alert.level, AlertLevel.warning);
    });

    test('reset clears log, selection and ignite mode, but only once it was sent', () async {
      final src = FakeSource()..online = false;
      final c = containerOn(src);
      c.read(alertLogProvider.notifier).push(const Alert(level: AlertLevel.info, text: 'oud'));
      c.read(selectedTargetProvider.notifier).toggle('p1');
      c.read(igniteModeProvider.notifier).set(true);

      await c.read(commandsProvider).reset();
      expect(c.read(selectedTargetProvider), 'p1', reason: 'not sent: nothing cleared');

      src.online = true;
      await c.read(commandsProvider).reset();
      expect(src.sent.map((s) => s.type), [CommandType.reset]);
      expect(c.read(alertLogProvider), isEmpty);
      expect(c.read(selectedTargetProvider), isNull);
      expect(c.read(igniteModeProvider), isFalse);
    });

    test('tapCell ignites open cells only, in ignite mode and the right phase', () async {
      final src = FakeSource();
      final c = containerOn(src);
      src
        ..emitMap(map)
        ..emitState(stateIn(Phase.readyForEmergency));
      await settle();

      await c.read(commandsProvider).tapCell([1, 1]);
      expect(src.sent, isEmpty, reason: 'ignite mode is off');

      c.read(igniteModeProvider.notifier).set(true);
      await c.read(commandsProvider).tapCell([0, 0]); // wall
      expect(src.sent, isEmpty);

      await c.read(commandsProvider).tapCell([1, 1]);
      expect(src.sent.single.toJson(), {'type': 'ignite', 'cell': [1, 1]});
      expect(c.read(ignitePingProvider)?.cell, [1, 1]);
    });
  });

  group('derived state', () {
    test('emergency and the alarm clock follow the phase', () async {
      final src = FakeSource();
      final c = containerOn(src);
      c.listen(alarmStartedProvider, (_, _) {});
      expect(c.read(emergencyProvider), isFalse, reason: 'no State yet');

      src.emitState(stateIn(Phase.readyForEmergency));
      await settle();
      expect(c.read(emergencyProvider), isFalse);
      expect(c.read(alarmStartedProvider), isNull);

      src.emitState(stateIn(Phase.alarm));
      await settle();
      expect(c.read(emergencyProvider), isTrue);
      final started = c.read(alarmStartedProvider);
      expect(started, isNotNull);

      src.emitState(stateIn(Phase.landingAll));
      await settle();
      expect(c.read(alarmStartedProvider), started, reason: 'still the same emergency');

      src.emitState(stateIn(Phase.preMapping));
      await settle();
      expect(c.read(alarmStartedProvider), isNull);
    });

    test('fire room, live drones and person counts', () async {
      final src = FakeSource();
      final c = containerOn(src);
      Drone drone(String id, DroneMode mode, {bool linkOk = true}) =>
          Drone(id: id, mode: mode, x: 0, y: 0, z: 1, linkOk: linkOk);
      Person person(String id, PersonStatus status, {bool discovered = true}) =>
          Person(id: id, x: 0, y: 0, status: status, discovered: discovered);
      src
        ..emitMap(map)
        ..emitState(stateIn(
          Phase.alarm,
          hazards: const [
            Hazard(cell: [3, 2], type: HazardType.fire, discovered: true), // outside every room
            Hazard(cell: [2, 1], type: HazardType.fire), // not discovered
            Hazard(cell: [1, 1], type: HazardType.smoke, discovered: true),
            Hazard(cell: [2, 1], type: HazardType.fire, discovered: true),
          ],
          drones: [
            drone('cf1', DroneMode.scanning),
            drone('cf2', DroneMode.scanning, linkOk: false),
            drone('cf3', DroneMode.docked),
          ],
          persons: [
            person('p1', PersonStatus.trapped),
            person('p2', PersonStatus.unresponsive),
            person('p3', PersonStatus.escorted),
            person('p4', PersonStatus.trapped, discovered: false),
          ],
        ));
      await settle();
      expect(c.read(fireRoomProvider), 'Keuken');
      expect(c.read(liveDroneCountProvider), 1);
      expect(c.read(personCountsProvider), const PersonCounts(needRescue: 2, escorted: 1));
    });

    test('unread log count until the log has been on screen', () {
      final c = containerOn(FakeSource());
      final log = c.read(alertLogProvider.notifier);
      log.push(const Alert(level: AlertLevel.info, text: 'a'));
      log.push(const Alert(level: AlertLevel.info, text: 'b'));
      expect(c.read(unreadLogCountProvider), 2);
      c.read(logSeenProvider.notifier).markAllSeen();
      expect(c.read(unreadLogCountProvider), 0);
      log.push(const Alert(level: AlertLevel.info, text: 'c'));
      expect(c.read(unreadLogCountProvider), 1);
    });

    test('MapData.roomAt', () {
      expect(map.roomAt(2, 1)?.name, 'Keuken');
      expect(map.roomAt(0, 0), isNull);
    });
  });
}
