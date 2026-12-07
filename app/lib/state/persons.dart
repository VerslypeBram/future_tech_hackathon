import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../models/models.dart';
import 'providers.dart';

/// When the app first saw a person, and when they stopped being trapped.
/// The contract has no timestamp, so "time trapped" is counted by the app
/// from the moment the person was discovered.
class PersonTiming {
  final DateTime firstSeen;
  final DateTime? freedAt; // first state in which the person no longer needs rescue

  const PersonTiming(this.firstSeen, [this.freedAt]);

  Duration trappedFor(DateTime now) => (freedAt ?? now).difference(firstSeen);
}

class PersonTimingNotifier extends Notifier<Map<String, PersonTiming>> {
  @override
  Map<String, PersonTiming> build() {
    ref.listen(stateProvider, (_, next) {
      if (next case AsyncData(:final value)) update(value.persons);
    });
    return const {};
  }

  void update(List<Person> persons, {DateTime? now}) {
    final t = now ?? DateTime.now();
    final out = <String, PersonTiming>{};
    var changed = false;
    for (final p in persons.where((p) => p.discovered)) {
      final old = state[p.id];
      if (old == null) {
        out[p.id] = PersonTiming(t);
        changed = true;
      } else if (old.freedAt == null && !needsRescue(p.status)) {
        out[p.id] = PersonTiming(old.firstSeen, t);
        changed = true;
      } else {
        out[p.id] = old;
      }
    }
    // Scenario reset: persons are undiscovered again.
    if (out.length != state.length) changed = true;
    if (changed) state = out;
  }
}

final personTimingProvider =
    NotifierProvider<PersonTimingNotifier, Map<String, PersonTiming>>(PersonTimingNotifier.new);

/// One row of the priority list.
class PersonEntry {
  final Person person;
  final String room;
  final PersonTiming? timing;

  const PersonEntry(this.person, this.room, this.timing);
}

/// Room name for a world position ("het gebouw" when outside every room).
String roomNameAt(MapData? map, double x, double y) {
  if (map == null) return 'onbekend';
  final cx = (x / map.cellSize).floor(), cy = (y / map.cellSize).floor();
  for (final r in map.rooms) {
    if (r.cells.any((c) => c[0] == cx && c[1] == cy)) return r.name;
  }
  return 'het gebouw';
}

/// Still in the building and not on the way out: `TRAPPED`, or
/// `UNRESPONSIVE` (found, but does not follow an escort).
bool needsRescue(String status) => status == 'TRAPPED' || status == 'UNRESPONSIVE';

/// Discovered persons, most urgent first: trapped by backend priority
/// (1 = most urgent, 0 = not ranked, last), then escorted, then safe; ties
/// by the longest-known first.
List<PersonEntry> rankPersons(StateData? state, MapData? map, Map<String, PersonTiming> timing) {
  final list = [
    for (final p in state?.persons ?? const <Person>[])
      if (p.discovered) PersonEntry(p, roomNameAt(map, p.x, p.y), timing[p.id]),
  ];
  int group(String status) => switch (status) {
        'TRAPPED' || 'UNRESPONSIVE' => 0,
        'ESCORTED' => 1,
        _ => 2,
      };
  int rank(int priority) => priority <= 0 ? 1 << 20 : priority;
  list.sort((a, b) {
    final g = group(a.person.status).compareTo(group(b.person.status));
    if (g != 0) return g;
    final r = rank(a.person.priority).compareTo(rank(b.person.priority));
    if (r != 0) return r;
    final sa = a.timing?.firstSeen, sb = b.timing?.firstSeen;
    if (sa != null && sb != null) {
      final c = sa.compareTo(sb);
      if (c != 0) return c;
    }
    return a.person.id.compareTo(b.person.id);
  });
  return list;
}

final personListProvider = Provider<List<PersonEntry>>((ref) {
  return rankPersons(
    ref.watch(stateProvider).value,
    ref.watch(mapProvider).value,
    ref.watch(personTimingProvider),
  );
});
