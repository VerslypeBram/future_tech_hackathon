import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../models/models.dart';
import 'providers.dart';

class LogEntry {
  final int id; // increasing; newer = higher
  final Alert alert;
  final DateTime at;

  /// Critical alerts stay in the top banner until acknowledged.
  final bool acknowledged;

  const LogEntry(this.id, this.alert, this.at, {this.acknowledged = false});

  bool get critical => alert.critical;
  bool get open => critical && !acknowledged;
}

/// Every alert of this session, newest first (design system §6.9 event
/// list). Feeds the Log tab and the critical banner.
class AlertLogNotifier extends Notifier<List<LogEntry>> {
  static const max = 100;

  var _next = 1;

  @override
  List<LogEntry> build() {
    ref.listen(alertStreamProvider, (_, next) {
      if (next case AsyncData(:final value)) push(value);
    });
    return const [];
  }

  void push(Alert a, {DateTime? at}) {
    state = [LogEntry(_next++, a.normalized, at ?? DateTime.now()), ...state.take(max - 1)];
  }

  /// Fresh start (scenario reset).
  void clear() => state = const [];

  void acknowledge(int id) {
    state = [
      for (final e in state) e.id == id ? LogEntry(e.id, e.alert, e.at, acknowledged: true) : e,
    ];
  }
}

final alertLogProvider = NotifierProvider<AlertLogNotifier, List<LogEntry>>(AlertLogNotifier.new);

/// Id of the newest log entry the operator has had on screen (0 = none).
class LogSeen extends Notifier<int> {
  @override
  int build() => 0;

  /// Everything in the log so far has been seen.
  void markAllSeen() {
    final log = ref.read(alertLogProvider);
    if (log.isNotEmpty && log.first.id != state) state = log.first.id;
  }
}

final logSeenProvider = NotifierProvider<LogSeen, int>(LogSeen.new);

/// Log entries newer than the last ones on screen: the badge on the Log tab.
final unreadLogCountProvider = Provider<int>((ref) {
  final seen = ref.watch(logSeenProvider);
  return ref.watch(alertLogProvider).where((e) => e.id > seen).length;
});

/// Critical alerts not yet acknowledged, newest first, at most [max] (§7.2).
List<LogEntry> openCriticals(List<LogEntry> log, {int max = 3}) => log.where((e) => e.open).take(max).toList();
