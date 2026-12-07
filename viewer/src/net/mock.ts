// Local mock of the backend: sends one `map` (the Penta ground floor), then
// `state` at 10 Hz with drones touring the rooms and a fire that starts after a while.
import mapJson from '../../../shared/map.json';
import { cellOf, planPath, roomPoint } from './planner';
import type { Alert, Command, Drone, DroneMode, Hazard, Phase, SimMap, SimState } from '../types';

export interface Handlers {
  onMap: (map: SimMap) => void;
  onState: (state: SimState) => void;
  onAlert: (alert: Alert) => void;
}

type Vec3 = [number, number, number];

interface MockDrone {
  id: string;
  dock: Vec3;
  path: Vec3[]; // loop, world meters
  launchAt: number; // seconds
}

const FLY_Z = 1.2;
const SPEED = 1.0; // m/s
const TICK_MS = 100; // 10 Hz

const OPEN_SPACES = new Set(['corridor', 'atrium', 'lobby']);

/** Splits the rooms over the docks and plans a closed tour per drone. */
function buildDrones(map: SimMap): MockDrone[] {
  const rooms = map.rooms.filter((r) => !OPEN_SPACES.has(r.id) && !r.id.startsWith('stair'));
  const pts = rooms.map((r) => roomPoint(map, r)).filter((p): p is [number, number] => !!p);
  const docks = map.docks.slice(0, 3);
  const groups: [number, number][][] = docks.map(() => []);
  // nearest dock wins, so each drone covers its own part of the floor
  for (const p of pts) {
    let best = 0;
    docks.forEach((d, i) => { if (Math.hypot(d.x - p[0], d.y - p[1]) < Math.hypot(docks[best].x - p[0], docks[best].y - p[1])) best = i; });
    groups[best].push(p);
  }
  const atrium = map.rooms.find((r) => r.id === 'atrium');
  const atriumPt = atrium ? roomPoint(map, atrium) : null;
  return docks.map((d, i) => {
    const home: [number, number] = [d.x, d.y];
    // visit rooms in angular order around the dock
    const stops = groups[i].sort((a, b) => Math.atan2(a[1] - d.y, a[0] - d.x) - Math.atan2(b[1] - d.y, b[0] - d.x));
    if (i === 0 && atriumPt) stops.push(atriumPt);
    const path: Vec3[] = [[d.x, d.y, FLY_Z]];
    let cur = home;
    for (const s of [...stops, home]) {
      for (const p of planPath(map, cur, s)) path.push([p[0], p[1], FLY_Z]);
      cur = s;
    }
    return { id: `cf${i + 1}`, dock: [d.x, d.y, d.z] as Vec3, path, launchAt: 2 + i * 2 };
  });
}

const FIRE_AT_S = 15;

function segLen(a: Vec3, b: Vec3) {
  return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
}

/** Position and heading along a closed polyline at distance d. */
function samplePath(path: Vec3[], d: number): { p: Vec3; yaw: number } {
  const lens = path.map((p, i) => segLen(p, path[(i + 1) % path.length]));
  const total = lens.reduce((a, b) => a + b, 0);
  let rest = ((d % total) + total) % total;
  for (let i = 0; i < path.length; i++) {
    const a = path[i], b = path[(i + 1) % path.length];
    if (rest <= lens[i] || i === path.length - 1) {
      const t = lens[i] === 0 ? 0 : rest / lens[i];
      return {
        p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t],
        yaw: Math.atan2(b[1] - a[1], b[0] - a[0]),
      };
    }
    rest -= lens[i];
  }
  return { p: path[0], yaw: 0 };
}

function droneAt(md: MockDrone, t: number): Drone {
  const base = { id: md.id, battery: Math.max(0.2, 0.98 - t * 0.002), led: '#000000', linkOk: true };
  const sensors = { tempC: 21, coPpm: 0 };
  const launchDur = segLen(md.dock, md.path[0]) / 0.5;

  if (t < md.launchAt) {
    return { ...base, mode: 'DOCKED', x: md.dock[0], y: md.dock[1], z: md.dock[2], yaw: 0, sensors };
  }
  if (t < md.launchAt + launchDur) {
    const k = (t - md.launchAt) / launchDur;
    const [a, b] = [md.dock, md.path[0]];
    return { ...base, mode: 'LAUNCHING', x: a[0], y: a[1], z: a[2] + (b[2] - a[2]) * k, yaw: 0, sensors };
  }
  const { p, yaw } = samplePath(md.path, (t - md.launchAt - launchDur) * SPEED);
  const mode: DroneMode = t > FIRE_AT_S + 5 && md.id === 'cf1' ? 'SCANNING' : 'MAPPING';
  return { ...base, mode, x: p[0], y: p[1], z: p[2], yaw, led: mode === 'SCANNING' ? '#ff4400' : '#00aaff', sensors };
}

