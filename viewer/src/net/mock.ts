// Local mock of the backend: sends one `map` (the Penta ground floor), then
// `state` at 10 Hz. Nothing happens by itself: every step is a command, the
// same ones the real backend takes (the viewer's control buttons send them).
//   start_mapping  the drones of every floor fly routes that see their whole floor (5x speed), dock again -> MAPPING_COMPLETE
//   approve_map    -> READY_FOR_EMERGENCY
//   extinguish     puts out every fire; patrolling drones and the lit door fly home
//   ignite         fire in a cell of the ground floor (smoke drifts into the atrium, a gas leak follows);
//                  a detector reached by fire or smoke goes off and sounds the alarm a few seconds later
//   trigger_alarm  ground floor: cf1 scans the fire and escorts the trapped person out around the fire,
//                  (drones never pass a closed door: they look through the glass next to it and
//                  measure the air coming under it instead)
//                  cf2 guides the firefighters to the fire room's door and keeps it lit; cf3, and cf1 after
//                  the escort, patrol the rest of the floor; other floors patrol theirs. All of it until
//                  land_all or reset, since the mock's fire never goes out
//   land_all, cut_link (droneId), reset
// Drones off the ground floor carry a `floor` and their floor's scan goes in `knownByFloor` (mock-only extras).
import mapJson from '../../../shared/map.json';
import { FLOORS, detectorsOf } from '../building';
import { cellOf, demoFireCell, planPath, roomPoint } from './planner';
import { MockHazards } from './mockHazards';
import { placeDoors, type Door } from '../scene/doors';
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
/** the scan is played fast-forward: at least this many times real speed... */
const MAP_SPEEDUP = 5;
/** ...and faster where needed, so every floor is scanned in about this many seconds */
const MAP_FLIGHT_S = 30;
/** seconds the drones of the other floors search their floor during an alarm */
/** s; drones keep patrolling while the fire burns (the mock's fire never goes out: until land all or reset) */
const PATROL_S = 1800;
/** seconds from the first detector going off to the automatic alarm */
const ALARM_DELAY_S = 4;
/** smoke this thick in a detector's cell sets it off */
const DETECT_SMOKE = 0.2;
/** the multiranger sees walls this far away, but not through them */
const SCAN_RANGE = 4.0;
/** after the first fire: smoke starts pouring into the atrium, then a gas leak */
const SMOKE_AFTER_S = 8;
const GAS_AFTER_S = 10;
const ESCORT_SPEED = 0.6; // walking pace
const LED = { off: '#000000', map: '#00aaff', scan: '#ff4400', escort: '#22c55e', door: '#ffffff', window: '#14b8a6' };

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

/** The part of an open path still ahead after distance d, as floor points. */
function pathAhead(path: Vec3[], d: number): P2[] {
  let rest = Math.max(0, d);
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i], b = path[i + 1];
    const l = dist3(a, b);
    if (rest <= l) {
      const t = l === 0 ? 0 : rest / l;
      return [[a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], ...path.slice(i + 1).map((p) => [p[0], p[1]] as P2)];
    }
    rest -= l;
  }
  const e = path[path.length - 1];
  return [[e[0], e[1]], [e[0], e[1]]];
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

  /** Drops every leg after the last one in `mode` (false if there is none), so a new ending can be added. */
  cutAfter(mode: DroneMode): boolean {
    let i = -1;
    this.legs.forEach((l, k) => { if (l.mode === mode) i = k; });
    if (i < 0) return false;
    const last = this.legs[i];
    this.legs = this.legs.slice(0, i + 1);
    this.t = last.t1;
    this.pos = last.at(last.t1 - last.t0).p;
    return true;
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
    return this.along(mode, planPath(this.map, [this.pos[0], this.pos[1]], to), speed, led, z);
  }

  /** fly along planned waypoints (e.g. a route around the fire) */
  along(mode: DroneMode, pts: P2[], speed: number, led = LED.off, z = FLY_Z) {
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

/**
 * A closed tour over the rooms closest to this dock, on the alarm plan: a room behind a
 * closed door is looked into from in front of its door instead.
 */
function buildTours(plan: AlarmPlan): Vec3[][] {
  const map = plan.map;
  const reach = reachOf(map);
  const rooms = map.rooms.filter((r) => !OPEN_SPACES.has(r.id) && !r.id.startsWith('stair'));
  const pts = rooms
    .map((r) => roomPoint(map, r))
    .filter((p): p is P2 => !!p && !!reach[cellOf(map, p[0], p[1])[1] * map.width + cellOf(map, p[0], p[1])[0]]);
  for (const st of plan.stops) {
    const [x, y] = cellOf(map, st.spot[0], st.spot[1]);
    if (reach[y * map.width + x]) pts.push(st.spot);
  }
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

/** True when no wall or outside cell lies strictly between (x0, y0) and (x1, y1) on the grid (Bresenham). */
function lineOfSight(map: SimMap, x0: number, y0: number, x1: number, y1: number): boolean {
  const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let err = dx + dy, x = x0, y = y0;
  while (x !== x1 || y !== y1) {
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x += sx; }
    if (e2 <= dx) { err += dx; y += sy; }
    if (x === x1 && y === y1) return true;
    const c = map.cells[y * map.width + x];
    if (c === CELL.WALL || c === CELL.OUTSIDE) return false;
  }
  return true;
}


/**
 * The plan the drones fly on: the traced floor plans show some rooms without a door, so
 * for each closed room the shortest way through its wall to the rest of the floor (at most 30
 * cells, 15 m: some plans trace solid blocks between rooms) is opened as a door. Only the mock's flying and scanning use this copy;
 * the viewer draws the plan as it is.
 */
const flightCache = new WeakMap<SimMap, SimMap>();
export function flightMapOf(map: SimMap): SimMap {
  const hit = flightCache.get(map);
  if (hit) return hit;
  const { width: W, height: H } = map;
  const cells = map.cells.slice();
  const fm: SimMap = { ...map, cells };
  const walk = (c: number) => c === CELL.FLOOR || c === CELL.DOOR || c === CELL.EXIT;
  const NB = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (let round = 0; round < 200; round++) {
    const closed = closedCells(fm);
    if (!closed.length) break;
    // reachable cells
    const isClosed = new Uint8Array(W * H);
    for (const i of closed) isClosed[i] = 1;
    // grow one closed room (the component of its first cell) through walls until open floor
    const start = closed[0];
    const comp: number[] = [start];
    const inComp = new Uint8Array(W * H);
    inComp[start] = 1;
    for (let k = 0; k < comp.length; k++) {
      const c = comp[k], x = c % W, y = (c - x) / W;
      for (const [dx, dy] of NB) {
        const nx = x + dx, ny = y + dy, j = ny * W + nx;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H || inComp[j] || !isClosed[j]) continue;
        inComp[j] = 1;
        comp.push(j);
      }
    }
    const prev = new Int32Array(W * H).fill(-1);
    const depth = new Uint8Array(W * H);
    let ring = comp.slice();
    for (const c of comp) prev[c] = c;
    let hitCell = -1;
    for (let d = 1; d <= 30 && ring.length && hitCell < 0; d++) {
      const next: number[] = [];
      for (const c of ring) {
        const x = c % W, y = (c - x) / W;
        for (const [dx, dy] of NB) {
          const nx = x + dx, ny = y + dy, j = ny * W + nx;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H || prev[j] >= 0) continue;
          const v = cells[j];
          if (walk(v) && !isClosed[j]) { prev[j] = c; hitCell = j; break; }
          if (v !== CELL.WALL && v !== CELL.WINDOW) continue; // never through the outside
          prev[j] = c;
          depth[j] = d;
          next.push(j);
        }
        if (hitCell >= 0) break;
      }
      ring = next;
    }
    if (hitCell < 0) {
      // walled in for good: leave it, the end of the scan adds it from the plan
      for (const c of comp) cells[c] = CELL.WALL;
      continue;
    }
    for (let c = prev[hitCell]; !inComp[c]; c = prev[c]) cells[c] = CELL.DOOR;
    closedCache.delete(fm);
  }
  // cells turned to wall above were only to stop the loop; put them back
  for (let i = 0; i < cells.length; i++) if (cells[i] === CELL.WALL && map.cells[i] !== CELL.WALL) cells[i] = map.cells[i];
  closedCache.delete(fm);
  flightCache.set(fm, fm);
  flightCache.set(map, fm);
  return fm;
}

