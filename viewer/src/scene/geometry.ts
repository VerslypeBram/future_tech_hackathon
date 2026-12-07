// Turns the cell grid into smooth vector shapes for rendering. The grid itself
// stays the source of truth for routing; this is only how it is drawn.
import { CELL, type SimMap, type Stair } from '../types';

export type Pt = [number, number]; // world meters

/**
 * Wall cells reachable from the grid border over other wall cells: the outside of the building.
 * Walls next to a walkable cell stop the fill, so a wall that touches the facade from inside
 * doesn't leak the outside into the building.
 */
export function exteriorMask(map: SimMap): Uint8Array {
  const { width: W, height: H, cells } = map;
  const walk = (c: number) => c === CELL.FLOOR || c === CELL.DOOR;
  const nearWalk = (x: number, y: number) => {
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const u = x + dx, v = y + dy;
        if (u >= 0 && v >= 0 && u < W && v < H && walk(cells[v * W + u])) return true;
      }
    return false;
  };
  const out = new Uint8Array(W * H);
  const q: number[] = [];
  const push = (x: number, y: number) => {
    const i = y * W + x;
    if (out[i]) return;
    if (cells[i] === CELL.OUTSIDE || (cells[i] === CELL.WALL && !nearWalk(x, y))) { out[i] = 1; q.push(i); }
  };
  // cells marked outside are exterior wherever they are
  for (let i = 0; i < W * H; i++) if (cells[i] === CELL.OUTSIDE) push(i % W, Math.floor(i / W));
  for (let x = 0; x < W; x++) { push(x, 0); push(x, H - 1); }
  for (let y = 0; y < H; y++) { push(0, y); push(W - 1, y); }
  while (q.length) {
    const i = q.pop()!, x = i % W, y = (i - x) / W;
    if (x > 0) push(x - 1, y);
    if (x < W - 1) push(x + 1, y);
    if (y > 0) push(x, y - 1);
    if (y < H - 1) push(x, y + 1);
  }
  return out;
}

/** Douglas-Peucker on an open polyline. */
export function simplify(pts: Pt[], eps: number): Pt[] {
  if (pts.length < 3) return pts;
  const [a, b] = [pts[0], pts[pts.length - 1]];
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len = Math.hypot(dx, dy) || 1e-9;
  let maxD = -1, idx = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = Math.abs(dy * pts[i][0] - dx * pts[i][1] + b[0] * a[1] - b[1] * a[0]) / len;
    if (d > maxD) { maxD = d; idx = i; }
  }
  if (maxD <= eps) return [a, b];
  return [...simplify(pts.slice(0, idx + 1), eps).slice(0, -1), ...simplify(pts.slice(idx), eps)];
}

/** Douglas-Peucker on a closed loop (split at the two farthest-apart points). */
function simplifyLoop(loop: Pt[], eps: number): Pt[] {
  if (loop.length < 4) return loop;
  let far = 0, best = -1;
  for (let i = 1; i < loop.length; i++) {
    const d = Math.hypot(loop[i][0] - loop[0][0], loop[i][1] - loop[0][1]);
    if (d > best) { best = d; far = i; }
  }
  const a = simplify(loop.slice(0, far + 1), eps);
  const b = simplify([...loop.slice(far), loop[0]], eps);
  return [...a.slice(0, -1), ...b.slice(0, -1)];
}

/** Chaikin corner cutting on a closed loop: rounds corners, keeps long straight edges straight. */
export function chaikin(loop: Pt[], iterations = 3, cut = 0.25): Pt[] {
  let p = loop;
  for (let it = 0; it < iterations; it++) {
    const out: Pt[] = [];
    for (let i = 0; i < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length];
      out.push([a[0] + (b[0] - a[0]) * cut, a[1] + (b[1] - a[1]) * cut]);
      out.push([a[0] + (b[0] - a[0]) * (1 - cut), a[1] + (b[1] - a[1]) * (1 - cut)]);
    }
    p = out;
  }
  return p;
}

/**
 * Outer boundary loops of a cell mask, in world meters, counter-clockwise.
 * Built from cell edges, then simplified so staircase edges become straight lines.
 */
export function contours(map: SimMap, mask: (i: number) => boolean, eps = 1.0): Pt[][] {
  const { width: W, height: H, cellSize: cs } = map;
  const at = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && mask(y * W + x);
  const key = (x: number, y: number) => y * (W + 1) + x;
  // directed edges with the inside on the left (y up)
  const out = new Map<number, Pt[]>();
  const add = (x0: number, y0: number, x1: number, y1: number) => {
    const k = key(x0, y0);
    if (!out.has(k)) out.set(k, []);
    out.get(k)!.push([x1, y1]);
  };
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      if (!at(x, y)) continue;
      if (!at(x, y - 1)) add(x, y, x + 1, y);
      if (!at(x + 1, y)) add(x + 1, y, x + 1, y + 1);
      if (!at(x, y + 1)) add(x + 1, y + 1, x, y + 1);
      if (!at(x - 1, y)) add(x, y + 1, x, y);
    }
  const loops: Pt[][] = [];
  for (const [k0, list] of out) {
    while (list.length) {
      const sx = k0 % (W + 1), sy = Math.floor(k0 / (W + 1));
      const loop: Pt[] = [[sx, sy]];
      let [px, py] = [sx, sy];
      let next = list.pop()!;
      let guard = 0;
      while (guard++ < 1e6) {
        const [nx, ny] = next;
        if (nx === sx && ny === sy) break;
        loop.push([nx, ny]);
        const cand = out.get(key(nx, ny));
        if (!cand || !cand.length) break;
        // at a pinch point take the left-most turn
        let pick = 0;
        if (cand.length > 1) {
          const din = [nx - px, ny - py];
          pick = cand.findIndex(([cx, cy]) => din[0] * (cy - ny) - din[1] * (cx - nx) > 0);
          if (pick < 0) pick = 0;
        }
        [px, py] = [nx, ny];
        next = cand.splice(pick, 1)[0];
      }
      if (loop.length >= 4) {
        // signed area > 0 => counter-clockwise => an outer boundary
        let area = 0;
        for (let i = 0; i < loop.length; i++) {
          const a = loop[i], b = loop[(i + 1) % loop.length];
          area += a[0] * b[1] - b[0] * a[1];
        }
        if (area > 0) loops.push(simplifyLoop(loop, eps).map(([x, y]) => [x * cs, y * cs] as Pt));
      }
    }
  }
  return loops;
}

