import 'dart:ui' show lerpDouble;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../models/models.dart';
import '../state/providers.dart';
import 'floorplan_painter.dart';

const _standby = {'PRE_MAPPING', 'MAPPING', 'MAPPING_COMPLETE', 'READY_FOR_EMERGENCY'};

/// Floorplan with smooth drone movement: every `State` (10 Hz) starts a
/// 100 ms animation from the currently drawn pose to the new one.
class FloorplanView extends ConsumerStatefulWidget {
  const FloorplanView({super.key});

  @override
  ConsumerState<FloorplanView> createState() => _FloorplanViewState();
}

class _FloorplanViewState extends ConsumerState<FloorplanView>
    with SingleTickerProviderStateMixin {
  static const _stateInterval = Duration(milliseconds: 100);

  late final AnimationController _anim =
      AnimationController(vsync: this, duration: _stateInterval);

  Map<String, DronePose> _from = {};
  Map<String, DronePose> _to = {};

  @override
  void dispose() {
    _anim.dispose();
    super.dispose();
  }

  void _onState(StateData s) {
    _from = {for (final p in _current()) p.id: p};
    _to = {
      for (final d in s.drones)
        d.id: DronePose(d.id, d.x, d.y, d.yaw, parseHexColor(d.led), d.linkOk),
    };
    _anim.forward(from: 0);
  }

  List<DronePose> _current() {
    final t = Curves.linear.transform(_anim.value);
    return [
      for (final to in _to.values)
        if (_from[to.id] case final from?)
          DronePose(
            to.id,
            lerpDouble(from.x, to.x, t)!,
            lerpDouble(from.y, to.y, t)!,
            _lerpAngle(from.yaw, to.yaw, t),
            to.led,
            to.linkOk,
          )
        else
          to,
    ];
  }

  static double _lerpAngle(double a, double b, double t) {
    var d = (b - a) % 360;
    if (d > 180) d -= 360;
    return a + d * t;
  }

  @override
  Widget build(BuildContext context) {
    ref.listen(stateProvider, (_, next) {
      if (next case AsyncData(:final value)) _onState(value);
    });

    final map = ref.watch(mapProvider);
    final state = ref.watch(stateProvider).value;

    return switch (map) {
      AsyncData(:final value) => AnimatedBuilder(
          animation: _anim,
          builder: (context, _) => CustomPaint(
            size: Size.infinite,
            painter: FloorplanPainter(
              map: value,
              state: state,
              drones: _current(),
              emergency: state != null && !_standby.contains(state.phase),
            ),
          ),
        ),
      AsyncError(:final error) => Center(child: Text('Fout: $error')),
      _ => const Center(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              CircularProgressIndicator(),
              SizedBox(height: 12),
              Text('Wachten op kaart…'),
            ],
          ),
        ),
    };
  }
}
