"""Physical parameters of the simulated drone.

Two presets: CRAZYFLIE_21 (default, matches the school drones: Crazyflie 2.1
with AI deck + Flow deck v2) and CRAZYFLIE_21_BRUSHLESS (the original plan).
Values are approximations. They only need to be plausible: the simulation is
for visualisation, not for system identification.
"""

from dataclasses import dataclass

GRAVITY = 9.81  # m/s^2

# Simulation rates (same split as the Crazyflie firmware: attitude 500 Hz, position 100 Hz)
INNER_RATE_HZ = 500
OUTER_RATE_HZ = 100


@dataclass(frozen=True)
class CrazyflieParams:
    mass: float = 0.039                 # kg, take-off weight incl. battery (and decks)
    arm_length: float = 0.05            # m, motor to centre (X-configuration)
    inertia: tuple = (2.4e-5, 2.4e-5, 3.9e-5)  # kg*m^2 (Ixx, Iyy, Izz)
    max_motor_thrust: float = 0.20      # N per motor
    motor_tau: float = 0.02             # s, first-order motor response
    yaw_torque_coeff: float = 0.006     # m, yaw torque per N of motor thrust
    linear_drag: float = 0.01           # N per m/s

    # Battery
    battery_flight_time_s: float = 420.0  # full -> empty while flying (~7 min)
    battery_idle_ratio: float = 0.03      # drain when motors are off, relative to flying
    battery_charge_time_s: float = 600.0  # empty -> full on a dock

    # Docking
    dock_radius: float = 0.10           # m, horizontal distance that counts as "on the dock"
    ground_height: float = 0.03         # m, below this the drone counts as landed


# Crazyflie 2.1 (brushed) as on the school drones: 27 g + AI deck + Flow deck v2.
# Thrust/weight is low (~1.4), so the simulated drone is not agile; that is realistic.
CRAZYFLIE_21 = CrazyflieParams(
    mass=0.034,
    arm_length=0.046,
    inertia=(1.4e-5, 1.4e-5, 2.2e-5),
    max_motor_thrust=0.12,
    battery_flight_time_s=300.0,  # ~5 min with decks
)

# Crazyflie 2.1 Brushless: the original plan, kept as an option.
CRAZYFLIE_21_BRUSHLESS = CrazyflieParams()

DEFAULT_PARAMS = CRAZYFLIE_21