/** Point inside a stair's footprint (an oriented rectangle), with a margin in meters. */
export function inStair(s: Stair, x: number, y: number, margin = 0): boolean {
  const dx = s.to[0] - s.from[0], dy = s.to[1] - s.from[1];
  const len = Math.hypot(dx, dy) || 1e-9;
  const ux = dx / len, uy = dy / len;
  const px = x - s.from[0], py = y - s.from[1];
  const along = px * ux + py * uy;
  const across = -px * uy + py * ux;
  return along >= -margin && along <= len + margin && Math.abs(across) <= s.width / 2 + margin;
}

/** Zhang-Suen thinning, in place on a 0/1 grid. */
function thin(g: Uint8Array, W: number, H: number) {
  const at = (x: number, y: number) => (x >= 0 && y >= 0 && x < W && y < H ? g[y * W + x] : 0);
  let changed = true;
  while (changed) {
    changed = false;
    for (const step of [0, 1]) {
      const del: number[] = [];
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          if (!g[y * W + x]) continue;
          const n = [at(x, y - 1), at(x + 1, y - 1), at(x + 1, y), at(x + 1, y + 1), at(x, y + 1), at(x - 1, y + 1), at(x - 1, y), at(x - 1, y - 1)];
          const b = n.reduce((s, v) => s + v, 0);
          if (b < 2 || b > 6) continue;
          let a = 0;
          for (let i = 0; i < 8; i++) if (!n[i] && n[(i + 1) % 8]) a++;
          if (a !== 1) continue;
          if (step === 0 ? n[0] * n[2] * n[4] || n[2] * n[4] * n[6] : n[0] * n[2] * n[6] || n[0] * n[4] * n[6]) continue;
          del.push(y * W + x);
        }
      for (const i of del) g[i] = 0;
      if (del.length) changed = true;
    }
  }
}

/**
 * Interior walls as straight segments (world meters): thins the wall cells to a
 * one-cell skeleton, follows its branches and straightens them.
 */
export function wallSegments(map: SimMap, exterior: Uint8Array, eps = 0.9): [Pt, Pt][] {
  const { width: W, height: H, cells, cellSize: cs } = map;
  const stairs = map.stairs ?? [];
  const g = new Uint8Array(W * H);
  // facade wall cells (next to the outside) are drawn by the facade, not as interior walls
  const touchesExterior = (x: number, y: number) => {
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const u = x + dx, v = y + dy;
        if (u < 0 || v < 0 || u >= W || v >= H || exterior[v * W + u]) return true;
      }
    return false;
  };
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (cells[i] !== CELL.WALL || exterior[i] || touchesExterior(x, y)) continue;
      const wx = (x + 0.5) * cs, wy = (y + 0.5) * cs;
      if (stairs.some((s) => inStair(s, wx, wy, cs))) continue;
      g[i] = 1;
    }
  thin(g, W, H);
  const N8: Pt[] = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
  const nbrs = (i: number) => {
    const x = i % W, y = (i - x) / W, res: number[] = [];
    for (const [dx, dy] of N8) {
      const u = x + dx, v = y + dy;
      if (u >= 0 && v >= 0 && u < W && v < H && g[v * W + u]) res.push(v * W + u);
    }
    return res;
  };
  const isNode = (i: number) => nbrs(i).length !== 2;
  const visited = new Set<string>();
  const ek = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`);
  const chains: number[][] = [];
  const walk = (start: number, first: number) => {
    const chain = [start, first];
    visited.add(ek(start, first));
    let prev = start, cur = first;
    while (!isNode(cur)) {
      const nx = nbrs(cur).find((n) => n !== prev && !visited.has(ek(cur, n)));
      if (nx === undefined) break;
      visited.add(ek(cur, nx));
      chain.push(nx);
      prev = cur;
      cur = nx;
    }
    chains.push(chain);
  };
  for (let i = 0; i < W * H; i++) {
    if (!g[i] || !isNode(i)) continue;
    for (const n of nbrs(i)) if (!visited.has(ek(i, n))) walk(i, n);
  }
  // loops without any junction
  for (let i = 0; i < W * H; i++) {
    if (!g[i]) continue;
    for (const n of nbrs(i)) if (!visited.has(ek(i, n))) walk(i, n);
  }
  const segs: [Pt, Pt][] = [];
  for (const ch of chains) {
    const pts: Pt[] = ch.map((i) => [i % W, Math.floor(i / W)]);
    // drop tiny spurs (stair hatching, text left in the plan)
    const loose = nbrs(ch[0]).length === 1 || nbrs(ch[ch.length - 1]).length === 1;
    if (pts.length < 3 || (pts.length < 5 && loose)) continue;
    const s = simplify(pts, eps);
    for (let k = 0; k < s.length - 1; k++) {
      segs.push([
        [(s[k][0] + 0.5) * cs, (s[k][1] + 0.5) * cs],
        [(s[k + 1][0] + 0.5) * cs, (s[k + 1][1] + 0.5) * cs],
      ]);
    }
  }
  return segs;
}
