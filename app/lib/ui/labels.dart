import 'package:flutter/material.dart';

import '../models/models.dart';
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

/// Drone `mode` (contract) → Dutch chip. An unknown mode shows its [raw]
/// contract value.
StatusStyle droneModeStyle(DroneMode mode, {String? raw}) => switch (mode) {
      DroneMode.docked => const StatusStyle('Gedockt', AppColors.success, Icons.home_outlined),
      DroneMode.launching => const StatusStyle('Opstijgen', AppColors.primary, Icons.flight_takeoff),
      DroneMode.mapping => const StatusStyle('Mappen', AppColors.primary, Icons.radar),
      DroneMode.scanning => const StatusStyle('Scannen', AppColors.primary, Icons.travel_explore),
      DroneMode.escortingPerson => const StatusStyle('Begeleiden', AppColors.primary, Icons.directions_walk),
      DroneMode.guidingFirefighters => const StatusStyle('Deur verlicht', AppColors.info, Icons.light_mode_outlined),
      DroneMode.windowInspection => const StatusStyle('Raam', AppColors.primary, Icons.window_outlined),
      DroneMode.returning => const StatusStyle('Terug', AppColors.inkSecondary, Icons.u_turn_left),
      DroneMode.landing => const StatusStyle('Landen', AppColors.inkSecondary, Icons.flight_land),
      DroneMode.landed => const StatusStyle('Geland', AppColors.inkSecondary, Icons.flight_land),
      DroneMode.lost => const StatusStyle('Kwijt', AppColors.critical, Icons.signal_wifi_off),
      DroneMode.emergencyLanding => const StatusStyle('Noodlanding', AppColors.primary, Icons.crisis_alert),
      DroneMode.fault => const StatusStyle('Storing', AppColors.warning, Icons.build_circle_outlined),
      DroneMode.crashed => const StatusStyle('Neergestort', AppColors.criticalPressed, Icons.dangerous_outlined),
      DroneMode.unknown => StatusStyle(raw ?? '?', AppColors.inkTertiary, Icons.help_outline),
    };

/// A drone in `GUIDING_FIREFIGHTERS` hovers in front of the door of a burning
/// room; its LED turns white once it is in place. Until then it is still flying
/// there, so we must not claim the door is lit.
bool isDoorLit(Drone d) => d.mode == DroneMode.guidingFirefighters && d.led.toLowerCase() == '#ffffff';

/// Chip for [d]: like [droneModeStyle], but "Naar deur" while the drone is
/// still on its way to the door.
StatusStyle droneStyle(Drone d) => d.mode == DroneMode.guidingFirefighters && !isDoorLit(d)
    ? const StatusStyle('Naar deur', AppColors.info, Icons.door_front_door_outlined)
    : droneModeStyle(d.mode, raw: d.unknownMode);

/// The room whose door [d] is hovering in front of: the room next to the door
/// cell nearest to the drone. Null when no door is within [maxMeters] or no
/// room touches it.
String? doorRoomName(Drone d, MapData map, {double maxMeters = 2.5}) {
  final cs = map.cellSize;
  int? best;
  var bestDist = maxMeters * maxMeters;
  for (var i = 0; i < map.cells.length; i++) {
    if (map.cells[i] != CellType.door) continue;
    final dx = (i % map.width + 0.5) * cs - d.x;
    final dy = (i ~/ map.width + 0.5) * cs - d.y;
    final dist = dx * dx + dy * dy;
    if (dist < bestDist) {
      bestDist = dist;
      best = i;
    }
  }
  if (best == null) return null;
  final cx = best % map.width, cy = best ~/ map.width;
  const around = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]];
  for (final r in map.rooms) {
    for (final c in r.cells) {
      for (final o in around) {
        if (c[0] == cx + o[0] && c[1] == cy + o[1]) return r.name;
      }
    }
  }
  return null;
}

/// `state.phase` → phase banner (issue #18 table). [coverage] 0..1 is shown
/// while mapping. An unknown phase shows its [raw] contract value.
StatusStyle phaseStyle(Phase? phase, {double coverage = 0, String? raw}) => switch (phase) {
      null => const StatusStyle('Wachten op data', AppColors.inkTertiary, Icons.hourglass_empty, 'Standby'),
      Phase.preMapping => const StatusStyle('Niet gemapt', AppColors.inkTertiary, Icons.map_outlined, 'Start het mappen'),
      Phase.mapping => StatusStyle('Mapping', AppColors.primary, Icons.radar, '${(coverage * 100).round()} % gemapt'),
      Phase.mappingComplete => const StatusStyle(
          'Kaart wacht op goedkeuring', AppColors.warning, Icons.fact_check_outlined, 'Keur de kaart goed'),
      Phase.readyForEmergency => const StatusStyle(
          'Klaar voor noodgeval', AppColors.success, Icons.verified_outlined, 'Kaart goedgekeurd'),
      Phase.alarm => const StatusStyle('Alarm', AppColors.critical, Icons.local_fire_department, 'Noodgeval'),
      Phase.landingAll => const StatusStyle('Alles landen', AppColors.critical, Icons.flight_land, 'Noodgeval'),
      Phase.unknown => StatusStyle(raw ?? '?', AppColors.inkTertiary, Icons.help_outline, 'Standby'),
    };

/// Contract `faults` entry → Dutch part name: `motor_m2` → "Motor 2",
/// `ranger_front` → "Afstandssensor voor".
String faultLabel(String fault) {
  final f = fault.toLowerCase();
  final motor = RegExp(r'^motor(?:_m?(\d+))?$').firstMatch(f);
  if (motor != null) return motor.group(1) == null ? 'Motor' : 'Motor ${motor.group(1)}';
  if (f.startsWith('ranger')) {
    const side = {'front': 'voor', 'back': 'achter', 'left': 'links', 'right': 'rechts', 'up': 'boven', 'down': 'onder'};
    final s = side[f.contains('_') ? f.substring(f.indexOf('_') + 1) : ''];
    return s == null ? 'Afstandssensor' : 'Afstandssensor $s';
  }
  return switch (f) {
    'flow' => 'Flowsensor',
    'temp_sensor' || 'temp' => 'Temperatuursensor',
    'battery' || 'battery_drain' || 'battery_empty' => 'Batterij',
    _ => fault,
  };
}

/// True when the contract lists the temperature sensor as broken.
bool tempBroken(Drone d) => d.sensors.tempC == null || d.faults.contains('temp_sensor');

/// Battery is low enough to warn about: the drone flies home by itself
/// (`RETURNING`) or the level is under [lowBattery].
const lowBattery = 0.30;
bool isLowBattery(Drone d) => d.mode == DroneMode.returning || (d.battery < lowBattery && !d.mode.isGrounded);

/// `cf2` → `Drone 2`; other ids stay as they are.
String droneName(String id) {
  final m = RegExp(r'^cf(\d+)$').firstMatch(id);
  return m == null ? id : 'Drone ${m.group(1)}';
}
