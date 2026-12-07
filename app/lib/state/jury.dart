import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../models/models.dart';
import 'providers.dart';

/// "Brand stichten" mode: the next taps on the map (2D or 3D) start a fire.
/// Stays on until switched off (so the jury can start several fires).
class IgniteMode extends Notifier<bool> {
  @override
  bool build() {
    // Switched off by itself outside the phases where it makes sense.
    ref.listen(stateProvider, (_, next) {
      final phase = next.value?.phase;
      if (state && phase != null && !phase.allowsIgnite) state = false;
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

/// Land all makes sense while something flies and it is not already landing.
bool canLandAll(StateData? s) => s != null && s.phase != Phase.landingAll && s.drones.any((d) => d.mode.isFlying);
