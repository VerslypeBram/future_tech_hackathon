// Doors for the traced plans: every door into a classroom or small room becomes a real door in
// the nearest wall, like the Penta ones: a grey leaf in a grey frame, with a
// narrow glass sidelight in a wooden frame next to it. Some stand open, some
// are shut (deterministic, so every reload looks the same). The wall is cut
// where the door and sidelight go, with a strip of wall above them.
import { CELL, type SimMap } from '../types';
import type { Pt } from './geometry';

export const DOOR_H = 2.3; // leaf height, m
const SIDE_W = 0.3; // sidelight glass width, m
const FRAME = 0.06; // frame profile, m
/** share of doors that stand open */
const OPEN_SHARE = 0.45;
/** a "Ruimte" up to this size gets a door too: the toilets and storage rooms; bigger ones are open spaces */
const SMALL_ROOM_M2 = 25;

export interface Door {
  /** door cells (grid index), to show it once one of them is scanned */
  cells: number[];
  /** middle of the leaf opening, on the wall line */
  c: Pt;
  /** unit vector along the wall */
  u: Pt;
  /** unit vector into the room the door swings into */
  n: Pt;
  /** clear width of the opening */
  w: number;
  /** -1 or 1: side (along u) of the sidelight; the hinge is on the other side */
  side: number;
  /** opening angle in radians, 0 = shut */
  open: number;
  /** cut in the wall along u, relative to c */
  lo: number;
  hi: number;
}

const dot = (a: Pt, b: Pt) => a[0] * b[0] + a[1] * b[1];
/** small stable hash, so open/shut and sidelight side don't change between reloads */
const hash = (n: number) => {
  let x = (n * 2654435761) >>> 0;
  x ^= x >>> 15;
  x = Math.imul(x, 2246822519) >>> 0;
  x ^= x >>> 13;
  return (x >>> 0) / 4294967296;
};

/**
 * Places a door at every group of door cells and returns the walls with the
 * openings cut out. A group with no wall close by gets no door.
 */
