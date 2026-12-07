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
  /** -1 or 1: side (along u) of the sidelight, 0 = none (no wall there to put it in) */
  side: number;
  /** -1 or 1: side (along u) of the hinge of a single leaf */
  hinge: number;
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

type Line = { a: Pt; b: Pt; len: number; u: Pt };

/** How much of the stretch t0..t1 along the line c + t*u has a wall running along it, meters. */
function coverage(lines: Line[], c: Pt, u: Pt, t0: number, t1: number): number {
  const spans: [number, number][] = [];
  for (const l of lines) {
    if (l.len < 0.05 || Math.abs(l.u[0] * u[1] - l.u[1] * u[0]) > 0.34) continue;
    if (Math.abs((c[0] - l.a[0]) * l.u[1] - (c[1] - l.a[1]) * l.u[0]) > 0.35) continue;
    const ta = dot([l.a[0] - c[0], l.a[1] - c[1]], u), tb = dot([l.b[0] - c[0], l.b[1] - c[1]], u);
    const s0 = Math.max(t0, Math.min(ta, tb)), s1 = Math.min(t1, Math.max(ta, tb));
    if (s1 > s0) spans.push([s0, s1]);
  }
  spans.sort((p, q) => p[0] - q[0]);
  let sum = 0, end = -Infinity;
  for (const [s0, s1] of spans) {
    if (s1 <= end) continue;
    sum += s1 - Math.max(s0, end);
    end = s1;
  }
  return sum;
}

/** True when two segments cross (touching ends don't count). */
function segHit(p1: Pt, p2: Pt, q1: Pt, q2: Pt): boolean {
  const cr = (a: Pt, b: Pt, c: Pt) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const d1 = cr(q1, q2, p1), d2 = cr(q1, q2, p2), d3 = cr(p1, p2, q1), d4 = cr(p1, p2, q2);
  return ((d1 > 1e-9 && d2 < -1e-9) || (d1 < -1e-9 && d2 > 1e-9)) && ((d3 > 1e-9 && d4 < -1e-9) || (d3 < -1e-9 && d4 > 1e-9));
}

