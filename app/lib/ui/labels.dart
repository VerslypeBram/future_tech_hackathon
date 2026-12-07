import 'package:flutter/material.dart';

import 'theme/theme.dart';

/// How a status is shown: never color alone (design system §1.5), always
/// with a label and an icon.
class StatusStyle {
  final String label;
  final Color color;
  final IconData icon;

  /// One short line under/next to the label (phase banner).
  final String hint;

  const StatusStyle(this.label, this.color, this.icon, [this.hint = '']);
}

/// Drone `mode` (contract) → Dutch chip.
StatusStyle droneModeStyle(String mode) => switch (mode) {
      'DOCKED' => const StatusStyle('Gedockt', AppColors.success, Icons.home_outlined),
      'LAUNCHING' => const StatusStyle('Opstijgen', AppColors.primary, Icons.flight_takeoff),
      'MAPPING' => const StatusStyle('Mappen', AppColors.primary, Icons.radar),
      'SCANNING' => const StatusStyle('Scannen', AppColors.primary, Icons.travel_explore),
      'ESCORTING_PERSON' => const StatusStyle('Begeleiden', AppColors.primary, Icons.directions_walk),
      'GUIDING_FIREFIGHTERS' => const StatusStyle('Brandweer', AppColors.info, Icons.fire_truck_outlined),
      'WINDOW_INSPECTION' => const StatusStyle('Raam', AppColors.primary, Icons.window_outlined),
      'RETURNING' => const StatusStyle('Terug', AppColors.inkSecondary, Icons.u_turn_left),
      'LANDING' => const StatusStyle('Landen', AppColors.inkSecondary, Icons.flight_land),
      'LANDED' => const StatusStyle('Geland', AppColors.inkSecondary, Icons.flight_land),
      'LOST' => const StatusStyle('Kwijt', AppColors.critical, Icons.signal_wifi_off),
      _ => StatusStyle(mode, AppColors.inkTertiary, Icons.help_outline),
    };

/// `state.phase` → phase banner (issue #18 table). [coverage] 0..1 is shown
/// while mapping.
StatusStyle phaseStyle(String? phase, {double coverage = 0}) => switch (phase) {
      null => const StatusStyle('Wachten op data', AppColors.inkTertiary, Icons.hourglass_empty, 'Standby'),
      'PRE_MAPPING' => const StatusStyle('Niet gekarteerd', AppColors.inkTertiary, Icons.map_outlined, 'Start het mappen'),
      'MAPPING' => StatusStyle('Karteren', AppColors.primary, Icons.radar, '${(coverage * 100).round()} % gekarteerd'),
      'MAPPING_COMPLETE' => const StatusStyle(
          'Kaart wacht op goedkeuring', AppColors.warning, Icons.fact_check_outlined, 'Keur de kaart goed'),
      'READY_FOR_EMERGENCY' => const StatusStyle(
          'Klaar voor noodgeval', AppColors.success, Icons.verified_outlined, 'Kaart goedgekeurd'),
      'ALARM' => const StatusStyle('Alarm', AppColors.critical, Icons.local_fire_department, 'Noodgeval'),
      'LANDING_ALL' => const StatusStyle('Alles landen', AppColors.critical, Icons.flight_land, 'Noodgeval'),
      _ => StatusStyle(phase, AppColors.inkTertiary, Icons.help_outline, 'Standby'),
    };

/// `cf2` → `Drone 2`; other ids stay as they are.
String droneName(String id) {
  final m = RegExp(r'^cf(\d+)$').firstMatch(id);
  return m == null ? id : 'Drone ${m.group(1)}';
}

/// The phase in which the backend accepts each standby command
/// (`backend/Simulation/PhaseMachine.cs`).
const commandPhase = {
  'start_mapping': 'PRE_MAPPING',
  'approve_map': 'MAPPING_COMPLETE',
  'trigger_alarm': 'READY_FOR_EMERGENCY',
};
