// Local mock of the backend: sends one `map` (the Penta ground floor), then
// `state` at 10 Hz. One scripted scenario runs through every drone mode:
//   cf1  launch, map, scan the fire, escort the trapped person out, return, dock
//   cf2  launch, map, guide firefighters from an exit to the fire, battery low, land on the floor
//   cf3  launch, map, inspect the glass facade, return, dock
// `cut_link` (with droneId) makes a drone LOST, `land_all` lands every flying
// drone, `reset` restarts. The scenario restarts by itself when it is done.
import mapJson from '../../../shared/map.json';
import { cellOf, planPath, roomPoint } from './planner';
import { MockHazards } from './mockHazards';
import { CELL, type Alert, type Command, type Drone, type DroneMode, type Hazard, type Person, type Phase, type Route, type SimMap, type SimState } from '../types';

export interface Handlers {
  onMap: (map: SimMap) => void;
  onState: (state: SimState) => void;
  onAlert: (alert: Alert) => void;
}

type P2 = [number, number];
type Vec3 = [number, number, number];

const FLY_Z = 1.2;
const SPEED = 1.0; // m/s while mapping
const CLIMB = 0.5; // m/s vertical
const TICK_MS = 100; // 10 Hz
const FIRE_AT_S = 15;
const SMOKE_IN_ATRIUM_S = FIRE_AT_S + 8;
const GAS_AT_S = 25;
const ESCORT_SPEED = 0.6; // walking pace
const LED = { off: '#000000', map: '#00aaff', scan: '#ff4400', escort: '#22c55e', guide: '#8b5cf6', window: '#14b8a6' };

const OPEN_SPACES = new Set(['corridor', 'atrium', 'lobby']);

// ---------- paths ----------

const dist3 = (a: Vec3, b: Vec3) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);

function polyLen(path: Vec3[], closed: boolean) {
  let l = 0;
  for (let i = 0; i < path.length - (closed ? 0 : 1); i++) l += dist3(path[i], path[(i + 1) % path.length]);
  return l;
}

/** Position and heading at distance d along a polyline (closed loops wrap). */
function samplePath(path: Vec3[], d: number, closed: boolean): { p: Vec3; yaw: number | null } {
  if (path.length === 1) return { p: path[0], yaw: null };
  const total = polyLen(path, closed);
  let rest = closed ? ((d % total) + total) % total : Math.max(0, Math.min(d, total));
  const n = closed ? path.length : path.length - 1;
  for (let i = 0; i < n; i++) {
    const a = path[i], b = path[(i + 1) % path.length];
    const l = dist3(a, b);
    if (rest <= l || i === n - 1) {
      const t = l === 0 ? 0 : Math.min(1, rest / l);
      const horiz = Math.hypot(b[0] - a[0], b[1] - a[1]) > 1e-3;
      return { p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t], yaw: horiz ? Math.atan2(b[1] - a[1], b[0] - a[0]) : null };
    }
    rest -= l;
  }
  return { p: path[path.length - 1], yaw: null };
}

// ---------- scripted drone timelines ----------

interface Leg {
  mode: DroneMode;
  led: string;
  t0: number;
  t1: number;
  /** pose at time t (seconds since the leg started) */
  at: (dt: number) => { p: Vec3; yaw: number | null };
}

/** Builds a drone's timeline leg by leg, keeping track of where it ends up. */
class Script {
  legs: Leg[] = [];
  t = 0;
  yaw = 0;
  constructor(public map: SimMap, public pos: Vec3) {}

  private push(mode: DroneMode, led: string, dur: number, at: Leg['at']) {
    this.legs.push({ mode, led, t0: this.t, t1: this.t + dur, at });
    const end = at(dur);
    this.pos = end.p;
    if (end.yaw !== null) this.yaw = end.yaw;
    this.t += dur;
    return this;
  }

  hold(mode: DroneMode, dur: number, led = LED.off) {
    const p = this.pos;
    return this.push(mode, led, dur, () => ({ p, yaw: null }));
  }

  /** straight line (take off, climb, land) */
  line(mode: DroneMode, to: Vec3, speed: number, led = LED.off) {
    const path = [this.pos, to];
    return this.push(mode, led, dist3(this.pos, to) / speed, (dt) => samplePath(path, dt * speed, false));
  }

  /** planned flight over the walkable grid at height z */
  fly(mode: DroneMode, to: P2, speed: number, led = LED.off, z = FLY_Z) {
    const pts = planPath(this.map, [this.pos[0], this.pos[1]], to);
    const path: Vec3[] = [this.pos, ...pts.map(([x, y]) => [x, y, z] as Vec3)];
    return this.push(mode, led, polyLen(path, false) / speed, (dt) => samplePath(path, dt * speed, false));
  }