export function placeDoors(map: SimMap, walls: [Pt, Pt][]): { doors: Door[]; walls: [Pt, Pt][] } {
  const { width: W, height: H, cells, cellSize: cs } = map;
  const roomOf = new Map<number, string>();
  for (const r of map.rooms) for (const [x, y] of r.cells) roomOf.set(y * W + x, r.id);

  // groups of touching door cells (diagonals too)
  const seen = new Uint8Array(W * H);
  const groups: number[][] = [];
  for (let i = 0; i < cells.length; i++) {
    if (cells[i] !== CELL.DOOR || seen[i]) continue;
    const g: number[] = [];
    const q = [i];
    seen[i] = 1;
    while (q.length) {
      const c = q.pop()!;
      g.push(c);
      const x = c % W, y = (c - x) / W;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy, j = ny * W + nx;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H || seen[j] || cells[j] !== CELL.DOOR) continue;
          seen[j] = 1;
          q.push(j);
        }
    }
    groups.push(g);
  }

  const lines = walls.map(([a, b]) => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return { a, b, len, u: (len ? [(b[0] - a[0]) / len, (b[1] - a[1]) / len] : [1, 0]) as Pt };
  });

  const doors: Door[] = [];
  // only classrooms (Lokaal) and small rooms like the toilets have a real door; the openings
  // to the hallway, atrium, lobby and the bigger open spaces stay open
  const hasDoor = new Set(
    map.rooms.filter((r) => r.id.startsWith('room') || (r.id.startsWith('space') && r.cells.length * cs * cs <= SMALL_ROOM_M2)).map((r) => r.id),
  );
  groups.forEach((g, gi) => {
    const pts = g.map((i): Pt => [((i % W) + 0.5) * cs, (Math.floor(i / W) + 0.5) * cs]);
    const p: Pt = [pts.reduce((s, q) => s + q[0], 0) / pts.length, pts.reduce((s, q) => s + q[1], 0) / pts.length];
    // the wall the door sits in: closest line, the door at most a bit past its ends
    let best = -1, bestScore = 1.0;
    lines.forEach((l, k) => {
      if (l.len < 0.4) return;
      const t = dot([p[0] - l.a[0], p[1] - l.a[1]], l.u);
      const off = Math.abs((p[0] - l.a[0]) * l.u[1] - (p[1] - l.a[1]) * l.u[0]);
      const past = Math.max(0, -t, t - l.len);
      const score = off + 0.6 * past;
      if (past < 1.2 && score < bestScore) { bestScore = score; best = k; }
    });
    let u: Pt, c: Pt;
    if (best >= 0) {
      const l = lines[best];
      u = l.u;
      const t = dot([p[0] - l.a[0], p[1] - l.a[1]], u);
      c = [l.a[0] + u[0] * t, l.a[1] + u[1] * t];
    } else {
      // no traced wall line close by (a gap in the tracing): take the direction of the wall
      // cells around the door instead, and stand the door in that gap
      const R = 3, ws: Pt[] = [];
      const near = new Set<number>();
      for (const i of g) {
        const x = i % W, y = (i - x) / W;
        for (let dy = -R; dy <= R; dy++)
          for (let dx = -R; dx <= R; dx++) {
            const nx = x + dx, ny = y + dy, j = ny * W + nx;
            if (nx < 0 || ny < 0 || nx >= W || ny >= H || near.has(j) || cells[j] !== CELL.WALL) continue;
            near.add(j);
            ws.push([(nx + 0.5) * cs, (ny + 0.5) * cs]);
          }
      }
      if (ws.length < 3) return;
      const mx = ws.reduce((s, q) => s + q[0], 0) / ws.length, my = ws.reduce((s, q) => s + q[1], 0) / ws.length;
      let sxx = 0, syy = 0, sxy = 0;
      for (const [x, y] of ws) { sxx += (x - mx) ** 2; syy += (y - my) ** 2; sxy += (x - mx) * (y - my); }
      const a = 0.5 * Math.atan2(2 * sxy, sxx - syy);
      u = [Math.cos(a), Math.sin(a)];
      c = p;
    }
    if (doors.some((d) => Math.hypot(d.c[0] - c[0], d.c[1] - c[1]) < 1.0)) return;

    // width from how far the door cells run along the wall: one leaf, or a double door
    const along = pts.map((q) => dot([q[0] - c[0], q[1] - c[1]], u));
    const extent = Math.max(...along) - Math.min(...along) + cs;
    const w = extent <= 1.1 ? 1.0 : Math.min(2.0, extent);

    // swing into the room, not into the hallway
    let n: Pt = [-u[1], u[0]];
    const roomAt = (s: number) => {
      const x = Math.floor((c[0] + n[0] * 0.8 * s) / cs), y = Math.floor((c[1] + n[1] * 0.8 * s) / cs);
      return x < 0 || y < 0 || x >= W || y >= H ? undefined : roomOf.get(y * W + x);
    };
    const front = roomAt(1), back = roomAt(-1);
    // a door only where one side is a classroom or a toilet-sized room; the rest is an open passage
    if (!(front && hasDoor.has(front)) && !(back && hasDoor.has(back))) return;
    if ((front === 'corridor' && back && back !== 'corridor') || (!front && back)) n = [-n[0], -n[1]];

    const side = hash(gi * 7 + 3) < 0.5 ? -1 : 1;
    const isOpen = hash(gi * 13 + 1) < OPEN_SHARE;
    const open = isOpen ? ((70 + hash(gi * 29 + 5) * 30) * Math.PI) / 180 : 0;
    const near = w / 2 + FRAME, far = w / 2 + FRAME + SIDE_W + FRAME;
    doors.push({ cells: g, c, u, n, w, side, open, lo: side < 0 ? -far : -near, hi: side < 0 ? near : far });
  });

  // cut the openings out of every wall that runs along them
  let out: [Pt, Pt][] = walls;
  for (const d of doors) {
    const next: [Pt, Pt][] = [];
    for (const [a, b] of out) {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const wu: Pt = len ? [(b[0] - a[0]) / len, (b[1] - a[1]) / len] : [1, 0];
      const parallel = Math.abs(wu[0] * d.u[1] - wu[1] * d.u[0]) < 0.34;
      const off = Math.abs((d.c[0] - a[0]) * wu[1] - (d.c[1] - a[1]) * wu[0]);
      if (!len || !parallel || off > 0.35) { next.push([a, b]); continue; }
      const ta = dot([a[0] - d.c[0], a[1] - d.c[1]], d.u), tb = dot([b[0] - d.c[0], b[1] - d.c[1]], d.u);
      const [t0, t1, p0, p1] = ta <= tb ? [ta, tb, a, b] : [tb, ta, b, a];
      if (t1 <= d.lo || t0 >= d.hi) { next.push([a, b]); continue; }
      const at = (tt: number): Pt => {
        const k = (tt - t0) / (t1 - t0 || 1);
        return [p0[0] + (p1[0] - p0[0]) * k, p0[1] + (p1[1] - p0[1]) * k];
      };
      if (d.lo - t0 > 0.05) next.push([p0, at(d.lo)]);
      if (t1 - d.hi > 0.05) next.push([at(d.hi), p1]);
    }
    out = next;
  }
  return { doors, walls: out };
}

