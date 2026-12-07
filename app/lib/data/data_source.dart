import 'dart:async';

import '../models/models.dart';

enum ConnectionStatus { connecting, connected, disconnected, mock }

/// Source of live data: the real backend hub or the local mock.
///
/// Streams replay the latest value to new listeners, so a widget that starts
/// listening after `Map` was sent (once, on connect) still gets it.
/// The scan point cloud is accumulated here; [scans] only carries batches.
abstract class DroneDataSource {
  final _map = _Replay<MapData>();
  final _state = _Replay<StateData>();
  final _status = _Replay<ConnectionStatus>();
  final _alerts = StreamController<Alert>.broadcast();
  final _scans = StreamController<ScanBatch>.broadcast();
  final List<double> _cloud = [];

  Stream<MapData> get maps => _map.stream;
  Stream<StateData> get states => _state.stream;
  Stream<ConnectionStatus> get status => _status.stream;
  Stream<Alert> get alerts => _alerts.stream;
  Stream<ScanBatch> get scans => _scans.stream;

  MapData? get lastMap => _map.last;
  StateData? get lastState => _state.last;

  /// Full point cloud so far (flat x,y,z list).
  List<double> get scanCloud => _cloud;

  void emitMap(MapData m) => _map.add(m);
  void emitState(StateData s) => _state.add(s);
  void emitStatus(ConnectionStatus s) => _status.add(s);
  void emitAlert(Alert a) {
    if (!_alerts.isClosed) _alerts.add(a);
  }

  void emitScan(ScanBatch b) {
    if (b.reset) _cloud.clear();
    _cloud.addAll(b.points);
    if (!_scans.isClosed && (b.reset || b.points.isNotEmpty)) _scans.add(b);
  }

  Future<void> connect();

  /// Sends [cmd]. Throws when there is no connection: a command is never
  /// queued or dropped silently.
  Future<void> send(Command cmd);

  /// Settings → "Nu opnieuw verbinden". Nothing to do for the mock.
  Future<void> retryNow() async {}

  Future<void> dispose() async {
    await _map.close();
    await _state.close();
    await _status.close();
    await _alerts.close();
    await _scans.close();
  }
}

/// Broadcast stream that replays the last value to each new listener.
class _Replay<T> {
  final _ctrl = StreamController<T>.broadcast();
  T? _last;

  T? get last => _last;

  void add(T v) {
    _last = v;
    if (!_ctrl.isClosed) _ctrl.add(v);
  }

  Stream<T> get stream async* {
    final last = _last;
    if (last != null) yield last;
    yield* _ctrl.stream;
  }

  Future<void> close() => _ctrl.close();
}
