import 'dart:async';

import 'package:audioplayers/audioplayers.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../models/models.dart';
import 'alert_log.dart';
import 'providers.dart';
import 'selection.dart';

/// Sound for critical alerts. Replaceable in tests.
abstract class AlertSound {
  Future<void> playCritical();
  void dispose();
}

/// `audioplayers`; a missing audio backend (tests, some desktops) is not an
/// error for the app.
class AudioplayersSound implements AlertSound {
  AudioPlayer? _player;

  @override
  Future<void> playCritical() async {
    try {
      final p = _player ??= AudioPlayer();
      await p.stop();
      await p.play(AssetSource('sounds/alert.wav'));
    } catch (_) {}
  }

  @override
  void dispose() {
    try {
      _player?.dispose();
    } catch (_) {}
  }
}

final alertSoundProvider = Provider<AlertSound>((ref) {
  final s = AudioplayersSound();
  ref.onDispose(s.dispose);
  return s;
});

/// Sound on/off (settings), persisted.
class SoundEnabled extends Notifier<bool> {
  static const _key = 'sound';

  @override
  bool build() => ref.watch(sharedPreferencesProvider).getBool(_key) ?? true;

  Future<void> set(bool on) async {
    state = on;
    await ref.read(sharedPreferencesProvider).setBool(_key, on);
  }
}

final soundEnabledProvider = NotifierProvider<SoundEnabled, bool>(SoundEnabled.new);

/// Increments for every new critical alert: the red screen flash listens.
class CriticalFlashCount extends Notifier<int> {
  @override
  int build() => 0;

  void bump() => state++;
}

final criticalFlashProvider = NotifierProvider<CriticalFlashCount, int>(CriticalFlashCount.new);

class Toast {
  final int id;
  final Alert alert;

  const Toast(this.id, this.alert);
}

/// info / warning alerts shown for a few seconds (critical ones stay in the
/// banner until acknowledged). At most [max] at once.
class ToastsNotifier extends Notifier<List<Toast>> {
  static const max = 3;
  static const infoDuration = Duration(seconds: 4);
  static const warningDuration = Duration(seconds: 6);

  final _timers = <int, Timer>{};
  var _next = 1;

  @override
  List<Toast> build() {
    ref.onDispose(() {
      for (final t in _timers.values) {
        t.cancel();
      }
    });
    return const [];
  }

  void show(Alert a) {
    final t = Toast(_next++, a);
    final all = [...state, t];
    final dropped = all.length > max ? all.take(all.length - max).toList() : const <Toast>[];
    for (final d in dropped) {
      _timers.remove(d.id)?.cancel();
    }
    state = all.skip(dropped.length).toList();
    _timers[t.id] = Timer(a.level == 'warning' ? warningDuration : infoDuration, () => dismiss(t.id));
  }

  void dismiss(int id) {
    _timers.remove(id)?.cancel();
    if (ref.mounted) state = [for (final t in state) if (t.id != id) t];
  }
}

final toastsProvider = NotifierProvider<ToastsNotifier, List<Toast>>(ToastsNotifier.new);

/// What happens for each new alert of the log:
/// - `critical`: sound (at most one per [soundGap]) + red flash
/// - `info` / `warning`: toast
/// - "Route gewijzigd": the route of that drone is highlighted
///
/// Watched by the home screen so it lives as long as the app.
final alertEffectsProvider = Provider<void>((ref) {
  const soundGap = Duration(milliseconds: 1500);
  var lastId = 0;
  DateTime? lastSound;

  // Entries already in the log when this starts are not "new".
  final initial = ref.read(alertLogProvider);
  if (initial.isNotEmpty) lastId = initial.first.id;

  ref.listen(alertLogProvider, (_, log) {
    final fresh = log.where((e) => e.id > lastId).toList().reversed; // oldest first
    for (final e in fresh) {
      lastId = e.id;
      final a = e.alert;
      if (a.level == 'critical') {
        ref.read(criticalFlashProvider.notifier).bump();
        final now = DateTime.now();
        if (ref.read(soundEnabledProvider) && (lastSound == null || now.difference(lastSound!) >= soundGap)) {
          lastSound = now;
          unawaited(ref.read(alertSoundProvider).playCritical());
        }
      } else {
        ref.read(toastsProvider.notifier).show(a);
      }
      if (a.text == 'Route gewijzigd' && a.targetId != null) {
        ref.read(routeFlashProvider.notifier).flash(a.targetId!);
      }
    }
  });
});