  /** a closed tour flown for `dur` seconds */
  loop(mode: DroneMode, path: Vec3[], dur: number, speed: number, led = LED.off) {
    return this.push(mode, led, dur, (dt) => samplePath(path, dt * speed, true));
  }

  /** circle around a point, facing along the circle */
  orbit(mode: DroneMode, c: P2, r: number, dur: number, led = LED.off) {
    const z = this.pos[2];
    const a0 = Math.atan2(this.pos[1] - c[1], this.pos[0] - c[0]);
    const w = 0.6; // rad/s
    // first slide onto the circle
    this.line(mode, [c[0] + Math.cos(a0) * r, c[1] + Math.sin(a0) * r, z], 0.8, led);
    return this.push(mode, led, dur, (dt) => {
      const a = a0 + w * dt;
      return { p: [c[0] + Math.cos(a) * r, c[1] + Math.sin(a) * r, z], yaw: a + Math.PI / 2 };
    });
  }

  evaluate(t: number): { mode: DroneMode; led: string; p: Vec3; yaw: number } {
    let yaw = 0;
    for (const leg of this.legs) {
      const tt = Math.min(t, leg.t1) - leg.t0;
      const r = leg.at(Math.max(0, tt));
      if (r.yaw !== null) yaw = r.yaw;
      if (t < leg.t1) return { mode: leg.mode, led: leg.led, p: r.p, yaw };
    }
    const last = this.legs[this.legs.length - 1];
    const r = last.at(last.t1 - last.t0);
    return { mode: this.final, led: LED.off, p: r.p, yaw };
  }

  final: DroneMode = 'DOCKED';
}

/** A closed tour over the rooms closest to this dock. */
function buildTours(map: SimMap): Vec3[][] {
  const rooms = map.rooms.filter((r) => !OPEN_SPACES.has(r.id) && !r.id.startsWith('stair'));
  const pts = rooms.map((r) => roomPoint(map, r)).filter((p): p is P2 => !!p);
  const docks = map.docks.slice(0, 3);
  const groups: P2[][] = docks.map(() => []);
  for (const p of pts) {
    let best = 0;
    docks.forEach((d, i) => { if (Math.hypot(d.x - p[0], d.y - p[1]) < Math.hypot(docks[best].x - p[0], docks[best].y - p[1])) best = i; });
    groups[best].push(p);
  }
  const atrium = map.rooms.find((r) => r.id === 'atrium');
  const atriumPt = atrium ? roomPoint(map, atrium) : null;
  return docks.map((d, i) => {
    const home: P2 = [d.x, d.y];
    const stops = groups[i].sort((a, b) => Math.atan2(a[1] - d.y, a[0] - d.x) - Math.atan2(b[1] - d.y, b[0] - d.x));
    if (i === 0 && atriumPt) stops.push(atriumPt);
    const path: Vec3[] = [[d.x, d.y, FLY_Z]];
    let cur = home;
    for (const s of [...stops, home]) {
      for (const p of planPath(map, cur, s)) path.push([p[0], p[1], FLY_Z]);
      cur = s;
    }
    return path;
  });
}

const pathLen2 = (from: P2, pts: P2[]) => pts.reduce((acc, p, i) => acc + Math.hypot(p[0] - (i ? pts[i - 1][0] : from[0]), p[1] - (i ? pts[i - 1][1] : from[1])), 0);

function nearestExit(map: SimMap, from: P2): P2 {
  let best: P2 = from, bl = Infinity;
  for (const [cx, cy] of map.exits) {
    const e: P2 = [(cx + 0.5) * map.cellSize, (cy + 0.5) * map.cellSize];
    const l = pathLen2(from, planPath(map, from, e));
    if (l < bl) { bl = l; best = e; }
  }
  return best;
}

/** A floor cell right next to the glass facade, closest to a point. */
function windowSpot(map: SimMap, near: P2): P2 | null {
  const { width: W, height: H, cellSize: cs } = map;
  let best: P2 | null = null, bd = Infinity;
  for (let cy = 1; cy < H - 1; cy++)
    for (let cx = 1; cx < W - 1; cx++) {
      if (map.cells[cy * W + cx] !== CELL.WINDOW) continue;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        // two cells in from the glass, so the drone hovers just inside
        const x = cx + dx * 2, y = cy + dy * 2;
        if (map.cells[y * W + x] !== CELL.FLOOR || map.cells[(cy + dy) * W + cx + dx] !== CELL.FLOOR) continue;
        const p: P2 = [(x + 0.5) * cs, (y + 0.5) * cs];
        const d = Math.hypot(p[0] - near[0], p[1] - near[1]);
        if (d < bd) { bd = d; best = p; }
      }
    }
  return best;
}

