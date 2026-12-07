// Grid path planning for the mock: BFS over walkable cells, then string-pulled
// into straight segments. Works on any map in the shared format.
import { CELL, type Room, type SimMap } from '../types';

type P2 = [number, number];

const walkable = (c: number) => c === CELL.FLOOR || c === CELL.DOOR || c === CELL.EXIT;

export function cellOf(map: SimMap, x: number, y: number): P2 {
  return [Math.floor(x / map.cellSize), Math.floor(y / map.cellSize)];
}

function isFree(map: SimMap, cx: number, cy: number) {
  return cx >= 0 && cy >= 0 && cx < map.width && cy < map.height && walkable(map.cells[cy * map.width + cx]);
}

/** True when the straight line a->b (world meters) stays on walkable cells, with some clearance. */
function lineFree(map: SimMap, a: P2, b: P2) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const steps = Math.ceil(len / (map.cellSize / 4));
  const r = map.cellSize * 0.45;
  for (let i = 0; i <= steps; i++) {
    const t = steps ? i / steps : 0;
    const x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t;
    for (const [ox, oy] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) {
      const [cx, cy] = cellOf(map, x + ox, y + oy);
      if (!isFree(map, cx, cy)) return false;
    }
  }
  return true;
}

/** Shortest walkable path between two world points, as world waypoints (excluding `from`). */
export function planPath(map: SimMap, from: P2, to: P2): P2[] {
  const { width: W, height: H } = map;
  const [sx, sy] = cellOf(map, from[0], from[1]);
  const [tx, ty] = cellOf(map, to[0], to[1]);
  const prev = new Int32Array(W * H).fill(-1);
  const start = sy * W + sx, goal = ty * W + tx;
  prev[start] = start;
  const queue = [start];
  for (let qi = 0; qi < queue.length && prev[goal] < 0; qi++) {
    const i = queue[qi], x = i % W, y = (i - x) / W;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const u = x + dx, v = y + dy, j = v * W + u;
      if (isFree(map, u, v) && prev[j] < 0) { prev[j] = i; queue.push(j); }
    }
  }
  if (prev[goal] < 0) return [to];
  const cs = map.cellSize;
  const raw: P2[] = [];
  for (let i = goal; i !== start; i = prev[i]) raw.push([((i % W) + 0.5) * cs, (Math.floor(i / W) + 0.5) * cs]);
  raw.reverse();
  // string pulling
  const out: P2[] = [];
  let anchor = from, k = 0;
  while (k < raw.length) {
    let far = k;
    for (let j = raw.length - 1; j > k; j--) if (lineFree(map, anchor, raw[j])) { far = j; break; }
    out.push(raw[far]);
    anchor = raw[far];
    k = far + 1;
  }
  return out;
}

/** A walkable cell of the room close to its centroid, in world meters. */
export function roomPoint(map: SimMap, room: Room): P2 | null {
  const free = room.cells.filter(([x, y]) => isFree(map, x, y));
  if (!free.length) return null;
  const mx = free.reduce((a, c) => a + c[0], 0) / free.length;
  const my = free.reduce((a, c) => a + c[1], 0) / free.length;
  // prefer cells with walkable neighbours all round, so the point is not against a wall
  const score = ([x, y]: number[]) =>
    Math.hypot(x - mx, y - my) + ([[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dy]) => isFree(map, x + dx, y + dy)) ? 0 : 50);
  const best = free.reduce((a, c) => (score(c) < score(a) ? c : a));
  return [(best[0] + 0.5) * map.cellSize, (best[1] + 0.5) * map.cellSize];
}

/**
 * `n` connected walkable cells grown from the middle of the largest room, for the
 * "50 branden" stress test (sent as `ignite` commands, so it works live too).
 */
export function fireCluster(map: SimMap, n: number): P2[] {
  const room = map.rooms.filter((r) => r.id.startsWith('room')).sort((a, b) => b.cells.length - a.cells.length)[0];
  const p = room ? roomPoint(map, room) : null;
  const start: P2 = p ? cellOf(map, p[0], p[1]) : [Math.floor(map.width / 2), Math.floor(map.height / 2)];
  const out: P2[] = [];
  const seen = new Set<number>([start[1] * map.width + start[0]]);
  const queue: P2[] = [start];
  while (queue.length && out.length < n) {
    const [x, y] = queue.shift()!;
    if (map.cells[y * map.width + x] === CELL.FLOOR) out.push([x, y]);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy, k = ny * map.width + nx;
      if (nx < 0 || ny < 0 || nx >= map.width || ny >= map.height || seen.has(k) || !walkable(map.cells[k])) continue;
      seen.add(k);
      queue.push([nx, ny]);
    }
  }
  return out;
}

/** The room the demo fire goes in by default: the biggest classroom. Used by the mock and the viewer's fire button. */
export function demoFireCell(map: SimMap): P2 {
  const room = map.rooms.filter((r) => r.id.startsWith('room')).sort((a, b) => b.cells.length - a.cells.length)[0];
  const p = (room && roomPoint(map, room)) || [(map.width * map.cellSize) / 2, (map.height * map.cellSize) / 2];
  return cellOf(map, p[0], p[1]);
}
