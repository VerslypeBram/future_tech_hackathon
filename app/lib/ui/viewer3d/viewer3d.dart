import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../data/data_source.dart';
import '../../state/jury.dart';
import '../../state/providers.dart';
import '../../state/selection.dart';
import 'viewer_host.dart';

/// What the 3D page shows:
/// - [model]: building reconstructed from the scan points (walls + floor)
/// - [scan]: the raw scan point cloud
/// - [map]: the backend's grid map (`map` + `knownCells`)
enum ViewMode { model, scan, map }

/// 3D view: the bundled three.js page, fed with the same data as the rest of
/// the app (mock or backend). The page builds everything on the fly from it.
class Viewer3D extends ConsumerStatefulWidget {
  /// Called when the user taps a floor cell in 3D (for tap-to-ignite, #20).
  final void Function(List<int> cell)? onCellTap;

  final ViewMode mode;

  const Viewer3D({super.key, this.mode = ViewMode.model, this.onCellTap});

  @override
  ConsumerState<Viewer3D> createState() => _Viewer3DState();
}

class _Viewer3DState extends ConsumerState<Viewer3D> {
  late final ViewerHost _host = ViewerHost(_onPageMessage);
  bool _ready = false;
  DroneDataSource? _source;
  final List<StreamSubscription<Object>> _subs = [];

  @override
  void didUpdateWidget(Viewer3D old) {
    super.didUpdateWidget(old);
    if (old.mode != widget.mode) _send({'type': 'view', 'mode': widget.mode.name});
  }

  @override
  void dispose() {
    _unsubscribe();
    _host.dispose();
    super.dispose();
  }

  void _onPageMessage(String json) {
    final msg = jsonDecode(json);
    if (msg is! Map) return;
    switch (msg['type']) {
      case 'ready':
        _ready = true;
        _fullSync();
      case 'cell':
        final c = msg['cell'];
        if (c is List && c.length == 2) {
          widget.onCellTap?.call([(c[0] as num).toInt(), (c[1] as num).toInt()]);
        }
    }
  }

  void _bind(DroneDataSource src) {
    if (identical(src, _source)) return;
    _unsubscribe();
    _source = src;
    _subs
      ..add(src.maps.listen((m) => _send({'type': 'map', 'map': m.toJson()})))
      ..add(src.states.listen((s) => _send({'type': 'state', 'state': s.toJson()})))
      ..add(src.scans.listen((b) => _sendPoints(b.reset, b.points)));
    _fullSync();
  }

  void _unsubscribe() {
    for (final s in _subs) {
      s.cancel();
    }
    _subs.clear();
  }

  /// Page (re)loaded or source changed: send everything we have.
  void _fullSync() {
    final src = _source;
    if (!_ready || src == null) return;
    _send({'type': 'view', 'mode': widget.mode.name});
    if (src.lastMap case final m?) _send({'type': 'map', 'map': m.toJson()});
    _sendPoints(true, src.scanCloud);
    if (src.lastState case final s?) _send({'type': 'state', 'state': s.toJson()});
    _send({'type': 'select', 'id': ref.read(selectedTargetProvider)});
    _send({'type': 'flash', 'droneId': ref.read(routeFlashProvider)});
  }

  void _send(Map<String, dynamic> msg) {
    if (_ready) _host.send(jsonEncode(msg));
  }

  // Points are rounded to cm to keep the messages small.
  void _sendPoints(bool reset, List<double> pts) {
    if (!_ready) return;
    final sb = StringBuffer('{"type":"points","reset":$reset,"points":[');
    for (var i = 0; i < pts.length; i++) {
      if (i > 0) sb.write(',');
      sb.write(pts[i].toStringAsFixed(2));
    }
    sb.write(']}');
    _host.send(sb.toString());
  }

  @override
  Widget build(BuildContext context) {
    _bind(ref.watch(dataSourceProvider));
    ref.listen(selectedTargetProvider, (_, id) => _send({'type': 'select', 'id': id}));
    ref.listen(routeFlashProvider, (_, id) => _send({'type': 'flash', 'droneId': id}));
    ref.listen(ignitePingProvider, (_, ping) {
      if (ping != null) _send({'type': 'ignite', 'cell': ping.cell});
    });
    return ClipRRect(
      borderRadius: BorderRadius.circular(8),
      child: _host.build(context),
    );
  }
}
