import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../models/models.dart';
import '../../state/alert_log.dart';
import '../../state/persons.dart';
import '../../state/selection.dart';
import '../theme/theme.dart';

/// (color, icon, level label) per alert level.
(Color, IconData, String) alertLevelStyle(AlertLevel level) => switch (level) {
      AlertLevel.critical => (AppColors.critical, Icons.warning_amber_rounded, 'KRITIEK'),
      AlertLevel.warning => (AppColors.warning, Icons.change_history, 'WAARSCHUWING'),
      AlertLevel.info => (AppColors.info, Icons.info_outline, 'INFO'),
    };

/// "nu", "12 s geleden", "3 min geleden", or hh:mm for older ones (§10).
String relativeTime(DateTime at, DateTime now) {
  final d = now.difference(at);
  if (d.inSeconds < 5) return 'nu';
  if (d.inSeconds < 60) return '${d.inSeconds} s geleden';
  if (d.inMinutes < 60) return '${d.inMinutes} min geleden';
  String two(int v) => v.toString().padLeft(2, '0');
  return '${two(at.hour)}:${two(at.minute)}';
}

/// Full-width banner for critical alerts that are not acknowledged yet
/// (§6.9 / §7.2): under the header or alarm bar, max 3 stacked, they never
/// close by themselves.
class CriticalBanner extends ConsumerWidget {
  final double padding;

  const CriticalBanner({super.key, this.padding = AppSpace.xl});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final open = openCriticals(ref.watch(alertLogProvider));
    return AnimatedSize(
      duration: AppMotion.card,
      curve: Curves.easeOutCubic,
      alignment: Alignment.topCenter,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (final e in open)
            Semantics(
              key: ValueKey(e.id),
              liveRegion: true,
              child: Container(
                decoration: const BoxDecoration(
                  color: AppColors.criticalSoft,
                  border: Border(
                    left: BorderSide(color: AppColors.critical, width: 4),
                    bottom: BorderSide(color: AppColors.surface),
                  ),
                ),
                padding: EdgeInsets.fromLTRB(padding - 4, AppSpace.xs, padding, AppSpace.xs),
                child: Row(
                  children: [
                    const Icon(Icons.warning_amber_rounded, color: AppColors.critical),
                    const SizedBox(width: AppSpace.md),
                    Expanded(
                      child: Text(e.alert.text, style: AppText.bodyStrong, maxLines: 2, overflow: TextOverflow.ellipsis),
                    ),
                    const SizedBox(width: AppSpace.sm),
                    TextButton(
                      onPressed: () => ref.read(alertLogProvider.notifier).acknowledge(e.id),
                      style: TextButton.styleFrom(foregroundColor: AppColors.critical, textStyle: AppText.label),
                      child: const Text('BEVESTIGEN'),
                    ),
                  ],
                ),
              ),
            ),
        ],
      ),
    );
  }
}

/// §6.9 Event list: rows with a 4 px left border in the level color, icon,
/// text and relative time. Newest on top.
class EventLog extends ConsumerStatefulWidget {
  final EdgeInsets padding;

  const EventLog({super.key, this.padding = EdgeInsets.zero});

  @override
  ConsumerState<EventLog> createState() => _EventLogState();
}

class _EventLogState extends ConsumerState<EventLog> {
  late final Timer _tick;

  @override
  void initState() {
    super.initState();
    // Keep "12 s geleden" up to date.
    _tick = Timer.periodic(const Duration(seconds: 5), (_) {
      if (mounted) setState(() {});
    });
  }

  @override
  void dispose() {
    _tick.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final log = ref.watch(alertLogProvider);
    if (log.isEmpty) {
      return Padding(
        padding: widget.padding,
        child: Text('Nog geen meldingen', style: AppText.body),
      );
    }
    final now = DateTime.now();
    final persons = ref.watch(personListProvider).map((e) => e.person.id).toSet();
    return ListView.separated(
      padding: widget.padding,
      itemCount: log.length,
      separatorBuilder: (_, _) => const SizedBox(height: AppSpace.sm),
      itemBuilder: (_, i) {
        // "Persoon gevonden…" and other alerts about a person: tap → highlight on the map.
        final id = log[i].alert.targetId;
        final onTap = id != null && persons.contains(id) ? () => ref.read(selectedTargetProvider.notifier).toggle(id) : null;
        return _EventRow(log[i], now, onTap: onTap);
      },
    );
  }
}

class _EventRow extends StatelessWidget {
  final LogEntry entry;
  final DateTime now;
  final VoidCallback? onTap;

  const _EventRow(this.entry, this.now, {this.onTap});

  @override
  Widget build(BuildContext context) {
    final (color, icon, level) = alertLevelStyle(entry.alert.level);
    final row = Container(
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: AppRadius.card,
        border: Border(left: BorderSide(color: color, width: 4)),
      ),
      padding: const EdgeInsets.fromLTRB(AppSpace.md, AppSpace.sm, AppSpace.md, AppSpace.sm),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Padding(padding: const EdgeInsets.only(top: 2), child: Icon(icon, color: color, size: 20)),
          const SizedBox(width: AppSpace.md),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(entry.alert.text, style: AppText.bodyStrong),
                const SizedBox(height: 2),
                Text(
                  '$level · ${relativeTime(entry.at, now)}${entry.open ? ' · OPEN' : ''}',
                  style: AppText.overline.copyWith(color: entry.open ? AppColors.critical : AppColors.inkTertiary),
                ),
              ],
            ),
          ),
        ],
      ),
    );
    if (onTap == null) return row;
    return Semantics(
      button: true,
      child: InkWell(borderRadius: AppRadius.card, onTap: onTap, child: row),
    );
  }
}
