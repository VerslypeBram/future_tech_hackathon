import 'dart:async';

import 'package:signalr_netcore/signalr_client.dart';

import '../models/models.dart';
import 'data_source.dart';

/// Live connection to the backend SignalR hub at `http://<host>/hub`.
///
/// Server → client: `Map(map)`, `State(state)`, `Alert(alert)`, and the
/// proposed `ScanPoints(batch)`.
/// Client → server: `Command(cmd)`.
class SignalRDataSource extends DroneDataSource {
  final String host; // e.g. "192.168.1.20:5000"
  late final HubConnection _hub;
  bool _disposed = false;
  Timer? _retry;

  SignalRDataSource(this.host) {
    _hub = HubConnectionBuilder()
        .withUrl(hubUrl(host))
        .withAutomaticReconnect(retryDelays: [0, 1000, 2000, 5000, 5000])
        .build();

    _hub.on('Map', (args) => _first(args, (j) => emitMap(MapData.fromJson(j))));
    _hub.on('State', (args) => _first(args, (j) => emitState(StateData.fromJson(j))));
    _hub.on('Alert', (args) => _first(args, (j) => emitAlert(Alert.fromJson(j))));
    // Proposed contract addition: scan point cloud batches.
    _hub.on('ScanPoints', (args) => _first(args, (j) => emitScan(ScanBatch.fromJson(j))));

    _hub.onreconnecting(({error}) => emitStatus(ConnectionStatus.connecting));
    // The hub sends `Map` again on every (re)connect, so the replay stream
    // refreshes the floorplan by itself; `State` follows at 10 Hz.
    _hub.onreconnected(({connectionId}) {
      emitStatus(ConnectionStatus.connected);
      emitAlert(const Alert(level: AlertLevel.info, text: 'Verbinding hersteld'));
    });
    _hub.onclose(({error}) {
      emitStatus(ConnectionStatus.disconnected);
      _scheduleRetry();
    });
  }

  /// Accepts "host:port", "http://host:port" or a full hub URL.
  static String hubUrl(String host) {
    var h = host.trim();
    if (!h.startsWith('http://') && !h.startsWith('https://')) h = 'http://$h';
    if (h.endsWith('/')) h = h.substring(0, h.length - 1);
    if (!h.endsWith('/hub')) h = '$h/hub';
    return h;
  }

  void _first(List<Object?>? args, void Function(Map<String, dynamic>) f) {
    final a = args?.isNotEmpty == true ? args!.first : null;
    if (a is Map) f(Map<String, dynamic>.from(a));
  }

  @override
  Future<void> connect() async {
    if (_disposed) return;
    emitStatus(ConnectionStatus.connecting);
    try {
      await _hub.start();
      if (!_disposed) emitStatus(ConnectionStatus.connected);
    } catch (_) {
      emitStatus(ConnectionStatus.disconnected);
      _scheduleRetry();
    }
  }

  // Automatic reconnect only covers drops after a first successful start;
  // this keeps retrying while the backend is not up yet.
  void _scheduleRetry() {
    if (_disposed) return;
    _retry?.cancel();
    _retry = Timer(const Duration(seconds: 3), () {
      if (_hub.state == HubConnectionState.Disconnected) connect();
    });
  }

  @override
  Future<void> send(Command cmd) async {
    if (_hub.state != HubConnectionState.Connected) {
      throw StateError('Niet verbonden met de backend');
    }
    await _hub.invoke('Command', args: [cmd.toJson()]);
  }

  @override
  Future<void> retryNow() async {
    if (_disposed) return;
    _retry?.cancel();
    if (_hub.state == HubConnectionState.Connected) return;
    if (_hub.state != HubConnectionState.Disconnected) {
      // Stuck in automatic reconnect: drop it and start over.
      try {
        await _hub.stop();
      } catch (_) {}
    }
    await connect();
  }

  @override
  Future<void> dispose() async {
    _disposed = true;
    _retry?.cancel();
    try {
      await _hub.stop();
    } catch (_) {}
    await super.dispose();
  }
}
