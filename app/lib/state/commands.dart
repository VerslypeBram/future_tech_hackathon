import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../data/mock_source.dart';
import '../models/models.dart';
import 'alert_log.dart';
import 'jury.dart';
import 'providers.dart';
import 'selection.dart';

/// Everything the operator sends to the backend (or the mock), with the
/// local side effects. Widgets reach it through [commandsProvider]; it holds
/// its own [Ref], so it works (and is tested) without a widget.
class Commands {
  final Ref _ref;

  Commands(this._ref);

  /// Sends [cmd]; true when it went out. A failed send (no connection) goes
  /// to the alert log and is never retried or queued: the operator must see
  /// that it did not happen. Feedback on success or refusal comes back from
  /// the backend as an `Alert`.
  Future<bool> send(Command cmd) async {
    try {
      await _ref.read(dataSourceProvider).send(cmd);
      return true;
    } catch (_) {
      _ref
          .read(alertLogProvider.notifier)
          .push(const Alert(level: AlertLevel.warning, text: 'Niet verzonden: geen verbinding'));
      return false;
    }
  }

  /// A tap on the map (2D or 3D). In ignite mode it starts a fire on open
  /// cells and shows the ripple; elsewhere it does nothing.
  Future<void> tapCell(List<int> cell) async {
    if (!_ref.read(igniteModeProvider)) return;
    final map = _ref.read(mapProvider).value;
    final phase = _ref.read(stateProvider).value?.phase;
    if (map == null || phase == null || !phase.allowsIgnite || !canIgniteCell(map, cell[0], cell[1])) return;
    if (await send(Command.ignite(cell))) {
      _ref.read(ignitePingProvider.notifier).ping(cell);
    }
  }

  /// Back to the start: the backend resets, and the local log and selection
  /// go with it. Nothing is cleared locally when the reset did not reach the
  /// backend.
  Future<void> reset() async {
    if (!await send(const Command.reset())) return;
    _ref.read(igniteModeProvider.notifier).set(false);
    _ref.read(selectedTargetProvider.notifier).clear();
    _ref.read(alertLogProvider.notifier).clear();
  }

  /// Mock only: skip the mapping flight, straight to READY_FOR_EMERGENCY.
  void skipMockMapping() {
    final src = _ref.read(dataSourceProvider);
    if (src is MockDataSource) src.skipToReady();
  }
}

final commandsProvider = Provider<Commands>(Commands.new);
