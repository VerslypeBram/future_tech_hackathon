import 'dart:async';

import '../models/models.dart';
import 'data_source.dart';
import 'mock_world.dart';

/// Runs [MockWorld] at 10 Hz, like the backend broadcasts `State`.
class MockDataSource extends DroneDataSource {
  static const tick = Duration(milliseconds: 100);

  final MockWorld world = MockWorld();
  Timer? _timer;

  /// Mock-only: stop publishing, like a dead connection (shows the
  /// out-of-date banner). The world keeps no time while paused.
  bool paused = false;

  @override
  Future<void> connect() async {
    emitStatus(ConnectionStatus.mock);
    emitMap(world.map);
    _publish();
    _timer = Timer.periodic(tick, (_) {
      if (paused) return;
      world.step(tick.inMilliseconds / 1000);
      _publish();
    });
  }

  void _publish() {
    emitState(world.state);
    emitScan(world.takeScan());
    world.takeAlerts().forEach(emitAlert);
  }

  @override
  Future<void> send(Command cmd) async {
    if (paused) throw StateError('Mock-stream gepauzeerd');
    world.command(cmd);
    _publish();
  }

  /// Mock-only: skip the mapping flight, straight to READY_FOR_EMERGENCY.
  void skipToReady() {
    world.skipToReady();
    _publish();
  }

  @override
  Future<void> dispose() async {
    _timer?.cancel();
    await super.dispose();
  }
}