/**
 * Scan routes that cover a floor: all drones of the floor share what is still unseen, and
 * the drone with the shortest route so far keeps flying to the nearest walkable cell nobody
 * has seen yet. That balances the work between them. "Seen" is the same line-of-sight scan
 * the mock does in flight, a bit shorter for margin. The last few percent (corners behind
 * corners) are only left out when COVER_DONE is below 1.
 */
const COVER_DONE = 1;

/** Walkable cells no drone can get to from the docks: rooms the traced plan shows without a door. */
const closedCache = new WeakMap<SimMap, number[]>();
function closedCells(map: SimMap): number[] {
  const hit = closedCache.get(map);
  if (hit) return hit;
  const { width: W, height: H, cells } = map;
  const walk = (i: number) => cells[i] === CELL.FLOOR || cells[i] === CELL.DOOR || cells[i] === CELL.EXIT;
  const reach = new Uint8Array(W * H);
  const st = map.docks.map((d) => { const [x, y] = cellOf(map, d.x, d.y); return y * W + x; }).filter((c) => c >= 0 && c < W * H && walk(c));
  for (const c of st) reach[c] = 1;
  while (st.length) {
    const c = st.pop()!;
    const x = c % W, y = (c - x) / W;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy, j = ny * W + nx;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H || reach[j] || !walk(j)) continue;
      reach[j] = 1;
      st.push(j);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < cells.length; i++) if (walk(i) && !reach[i]) out.push(i);
  closedCache.set(map, out);
  return out;
}
// ---------- doors during an alarm ----------

/** In front of a closed door: where a drone hovers to look through the glass and sniff the air under it. */
interface DoorStop {
  door: Door;
  /** hover point on the hallway side, in front of the glass, world meters */
  spot: P2;
  /** the room behind the door */
  room: string | undefined;
  roomName: string;
  /** room cells seen through the glass (fire, smoke, persons) */
  see: number[];
  /** room cells whose air comes out under the door (heat, gas, smoke) */
  sniff: number[];
  /** room cells right behind the door: what the drone's sensors read */
  air: number[];
}
interface AlarmPlan {
  map: SimMap;
  stops: DoorStop[];
  /** every door, open or shut, with the rooms on either side of it */
  doors: { door: Door; front: string | undefined; back: string | undefined }[];
}

const GLASS_RANGE = 10; // m, how far a drone sees into a room through the sidelight
const SNIFF_RANGE = 4; // m, how far from the door the air that comes under it reaches

/**
 * The plan the drones fly on during an alarm: the flight map with every closed door shut (the
 * same doors the viewer draws), and a stop in front of each closed door.
 */
const alarmCache = new WeakMap<SimMap, AlarmPlan>();
export function alarmPlanOf(map: SimMap): AlarmPlan {
  const hit = alarmCache.get(map);
  if (hit) return hit;
  const fm = flightMapOf(map);
  const { width: W, cellSize: cs } = map;
  const walls = (map.walls ?? []).map(([x1, y1, x2, y2]) => [[x1, y1], [x2, y2]] as [P2, P2]);
  const { doors } = placeDoors(map, walls);
  const cells = fm.cells.slice();
  const am: SimMap = { ...fm, cells };
  const roomOf = new Map<number, string>();
  for (const r of map.rooms) for (const [x, y] of r.cells) roomOf.set(y * W + x, r.id);
  const shut = doors.filter((d) => !d.open);
  for (const d of shut) for (const i of d.cells) cells[i] = CELL.WALL;

  const free = (p: P2) => {
    const [x, y] = cellOf(am, p[0], p[1]);
    return x >= 0 && y >= 0 && x < W && y < am.height && cells[y * W + x] === CELL.FLOOR;
  };
  const idx = (p: P2) => { const [x, y] = cellOf(am, p[0], p[1]); return y * W + x; };
  const stops: DoorStop[] = [];
  for (const d of shut) {
    const at = (k: number, along = 0): P2 => [d.c[0] + d.n[0] * k + d.u[0] * along, d.c[1] + d.n[1] * k + d.u[1] * along];
    const glass = d.side * (d.w / 2 + 0.2);
    const spot = [at(-0.9, glass * 0.6), at(-1.2, glass * 0.6), at(-0.9), at(-1.5)].find(free);
    const inside = [at(0.7, glass), at(0.7), at(1.0)].find(free);
    if (!spot || !inside) continue;
    const room = roomOf.get(idx(inside));
    const r = map.rooms.find((x) => x.id === room);
    const [ix, iy] = cellOf(am, inside[0], inside[1]);
    const see: number[] = [], sniff: number[] = [], air: number[] = [];
    for (const [x, y] of r?.cells ?? []) {
      const i = y * W + x;
      if (cells[i] === CELL.WALL || cells[i] === CELL.OUTSIDE) continue;
      const dm = Math.hypot((x + 0.5) * cs - inside[0], (y + 0.5) * cs - inside[1]);
      if (d.side && dm <= GLASS_RANGE && lineOfSight(am, ix, iy, x, y)) see.push(i); // no sidelight: nothing to look through
      if (dm <= SNIFF_RANGE) sniff.push(i);
      if (dm <= 1.5) air.push(i);
    }
    stops.push({ door: d, spot, room, roomName: r?.name ?? 'een lokaal', see, sniff, air });
  }
  // which room lies on each side of a door (front = along n, back = against n)
  const sideRoom = (d: Door, k: number) => {
    for (const m of [0.6, 0.9, 1.2]) {
      const i = idx([d.c[0] + d.n[0] * m * k, d.c[1] + d.n[1] * m * k]);
      if (roomOf.has(i)) return roomOf.get(i);
    }
    return undefined;
  };
  const sides = doors.map((d) => ({ door: d, front: sideRoom(d, 1), back: sideRoom(d, -1) }));
  const plan = { map: am, stops, doors: sides };
  alarmCache.set(map, plan);
  return plan;
}