/** True when a wall that is not part of this wall runs through the opening lo..hi (inset a little, so walls meeting the frame are fine). */
function crosses(lines: Line[], c: Pt, u: Pt, lo: number, hi: number): boolean {
  const n: Pt = [-u[1], u[0]];
  const P = (t: number, k: number): Pt => [c[0] + u[0] * t + n[0] * k, c[1] + u[1] * t + n[1] * k];
  const box: [Pt, Pt][] = [[P(lo + 0.1, -0.12), P(hi - 0.1, -0.12)], [P(lo + 0.1, 0.12), P(hi - 0.1, 0.12)], [P(lo + 0.1, 0), P(hi - 0.1, 0)]];
  return lines.some((l) => {
    if (l.len < 0.2) return false;
    const parallel = Math.abs(l.u[0] * u[1] - l.u[1] * u[0]) < 0.34;
    if (parallel && Math.abs((c[0] - l.a[0]) * l.u[1] - (c[1] - l.a[1]) * l.u[0]) <= 0.35) return false; // the wall itself
    if (box.some(([a, b]) => segHit(a, b, l.a, l.b))) return true;
    // a wall that ends in the doorway (a T-junction right where the door would be)
    return [l.a, l.b].some((e) => {
      const t = dot([e[0] - c[0], e[1] - c[1]], u), k = dot([e[0] - c[0], e[1] - c[1]], n);
      return t > lo + 0.05 && t < hi - 0.05 && Math.abs(k) < 0.4;
    });
  });
}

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
  // to the hallway, atrium, lobby and the bigger open spaces stay open. A small Ruimte at an
  // exit is the exit's entrance hall, not a toilet: no doors in the escape route.
  const exitCells = new Set((map.exits ?? []).map(([x, y]) => y * W + x));
  const atExit = (cellsOf: [number, number][]) =>
    cellsOf.some(([x, y]) => {
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (exitCells.has((y + dy) * W + x + dx)) return true;
      return false;
    });
  const exitHall = new Set(map.rooms.filter((r) => r.id.startsWith('space') && r.cells.length * cs * cs <= SMALL_ROOM_M2 && atExit(r.cells)).map((r) => r.id));
  const hasDoor = new Set(
    map.rooms
      .filter((r) => r.id.startsWith('room') || (r.id.startsWith('space') && r.cells.length * cs * cs <= SMALL_ROOM_M2 && !exitHall.has(r.id)))
      .map((r) => r.id),
  );
  // the biggest door openings first: a room gets at most two doors, so noise in the plan loses
  const perRoom = new Map<string, Pt[]>();
  const order = groups.map((g, gi) => ({ g, gi })).sort((a, b) => b.g.length - a.g.length);
  order.forEach(({ g, gi }) => {
    const pts = g.map((i): Pt => [((i % W) + 0.5) * cs, (Math.floor(i / W) + 0.5) * cs]);
    const p: Pt = [pts.reduce((s, q) => s + q[0], 0) / pts.length, pts.reduce((s, q) => s + q[1], 0) / pts.length];
    // the wall the door sits in: the closest lines (the door at most a bit past their ends);
    // the first one the door passes every check in wins. No wall line close by (a gap in the
    // tracing): no door, it would stand there on its own
    const cands = lines
      .map((l, k) => {
        const t = dot([p[0] - l.a[0], p[1] - l.a[1]], l.u);
        const off = Math.abs((p[0] - l.a[0]) * l.u[1] - (p[1] - l.a[1]) * l.u[0]);
        const past = Math.max(0, -t, t - l.len);
        return { k, t, score: off + 0.6 * past, ok: l.len >= 0.4 && past < 1.2 };
      })
      .filter((x) => x.ok && x.score < 1.0)
      .sort((x, y) => x.score - y.score)
      .slice(0, 4);
    // a wall poking into the doorway: slide the door a little along its wall
    for (const cand of cands)
      for (const shift of [0, 0.3, -0.3, 0.6, -0.6]) {
        const l = lines[cand.k];
        const door = tryDoor(l.u, [l.a[0] + l.u[0] * (cand.t + shift), l.a[1] + l.u[1] * (cand.t + shift)], g, gi, pts);
        if (door) { doors.push(door); return; }
      }
  });

  function tryDoor(u: Pt, c: Pt, g: number[], gi: number, pts: Pt[]): Door | null {
    // one doorway, one door: nothing within 1.5 m of another door
    if (doors.some((d) => Math.hypot(d.c[0] - c[0], d.c[1] - c[1]) < 1.5)) return null;

    // width from how far the door cells run along the wall: one leaf, or a double door
    const along = pts.map((q) => dot([q[0] - c[0], q[1] - c[1]], u));
    const extent = Math.max(...along) - Math.min(...along) + cs;
    let w = extent <= 1.1 ? 1.0 : Math.min(2.0, extent);
    // the traced wall already has an opening here: the door fills it exactly, frame against the wall
    const covered = (t: number) => coverage(lines, c, u, t - 0.05, t + 0.05) > 0.02;
    if (!covered(0)) {
      let tl = 0, tr = 0;
      while (tl > -1.6 && !covered(tl - 0.05)) tl -= 0.05;
      while (tr < 1.6 && !covered(tr + 0.05)) tr += 0.05;
      if (tl > -1.6 && tr < 1.6) {
        const gap = tr - tl - 2 * FRAME;
        if (gap > 2.0) return null; // a wide opening: an open passage, no door
        w = Math.max(0.8, gap);
        c = [c[0] + u[0] * (tl + tr) / 2, c[1] + u[1] * (tl + tr) / 2];
        if (doors.some((d) => Math.hypot(d.c[0] - c[0], d.c[1] - c[1]) < 1.5)) return null;
      }
    }

    // swing into the room, not into the hallway
    let n: Pt = [-u[1], u[0]];
    const roomAt = (s: number) => {
      const x = Math.floor((c[0] + n[0] * 0.8 * s) / cs), y = Math.floor((c[1] + n[1] * 0.8 * s) / cs);
      return x < 0 || y < 0 || x >= W || y >= H ? undefined : roomOf.get(y * W + x);
    };
    const front = roomAt(1), back = roomAt(-1);
    // a door only where one side is a classroom or a toilet-sized room; the rest is an open passage
    if (!(front && hasDoor.has(front)) && !(back && hasDoor.has(back))) return null;
    if ((front && exitHall.has(front)) || (back && exitHall.has(back))) return null;
    // a room on both sides: a door leads somewhere, not into the facade or a traced blank
    if (!front || !back || front === back) return null;
    const rooms = [front, back].filter((r): r is string => !!r && hasDoor.has(r));
    if (rooms.some((r) => (perRoom.get(r)?.length ?? 0) >= 2)) return null;
    // two doors into the same room stand at least 3 m apart
    if (rooms.some((r) => perRoom.get(r)?.some((q) => Math.hypot(q[0] - c[0], q[1] - c[1]) < 3))) return null;
    // and no door right at an exit: that is the escape route
    if ((map.exits ?? []).some(([x, y]) => Math.hypot((x + 0.5) * cs - c[0], (y + 0.5) * cs - c[1]) < 2)) return null;
    if ((front === 'corridor' && back && back !== 'corridor') || (!front && back)) n = [-n[0], -n[1]];

    // ---- sanity checks, so no door stands somewhere odd ----
    const wallBeside = (t0: number, t1: number) => coverage(lines, c, u, t0, t1);
    // it has to stand in a wall: some wall right next to the opening, at least on one side
    if (wallBeside(-w / 2 - 0.6, -w / 2) < 0.4 || wallBeside(w / 2, w / 2 + 0.6) < 0.4) return null;
    // the sidelight goes where there was wall to put it in; no room for it on either side: none
    const glassSpan = (sd: number): [number, number] => {
      const a0 = sd * (w / 2 + FRAME), a1 = sd * (w / 2 + 2 * FRAME + SIDE_W);
      return a0 < a1 ? [a0, a1] : [a1, a0];
    };
    const fits = (sd: number) => wallBeside(...glassSpan(sd)) >= (SIDE_W + 2 * FRAME) * 0.8;
    const pref = hash(gi * 7 + 3) < 0.5 ? -1 : 1;
    let side = fits(pref) ? pref : fits(-pref) ? -pref : 0;
    const span = (sd: number): [number, number] => {
      const near = w / 2 + FRAME, far = w / 2 + 2 * FRAME + SIDE_W;
      return sd < 0 ? [-far, near] : sd > 0 ? [-near, far] : [-near, near];
    };
    // no other wall may run through the doorway (or the sidelight)
    if (side && crosses(lines, c, u, ...span(side))) side = 0;
    if (crosses(lines, c, u, ...span(0))) return null;
    const [lo, hi] = span(side);
    // nor overlap a door already placed in the same wall
    if (doors.some((d) => Math.abs(d.u[0] * u[1] - d.u[1] * u[0]) < 0.34 && Math.abs((c[0] - d.c[0]) * d.u[1] - (c[1] - d.c[1]) * d.u[0]) < 0.4
      && dot([c[0] - d.c[0], c[1] - d.c[1]], d.u) + lo < d.hi + 0.2 && dot([c[0] - d.c[0], c[1] - d.c[1]], d.u) + hi > d.lo - 0.2)) return null;

    // open leaves must swing free: into the room, else the other way, else the door stays shut
    const hinge = side ? -side : -pref; // away from the sidelight
    let open = 0;
    if (hash(gi * 13 + 1) < OPEN_SHARE) {
      const want = ((70 + hash(gi * 29 + 5) * 30) * Math.PI) / 180;
      const hinges = w > 1.4 ? [-1, 1] : [hinge];
      const swingsFree = (nn: Pt, ang: number) => hinges.every((hs) => {
        const lw = w > 1.4 ? w / 2 : w;
        const hinge: Pt = [c[0] + u[0] * hs * (w / 2), c[1] + u[1] * hs * (w / 2)];
        const dir: Pt = [-u[0] * hs * Math.cos(ang) + nn[0] * Math.sin(ang), -u[1] * hs * Math.cos(ang) + nn[1] * Math.sin(ang)];
        const a: Pt = [hinge[0] + dir[0] * 0.15 + nn[0] * 0.1, hinge[1] + dir[1] * 0.15 + nn[1] * 0.1];
        const tip: Pt = [hinge[0] + dir[0] * lw + nn[0] * 0.1, hinge[1] + dir[1] * lw + nn[1] * 0.1];
        if (lines.some((l) => segHit(a, tip, l.a, l.b))) return false;
        for (let k = 0; k <= 6; k++) {
          const q: Pt = [a[0] + ((tip[0] - a[0]) * k) / 6, a[1] + ((tip[1] - a[1]) * k) / 6];
          const x = Math.floor(q[0] / cs), y = Math.floor(q[1] / cs);
          if (x < 0 || y < 0 || x >= W || y >= H || cells[y * W + x] === CELL.WALL || cells[y * W + x] === CELL.OUTSIDE) return false;
        }
        return true;
      });
      const flip: Pt = [-n[0], -n[1]];
      for (const [nn, ang] of [[n, want], [n, Math.PI / 3], [flip, want], [flip, Math.PI / 3]] as [Pt, number][]) {
        if (swingsFree(nn, ang)) { n = nn; open = ang; break; }
      }
    }
    for (const r of rooms) perRoom.set(r, [...(perRoom.get(r) ?? []), c]);
    return { cells: g, c, u, n, w, side, hinge, open, lo, hi };
  }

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
    if (side) {
      const s0 = side * (w / 2 + FRAME), s1 = side * (w / 2 + FRAME + SIDE_W), s2 = side * (w / 2 + FRAME + SIDE_W + FRAME);
      add('wood', P(c, u, s1), P(c, u, s2), 0, DOOR_H + FRAME, ft);
      add('wood', P(c, u, s0), P(c, u, s1), DOOR_H, FRAME, ft);
      add('wood', P(c, u, s0), P(c, u, s1), 0, 0.1, ft);
      add('glass', P(c, u, s0), P(c, u, s1), 0.1, DOOR_H - 0.1, 0.03);
    }
    // leaves: one (hinged away from the sidelight), or two for a wide door
    const leaves = w > 1.4 ? [[-1, w / 2], [1, w / 2]] : [[d.hinge, w]];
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
