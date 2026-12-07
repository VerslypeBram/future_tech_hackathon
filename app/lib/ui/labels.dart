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

/// Drone `mode` (contract) → Dutch chip.
StatusStyle droneModeStyle(String mode) => switch (mode) {
      'DOCKED' => const StatusStyle('Gedockt', AppColors.success, Icons.home_outlined),
      'LAUNCHING' => const StatusStyle('Opstijgen', AppColors.primary, Icons.flight_takeoff),
      'MAPPING' => const StatusStyle('Mappen', AppColors.primary, Icons.radar),
      'SCANNING' => const StatusStyle('Scannen', AppColors.primary, Icons.travel_explore),
      'ESCORTING_PERSON' => const StatusStyle('Begeleiden', AppColors.primary, Icons.directions_walk),
      'GUIDING_FIREFIGHTERS' => const StatusStyle('Deur verlicht', AppColors.info, Icons.light_mode_outlined),
      'WINDOW_INSPECTION' => const StatusStyle('Raam', AppColors.primary, Icons.window_outlined),
      'RETURNING' => const StatusStyle('Terug', AppColors.inkSecondary, Icons.u_turn_left),
      'LANDING' => const StatusStyle('Landen', AppColors.inkSecondary, Icons.flight_land),
      'LANDED' => const StatusStyle('Geland', AppColors.inkSecondary, Icons.flight_land),
      'LOST' => const StatusStyle('Kwijt', AppColors.critical, Icons.signal_wifi_off),
      'EMERGENCY_LANDING' => const StatusStyle('Noodlanding', AppColors.primary, Icons.crisis_alert),
      'FAULT' => const StatusStyle('Storing', AppColors.warning, Icons.build_circle_outlined),
      'CRASHED' => const StatusStyle('Neergestort', AppColors.criticalPressed, Icons.dangerous_outlined),
      _ => StatusStyle(mode, AppColors.inkTertiary, Icons.help_outline),
    };

/// A drone in `GUIDING_FIREFIGHTERS` hovers in front of the door of a burning
/// room; its LED turns white once it is in place. Until then it is still flying
/// there, so we must not claim the door is lit.
bool isDoorLit(Drone d) => d.mode == 'GUIDING_FIREFIGHTERS' && d.led.toLowerCase() == '#ffffff';

/// Chip for [d]: like [droneModeStyle], but "Naar deur" while the drone is
/// still on its way to the door.
StatusStyle droneStyle(Drone d) => d.mode == 'GUIDING_FIREFIGHTERS' && !isDoorLit(d)
    ? const StatusStyle('Naar deur', AppColors.info, Icons.door_front_door_outlined)
    : droneModeStyle(d.mode);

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

/// Modes that are a failure: the card shows what is broken, the map marks
/// the drone.
const faultModes = {'FAULT', 'CRASHED', 'EMERGENCY_LANDING', 'LOST'};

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
bool isLowBattery(Drone d) => d.mode == 'RETURNING' || (d.battery < lowBattery && !const {'DOCKED', 'LANDED'}.contains(d.mode));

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
