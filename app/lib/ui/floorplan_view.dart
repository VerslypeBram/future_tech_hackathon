import 'dart:ui' show lerpDouble;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../models/models.dart';
import '../state/connection.dart';
import '../state/jury.dart';
import '../state/providers.dart';
import '../state/selection.dart';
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
    with TickerProviderStateMixin {
  static const _stateInterval = Duration(milliseconds: 100);

  late final AnimationController _anim =
      AnimationController(vsync: this, duration: _stateInterval);

  /// 1 s loop for dashes and the selection pulse; only runs while needed.
  late final AnimationController _loop =
      AnimationController(vsync: this, duration: const Duration(seconds: 1));

  /// Tap-to-ignite ripple.
  late final AnimationController _ripple =
      AnimationController(vsync: this, duration: const Duration(milliseconds: 700));
  List<int>? _rippleCell;

  Map<String, DronePose> _from = {};
  Map<String, DronePose> _to = {};

  @override
  void dispose() {
    _anim.dispose();
    _loop.dispose();
    _ripple.dispose();
    super.dispose();
  }

  StateData? _last;

  void _syncLoop() {
    final s = _last;
    if (s == null) return;
    final selected = ref.read(selectedTargetProvider) != null;
    final needed = !MediaQuery.disableAnimationsOf(context) &&
        (selected || s.routes.any((r) => r.kind == 'escort' && r.points.length > 1));
    if (needed && !_loop.isAnimating) {
      _loop.repeat();
    } else if (!needed && _loop.isAnimating) {
      _loop.stop();
    }
  }

  void _onState(StateData s) {
    _last = s;
    _syncLoop();
    _from = {for (final p in _current()) p.id: p};
    _to = {
      for (final d in s.drones)
        d.id: DronePose(d.id, d.x, d.y, d.yaw, parseHexColor(d.led), d.linkOk, d.mode),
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
            to.mode,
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
    ref.listen(selectedTargetProvider, (_, _) => _syncLoop());
    ref.listen(ignitePingProvider, (_, ping) {
      if (ping == null) return;
      _rippleCell = ping.cell;
      _ripple.duration = Duration(milliseconds: MediaQuery.disableAnimationsOf(context) ? 1000 : 700);
      _ripple.forward(from: 0);
    });
    ref.listen(stateProvider, (_, next) {
      if (next case AsyncData(:final value)) _onState(value);
    });

    final map = ref.watch(mapProvider);
    final state = ref.watch(stateProvider).value;
    final selected = ref.watch(selectedTargetProvider);
    final flash = ref.watch(routeFlashProvider);
    final reduceMotion = MediaQuery.disableAnimationsOf(context);
    final outdated = ref.watch(dataOutdatedProvider);

    return switch (map) {
      AsyncData(:final value) => LayoutBuilder(
          builder: (context, c) => GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTapUp: (d) {
              final cell = FloorplanLayout.of(value, c.biggest)?.cellAt(d.localPosition);
              if (cell != null) tapMapCell(ref, cell);
            },
            child: AnimatedBuilder(
              animation: Listenable.merge([_anim, _loop, _ripple]),
              builder: (context, _) => CustomPaint(
                size: Size.infinite,
                painter: FloorplanPainter(
                  map: value,
                  state: state,
                  drones: _current(),
                  emergency: state != null && !_standby.contains(state.phase),
                  selectedId: selected,
                  flashDroneId: flash,
                  phase: reduceMotion ? null : _loop.value,
                  ripple: _ripple.isAnimating && _rippleCell != null ? IgniteRipple(_rippleCell!, _ripple.value) : null,
                  reduceMotion: reduceMotion,
                  droneOpacity: outdated ? 0.35 : 1,
                ),
              ),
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