interface Scenario {
  scripts: Script[];
  firePt: P2;
  fireCell: [number, number];
  fireRoomName: string;
  smokeCell: [number, number] | null;
  gasCell: [number, number] | null;
  person: { start: P2; foundAt: number; escortT0: number; escortT1: number; path: Vec3[]; exit: P2 };
  guide: { t0: number; t1: number; path: P2[] } | null;
  lowBatteryAt: number;
  end: number;
}

function buildScenario(map: SimMap): Scenario {
  const tours = buildTours(map);
  const docks = map.docks.slice(0, 3);
  const bigRooms = map.rooms.filter((r) => r.id.startsWith('room')).sort((a, b) => b.cells.length - a.cells.length);
  const fireRoom = bigRooms[0];
  const gasPt = bigRooms[1] ? roomPoint(map, bigRooms[1]) : null;
  const firePt: P2 = (fireRoom && roomPoint(map, fireRoom)) || [map.width * map.cellSize / 2, map.height * map.cellSize / 2];
  const fireCell = cellOf(map, firePt[0], firePt[1]);
  const pc = fireRoom?.cells.find((c, i, all) => i >= Math.floor(all.length * 0.15) && map.cells[c[1] * map.width + c[0]] === CELL.FLOOR) ?? fireCell;
  const personPt: P2 = [(pc[0] + 0.5) * map.cellSize, (pc[1] + 0.5) * map.cellSize];
  const atrium = map.rooms.find((r) => r.id === 'atrium');
  const atriumPt = atrium ? roomPoint(map, atrium) : null;

  const start = (i: number): Script => {
    const d = docks[i];
    return new Script(map, [d.x, d.y, d.z]);
  };
  const launch = (s: Script, at: number) => {
    s.hold('DOCKED', at - s.t).line('LAUNCHING', [s.pos[0], s.pos[1], FLY_Z], CLIMB);
  };
  const goHome = (s: Script, i: number) => {
    const d = docks[i];
    s.fly('RETURNING', [d.x, d.y], 1.2).line('RETURNING', [d.x, d.y, d.z + 0.25], CLIMB).line('LANDING', [d.x, d.y, d.z], 0.15);
  };

  // cf1: map, scan the fire, escort the person out, back to the dock
  const s1 = start(0);
  launch(s1, 2);
  s1.loop('MAPPING', tours[0], FIRE_AT_S + 5 - s1.t, SPEED, LED.map);
  s1.fly('SCANNING', firePt, 1.2, LED.scan).orbit('SCANNING', firePt, 0.9, 5, LED.scan);
  const foundAt = s1.t;
  s1.fly('SCANNING', personPt, 0.8, LED.scan).hold('ESCORTING_PERSON', 2, LED.escort);
  const exit = nearestExit(map, personPt);
  const escortT0 = s1.t;
  const escortPath: Vec3[] = [s1.pos, ...planPath(map, personPt, exit).map(([x, y]) => [x, y, FLY_Z] as Vec3)];
  s1.fly('ESCORTING_PERSON', exit, ESCORT_SPEED, LED.escort);
  const escortT1 = s1.t;
  s1.hold('ESCORTING_PERSON', 2.5, LED.escort);
  goHome(s1, 0);

  // cf2: map, then lead firefighters from the exit closest to the fire, battery runs low, lands on the floor
  const s2 = start(1);
  launch(s2, 4);
  s2.loop('MAPPING', tours[1], 30 - s2.t, SPEED, LED.map);
  const fireExit = nearestExit(map, firePt);
  s2.fly('MAPPING', fireExit, 1.2, LED.map).hold('GUIDING_FIREFIGHTERS', 3, LED.guide);
  const guideT0 = s2.t;
  const guidePath = planPath(map, fireExit, firePt);
  s2.fly('GUIDING_FIREFIGHTERS', firePt, 0.8, LED.guide);
  const guideT1 = s2.t;
  s2.hold('GUIDING_FIREFIGHTERS', 3, LED.guide);
  const lowBatteryAt = s2.t;
  s2.line('LANDING', [s2.pos[0], s2.pos[1], 0], 0.35);
  s2.final = 'LANDED';

  // cf3: map, inspect the glass facade, back to the dock
  const s3 = start(2);
  launch(s3, 6);
  s3.loop('MAPPING', tours[2], 26 - s3.t, SPEED, LED.map);
  const win = windowSpot(map, [docks[2].x, docks[2].y]) ?? atriumPt;
  if (win) s3.fly('MAPPING', win, 1.2, LED.map).hold('WINDOW_INSPECTION', 7, LED.window);
  goHome(s3, 2);

  const scripts = [s1, s2, s3];
  return {
    scripts,
    firePt,
    fireCell,
    fireRoomName: fireRoom?.name ?? 'het gebouw',
    smokeCell: atriumPt ? cellOf(map, atriumPt[0], atriumPt[1]) : null,
    gasCell: gasPt ? cellOf(map, gasPt[0], gasPt[1]) : null,
    person: { start: personPt, foundAt, escortT0, escortT1, path: escortPath, exit },
    guide: { t0: guideT0, t1: guideT1, path: guidePath },
    lowBatteryAt,
    end: Math.max(...scripts.map((s) => s.t)) + 8,
  };
}

