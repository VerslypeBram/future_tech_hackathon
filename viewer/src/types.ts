// Shared contract types (see issue #12 and /shared/README.md).
// Units are meters. x, y = floor plane, z = height.

// 5 = outside the building: not walkable, not drawn (shared/README.md)
export const CELL = { FLOOR: 0, WALL: 1, DOOR: 2, WINDOW: 3, EXIT: 4, OUTSIDE: 5 } as const;
export type CellType = (typeof CELL)[keyof typeof CELL];

export type GridPos = [number, number];

export interface Room {
  id: string;
  name: string;
  cells: GridPos[];
  /** optional: open to the floors above/below (an atrium void), no floor drawn */
  void?: boolean;
}

export interface Dock {
  id: string;
  x: number;
  y: number;
  z: number;
}

/** Optional, visual: a straight stair flight from `from` (height z0) to `to` (height z1), `width` wide. Its cells are walls in the grid. */
export interface Stair {
  id: string;
  kind: 'seating' | 'stair';
  from: [number, number];
  to: [number, number];
  width: number;
  z0: number;
  z1: number;
}

export interface SimMap {
  /** optional, e.g. "Penta P.0" */
  name?: string;
  /** optional floor level (0 = ground floor), for multi-floor maps later */
  floor?: number;
  /** optional world position (meters) of the grid's (0, 0) corner, to stack floors that use different grids */
  originX?: number;
  originY?: number;
  width: number;
  height: number;
  cellSize: number;
  cells: number[];
  rooms: Room[];
  exits: GridPos[];
  docks: Dock[];
  stairs?: Stair[];
  /** optional, visual: clean wall segments [x1, y1, x2, y2] in meters, vectorized from the plan */
  walls?: number[][];
  /** optional, visual: building outline (counter-clockwise, meters), vectorized from the plan */
  outline?: [number, number][];
}

export type Phase =
  | 'PRE_MAPPING'
  | 'MAPPING'
  | 'MAPPING_COMPLETE'
  | 'READY_FOR_EMERGENCY'
  | 'ALARM'
  | 'LANDING_ALL';

export type DroneMode =
  | 'DOCKED'
  | 'LAUNCHING'
  | 'MAPPING'
  | 'SCANNING'
  | 'ESCORTING_PERSON'
  | 'GUIDING_FIREFIGHTERS'
  | 'WINDOW_INSPECTION'
  | 'RETURNING'
  | 'LANDING'
  | 'LANDED'
  | 'LOST';

export interface Drone {
  id: string;
  mode: DroneMode;
  x: number;
  y: number;
  z: number;
  yaw: number;
  battery: number;
  led: string;
  linkOk: boolean;
  sensors?: { tempC: number; coPpm: number };
  /** optional (mock): the floor this drone is on when it is not the live map's floor */
  floor?: number;
}

export interface Hazard {
  cell: GridPos;
  type: 'fire' | 'smoke' | 'heat' | 'gas';
  intensity: number;
  discovered: boolean;
}

export interface Person {
  id: string;
  x: number;
  y: number;
  status: 'TRAPPED' | 'ESCORTED' | 'SAFE';
  discovered: boolean;
  priority: number;
}

export interface Route {
  id: string;
  kind: 'escort' | 'firefighter';
  droneId?: string;
  points: [number, number][];
}

export interface SimState {
  tick: number;
  phase: Phase;
  coverage: number;
  knownCells: number[];
  /** optional (mock): scanned cells of the other floors, keyed by floor number */
  knownByFloor?: Record<string, number[]>;
  /** live: the drones were sent home during mapping ("terug naar dock") and wait for `resume` */
  paused?: boolean;
  /** optional (mock): ids of the fire/smoke detectors that went off (see detectorsOf in building.ts) */
  detectorsTripped?: string[];
  drones: Drone[];
  hazards: Hazard[];
  persons: Person[];
  routes: Route[];
}

export interface Alert {
  level: 'info' | 'warning' | 'critical';
  text: string;
  targetId?: string;
}

export interface Command {
  type: 'start_mapping' | 'approve_map' | 'trigger_alarm' | 'ignite' | 'extinguish' | 'land_all' | 'return_home' | 'resume' | 'clear_map' | 'cut_link' | 'reset';
  cell?: GridPos;
  droneId?: string;
}

/** World (x, y, z) -> three.js (x, z, -y). */
export function toThree(x: number, y: number, z: number): [number, number, number] {
  return [x, z, -y];
}

/** Center of grid cell (cx, cy) in world meters. */
export function cellCenter(map: SimMap, cx: number, cy: number): [number, number] {
  return [(cx + 0.5) * map.cellSize, (cy + 0.5) * map.cellSize];
}
