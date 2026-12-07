"""Simulated hardware faults (issue #39). Names match shared/schemas/command.json `fault`.

A fault is switched on with `FlightCore.inject_fault(name)` (the bridge does this for a
`drone_cmd inject_fault`) and shows up in `telemetry.faults` as a label like `motor_m2`.
"""

MOTOR = "motor"                  # one motor stops giving thrust
RANGER = "ranger"                # Multi-ranger: a direction reads null or is stuck
FLOW = "flow"                    # Flow deck: flowZ null, height estimate drifts, drone lands
TEMP_SENSOR = "temp_sensor"      # temperature sensor broken (only reported, nothing flies differently)
BATTERY_DRAIN = "battery_drain"  # battery drains 10x faster
BATTERY_EMPTY = "battery_empty"  # battery is empty: motors stop

FAULT_NAMES = (MOTOR, RANGER, FLOW, TEMP_SENSOR, BATTERY_DRAIN, BATTERY_EMPTY)

FAILED_MOTOR = 1                 # index into the motor layout: M2 (back-right)
BATTERY_DRAIN_FACTOR = 10.0
EMERGENCY_MIN_HEIGHT = 0.5       # m above the surface: lower than this a motor failure is a crash
EMERGENCY_DESCENT_SPEED = 1.0    # m/s of a controlled emergency landing
FLOW_LAND_DESCENT_SPEED = 0.4    # m/s, slow because the height estimate can't be trusted
FLOW_DRIFT_RATE = 0.04           # m/s the height estimate drifts away without the Flow deck
FLOW_DRIFT_MAX = 0.6             # m

RANGER_DIRECTIONS = ("front", "back", "left", "right", "up")
RANGER_NULL, RANGER_STUCK = "null", "stuck"

# Smoke from this intensity (state.hazards[].intensity) makes the decks unreliable, see sim/decks.py
SMOKE_MIN_INTENSITY = 0.5
