import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../data/data_source.dart';
import '../../models/models.dart';
import '../../state/persons.dart';
import '../../state/providers.dart';
import '../labels.dart';
import '../settings_screen.dart';
import '../theme/theme.dart';
import '../widgets/ds_widgets.dart';

/// Standby header: phase banner (long-press = hidden reset), connection,
/// mock shortcut, reset and settings.
class StandbyHeader extends StatelessWidget {
  final StatusStyle phase;
  final ConnectionStatus? status;
  final VoidCallback onSkipMapping;
  final VoidCallback onReset;

  const StandbyHeader({super.key, required this.phase, required this.status, required this.onSkipMapping, required this.onReset});

  @override
  Widget build(BuildContext context) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.center,
      children: [
        Expanded(
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onLongPress: onReset, // hidden reset
            child: PhaseBanner(phase),
          ),
        ),
        const SizedBox(width: AppSpace.md),
        _ConnectionChip(status),
        if (status == ConnectionStatus.mock) ...[
          const SizedBox(width: AppSpace.sm),
          IconTile(icon: Icons.fast_forward_outlined, tooltip: 'Mock: mappen overslaan', onPressed: onSkipMapping),
        ],
        const SizedBox(width: AppSpace.sm),
        IconTile(icon: Icons.restart_alt, tooltip: 'Scenario resetten', onPressed: onReset),
        const SizedBox(width: AppSpace.sm),
        IconTile(
          icon: Icons.settings_outlined,
          tooltip: 'Instellingen',
          onPressed: () => Navigator.of(context).push(
            MaterialPageRoute<void>(builder: (_) => const SettingsScreen()),
          ),
        ),
      ],
    );
  }
}

class _ConnectionChip extends StatelessWidget {
  final ConnectionStatus? status;

  const _ConnectionChip(this.status);

  @override
  Widget build(BuildContext context) {
    final (label, color) = switch (status) {
      ConnectionStatus.mock => ('Mock', AppColors.info),
      ConnectionStatus.connected => ('Verbonden', AppColors.success),
      ConnectionStatus.connecting => ('Verbinden…', AppColors.warning),
      ConnectionStatus.disconnected => ('Offline', AppColors.critical),
      null => ('…', AppColors.inkTertiary),
    };
    return StatusChip(label: label, color: color);
  }
}

/// Standby KPI strip (tablet; on a phone the KPIs live in the Overzicht tab).
class StandbyStats extends ConsumerWidget {
  const StandbyStats({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = ref.watch(stateProvider).value;
    final drones = s?.drones ?? const <Drone>[];
    final docked = drones.where((d) => d.mode == DroneMode.docked).length;
    final fires = s?.hazards.where((h) => h.discovered && h.type == HazardType.fire).length ?? 0;
    final incidents = fires + ref.watch(personCountsProvider).needRescue;
    final rooms = ref.watch(mapProvider).value?.rooms.length ?? 0;
    final cov = s?.coverage ?? 0;
    return StatStrip(items: [
      StatItem(
        icon: Icons.flight_outlined,
        value: '$docked/${drones.length}',
        label: 'Gedockt',
      ),
      StatItem(
        icon: Icons.layers_outlined,
        value: '${(cov * 100).round()} %',
        label: 'Gemapt',
        progress: s?.phase == Phase.mapping ? cov : null,
      ),
      StatItem(
        icon: Icons.local_fire_department_outlined,
        value: '$incidents',
        label: 'Incidenten',
        color: incidents > 0 ? AppColors.critical : null,
      ),
      StatItem(icon: Icons.meeting_room_outlined, value: '$rooms', label: 'Ruimtes'),
    ]);
  }
}