export function startMock(h: Handlers): { stop: () => void; send: (cmd: Command) => void } {
  const map = mapJson as unknown as SimMap;
  const DRONES = buildDrones(map);
  // scenario: fire in the largest classroom, a trapped person there, smoke drifting into the atrium
  const fireRoom = map.rooms.filter((r) => r.id.startsWith('room')).sort((a, b) => b.cells.length - a.cells.length)[0];
  const firePt = fireRoom ? roomPoint(map, fireRoom) : null;
  const fireCell: [number, number] = firePt ? cellOf(map, firePt[0], firePt[1]) : [0, 0];
  const personCell = fireRoom?.cells[Math.floor(fireRoom.cells.length * 0.15)] ?? fireCell;
  const atrium = map.rooms.find((r) => r.id === 'atrium');
  const atriumPt = atrium ? roomPoint(map, atrium) : null;
  const smokeCell: [number, number] | null = atriumPt ? cellOf(map, atriumPt[0], atriumPt[1]) : null;
  const floorCells = map.cells.reduce((n, c) => (c === 1 ? n : n + 1), 0);
  const known = new Set<number>();
  const extraFires: Hazard[] = [];
  let t0 = performance.now();
  let tick = 0;
  let fireAlerted = false;

  h.onMap(map);
  h.onAlert({ level: 'info', text: 'Mock mode: lokale simulatie actief' });

  const step = () => {
    const t = (performance.now() - t0) / 1000;
    tick++;
    const drones = DRONES.map((d) => droneAt(d, t));

    // mark cells near flying drones as known
    const r = Math.ceil(1.5 / map.cellSize);
    for (const d of drones) {
      if (d.mode === 'DOCKED') continue;
      const cx = Math.floor(d.x / map.cellSize), cy = Math.floor(d.y / map.cellSize);
      for (let y = cy - r; y <= cy + r; y++)
        for (let x = cx - r; x <= cx + r; x++)
          if (x >= 0 && y >= 0 && x < map.width && y < map.height) known.add(y * map.width + x);
    }

    const hazards: Hazard[] = [...extraFires];
    if (t > FIRE_AT_S) {
      hazards.push({ cell: fireCell, type: 'fire', intensity: Math.min(1, (t - FIRE_AT_S) / 20), discovered: t > FIRE_AT_S + 5 });
      // smoke rising into the atrium a bit later
      if (smokeCell && t > FIRE_AT_S + 8) {
        hazards.push({ cell: smokeCell, type: 'smoke', intensity: Math.min(1, (t - FIRE_AT_S - 8) / 15), discovered: true });
      }
      if (!fireAlerted) {
        fireAlerted = true;
        h.onAlert({ level: 'critical', text: `Brand gedetecteerd in ${fireRoom?.name ?? 'het gebouw'}` });
      }
    }

    const phase: Phase = t < 2 ? 'PRE_MAPPING' : t < FIRE_AT_S ? 'MAPPING' : 'ALARM';

    h.onState({
      tick,
      phase,
      coverage: Math.min(1, known.size / floorCells),
      knownCells: [...known],
      drones,
      hazards,
      persons: [{ id: 'p1', x: (personCell[0] + 0.5) * map.cellSize, y: (personCell[1] + 0.5) * map.cellSize, status: 'TRAPPED', discovered: t > FIRE_AT_S + 5, priority: 1 }],
      routes: [],
    });
  };

  const timer = setInterval(step, TICK_MS);
  step();

  const send = (cmd: Command) => {
    if (cmd.type === 'ignite' && cmd.cell) {
      extraFires.push({ cell: cmd.cell, type: 'fire', intensity: 0.8, discovered: true });
    } else if (cmd.type === 'reset') {
      extraFires.length = 0;
      known.clear();
      fireAlerted = false;
      t0 = performance.now();
    }
    h.onAlert({ level: 'info', text: `Mock command: ${cmd.type}` });
  };

  return { stop: () => clearInterval(timer), send };
}