/** Cells a drone can reach from the docks on this plan. */
const reachCache = new WeakMap<SimMap, Uint8Array>();
export function reachOf(map: SimMap): Uint8Array {
  const hit = reachCache.get(map);
  if (hit) return hit;
  const { width: W, height: H, cells } = map;
  const walk = (i: number) => cells[i] === CELL.FLOOR || cells[i] === CELL.DOOR || cells[i] === CELL.EXIT;
  const reach = new Uint8Array(W * H);
  const st = map.docks.map((d) => { const [x, y] = cellOf(map, d.x, d.y); return y * W + x; }).filter((c) => c >= 0 && c < W * H && walk(c));
  for (const c of st) reach[c] = 1;
  while (st.length) {
    const c = st.pop()!;
    const x = c % W, y = (c - x) / W;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy, j = ny * W + nx;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H || reach[j] || !walk(j)) continue;
      reach[j] = 1;
      st.push(j);
    }
  }
  reachCache.set(map, reach);
  return reach;
}

const coverCache = new WeakMap<SimMap, P2[][]>();
export function coverageRoutes(map: SimMap): P2[][] {
  const hit = coverCache.get(map);
  if (hit) return hit;
  const { width: W, height: H, cells, cellSize: cs } = map;
  const N = W * H;
  const walk = (i: number) => cells[i] === CELL.FLOOR || cells[i] === CELL.DOOR || cells[i] === CELL.EXIT;
  const NB = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const docks = map.docks.map((d) => { const [x, y] = cellOf(map, d.x, d.y); return y * W + x; });
  // what can be reached from the docks at all
  const reach = new Uint8Array(N);
  let q = docks.filter((c) => c >= 0 && c < N && walk(c));
  for (const c of q) reach[c] = 1;
  let total = q.length;
  while (q.length) {
    const next: number[] = [];
    for (const c of q) {
      const x = c % W, y = (c - x) / W;
      for (const [dx, dy] of NB) {
        const nx = x + dx, ny = y + dy, j = ny * W + nx;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H || reach[j] || !walk(j)) continue;
        reach[j] = 1;
        total++;
        next.push(j);
      }
    }
    q = next;
  }
  const seen = new Uint8Array(N);
  let seenCount = 0;
  const r = Math.floor((SCAN_RANGE * 0.85) / cs);
  const look = (c: number) => {
    const cx = c % W, cy = (c - cx) / W;
    for (let y = cy - r; y <= cy + r; y++)
      for (let x = cx - r; x <= cx + r; x++) {
        if (x < 0 || y < 0 || x >= W || y >= H || (x - cx) ** 2 + (y - cy) ** 2 > r * r) continue;
        const i = y * W + x;
        if (!seen[i] && lineOfSight(map, cx, cy, x, y)) { seen[i] = 1; if (reach[i]) seenCount++; }
      }
  };
  /** how many reachable unseen cells a drone at c would see */
  const gain = (c: number) => {
    const cx = c % W, cy = (c - cx) / W;
    let g = 0;
    for (let y = cy - r; y <= cy + r; y++)
      for (let x = cx - r; x <= cx + r; x++) {
        if (x < 0 || y < 0 || x >= W || y >= H || (x - cx) ** 2 + (y - cy) ** 2 > r * r) continue;
        const i = y * W + x;
        if (reach[i] && !seen[i] && lineOfSight(map, cx, cy, x, y)) g++;
      }
    return g;
  };
  const prev = new Int32Array(N);
  /**
   * The next spot to fly to from c: of the unseen cells close by (walking), the one that
   * shows the most new floor per meter flown. Path back in prev; null when nothing is left.
   */
  const nextSpot = (c: number) => {
    prev.fill(-1);
    prev[c] = c;
    let ring = [c], dist = 0, firstAt = -1;
    const cand: { cell: number; dist: number }[] = [];
    while (ring.length && (firstAt < 0 || dist <= firstAt + 10)) {
      const next: number[] = [];
      for (const k of ring) {
        if (reach[k] && !seen[k]) {
          if (firstAt < 0) firstAt = dist;
          cand.push({ cell: k, dist });
        }
        const x = k % W, y = (k - x) / W;
        for (const [dx, dy] of NB) {
          const nx = x + dx, ny = y + dy, j = ny * W + nx;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H || prev[j] >= 0 || !walk(j)) continue;
          prev[j] = k;
          next.push(j);
        }
      }
      ring = next;
      dist++;
    }
    if (!cand.length) return null;
    // a candidate a couple of cells deeper than the unseen edge sees more: try every few
    const step = Math.max(1, Math.floor(cand.length / 40));
    let best = cand[0], bs = -1;
    for (let i = 0; i < cand.length; i += step) {
      const sc = gain(cand[i].cell) / (cand[i].dist + 6);
      if (sc > bs) { bs = sc; best = cand[i]; }
    }
    return best;
  };
  const cur = docks.slice();
  const len = docks.map(() => 0);
  const routes: P2[][] = docks.map(() => []);
  const ok = docks.map((c) => c >= 0 && c < N && walk(c));
  docks.forEach((c, k) => ok[k] && look(c));
  for (let guard = 0; guard < 3000 && seenCount < total * COVER_DONE; guard++) {
    // the drone with the least flying so far takes the next spot
    let k = -1;
    for (let i = 0; i < docks.length; i++) if (ok[i] && (k < 0 || len[i] < len[k])) k = i;
    if (k < 0) break;
    const n = nextSpot(cur[k]);
    if (!n) { ok[k] = false; continue; }
    for (let c = n.cell; c !== cur[k]; c = prev[c]) if (!seen[c]) look(c);
    look(n.cell);
    const tx = n.cell % W;
    routes[k].push([(tx + 0.5) * cs, ((n.cell - tx) / W + 0.5) * cs]);
    len[k] += n.dist * cs;
    cur[k] = n.cell;
  }
  coverCache.set(map, routes);
  return routes;
}

// ---------- the mock backend ----------

interface MockDrone {
  id: string;
  floor: number;
  map: SimMap;
  dock: Vec3;
  /** current flight: a script and the mock time it started; null when docked */
  flight: { s: Script; t0: number } | null;
  battery: number;
}

