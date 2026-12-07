import 'package:flutter/material.dart';

import '../../models/models.dart';
import '../labels.dart';
import '../theme/theme.dart';
import 'ds_widgets.dart';

/// §6.8 Drone card: name + mode chip, battery bar, link status and sensors.
class DroneCard extends StatelessWidget {
  final Drone drone;

  /// Slot at the end of the header row (§6.3 `⋯` overflow); #20 puts
  /// *Cut link* there.
  final Widget? trailing;

  /// Room whose door the drone is lighting (`GUIDING_FIREFIGHTERS`).
  final String? roomName;

  const DroneCard({super.key, required this.drone, this.trailing, this.roomName});

  /// Sensor thresholds: (warning from, critical from).
  static const tempLimits = (40.0, 60.0); // °C
  static const coLimits = (35.0, 100.0); // ppm

  static Color levelColor(double? v, (double, double) limits) => v == null
      ? AppColors.inkTertiary
      : v >= limits.$2
      ? AppColors.critical
      : v >= limits.$1
          ? AppColors.warning
          : AppColors.inkSecondary;

  @override
  Widget build(BuildContext context) {
    final d = drone;
    final mode = droneStyle(d);
    final tempOff = tempBroken(d);
    final temp = levelColor(tempOff ? null : d.sensors.tempC, tempLimits);
    final co = levelColor(d.sensors.coPpm, coLimits);
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(AppSpace.lg),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisSize: MainAxisSize.min,
          children: [
            Row(
              children: [
                Expanded(
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.baseline,
                    textBaseline: TextBaseline.alphabetic,
                    children: [
                      Flexible(
                        child: Text(droneName(d.id), style: AppText.title, maxLines: 1, overflow: TextOverflow.ellipsis),
                      ),
                      if (droneName(d.id) != d.id) ...[
                        const SizedBox(width: AppSpace.sm),
                        Text(d.id, style: AppText.label.copyWith(color: AppColors.inkTertiary)),
                      ],
                    ],
                  ),
                ),
                const SizedBox(width: AppSpace.sm),
                StatusChip(label: mode.label, color: mode.color, icon: mode.icon),
                if (trailing != null) ...[const SizedBox(width: AppSpace.sm), trailing!],
              ],
            ),
            if (d.mode == DroneMode.guidingFirefighters) ...[
              const SizedBox(height: AppSpace.sm),
              Row(
                children: [
                  const Icon(Icons.local_fire_department, size: 16, color: AppColors.info),
                  const SizedBox(width: AppSpace.xs),
                  Flexible(
                    child: Text(
                      '${isDoorLit(d) ? 'Licht de deur van' : 'Vliegt naar de deur van'} ${roomName ?? 'een brandende ruimte'}',
                      style: AppText.label.copyWith(color: AppColors.info),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                ],
              ),
            ],
            if (d.faults.isNotEmpty || d.mode.isFailure) _FaultRow(d),
            const SizedBox(height: AppSpace.md),
            BatteryBar(d.battery),
            if (isLowBattery(d)) ...[
              const SizedBox(height: AppSpace.xs),
              _Reading(
                Icons.battery_alert,
                d.mode == DroneMode.returning ? 'Batterij laag: drone keert terug' : 'Batterij laag',
                d.battery < 0.15 ? AppColors.critical : AppColors.warning,
              ),
            ],
            const SizedBox(height: AppSpace.md),
            Wrap(
              spacing: AppSpace.lg,
              runSpacing: AppSpace.sm,
              children: [
                d.linkOk
                    ? const _Reading(Icons.wifi, 'Verbonden', AppColors.success)
                    : const _Reading(Icons.wifi_off, 'Geen verbinding', AppColors.critical),
                _Reading(
                  tempOff
                      ? Icons.sensors_off
                      : temp == AppColors.inkSecondary
                          ? Icons.thermostat
                          : Icons.warning_amber_rounded,
                  tempOff ? '— °C' : '${d.sensors.tempC!.round()} °C',
                  temp,
                ),
                _Reading(
                  d.sensors.coPpm == null
                      ? Icons.sensors_off
                      : co == AppColors.inkSecondary
                          ? Icons.cloud_outlined
                          : Icons.warning_amber_rounded,
                  d.sensors.coPpm == null ? '— ppm CO' : '${d.sensors.coPpm!.round()} ppm CO',
                  co,
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

class _Reading extends StatelessWidget {
  final IconData icon;
  final String text;
  final Color color;

  const _Reading(this.icon, this.text, this.color);

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Icon(icon, size: 16, color: color),
        const SizedBox(width: AppSpace.xs),
        Flexible(
          child: Text(text, style: AppText.label.copyWith(color: color, fontFeatures: const [FontFeature.tabularFigures()])),
        ),
      ],
    );
  }
}

/// What is wrong with the drone: the failure state and every broken part
/// from `faults` (§1.5: label + icon, never colour alone).
class _FaultRow extends StatelessWidget {
  final Drone drone;

  const _FaultRow(this.drone);

  @override
  Widget build(BuildContext context) {
    final failure = drone.mode.isFailure;
    final style = droneModeStyle(drone.mode, raw: drone.unknownMode);
    final color = failure ? style.color : AppColors.warning;
    final parts = drone.faults.map(faultLabel).toSet().toList();
    return Padding(
      padding: const EdgeInsets.only(top: AppSpace.sm),
      child: Container(
        key: ValueKey('faults-${drone.id}'),
        decoration: BoxDecoration(
          color: color.withValues(alpha: 0.12),
          border: Border(left: BorderSide(color: color, width: 3)),
        ),
        padding: const EdgeInsets.symmetric(horizontal: AppSpace.sm, vertical: AppSpace.xs),
        child: Row(
          children: [
            Icon(failure ? style.icon : Icons.build_circle_outlined, size: 16, color: color),
            const SizedBox(width: AppSpace.xs),
            Expanded(
              child: Text(
                parts.isEmpty ? _modeText(drone.mode) : 'Defect: ${parts.join(', ')}',
                style: AppText.label.copyWith(color: AppColors.ink),
              ),
            ),
          ],
        ),
      ),
    );
  }

  static String _modeText(DroneMode mode) => switch (mode) {
        DroneMode.crashed => 'Neergestort: uit de missie tot reset',
        DroneMode.emergencyLanding => 'Landt zelf na een storing',
        DroneMode.fault => 'Storing: kan geen taken aannemen',
        _ => 'Verbinding kwijt: laatste positie getoond',
      };
}
