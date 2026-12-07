// Contract values (shared/contracts) as enums. Each one keeps its wire string
// in [wire]; parsing never throws: a value this app does not know becomes
// `unknown` (or a sensible default where the contract has one).

T _byWire<T extends Enum>(List<T> values, String Function(T) wire, String? s, T fallback) {
  for (final v in values) {
    if (wire(v) == s) return v;
  }
  return fallback;
}

/// `state.phase`.
enum Phase {
  preMapping('PRE_MAPPING'),
  mapping('MAPPING'),
  mappingComplete('MAPPING_COMPLETE'),
  readyForEmergency('READY_FOR_EMERGENCY'),
  alarm('ALARM'),
  landingAll('LANDING_ALL'),

  /// Sent by a newer backend; the raw value is in [StateData.unknownPhase].
  unknown('');

  const Phase(this.wire);
  final String wire;

  static Phase fromWire(String? s) => _byWire(values, (v) => v.wire, s, unknown);

  /// The standby dashboard is shown; every other phase (also an unknown
  /// one, to be safe) is an emergency.
  bool get isStandby => switch (this) {
    preMapping || mapping || mappingComplete || readyForEmergency => true,
    alarm || landingAll || unknown => false,
  };

  bool get isEmergency => !isStandby;

  /// The jury can start a fire by tapping the map.
  bool get allowsIgnite => this == readyForEmergency || this == alarm;
}

/// `drone.mode`.
enum DroneMode {
  docked('DOCKED'),
  launching('LAUNCHING'),
  mapping('MAPPING'),
  scanning('SCANNING'),
  escortingPerson('ESCORTING_PERSON'),
  guidingFirefighters('GUIDING_FIREFIGHTERS'),
  windowInspection('WINDOW_INSPECTION'),
  returning('RETURNING'),
  landing('LANDING'),
  landed('LANDED'),
  lost('LOST'),
  emergencyLanding('EMERGENCY_LANDING'),
  fault('FAULT'),
  crashed('CRASHED'),

  /// Sent by a newer backend; the raw value is in [Drone.unknownMode].
  unknown('');

  const DroneMode(this.wire);
  final String wire;

  static DroneMode fromWire(String? s) => _byWire(values, (v) => v.wire, s, unknown);

  /// On the ground and fine: docked or landed.
  bool get isGrounded => this == docked || this == landed;

  /// In the air (or about to be): what *Alles landen* and *Verbinding
  /// verbreken* make sense for.
  bool get isFlying => !(isGrounded || this == lost || this == crashed);

  /// A failure: the card shows what is broken, the map marks the drone.
  bool get isFailure => this == fault || this == crashed || this == emergencyLanding || this == lost;

  /// Out of the mission until reset: nothing left to break.
  bool get isOut => this == crashed || this == lost;
}

/// `person.status`.
enum PersonStatus {
  trapped('TRAPPED'),

  /// Found, but does not follow an escort: waits for the firefighters.
  unresponsive('UNRESPONSIVE'),
  escorted('ESCORTED'),
  safe('SAFE'),
  unknown('');

  const PersonStatus(this.wire);
  final String wire;

  static PersonStatus fromWire(String? s) => _byWire(values, (v) => v.wire, s, unknown);

  /// Still in the building and not on the way out.
  bool get needsRescue => this == trapped || this == unresponsive;
}

/// `alert.level`. Unknown levels are shown as info.
enum AlertLevel {
  info('info'),
  warning('warning'),
  critical('critical');

  const AlertLevel(this.wire);
  final String wire;

  static AlertLevel fromWire(String? s) => _byWire(values, (v) => v.wire, s, info);
}

/// `alert.code` (contract #38). Unknown codes parse to null.
enum AlertCode {
  droneFault('DRONE_FAULT'),
  droneLost('DRONE_LOST'),
  noSafeExit('NO_SAFE_EXIT'),
  commandRejected('COMMAND_REJECTED');

  const AlertCode(this.wire);
  final String wire;

  static AlertCode? fromWire(String? s) {
    for (final v in values) {
      if (v.wire == s) return v;
    }
    return null;
  }
}

/// `hazard.type`.
enum HazardType {
  fire('fire'),
  smoke('smoke'),
  heat('heat'),
  gas('gas'),
  unknown('');

  const HazardType(this.wire);
  final String wire;

  static HazardType fromWire(String? s) => _byWire(values, (v) => v.wire, s, unknown);
}

/// `route.kind`.
enum RouteKind {
  escort('escort'),
  firefighter('firefighter'),
  unknown('');

  const RouteKind(this.wire);
  final String wire;

  static RouteKind fromWire(String? s) => _byWire(values, (v) => v.wire, s, unknown);
}

/// `command.type` (client → server).
enum CommandType {
  startMapping('start_mapping'),
  approveMap('approve_map'),
  triggerAlarm('trigger_alarm'),
  ignite('ignite'),
  landAll('land_all'),
  cutLink('cut_link'),
  injectFault('inject_fault'),
  reset('reset');

  const CommandType(this.wire);
  final String wire;

  /// The phase in which the backend accepts this command
  /// (`backend/Simulation/PhaseMachine.cs`); null = any phase.
  Phase? get requiredPhase => switch (this) {
    startMapping => Phase.preMapping,
    approveMap => Phase.mappingComplete,
    triggerAlarm => Phase.readyForEmergency,
    ignite || landAll || cutLink || injectFault || reset => null,
  };
}

/// `command.fault` of `inject_fault`: the part the jury breaks.
enum InjectFault {
  motor('motor'),
  ranger('ranger'),
  flow('flow'),
  tempSensor('temp_sensor'),
  batteryDrain('battery_drain'),
  batteryEmpty('battery_empty');

  const InjectFault(this.wire);
  final String wire;
}