interface Escort {
  t0: number; // mock time the alarm flights started
  foundAt: number;
  escortT0: number;
  escortT1: number;
  path: Vec3[];
  exit: P2;
}

const toCell = (map: SimMap, p: P2): [number, number] => cellOf(map, p[0], p[1]);
const cellPt = (map: SimMap, c: [number, number]): P2 => [(c[0] + 0.5) * map.cellSize, (c[1] + 0.5) * map.cellSize];

// ---------- routes around the fire ----------

const HOT_HEAT = 0.45; // heat at or above this is "very hot": no route goes through it
const FIRE_SEAT_R = 1.5; // m around the seat of the fire kept clear, also before the fire has spread there
const FIRE_STAND_OFF = 2.5; // m, closest a drone hangs to a fire that has no door in front of it
const ROUTE_GROW = [2, 1, 0]; // cells of extra clearance around hot cells, relaxed until a route exists

/** The map with the hot cells (grown by `grow` cells) walled off, except the cells of `keep`. */
function avoidMap(map: SimMap, hot: Set<number>, grow: number, keep: P2[]): SimMap {
  const { width: W, height: H } = map;
  const cells = map.cells.slice();
  for (const i of hot) {
    const x = i % W, y = (i - x) / W;
    for (let dy = -grow; dy <= grow; dy++)
      for (let dx = -grow; dx <= grow; dx++) {
        const u = x + dx, v = y + dy;
        if (u < 0 || v < 0 || u >= W || v >= H || Math.abs(dx) + Math.abs(dy) > grow) continue;
        const c = cells[v * W + u];
        if (c === CELL.FLOOR || c === CELL.DOOR || c === CELL.EXIT) cells[v * W + u] = CELL.WALL;
      }
  }
  for (const p of keep) {
    const [x, y] = cellOf(map, p[0], p[1]);
    if (x >= 0 && y >= 0 && x < W && y < H) cells[y * W + x] = map.cells[y * W + x];
  }
  return { ...map, cells };
}

/** Shortest route that keeps clear of the hot cells, with as much clearance as the building allows. */
function safeRoute(map: SimMap, hot: Set<number>, from: P2, to: P2): P2[] {
  for (const g of ROUTE_GROW) {
    const pts = planPath(avoidMap(map, hot, g, [from, to]), from, to);
    if (!(pts.length === 1 && pts[0] === to)) return pts; // planPath returns [to] when there is no route
  }
  return planPath(map, from, to);
}

/** The point on a route where it first comes within `r` of `p` (or the route's end), sampled every 25 cm. */
function stopShort(from: P2, pts: P2[], p: P2, r: number): P2 {
  let prev = from;
  for (const q of pts) {
    const len = Math.hypot(q[0] - prev[0], q[1] - prev[1]);
    for (let k = 0; k <= len; k += 0.25) {
      const x = prev[0] + ((q[0] - prev[0]) * k) / (len || 1), y = prev[1] + ((q[1] - prev[1]) * k) / (len || 1);
      if (Math.hypot(x - p[0], y - p[1]) < r) return [x, y];
    }
    prev = q;
  }
  return prev;
}