export const DOOR_PARTS = { SIDE_W, FRAME };

// ---------- boxes to draw ----------

/** a box from a to b (world meters), y0..y0+h high, t thick; `door` is the index of its door */
export interface DoorBox { a: Pt; b: Pt; y0: number; h: number; t: number; door: number }
export type DoorKind = 'frame' | 'leaf' | 'header' | 'wood' | 'glass' | 'handle';

/** All boxes of all doors, by material. `wallH` and `wallT` are the wall height and thickness. */
export function doorBoxes(doors: Door[], wallH: number, wallT: number): Record<DoorKind, DoorBox[]> {
  const out: Record<DoorKind, DoorBox[]> = { frame: [], leaf: [], header: [], wood: [], glass: [], handle: [] };
  const P = (c: Pt, u: Pt, s: number, n: Pt = [0, 0], k = 0): Pt => [c[0] + u[0] * s + n[0] * k, c[1] + u[1] * s + n[1] * k];
  doors.forEach((d, i) => {
    const { c, u, n, w, side } = d;
    const add = (kind: DoorKind, a: Pt, b: Pt, y0: number, h: number, t: number) => out[kind].push({ a, b, y0, h, t, door: i });
    const ft = wallT + 0.04; // frame stands a little proud of the wall
    // wall above the door and sidelight
    add('header', P(c, u, d.lo), P(c, u, d.hi), DOOR_H + FRAME, wallH - DOOR_H - FRAME, wallT);
    // grey door frame: two posts and a lintel
    for (const s of [-1, 1]) add('frame', P(c, u, s * (w / 2)), P(c, u, s * (w / 2 + FRAME)), 0, DOOR_H + FRAME, ft);
    add('frame', P(c, u, -w / 2 - FRAME), P(c, u, w / 2 + FRAME), DOOR_H, FRAME, ft);
    // sidelight: wooden frame around a narrow pane, next to the door frame
    const s0 = side * (w / 2 + FRAME), s1 = side * (w / 2 + FRAME + SIDE_W), s2 = side * (w / 2 + FRAME + SIDE_W + FRAME);
    add('wood', P(c, u, s1), P(c, u, s2), 0, DOOR_H + FRAME, ft);
    add('wood', P(c, u, s0), P(c, u, s1), DOOR_H, FRAME, ft);
    add('wood', P(c, u, s0), P(c, u, s1), 0, 0.1, ft);
    add('glass', P(c, u, s0), P(c, u, s1), 0.1, DOOR_H - 0.1, 0.03);
    // leaves: one, or two for a wide door; hinged away from the sidelight
    const leaves = w > 1.4 ? [[-1, w / 2], [1, w / 2]] : [[-side, w]];
    for (const [hs, lw] of leaves) {
      const hinge = P(c, u, hs * (w / 2));
      const shut: Pt = [-u[0] * hs, -u[1] * hs]; // from the hinge across the opening
      const dir: Pt = [shut[0] * Math.cos(d.open) + n[0] * Math.sin(d.open), shut[1] * Math.cos(d.open) + n[1] * Math.sin(d.open)];
      // an open leaf turns about the frame on the room side
      const pivot = d.open ? P(hinge, n, wallT / 2) : hinge;
      const tip = P(pivot, dir, lw - 0.01);
      add('leaf', P(pivot, dir, 0.01), tip, 0.01, DOOR_H - 0.02, 0.045);
      // lever handle on both faces, near the free edge
      add('handle', P(pivot, dir, lw - 0.2), P(pivot, dir, lw - 0.07), 1.0, 0.03, 0.13);
    }
  });
  return out;
}
