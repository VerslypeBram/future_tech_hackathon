import 'dart:math';

import 'package:flutter/material.dart';

import '../../models/models.dart';
import '../../state/persons.dart';
import '../theme/theme.dart';
import 'drone_card.dart';
import 'ds_widgets.dart';

/// Overview tab: KPI cards in groups (drones, map, incident), all derived
/// from `state` and `map`.
class OverviewPanel extends StatelessWidget {
  final StateData? state;
  final MapData? map;
  final EdgeInsets padding;

  const OverviewPanel({super.key, required this.state, required this.map, this.padding = EdgeInsets.zero});

  @override
  Widget build(BuildContext context) {
    final s = state;
    final drones = s?.drones ?? const <Drone>[];
    final n = drones.length;
    final airborne = drones.where((d) => d.mode != 'DOCKED' && d.mode != 'LANDED').length;
    final linked = drones.where((d) => d.linkOk).length;
    final avgBattery = n == 0 ? 0.0 : drones.map((d) => d.battery).reduce((a, b) => a + b) / n;
    final minBattery = n == 0 ? 0.0 : drones.map((d) => d.battery).reduce(min);
    final temps = [for (final d in drones) if (d.sensors.tempC != null) d.sensors.tempC!];
    final maxTemp = temps.isEmpty ? 0.0 : temps.reduce(max);
    final cos = [for (final d in drones) if (d.sensors.coPpm != null) d.sensors.coPpm!];
    final maxCo = cos.isEmpty ? 0.0 : cos.reduce(max);
    final cov = s?.coverage ?? 0;
    final fires = s?.hazards.where((h) => h.discovered && h.type == 'fire').length ?? 0;
    int persons(String status) =>
        s?.persons.where((p) => p.discovered && (status == 'TRAPPED' ? needsRescue(p.status) : p.status == status)).length ?? 0;
    final trapped = persons('TRAPPED');
    String pct(double v) => '${(v * 100).round()} %';

    return ListView(
      padding: padding,
      children: [
        _Group('DRONES', [
          KpiCard(icon: Icons.flight_takeoff, value: '$airborne/$n', label: 'In de lucht', sub: '${n - airborne} gedockt of geland'),
          KpiCard(
            icon: minBattery < 0.30 ? Icons.battery_alert : Icons.battery_std,
            value: pct(avgBattery),
            label: 'Gem. batterij',
            sub: 'laagst ${pct(minBattery)}',
            color: minBattery < 0.30 ? BatteryBar.colorFor(minBattery) : null,
          ),
          KpiCard(
            icon: linked < n ? Icons.wifi_off : Icons.wifi,
            value: '$linked/$n',
            label: 'Verbinding',
            sub: linked < n ? '${n - linked} zonder verbinding' : 'alle drones verbonden',
            color: linked < n ? AppColors.critical : null,
          ),
        ]),
        _Group('KAART', [
          KpiCard(
            icon: Icons.layers_outlined,
            value: pct(cov),
            label: 'Gekarteerd',
            sub: '${s?.knownCells.length ?? 0} cellen',
            progress: s?.phase == 'MAPPING' ? cov : null,
          ),
          KpiCard(icon: Icons.meeting_room_outlined, value: '${map?.rooms.length ?? 0}', label: 'Ruimtes'),
          KpiCard(icon: Icons.exit_to_app, value: '${map?.exits.length ?? 0}', label: 'Uitgangen', color: AppColors.success),
          KpiCard(icon: Icons.home_outlined, value: '${map?.docks.length ?? 0}', label: 'Docks'),
        ]),
        _Group('INCIDENT', [
          KpiCard(
            icon: Icons.local_fire_department_outlined,
            value: '$fires',
            label: 'Brandhaarden',
            color: fires > 0 ? AppColors.critical : null,
          ),
          KpiCard(
            icon: Icons.person_pin_circle_outlined,
            value: '$trapped',
            label: 'Personen vast',
            color: trapped > 0 ? AppColors.critical : null,
          ),
          KpiCard(icon: Icons.directions_walk, value: '${persons('ESCORTED')}', label: 'Begeleid'),
          KpiCard(icon: Icons.verified_outlined, value: '${persons('SAFE')}', label: 'Veilig'),
          KpiCard(
            icon: Icons.thermostat,
            value: '${maxTemp.round()} °C',
            label: 'Hoogste temp.',
            color: _level(DroneCard.levelColor(maxTemp, DroneCard.tempLimits)),
          ),
          KpiCard(
            icon: Icons.cloud_outlined,
            value: '${maxCo.round()} ppm',
            label: 'Hoogste CO',
            color: _level(DroneCard.levelColor(maxCo, DroneCard.coLimits)),
          ),
        ]),
      ],
    );
  }

  static Color? _level(Color c) => c == AppColors.inkSecondary ? null : c;
}

class _Group extends StatelessWidget {
  final String title;
  final List<Widget> cards;

  const _Group(this.title, this.cards);

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: AppSpace.lg),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(title, style: AppText.overline),
          const SizedBox(height: AppSpace.sm),
          LayoutBuilder(builder: (context, c) {
            final cols = c.maxWidth >= 560 ? 3 : 2;
            final w = (c.maxWidth - (cols - 1) * AppSpace.md) / cols;
            return Wrap(
              spacing: AppSpace.md,
              runSpacing: AppSpace.md,
              children: [for (final card in cards) SizedBox(width: w, child: card)],
            );
          }),
        ],
      ),
    );
  }
}

/// Large KPI card (§6.5 cell as a card): icon, metric value, label and an
/// optional sub line or progress bar.
class KpiCard extends StatelessWidget {
  final IconData icon;
  final String value;
  final String label;
  final String? sub;
  final Color? color;
  final double? progress;

  const KpiCard({
    super.key,
    required this.icon,
    required this.value,
    required this.label,
    this.sub,
    this.color,
    this.progress,
  });

  @override
  Widget build(BuildContext context) {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(AppSpace.lg),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Icon(icon, size: 20, color: color ?? AppColors.inkSecondary),
            const SizedBox(height: AppSpace.sm),
            Text(value, style: AppText.metric.copyWith(color: color ?? AppColors.ink), maxLines: 1, overflow: TextOverflow.ellipsis),
            const SizedBox(height: AppSpace.xs),
            Text(label, style: AppText.label.copyWith(color: AppColors.inkSecondary), maxLines: 1, overflow: TextOverflow.ellipsis),
            // Always one line here, so cards in a row have the same height.
            const SizedBox(height: AppSpace.xs),
            if (progress != null)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 6),
                child: LinearProgressIndicator(value: progress, minHeight: 4),
              )
            else
              Text(sub ?? '', style: AppText.overline, maxLines: 1, overflow: TextOverflow.ellipsis),
          ],
        ),
      ),
    );
  }
}
