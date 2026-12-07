import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../models/models.dart';
import 'providers.dart';

/// The emergency view is shown (every phase after READY_FOR_EMERGENCY).
/// False until the first `State` arrives.
final emergencyProvider = Provider<bool>((ref) => ref.watch(stateProvider).value?.phase.isEmergency ?? false);

/// Room of the first discovered fire, for the alarm bar; null while none is
/// known (or it is outside every room).
final fireRoomProvider = Provider<String?>((ref) {
  final s = ref.watch(stateProvider).value, m = ref.watch(mapProvider).value;
  if (s == null || m == null) return null;
  for (final h in s.hazards) {
    if (h.type != HazardType.fire || !h.discovered) continue;
    if (m.roomAt(h.cell[0], h.cell[1]) case final room?) return room.name;
  }
  return null;
});

/// Drones in the air with a working link.
final liveDroneCountProvider = Provider<int>((ref) {
  final drones = ref.watch(stateProvider).value?.drones ?? const <Drone>[];
  return drones.where((d) => !d.mode.isGrounded && d.linkOk).length;
});

/// When the current emergency started (as seen by this app), for the mm:ss
/// in the alarm bar; null outside an emergency. Kept here, not in the bar,
/// so a rebuilt bar keeps counting.
class AlarmStarted extends Notifier<DateTime?> {
  @override
  DateTime? build() {
    ref.listen(emergencyProvider, (was, now) {
      if (now && was != true) state = DateTime.now();
      if (!now) state = null;
    });
    return ref.read(emergencyProvider) ? DateTime.now() : null;
  }
}

final alarmStartedProvider = NotifierProvider<AlarmStarted, DateTime?>(AlarmStarted.new);