// ---------- the mock backend ----------

export function startMock(h: Handlers): { stop: () => void; send: (cmd: Command) => void } {
  const map = mapJson as unknown as SimMap;
  const sc = buildScenario(map);
  const ids = sc.scripts.map((_, i) => `cf${i + 1}`);
  const floorCells = map.cells.reduce((n, c) => (c === CELL.WALL || c === CELL.OUTSIDE ? n : n + 1), 0);
  const known = new Set<number>();
  const hz = new MockHazards(map);
  let lastT = 0;
  /** drones whose link was cut: frozen pose at that time */
  const lost = new Map<string, { p: Vec3; yaw: number }>();
  /** land_all: time it was sent, and each flying drone's pose at that moment */
  let landAll: { t: number; from: Map<string, { p: Vec3; yaw: number }>; docked: Set<string> } | null = null;
  const fired = new Set<string>();
  let t0 = performance.now();
  let tick = 0;

  h.onMap(map);
  h.onAlert({ level: 'info', text: 'Mock mode: lokale simulatie actief' });

  const once = (key: string, a: Alert) => {
    if (fired.has(key)) return;
    fired.add(key);
    h.onAlert(a);
  };

  const restart = () => {
    hz.reset();
    lastT = 0;
    known.clear();
    lost.clear();
    landAll = null;
    fired.clear();
    t0 = performance.now();
  };

  const battery = (i: number, t: number) => (i === 1 ? Math.max(0.12, 0.95 - t * 0.0125) : Math.max(0.2, 0.98 - t * 0.003));

  const droneAt = (i: number, t: number): Drone => {
    const id = ids[i];
    const sensors = { tempC: 21, coPpm: 0 };
    const base = { id, battery: battery(i, t), sensors };
    const l = lost.get(id);
    if (l) return { ...base, mode: 'LOST', x: l.p[0], y: l.p[1], z: l.p[2], yaw: l.yaw, led: LED.off, linkOk: false };
    const ev = sc.scripts[i].evaluate(t);
    if (landAll) {
      const from = landAll.from.get(id);
      if (from) {
        const z = Math.max(0, from.p[2] - (t - landAll.t) * 0.35);
        return { ...base, mode: z > 0 ? 'LANDING' : 'LANDED', x: from.p[0], y: from.p[1], z, yaw: from.yaw, led: LED.off, linkOk: true };
      }
      if (landAll.docked.has(id)) {
        // was docked when land_all came in: stays docked
        const d = map.docks[i];
        return { ...base, mode: 'DOCKED', x: d.x, y: d.y, z: d.z, yaw: 0, led: LED.off, linkOk: true };
      }
    }
    return { ...base, mode: ev.mode, x: ev.p[0], y: ev.p[1], z: ev.p[2], yaw: ev.yaw, led: ev.led, linkOk: true };
  };

  const personAt = (t: number): Person => {
    const ps = sc.person;
    const discovered = t > ps.foundAt;
    if (t < ps.escortT0) return { id: 'p1', x: ps.start[0], y: ps.start[1], status: 'TRAPPED', discovered, priority: 1 };
    if (t < ps.escortT1 + 1.5) {
      // walks about a meter behind the drone
      const { p } = samplePath(ps.path, (t - ps.escortT0) * ESCORT_SPEED - 1.0, false);
      return { id: 'p1', x: p[0], y: p[1], status: 'ESCORTED', discovered, priority: 1 };
    }
    return { id: 'p1', x: ps.exit[0], y: ps.exit[1], status: 'SAFE', discovered, priority: 1 };
  };

  const step = () => {
    let t = (performance.now() - t0) / 1000;
    if (t > sc.end && !landAll) {
      restart();
      h.onAlert({ level: 'info', text: 'Mock scenario herstart' });
      t = 0;
    }
    tick++;
    const drones = ids.map((_, i) => droneAt(i, t));

    // mark cells near flying drones as known
    const r = Math.ceil(1.5 / map.cellSize);
    for (const d of drones) {
      if (d.mode === 'DOCKED' || d.mode === 'LANDED' || d.mode === 'LOST') continue;
      const cx = Math.floor(d.x / map.cellSize), cy = Math.floor(d.y / map.cellSize);
      for (let y = cy - r; y <= cy + r; y++)
        for (let x = cx - r; x <= cx + r; x++)
          if (x >= 0 && y >= 0 && x < map.width && y < map.height) known.add(y * map.width + x);
    }

    // the scripted fire, smoke drifting into the atrium and a gas leak; the grid sim does the rest
    const dt = Math.min(0.5, Math.max(0, t - lastT));
    if (lastT <= FIRE_AT_S && t > FIRE_AT_S) hz.ignite(sc.fireCell, 0.5);
    if (lastT <= SMOKE_IN_ATRIUM_S && t > SMOKE_IN_ATRIUM_S && sc.smokeCell) hz.smokeSources.push({ cell: sc.smokeCell, rate: 0.6 });
    if (lastT <= GAS_AT_S && t > GAS_AT_S && sc.gasCell) hz.gasSources.push({ cell: sc.gasCell, rate: 0.5 });
    lastT = t;
    hz.advance(dt);
    hz.detect(drones);
    const hazards: Hazard[] = hz.hazards();
    if (t > FIRE_AT_S) {
      once('fire', { level: 'critical', text: `Brand gedetecteerd in ${sc.fireRoomName}` });
    }
    const person = personAt(t);
    if (person.discovered) once('person', { level: 'critical', text: `Persoon gevonden in ${sc.fireRoomName}`, targetId: 'p1' });
    if (person.status === 'SAFE') once('safe', { level: 'info', text: 'Persoon veilig buiten', targetId: 'p1' });
    if (!landAll && t > sc.lowBatteryAt && !lost.has('cf2')) once('battery', { level: 'warning', text: 'cf2: batterij laag, landt op de vloer', targetId: 'cf2' });

    const routes: Route[] = [];
    if (person.status === 'ESCORTED' && drones[0].mode === 'ESCORTING_PERSON') {
      routes.push({ id: 'r1', kind: 'escort', droneId: 'cf1', points: [[person.x, person.y], ...sc.person.path.slice(1).map((p) => [p[0], p[1]] as P2)] });
    }
    if (sc.guide && t > sc.guide.t0 - 3 && t < sc.guide.t1 + 3 && drones[1].mode === 'GUIDING_FIREFIGHTERS') {
      routes.push({ id: 'r2', kind: 'firefighter', droneId: 'cf2', points: sc.guide.path });
    }

    const phase: Phase = landAll ? 'LANDING_ALL' : t < 2 ? 'PRE_MAPPING' : t < FIRE_AT_S ? 'MAPPING' : 'ALARM';

    h.onState({
      tick,
      phase,
      coverage: Math.min(1, known.size / floorCells),
      knownCells: [...known],
      drones,
      hazards,
      persons: [person],
      routes,
    });
  };

  const timer = setInterval(step, TICK_MS);
  step();

  const send = (cmd: Command) => {
    const t = (performance.now() - t0) / 1000;
    if (cmd.type === 'ignite' && cmd.cell) {
      hz.ignite(cmd.cell, 0.8);
    } else if (cmd.type === 'cut_link' && cmd.droneId) {
      const i = ids.indexOf(cmd.droneId);
      if (i >= 0 && !lost.has(cmd.droneId)) {
        const d = droneAt(i, t);
        lost.set(cmd.droneId, { p: [d.x, d.y, d.z], yaw: d.yaw });
        h.onAlert({ level: 'critical', text: `${cmd.droneId}: verbinding verloren`, targetId: cmd.droneId });
      }
    } else if (cmd.type === 'land_all') {
      if (!landAll) {
        const from = new Map<string, { p: Vec3; yaw: number }>();
        const docked = new Set<string>();
        ids.forEach((id, i) => {
          const d = droneAt(i, t);
          if (d.mode === 'DOCKED') docked.add(id);
          else if (d.mode !== 'LANDED' && d.mode !== 'LOST') from.set(id, { p: [d.x, d.y, d.z], yaw: d.yaw });
        });
        landAll = { t, from, docked };
      }
    } else if (cmd.type === 'reset') {
      restart();
    }
    if (cmd.type !== 'ignite') h.onAlert({ level: 'info', text: `Mock command: ${cmd.type}` });
  };

  return { stop: () => clearInterval(timer), send };
}
