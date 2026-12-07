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

  bool get critical => alert.level == 'critical';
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

/// Critical alerts not yet acknowledged, newest first, at most [max] (§7.2).
List<LogEntry> openCriticals(List<LogEntry> log, {int max = 3}) => log.where((e) => e.open).take(max).toList();
