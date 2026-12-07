import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

/// The person (or drone) the user tapped in a list: highlighted on the map
/// (2D and 3D). Tapping the same one again clears it.
class SelectedTarget extends Notifier<String?> {
  @override
  String? build() => null;

  void toggle(String id) => state = state == id ? null : id;

  void clear() => state = null;
}

final selectedTargetProvider = NotifierProvider<SelectedTarget, String?>(SelectedTarget.new);

/// Drone whose route just changed ("Route gewijzigd"): the route is drawn
/// thicker for [duration].
class RouteFlash extends Notifier<String?> {
  static const duration = Duration(seconds: 3);

  Timer? _timer;

  @override
  String? build() {
    ref.onDispose(() => _timer?.cancel());
    return null;
  }

  void flash(String droneId) {
    state = droneId;
    _timer?.cancel();
    _timer = Timer(duration, () {
      if (ref.mounted) state = null;
    });
  }
}

final routeFlashProvider = NotifierProvider<RouteFlash, String?>(RouteFlash.new);
