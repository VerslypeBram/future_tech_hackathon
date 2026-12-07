// All Penta floors, traced from the evacuation plans (see /shared/tools/trace-floorplan).
// Shown stacked in 3D; the live `map` from the backend or mock replaces its own floor.
import pm1 from '../../shared/floors/penta-p-1.json';
import p0 from '../../shared/map.json';
import p1 from '../../shared/floors/penta-p1.json';
import p2 from '../../shared/floors/penta-p2.json';
import p3 from '../../shared/floors/penta-p3.json';
import { CELL, type Dock, type SimMap } from './types';

export const FLOOR_H = 3.6; // storey height in meters

/** drones per floor for floors whose plan has no docks yet (the ground floor brings its own 3) */
const DOCKS_PER_FLOOR: Record<number, number> = { [-1]: 3, 1: 2, 2: 2, 3: 2 };
const DOCK_Z = 2.2;

const walkable = (c: number) => c === CELL.FLOOR || c === CELL.DOOR || c === CELL.EXIT;

/**
 * Wall-console docks for a floor plan that has none: floor cells against a wall, in the
 * largest connected walkable area, spread out by farthest-point sampling. Deterministic,
 * so the mock and the viewer agree without sending extra data.
 */
function autoDocks(map: SimMap, n: number): Dock[] {
  const { width: W, height: H, cells, cellSize: cs } = map;
  // largest connected walkable component
  const comp = new Int32Array(W * H).fill(-1);
  let bestComp = -1, bestSize = 0;
  for (let i = 0, id = 0; i < cells.length; i++) {
    if (comp[i] !== -1 || !walkable(cells[i])) continue;
    const q = [i];
    comp[i] = id;
    let size = 0;
    while (q.length) {
      const c = q.pop()!;
      size++;
      const x = c % W, y = (c - x) / W;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy, j = ny * W + nx;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H || comp[j] !== -1 || !walkable(cells[j])) continue;
        comp[j] = id;
        q.push(j);
      }
    }
    if (size > bestSize) { bestSize = size; bestComp = id; }
    id++;
  }
  const voids = new Set<number>();
  for (const r of map.rooms) if (r.void || r.id.startsWith('stair')) for (const [x, y] of r.cells) voids.add(y * W + x);
  // a floor cell with a wall on one side and open floor two cells out on the other
  const cand: number[] = [];
  for (let y = 2; y < H - 2; y++)
    for (let x = 2; x < W - 2; x++) {
      const i = y * W + x;
      if (cells[i] !== CELL.FLOOR || comp[i] !== bestComp || voids.has(i)) continue;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (cells[(y + dy) * W + x + dx] === CELL.WALL && cells[(y - dy) * W + x - dx] === CELL.FLOOR && cells[(y - 2 * dy) * W + x - 2 * dx] === CELL.FLOOR) {
          cand.push(i);
          break;
        }
      }
    }
  if (!cand.length) return [];
  const pos = (i: number): [number, number] => { const x = i % W; return [(x + 0.5) * cs, ((i - x) / W + 0.5) * cs]; };
  // start near the middle of the floor, then always take the candidate farthest from the chosen ones
  const mid: [number, number] = [W * cs / 2, H * cs / 2];
  const dist = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const chosen = [cand.reduce((b, i) => (dist(pos(i), mid) < dist(pos(b), mid) ? i : b), cand[0])];
  while (chosen.length < n) {
    let best = cand[0], bd = -1;
    for (const i of cand) {
      const d = Math.min(...chosen.map((c) => dist(pos(i), pos(c))));
      if (d > bd) { bd = d; best = i; }
    }
    chosen.push(best);
  }
  return chosen.map((i, k) => { const [x, y] = pos(i); return { id: `f${map.floor ?? 0}-dock${k + 1}`, x, y, z: DOCK_Z }; });
}

const withDocks = (m: SimMap): SimMap => (m.docks.length ? m : { ...m, docks: autoDocks(m, DOCKS_PER_FLOOR[m.floor ?? 0] ?? 2) });

export const FLOORS: SimMap[] = ([pm1, p0, p1, p2, p3] as unknown as SimMap[]).map(withDocks);

export const floorLabel = (f: number) => (f === 0 ? 'gelijkvloers (0)' : `verdieping ${f}`);

// ---------- fire/smoke detectors ----------

export interface Detector {
  id: string;
  /** world meters on the floor's grid */
  x: number;
  y: number;
  cell: [number, number];
  roomId: string;
  roomName: string;
}

/** spacing between detectors in big open spaces (corridor, atrium), meters */
const DETECTOR_SPACING = 6;
const detectorCache = new WeakMap<SimMap, Detector[]>();

/**
 * A ceiling detector in every room and hall: one near the middle of each room, and more,
 * about every 6 m, in the big spaces. Deterministic, so the mock and the viewer agree.
 */
export function detectorsOf(map: SimMap): Detector[] {
  const hit = detectorCache.get(map);
  if (hit) return hit;
  const { width: W, cellSize: cs } = map;
  const out: Detector[] = [];
  for (const r of map.rooms) {
    if (r.void || r.id.startsWith('stair') || (r.id.startsWith('space') && r.cells.length < 40)) continue;
    const cells = r.cells.filter(([x, y]) => map.cells[y * W + x] === CELL.FLOOR);
    if (!cells.length) continue;
    const cx = cells.reduce((a, c) => a + c[0], 0) / cells.length, cy = cells.reduce((a, c) => a + c[1], 0) / cells.length;
    // greedy cover: start nearest the middle, then the cell farthest from every placed detector
    const rCells = DETECTOR_SPACING / cs;
    const placed: [number, number][] = [cells.reduce((b, c) => (Math.hypot(c[0] - cx, c[1] - cy) < Math.hypot(b[0] - cx, b[1] - cy) ? c : b), cells[0])];
    for (;;) {
      let best: [number, number] | null = null, bd = 0;
      for (const c of cells) {
        const d = Math.min(...placed.map((p) => Math.hypot(c[0] - p[0], c[1] - p[1])));
        if (d > bd) { bd = d; best = c; }
      }
      if (!best || bd < rCells) break;
      placed.push(best);
    }
    placed.forEach((c, k) => out.push({ id: `f${map.floor ?? 0}-${r.id}-${k + 1}`, x: (c[0] + 0.5) * cs, y: (c[1] + 0.5) * cs, cell: c, roomId: r.id, roomName: r.name }));
  }
  detectorCache.set(map, out);
  return out;
}
