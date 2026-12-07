import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../models/models.dart';
import 'alert_log.dart';
import 'providers.dart';
import 'selection.dart';

/// Phases in which the operator can start a fire by tapping the map.
const ignitePhases = {'READY_FOR_EMERGENCY', 'ALARM'};

/// "Brand stichten" mode: the next taps on the map (2D or 3D) start a fire.
/// Stays on until switched off (so the jury can start several fires).
class IgniteMode extends Notifier<bool> {
  @override
  bool build() {
    // Switched off by itself outside the phases where it makes sense.
    ref.listen(stateProvider, (_, next) {
      final phase = next.value?.phase;
      if (state && phase != null && !ignitePhases.contains(phase)) state = false;
    });
    return false;
  }

  void toggle() => state = !state;

  void set(bool on) => state = on;
}

final igniteModeProvider = NotifierProvider<IgniteMode, bool>(IgniteMode.new);

/// The last tap-to-ignite, for the ripple animation. [id] changes on every
/// tap, also when the same cell is tapped twice.
class IgnitePing {
  final int id;
  final List<int> cell;

  const IgnitePing(this.id, this.cell);
}

class IgnitePingNotifier extends Notifier<IgnitePing?> {
  var _next = 1;

  @override
  IgnitePing? build() => null;

  void ping(List<int> cell) => state = IgnitePing(_next++, cell);
}

final ignitePingProvider = NotifierProvider<IgnitePingNotifier, IgnitePing?>(IgnitePingNotifier.new);

/// Same rule as the backend (`Scenario.Ignite`): floor, door or exit.
bool canIgniteCell(MapData map, int cx, int cy) {
  if (cx < 0 || cy < 0 || cx >= map.width || cy >= map.height) return false;
  final v = map.cellAt(cx, cy);
  return v == CellType.floor || v == CellType.door || v == CellType.exit;
}

/// Sends [cmd]; true when it went out. A failed send (no connection) goes to
/// the alert log and is never retried or queued: the operator must see that
/// it did not happen. Feedback on success or refusal comes back from the
/// backend as an `Alert`.
Future<bool> sendCommand(WidgetRef ref, Command cmd) async {
  try {
    await ref.read(dataSourceProvider).send(cmd);
    return true;
  } catch (_) {
    ref.read(alertLogProvider.notifier).push(const Alert(level: 'warning', text: 'Niet verzonden: geen verbinding'));
    return false;
  }
}

/// A tap on the map (2D or 3D). In ignite mode it starts a fire on open
/// cells and shows the ripple; elsewhere it does nothing.
Future<void> tapMapCell(WidgetRef ref, List<int> cell) async {
  if (!ref.read(igniteModeProvider)) return;
  final map = ref.read(mapProvider).value;
  final phase = ref.read(stateProvider).value?.phase;
  if (map == null || !ignitePhases.contains(phase) || !canIgniteCell(map, cell[0], cell[1])) return;
  if (await sendCommand(ref, Command('ignite', cell: cell))) {
    ref.read(ignitePingProvider.notifier).ping(cell);
  }
}

/// Back to the start: the backend resets, and the local log and selection go
/// with it.
Future<void> resetScenario(WidgetRef ref) async {
  // Nothing is cleared locally when the reset did not reach the backend.
  if (!await sendCommand(ref, const Command('reset'))) return;
  ref.read(igniteModeProvider.notifier).set(false);
  ref.read(selectedTargetProvider.notifier).clear();
  ref.read(alertLogProvider.notifier).clear();
}

/// True when [d] is in the air (or about to be): the drones Land all and
/// Cut link make sense for.
bool isFlying(Drone d) => !const {'DOCKED', 'LANDED', 'LOST', 'CRASHED'}.contains(d.mode);

/// Land all makes sense while something flies and it is not already landing.
bool canLandAll(StateData? s) => s != null && s.phase != 'LANDING_ALL' && s.drones.any(isFlying);