export function startMock(h: Handlers): { stop: () => void; send: (cmd: Command) => void } {
  const map = mapJson as unknown as SimMap;
  const liveFloor = map.floor ?? 0;
  const floors = FLOORS.map((f) => ((f.floor ?? 0) === liveFloor ? map : f));
  // coverage counts the cells a person can stand on (floor, door, exit), like the per-floor scan
  const standable = (c: number) => c === CELL.FLOOR || c === CELL.DOOR || c === CELL.EXIT;
  const walkableCount = (m: SimMap) => m.cells.reduce((n, c) => (standable(c) ? n + 1 : n), 0);
  const totalCells = floors.reduce((n, m) => n + walkableCount(m), 0);

  // the ground floor's drones are cf1..cf3 (the alarm scenario uses them), the other floors follow
  const drones: MockDrone[] = [];
  for (const m of [map, ...floors.filter((f) => f !== map)])
    for (const d of m.docks) drones.push({ id: `cf${drones.length + 1}`, floor: m.floor ?? 0, map: m, dock: [d.x, d.y, d.z], flight: null, battery: 0.95 - drones.length * 0.01 });
  const tours = new Map(floors.map((m) => [m, buildTours(alarmPlanOf(m))]));
  const plan = alarmPlanOf(map);
  const reachable = (p: P2) => { const [x, y] = cellOf(plan.map, p[0], p[1]); return !!reachOf(plan.map)[y * map.width + x]; };
  /** the closed door to look through for a point that can't be reached: one into its room, nearest first */
  const roomAt = (p: P2) => {
    const [x, y] = cellOf(map, p[0], p[1]);
    return map.rooms.find((r) => r.cells.some(([cx, cy]) => cx === x && cy === y))?.id;
  };
  const freeOnPlan = (p: P2) => {
    const [x, y] = cellOf(plan.map, p[0], p[1]);
    return x >= 0 && y >= 0 && x < map.width && y < map.height && plan.map.cells[y * map.width + x] === CELL.FLOOR;
  };
  /**
   * Where the firefighter drone hangs: just outside a door of the fire's room (open or shut), on the
   * hinge side so it does not sit in front of the sidelight. Never inside the room.
   */
  const doorSpotFor = (p: P2): P2 | undefined => {
    const room = roomAt(p);
    if (!room || OPEN_SPACES.has(room)) return undefined;
    const spots: P2[] = [];
    for (const { door: d, front, back } of plan.doors) {
      const k = front === room ? -1 : back === room ? 1 : 0; // along n, out of the fire room
      if (!k) continue;
      for (const m of [1.2, 1.0, 1.5, 0.9]) {
        const q: P2 = [d.c[0] + d.n[0] * m * k + d.u[0] * d.hinge * 0.35, d.c[1] + d.n[1] * m * k + d.u[1] * d.hinge * 0.35];
        if (freeOnPlan(q) && reachable(q) && roomAt(q) !== room) { spots.push(q); break; }
      }
    }
    return spots.sort((a, b) => Math.hypot(a[0] - p[0], a[1] - p[1]) - Math.hypot(b[0] - p[0], b[1] - p[1]))[0];
  };

  const stopFor = (p: P2): DoorStop | undefined => {
    const [x, y] = cellOf(map, p[0], p[1]);
    const room = map.rooms.find((r) => r.cells.some(([cx, cy]) => cx === x && cy === y))?.id;
    const d2 = (st: DoorStop) => Math.hypot(st.spot[0] - p[0], st.spot[1] - p[1]);
    const into = plan.stops.filter((st) => st.room === room && reachable(st.spot)).sort((a, b) => d2(a) - d2(b));
    return into[0] ?? plan.stops.filter((st) => reachable(st.spot)).sort((a, b) => d2(a) - d2(b))[0];
  };

  // the trapped person, in the default fire room
  const fireRoom = map.rooms.filter((r) => r.id.startsWith('room')).sort((a, b) => b.cells.length - a.cells.length)[0];
  const fc = demoFireCell(map);
  const pc = fireRoom?.cells.find((c, i, all) => i >= Math.floor(all.length * 0.15) && map.cells[c[1] * map.width + c[0]] === CELL.FLOOR) ?? fc;
  const personPt = cellPt(map, pc);
  const atrium = map.rooms.find((r) => r.id === 'atrium');
  const atriumPt = atrium ? roomPoint(map, atrium) : null;
  const gasRoom = map.rooms.filter((r) => r.id.startsWith('room')).sort((a, b) => b.cells.length - a.cells.length)[1];
  const gasPt = gasRoom ? roomPoint(map, gasRoom) : null;

  const known = new Map<number, Set<number>>(floors.map((m) => [m.floor ?? 0, new Set<number>()]));
  const hz = new MockHazards(map);
  const lost = new Map<string, { p: Vec3; yaw: number }>();
  let phase: Phase = 'PRE_MAPPING';
  let landAll: { t: number; from: Map<string, { p: Vec3; yaw: number }> } | null = null;
  let firstFire = -1; // mock time of the first ignite
  let escort: Escort | null = null;
  let personSeenAt = -1; // mock time the person was seen through a door's glass
  let person: Person = { id: 'p1', x: personPt[0], y: personPt[1], status: 'TRAPPED', discovered: false, priority: 1 };
  let guide: { t0: number; t1: number; path: P2[] } | null = null;
  const fired = new Set<string>();
  const detectors = detectorsOf(map);
  const tripped = new Set<string>();
  let alarmAt = -1; // mock time the automatic alarm goes, after the first detector
  let t0 = performance.now();
  let lastT = 0;
  let tick = 0;
  const now = () => (performance.now() - t0) / 1000;

  h.onMap(map);
  h.onAlert({ level: 'info', text: 'Mock mode: wacht op jouw commando’s' });
  // plan the scan routes ahead, one floor per idle moment, so Start scan does not stall
  const idle = (fn: () => void) => ('requestIdleCallback' in window ? window.requestIdleCallback(fn) : setTimeout(fn, 200));
  const planAhead = (k: number) => k < floors.length && idle(() => { coverageRoutes(flightMapOf(floors[k])); planAhead(k + 1); });
  planAhead(0);

  const once = (key: string, a: Alert) => {
    if (fired.has(key)) return;
    fired.add(key);
    h.onAlert(a);
  };

  const restart = () => {
    hz.reset();
    for (const s of known.values()) s.clear();
    lost.clear();
    landAll = null;
    firstFire = -1;
    escort = null;
    personSeenAt = -1;
    guide = null;
    person = { id: 'p1', x: personPt[0], y: personPt[1], status: 'TRAPPED', discovered: false, priority: 1 };
    fired.clear();
    tripped.clear();
    alarmAt = -1;
    for (const d of drones) { d.flight = null; d.battery = 0.95; }
    phase = 'PRE_MAPPING';
    t0 = performance.now();
    lastT = 0;
  };

  const flying = (d: MockDrone, t: number) => !!d.flight && t < d.flight.t0 + d.flight.s.t;

  const start = (d: MockDrone, t: number, launchAt: number) => {
    const s = new Script(alarmPlanOf(d.map).map, d.dock);
    s.hold('DOCKED', launchAt).line('LAUNCHING', [d.dock[0], d.dock[1], FLY_Z], CLIMB);
    d.flight = { s, t0: t };
    return s;
  };
  const goHome = (s: Script, d: MockDrone) => {
    s.fly('RETURNING', [d.dock[0], d.dock[1]], 1.2).line('RETURNING', [d.dock[0], d.dock[1], d.dock[2] + 0.25], CLIMB).line('LANDING', d.dock, 0.15);
  };
  const tourOf = (d: MockDrone) => {
    const list = tours.get(d.map) ?? [];
    const i = d.map.docks.findIndex((k) => k.x === d.dock[0] && k.y === d.dock[1]);
    return list[i] ?? list[0];
  };

  /** one drone's scan flight: launch, its coverage route, back to the dock, all `x` times real speed */
  const scanScript = (d: MockDrone, k: number, x: number) => {
    const s = new Script(flightMapOf(d.map), d.dock);
    s.hold('DOCKED', 0.3 + k * 0.6).line('LAUNCHING', [d.dock[0], d.dock[1], FLY_Z], CLIMB * x);
    const i = d.map.docks.findIndex((q) => q.x === d.dock[0] && q.y === d.dock[1]);
    for (const wp of coverageRoutes(flightMapOf(d.map))[i] ?? []) s.fly('MAPPING', wp, SPEED * x, LED.map);
    s.fly('RETURNING', [d.dock[0], d.dock[1]], 1.2 * x).line('RETURNING', [d.dock[0], d.dock[1], d.dock[2] + 0.25], CLIMB * x).line('LANDING', d.dock, 0.15 * x);
    return s;
  };

  const startMapping = (t: number) => {
    const factors: number[] = [];
    for (const fl of floors) {
      const team = drones.filter((d) => d.map === fl);
      // how long the longest route takes at real speed decides this floor's fast-forward
      const real = Math.max(0, ...team.map((d, k) => scanScript(d, k, 1).t));
      // capped: past ~50 m/s a drone jumps more than the viewer's snap distance between two 10 Hz states
      const x = Math.min(45, Math.max(MAP_SPEEDUP, Math.ceil(real / MAP_FLIGHT_S)));
      factors.push(x);
      team.forEach((d, k) => (d.flight = { s: scanScript(d, k, x), t0: t }));
    }
    phase = 'MAPPING';
    h.onAlert({ level: 'info', text: `Scan gestart: ${drones.length} drones op ${floors.length} verdiepingen (${Math.min(...factors)}x tot ${Math.max(...factors)}x versneld)` });
  };

  const startAlarm = (t: number) => {
    phase = 'ALARM';
    // where the fire is: the first burning cell, or the default fire room
    const burning = hz.hazards().find((x) => x.type === 'fire');
    const firePt = cellPt(map, burning ? burning.cell : fc);
    const [d1, d2, d3] = drones.filter((d) => d.map === map);
    // cells no escort or guide route may cross: burning, very hot, and the seat of the fire
    const W = map.width;
    const hot = new Set<number>();
    for (const x of hz.hazards()) if (x.type === 'fire' || (x.type === 'heat' && x.intensity >= HOT_HEAT)) hot.add(x.cell[1] * W + x.cell[0]);
    const [fx, fy] = cellOf(map, firePt[0], firePt[1]);
    const rr = Math.ceil(FIRE_SEAT_R / map.cellSize);
    for (let dy = -rr; dy <= rr; dy++)
      for (let dx = -rr; dx <= rr; dx++)
        if (Math.hypot(dx, dy) * map.cellSize <= FIRE_SEAT_R && fx + dx >= 0 && fy + dy >= 0 && fx + dx < W && fy + dy < map.height) hot.add((fy + dy) * W + fx + dx);
    const safe = (from: P2, to: P2) => safeRoute(plan.map, hot, from, to);
    /** the exit with the shortest route around the fire */
    const safeExit = (from: P2) => {
      let best: { exit: P2; pts: P2[] } | null = null, bl = Infinity;
      for (const [cx, cy] of plan.map.exits) {
        const e: P2 = cellPt(map, [cx, cy]);
        const pts = safe(from, e);
        const l = pathLen2(from, pts);
        if (l < bl) { bl = l; best = { exit: e, pts }; }
      }
      return best ?? { exit: from, pts: [] };
    };
    const here = (s: Script): P2 => [s.pos[0], s.pos[1]];

    // patrol loops over the fire floor: every room and closed door except the fire's room, split over cf1
    // and cf3 by the nearest of their docks, each loop routed around the fire
    const fireRoom = roomAt(firePt);
    const pts: P2[] = [];
    const reachPlan = reachOf(plan.map);
    for (const r of map.rooms) {
      if (r.id === fireRoom || r.id.startsWith('stair')) continue;
      const q = roomPoint(plan.map, r);
      if (!q) continue;
      const [qx, qy] = cellOf(map, q[0], q[1]);
      if (reachPlan[qy * W + qx] && !hot.has(qy * W + qx)) pts.push(q);
    }
    for (const st of plan.stops) if (st.room !== fireRoom && reachable(st.spot)) pts.push(st.spot);
    const bases: P2[] = [d1, d3].map((d) => (d ? [d.dock[0], d.dock[1]] : firePt));
    const groups: P2[][] = bases.map(() => []);
    for (const q of pts) {
      const k = Math.hypot(q[0] - bases[0][0], q[1] - bases[0][1]) <= Math.hypot(q[0] - bases[1][0], q[1] - bases[1][1]) ? 0 : 1;
      groups[k].push(q);
    }
    const loops: Vec3[][] = groups.map((g) => {
      if (!g.length) return [];
      const cx = g.reduce((a, q) => a + q[0], 0) / g.length, cy = g.reduce((a, q) => a + q[1], 0) / g.length;
      g.sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
      const loop: Vec3[] = [[g[0][0], g[0][1], FLY_Z]];
      g.forEach((q, i) => { for (const w of safe(q, g[(i + 1) % g.length])) loop.push([w[0], w[1], FLY_Z]); });
      return loop;
    });
    /** fly to this drone's patrol loop and keep flying it while the fire burns */
    const patrol = (s: Script, k: number) => {
      const loop = loops[k];
      if (loop?.length) {
        s.along('SCANNING', safe(here(s), [loop[0][0], loop[0][1]]), SPEED, LED.scan);
        s.loop('SCANNING', loop, PATROL_S, SPEED, LED.scan);
      }
      const d = k === 0 ? d1 : d3;
      if (d) goHome(s, d);
    };
    // cf1: scan the fire, find the person, escort them out, back to the dock
    // a room behind a closed door is looked into through the glass next to the door instead
    const fireStop = reachable(firePt) ? undefined : stopFor(firePt);
    const personPt2: P2 = [person.x, person.y];
    const personStop = reachable(personPt2) ? undefined : stopFor(personPt2);
    if (d1) {
      const s = start(d1, t, 0.3);
      if (fireStop) s.fly('WINDOW_INSPECTION', fireStop.spot, 1.2, LED.window).hold('WINDOW_INSPECTION', 5, LED.window);
      else s.fly('SCANNING', firePt, 1.2, LED.scan).orbit('SCANNING', firePt, 0.9, 4, LED.scan);
      if (person.status === 'TRAPPED' && personStop) {
        // can't get in: stay at the door as a beacon for the firefighters
        if (personStop !== fireStop) s.fly('WINDOW_INSPECTION', personStop.spot, 1.0, LED.window);
        s.hold('WINDOW_INSPECTION', 10, LED.window);
      } else if (person.status === 'TRAPPED') {
        s.along('SCANNING', safe(here(s), [person.x, person.y]), 0.8, LED.scan);
        const foundAt = t + s.t;
        s.hold('ESCORTING_PERSON', 2, LED.escort);
        // out along the route that keeps clear of the fire and the worst heat, to whichever exit that makes closest
        const { exit, pts } = safeExit([person.x, person.y]);
        const escortT0 = t + s.t;
        const path: Vec3[] = [s.pos, ...pts.map(([x, y]) => [x, y, FLY_Z] as Vec3)];
        s.along('ESCORTING_PERSON', pts, ESCORT_SPEED, LED.escort);
        escort = { t0: t, foundAt, escortT0, escortT1: t + s.t, path, exit };
        s.hold('ESCORTING_PERSON', 2.5, LED.escort);
      }
      patrol(s, 0);
    }
    // cf2: lead the firefighters from the exit closest to the fire
    if (d2) {
      const s = start(d2, t, 1.2);
      // to just outside the door of the fire's room, never into it; a fire with no door in front of it
      // (corridor, atrium) is approached to a safe distance. The firefighters go in themselves.
      const door = doorSpotFor(firePt);
      const fireExit = safeExit(door ?? firePt).exit;
      const toFire = safe(fireExit, door ?? firePt);
      const goal = door ?? stopShort(fireExit, toFire, firePt, FIRE_STAND_OFF);
      // LED deck off on the way, like the backend; white once it hangs at the door (below)
      s.along('GUIDING_FIREFIGHTERS', safe(here(s), fireExit), 1.2, LED.off).hold('GUIDING_FIREFIGHTERS', 3, LED.off);
      const g0 = t + s.t;
      const path = door ? toFire : safe(fireExit, goal);
      s.along('GUIDING_FIREFIGHTERS', path, 0.8, LED.off);
      guide = { t0: g0, t1: t + s.t, path };
      // hang in front of the door with the LED deck on white, like the backend does (#23)
      // and keep the light on the door as long as the fire burns
      s.hold('GUIDING_FIREFIGHTERS', PATROL_S, LED.door);
      goHome(s, d2);
    }
    // cf3: patrol the floor for people still inside, together with cf1 once it has brought the person out
    if (d3) patrol(start(d3, t, 2), 1);
    // the other floors: keep patrolling their floor for people while the fire burns
    for (const fl of floors) {
      if (fl === map) continue;
      drones.filter((d) => d.map === fl).forEach((d, k) => {
        const s = start(d, t, 0.5 + k * 1.2);
        const tour = tourOf(d);
        if (tour) s.loop('SCANNING', tour, PATROL_S, SPEED, LED.scan);
        goHome(s, d);
      });
    }
    h.onAlert({ level: 'critical', text: 'Brandalarm: alle drones vertrekken' });
    alarmAt = -1;
  };

  const droneAt = (d: MockDrone, t: number): Drone => {
    const base = { id: d.id, battery: d.battery, sensors: { tempC: 21, coPpm: 0 }, ...(d.floor !== liveFloor ? { floor: d.floor } : {}) };
    const l = lost.get(d.id);
    if (l) return { ...base, mode: 'LOST', x: l.p[0], y: l.p[1], z: l.p[2], yaw: l.yaw, led: LED.off, linkOk: false };
    if (landAll) {
      const from = landAll.from.get(d.id);
      if (from) {
        const z = Math.max(0, from.p[2] - (t - landAll.t) * 0.35);
        return { ...base, mode: z > 0 ? 'LANDING' : 'LANDED', x: from.p[0], y: from.p[1], z, yaw: from.yaw, led: LED.off, linkOk: true };
      }
    }
    if (d.flight && flying(d, t)) {
      const ev = d.flight.s.evaluate(t - d.flight.t0);
      return { ...base, mode: ev.mode, x: ev.p[0], y: ev.p[1], z: ev.p[2], yaw: ev.yaw, led: ev.led, linkOk: true };
    }
    return { ...base, mode: 'DOCKED', x: d.dock[0], y: d.dock[1], z: d.dock[2], yaw: 0, led: LED.off, linkOk: true };
  };

  const personAt = (t: number): Person => {
    const e = escort;
    if (!e) return personSeenAt >= 0 && t >= personSeenAt && !person.discovered ? { ...person, discovered: true } : person;
    const discovered = person.discovered || t > e.foundAt;
    if (t < e.escortT0) return { ...person, discovered };
    if (t < e.escortT1 + 1.5) {
      // walks about a meter behind the drone
      const { p } = samplePath(e.path, (t - e.escortT0) * ESCORT_SPEED - 1.0, false);
      return { ...person, x: p[0], y: p[1], status: 'ESCORTED', discovered };
    }
    return { ...person, x: e.exit[0], y: e.exit[1], status: 'SAFE', discovered };
  };

  const scan = (d: Drone, m: SimMap, set: Set<number>) => {
    const r = Math.ceil(SCAN_RANGE / m.cellSize);
    const cx = Math.floor(d.x / m.cellSize), cy = Math.floor(d.y / m.cellSize);
    for (let y = cy - r; y <= cy + r; y++)
      for (let x = cx - r; x <= cx + r; x++) {
        if (x < 0 || y < 0 || x >= m.width || y >= m.height || (x - cx) ** 2 + (y - cy) ** 2 > r * r) continue;
        const i = y * m.width + x;
        if (!set.has(i) && lineOfSight(m, cx, cy, x, y)) set.add(i);
      }
  };

  const step = () => {
    const t = now();
    tick++;
    const list = drones.map((d) => droneAt(d, t));
    const anyFlying = drones.some((d) => flying(d, t) && !lost.has(d.id));

    // drones scan what they fly past while mapping (and keep learning during an alarm)
    // fast-forwarded drones cover meters between two updates, so scan along the flight since the last one too
    list.forEach((d, i) => {
      if (d.mode === 'DOCKED' || d.mode === 'LANDED' || d.mode === 'LOST') return;
      const md = drones[i], m = flightMapOf(md.map), set = known.get(md.map.floor ?? 0)!;
      scan(d, m, set);
      const f = md.flight;
      if (!f || landAll || lost.has(md.id)) return;
      const from = Math.max(lastT, f.t0) - f.t0, to = t - f.t0;
      const n = Math.min(40, Math.ceil((to - from) / 0.02));
      for (let k = 1; k < n; k++) {
        const ev = f.s.evaluate(from + ((to - from) * k) / n);
        if (ev.mode !== 'DOCKED') scan({ ...d, x: ev.p[0], y: ev.p[1] }, m, set);
      }
    });

    // every drone back in its dock: the floors are scanned
    if (phase === 'MAPPING' && !anyFlying && drones.every((d) => d.flight)) {
      phase = 'MAPPING_COMPLETE';
      // only rooms walled in for good (no way in within 15 m) are left: added from the plan
      for (const m of floors) for (const i of closedCells(flightMapOf(m))) known.get(m.floor ?? 0)!.add(i);
      h.onAlert({ level: 'info', text: 'Scan compleet: kaart wacht op goedkeuring' });
    }

    // fire, smoke drifting into the atrium and a gas leak, after the first ignite
    const dt = Math.min(0.5, Math.max(0, t - lastT));
    if (firstFire >= 0) {
      const a = lastT - firstFire, b = t - firstFire;
      if (a <= SMOKE_AFTER_S && b > SMOKE_AFTER_S && atriumPt) hz.smokeSources.push({ cell: toCell(map, atriumPt), rate: 0.6 });
      if (a <= GAS_AFTER_S && b > GAS_AFTER_S && gasPt) hz.gasSources.push({ cell: toCell(map, gasPt), rate: 0.5 });
    }
    lastT = t;
    hz.advance(dt);
    // drones see and smell only what no wall or closed door hides...
    const live = list.filter((d) => d.floor === undefined);
    hz.detect(live, (x0, y0, x1, y1) => lineOfSight(plan.map, x0, y0, x1, y1));
    // ...but in front of a closed door they look through the glass next to it, and measure
    // the air that comes out under it
    const pc = cellOf(map, person.x, person.y), personCell = pc[1] * map.width + pc[0];
    list.forEach((d, i) => {
      if (d.floor !== undefined || d.mode === 'DOCKED' || d.mode === 'LANDED' || d.mode === 'LOST') return;
      const st = plan.stops.find((x) => Math.hypot(x.spot[0] - d.x, x.spot[1] - d.y) < 0.7);
      const c = cellOf(map, d.x, d.y);
      const here: number[] = [];
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) here.push((c[1] + dy) * map.width + c[0] + dx);
      // at a door it measures the air from under it: the strongest of what drifts out of the room
      const m = hz.sample(st ? [...here, ...st.sniff] : here);
      const tempC = Math.round(21 + m.heat * 80 + m.smoke * 25), coPpm = Math.round(m.gas * 300 + m.smoke * 60);
      list[i] = { ...d, sensors: { tempC, coPpm } };
      if (!st) return;
      hz.reveal(st.see, ['fire', 'smoke']);
      hz.reveal(st.sniff, ['heat', 'gas', 'smoke']);
      if (st.see.includes(personCell) && person.status === 'TRAPPED' && personSeenAt < 0) personSeenAt = t;
      const seen = hz.hazards().some((x) => x.type === 'fire' && st.see.includes(x.cell[1] * map.width + x.cell[0]));
      const sawPerson = st.see.includes(personCell) && person.status === 'TRAPPED';
      if (!seen && !sawPerson && tempC < 30 && coPpm < 10) return; // nothing behind this door
      const found = [seen && 'brand', sawPerson && 'een persoon'].filter(Boolean).join(' en ') || 'rook';
      once(`door-${st.door.cells[0]}`, {
        level: seen || sawPerson ? 'critical' : 'warning',
        text: `${d.id} ziet ${found} door het glas naast de gesloten deur van ${st.roomName}: ${tempC} °C, ${coPpm} ppm CO onder de deur`,
        targetId: d.id,
      });
    });
    const hazards: Hazard[] = hz.hazards();
    // ceiling detectors: fire or thick smoke in their cell sets them off; the first one starts the alarm countdown
    const hot = new Set<number>();
    for (const x of hazards) if (x.type === 'fire' || (x.type === 'smoke' && x.intensity >= DETECT_SMOKE)) hot.add(x.cell[1] * map.width + x.cell[0]);
    for (const det of detectors) {
      if (tripped.has(det.id) || !hot.has(det.cell[1] * map.width + det.cell[0])) continue;
      tripped.add(det.id);
      if (phase !== 'ALARM' && !landAll && alarmAt < 0) {
        alarmAt = t + ALARM_DELAY_S;
        h.onAlert({ level: 'warning', text: `Melder gaat af in ${det.roomName}: alarm over ${ALARM_DELAY_S} s` });
      }
    }
    if (alarmAt >= 0 && t >= alarmAt) {
      alarmAt = -1;
      if (phase !== 'ALARM' && !landAll) startAlarm(t);
    }
    const seenFire = hazards.find((x) => x.type === 'fire' && x.discovered);
    if (seenFire) {
      const r = map.rooms.find((q) => q.cells.some(([x, y]) => x === seenFire.cell[0] && y === seenFire.cell[1]));
      once('fire', { level: 'critical', text: `Brand gedetecteerd in ${r?.name ?? 'het gebouw'}` });
    }

    person = personAt(t);
    if (person.discovered) once('person', { level: 'critical', text: `Persoon gevonden in ${fireRoom?.name ?? 'het gebouw'}`, targetId: 'p1' });
    if (person.status === 'SAFE') once('safe', { level: 'info', text: 'Persoon veilig buiten', targetId: 'p1' });

    const routes: Route[] = [];
    if (escort && person.status === 'ESCORTED' && list[0]?.mode === 'ESCORTING_PERSON') {
      // from the person to the exit, only the part still ahead
      const ahead = pathAhead(escort.path, (t - escort.escortT0) * ESCORT_SPEED - 1.0);
      routes.push({ id: 'r1', kind: 'escort', droneId: 'cf1', points: [[person.x, person.y], ...ahead.slice(1)] });
    }
    if (guide && t > guide.t0 - 3 && t < guide.t1 + 3 && list[1]?.mode === 'GUIDING_FIREFIGHTERS') {
      routes.push({ id: 'r2', kind: 'firefighter', droneId: 'cf2', points: guide.path });
    }

    // battery: drains in the air, charges on the dock
    drones.forEach((d, i) => {
      const m = list[i].mode;
      d.battery = Math.min(1, Math.max(0.05, d.battery + (m === 'DOCKED' ? 0.004 : m === 'LANDED' || m === 'LOST' ? 0 : -0.003) * (TICK_MS / 1000)));
    });

    let knownWalk = 0;
    for (const m of floors) for (const i of known.get(m.floor ?? 0)!) if (standable(m.cells[i])) knownWalk++;
    const knownByFloor: Record<string, number[]> = {};
    for (const m of floors) if (m !== map) knownByFloor[String(m.floor ?? 0)] = [...known.get(m.floor ?? 0)!];

    h.onState({
      tick,
      phase: landAll ? 'LANDING_ALL' : phase,
      coverage: Math.min(1, knownWalk / totalCells),
      knownCells: [...known.get(liveFloor)!],
      knownByFloor,
      detectorsTripped: [...tripped],
      drones: list,
      hazards,
      persons: [person],
      routes,
    });
  };

  const timer = setInterval(step, TICK_MS);
  step();

  const send = (cmd: Command) => {
    const t = now();
    switch (cmd.type) {
      case 'start_mapping':
        if (phase === 'PRE_MAPPING' && !landAll) startMapping(t);
        break;
      case 'approve_map':
        if (phase === 'MAPPING_COMPLETE') { phase = 'READY_FOR_EMERGENCY'; h.onAlert({ level: 'info', text: 'Kaart goedgekeurd: paraat' }); }
        break;
      case 'ignite':
        if (cmd.cell) {
          hz.ignite(cmd.cell, 0.8);
          if (firstFire < 0) firstFire = t;
        }
        break;
      case 'extinguish':
        if (!hz.hazards().some((x) => x.type === 'fire')) break;
        hz.extinguish();
        firstFire = -1;
        // no more patrols or lit doors: every drone flies home, an escort first brings its person out
        if (phase === 'ALARM' && !landAll) {
          for (const d of drones) {
            const f = d.flight;
            if (!f || lost.has(d.id)) continue;
            const now = droneAt(d, t);
            if (now.mode === 'DOCKED' || now.mode === 'LANDED' || now.mode === 'LANDING' || now.mode === 'RETURNING') continue;
            const escortLeft = f.s.legs.some((l) => l.mode === 'ESCORTING_PERSON' && f.t0 + l.t1 > t);
            if (escortLeft && f.s.cutAfter('ESCORTING_PERSON')) { goHome(f.s, d); continue; }
            const s = new Script(alarmPlanOf(d.map).map, [now.x, now.y, now.z]);
            goHome(s, d);
            d.flight = { s, t0: t };
          }
          guide = null;
        }
        h.onAlert({ level: 'info', text: 'Brand geblust: de drones keren terug' });
        break;
      case 'trigger_alarm':
        if (phase !== 'ALARM' && !landAll) startAlarm(t);
        break;
      case 'cut_link':
        if (cmd.droneId && !lost.has(cmd.droneId)) {
          const d = drones.find((x) => x.id === cmd.droneId);
          if (d) {
            const s = droneAt(d, t);
            lost.set(d.id, { p: [s.x, s.y, s.z], yaw: s.yaw });
            h.onAlert({ level: 'critical', text: `${d.id}: verbinding verloren`, targetId: d.id });
          }
        }
        break;
      case 'land_all':
        if (!landAll) {
          const from = new Map<string, { p: Vec3; yaw: number }>();
          for (const d of drones) {
            const s = droneAt(d, t);
            if (s.mode !== 'DOCKED' && s.mode !== 'LANDED' && s.mode !== 'LOST') from.set(d.id, { p: [s.x, s.y, s.z], yaw: s.yaw });
          }
          landAll = { t, from };
          h.onAlert({ level: 'warning', text: 'Alle drones landen' });
        }
        break;
      case 'reset':
        restart();
        h.onAlert({ level: 'info', text: 'Mock reset: alle drones in hun dock' });
        break;
    }
  };

  return { stop: () => clearInterval(timer), send };
}
