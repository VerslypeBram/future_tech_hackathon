import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../data/data_source.dart';
import '../data/mock_source.dart';
import 'providers.dart';

/// How fresh the data on screen is.
class DataFreshness {
  /// Seconds since the last `State` (0 until the first one arrives).
  final int ageSeconds;

  /// A `State` arrived before, but none for more than [FreshnessNotifier.staleAfter].
  final bool stale;

  const DataFreshness({this.ageSeconds = 0, this.stale = false});

  @override
  bool operator ==(Object other) =>
      other is DataFreshness && other.ageSeconds == ageSeconds && other.stale == stale;

  @override
  int get hashCode => Object.hash(ageSeconds, stale);
}

/// Watches the `State` stream: no `State` for more than [staleAfter] means
/// the drone dots are out of date. Counts timer ticks instead of reading the
/// wall clock, so it also works under fake time in tests.
class FreshnessNotifier extends Notifier<DataFreshness> {
  static const staleAfter = Duration(seconds: 1);
  static const tick = Duration(milliseconds: 250);

  var _idleTicks = 0;
  var _seen = false;
  Timer? _timer;

  @override
  DataFreshness build() {
    ref.listen(stateProvider, (_, next) {
      if (next.hasValue) {
        _seen = true;
        _idleTicks = 0;
        _publish();
      }
    });
    // A new data source (settings changed) starts over.
    ref.listen(dataSourceProvider, (_, _) {
      _seen = false;
      _idleTicks = 0;
      _publish();
    });
    _timer = Timer.periodic(tick, (_) {
      if (!_seen) return;
      _idleTicks++;
      _publish();
    });
    ref.onDispose(() => _timer?.cancel());
    return const DataFreshness();
  }

  void _publish() {
    final idle = tick * _idleTicks;
    final next = DataFreshness(
      ageSeconds: idle.inSeconds,
      stale: _seen && idle > staleAfter,
    );
    if (next != state) state = next;
  }
}

final freshnessProvider = NotifierProvider<FreshnessNotifier, DataFreshness>(FreshnessNotifier.new);

/// The drone positions on screen are out of date: no `State` for more than a
/// second, or the connection is down after data had arrived. The map stays
/// visible; the drone dots fade.
final dataOutdatedProvider = Provider<bool>((ref) {
  if (ref.watch(freshnessProvider).stale) return true;
  final hadState = ref.watch(stateProvider).value != null;
  final status = ref.watch(connectionStatusProvider).value;
  return hadState && status != null && !isOnline(status);
});

/// True when the tablet can reach the backend (or runs the mock): commands
/// are only offered then.
bool isOnline(ConnectionStatus? s) => s == ConnectionStatus.connected || s == ConnectionStatus.mock;

/// Commands can be sent. While false, buttons are disabled.
final commandsEnabledProvider = Provider<bool>((ref) {
  final status = ref.watch(connectionStatusProvider).value;
  if (ref.watch(mockPausedProvider)) return false;
  return isOnline(status);
});

/// Mock only: pauses the simulated stream so the out-of-date banner can be
/// shown on demand.
class MockPaused extends Notifier<bool> {
  @override
  bool build() {
    // A new data source starts running again.
    ref.watch(dataSourceProvider);
    return false;
  }

  void set(bool paused) {
    final src = ref.read(dataSourceProvider);
    if (src is! MockDataSource) return;
    src.paused = paused;
    state = paused;
  }
}

final mockPausedProvider = NotifierProvider<MockPaused, bool>(MockPaused.new);
