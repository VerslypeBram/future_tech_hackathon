import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../models/models.dart';
import '../../state/persons.dart';
import '../../state/selection.dart';
import '../theme/theme.dart';

/// (label, color, icon) of a person status: never color alone (§1.5).
(String, Color, IconData) personStatusStyle(PersonStatus status) => switch (status) {
      PersonStatus.trapped => ('Vast', AppColors.critical, Icons.person_pin_circle_outlined),
      PersonStatus.unresponsive => ('Reageert niet', AppColors.criticalPressed, Icons.person_off_outlined),
      PersonStatus.escorted => ('Begeleid', AppColors.primary, Icons.directions_walk),
      PersonStatus.safe => ('Veilig', AppColors.success, Icons.check_circle_outline),
      PersonStatus.unknown => ('Onbekend', AppColors.inkTertiary, Icons.help_outline),
    };

/// "2:05" / "1:02:03".
String formatElapsed(Duration d) {
  String two(int v) => v.toString().padLeft(2, '0');
  final s = d.inSeconds < 0 ? 0 : d.inSeconds;
  final h = s ~/ 3600, m = (s % 3600) ~/ 60;
  return h > 0 ? '$h:${two(m)}:${two(s % 60)}' : '$m:${two(s % 60)}';
}

/// Priority list of the persons the drones have found: most urgent first,
/// with room, status and time trapped. Tap a row → [selectedTargetProvider]
/// (highlighted on the map); tap again to clear.
class PersonList extends ConsumerStatefulWidget {
  final EdgeInsets padding;

  /// Called after a row was tapped (the phone switches to the map tab).
  final void Function(String id)? onSelected;

  const PersonList({super.key, this.padding = EdgeInsets.zero, this.onSelected});

  @override
  ConsumerState<PersonList> createState() => _PersonListState();
}

class _PersonListState extends ConsumerState<PersonList> {
  late final Timer _tick;

  @override
  void initState() {
    super.initState();
    _tick = Timer.periodic(const Duration(seconds: 1), (_) {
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
    final entries = ref.watch(personListProvider);
    final selected = ref.watch(selectedTargetProvider);
    if (entries.isEmpty) {
      return Padding(padding: widget.padding, child: Text('Nog geen personen gevonden', style: AppText.body));
    }
    final now = DateTime.now();
    return ListView.separated(
      padding: widget.padding,
      itemCount: entries.length,
      separatorBuilder: (_, _) => const SizedBox(height: AppSpace.sm),
      itemBuilder: (_, i) => PersonRow(
        entries[i],
        now: now,
        selected: entries[i].person.id == selected,
        onTap: () {
          ref.read(selectedTargetProvider.notifier).toggle(entries[i].person.id);
          widget.onSelected?.call(entries[i].person.id);
        },
      ),
    );
  }
}

class PersonRow extends StatelessWidget {
  final PersonEntry entry;
  final DateTime now;
  final bool selected;
  final VoidCallback onTap;

  const PersonRow(this.entry, {super.key, required this.now, required this.selected, required this.onTap});

  @override
  Widget build(BuildContext context) {
    final p = entry.person;
    final (label, color, icon) = personStatusStyle(p.status);
    final trapped = p.status.needsRescue;
    final t = entry.timing;
    final time = t == null ? null : formatElapsed(t.trappedFor(now));
    final sub = [
      label.toUpperCase(),
      if (time != null) trapped ? '$time vast' : 'was $time vast',
    ].join(' · ');
    return Semantics(
      button: true,
      selected: selected,
      label: 'Persoon in ${entry.room}, $label'
          '${p.priority > 0 ? ', prioriteit ${p.priority}' : ''}${time != null ? ', $time' : ''}',
      child: Material(
        color: selected ? AppColors.surfaceMuted : AppColors.surface,
        borderRadius: AppRadius.card,
        child: InkWell(
          borderRadius: AppRadius.card,
          onTap: onTap,
          child: Container(
            constraints: const BoxConstraints(minHeight: 56),
            decoration: BoxDecoration(
              borderRadius: AppRadius.card,
              border: Border(left: BorderSide(color: color, width: 4)),
            ),
            padding: const EdgeInsets.fromLTRB(AppSpace.md, AppSpace.sm, AppSpace.md, AppSpace.sm),
            child: Row(
              children: [
                _Marker(color: color, icon: icon, priority: p.priority),
                const SizedBox(width: AppSpace.md),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(entry.room, style: AppText.bodyStrong, maxLines: 1, overflow: TextOverflow.ellipsis),
                      const SizedBox(height: 2),
                      Text(sub, style: AppText.overline.copyWith(color: trapped ? AppColors.critical : AppColors.inkTertiary)),
                    ],
                  ),
                ),
                Icon(selected ? Icons.my_location : Icons.chevron_right, color: AppColors.inkTertiary, size: 20),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Map marker in list form (§6.10): status circle, glyph and priority badge.
class _Marker extends StatelessWidget {
  final Color color;
  final IconData icon;
  final int priority;

  const _Marker({required this.color, required this.icon, required this.priority});

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: 40,
      height: 40,
      child: Stack(
        clipBehavior: Clip.none,
        children: [
          Positioned(
            left: 0,
            bottom: 0,
            child: Container(
              width: 32,
              height: 32,
              decoration: BoxDecoration(color: color, shape: BoxShape.circle),
              child: Icon(icon, size: 18, color: Colors.white),
            ),
          ),
          if (priority > 0)
            Positioned(
              right: 0,
              top: 0,
              child: Container(
                constraints: const BoxConstraints(minWidth: 18, minHeight: 18),
                padding: const EdgeInsets.symmetric(horizontal: 4),
                alignment: Alignment.center,
                decoration: BoxDecoration(color: AppColors.ink, borderRadius: BorderRadius.circular(3)),
                child: Text('$priority', style: AppText.overline.copyWith(color: Colors.white, fontWeight: FontWeight.w700)),
              ),
            ),
        ],
      ),
    );
  }
}
