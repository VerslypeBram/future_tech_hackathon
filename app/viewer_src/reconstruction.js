// Building reconstruction from a scan point cloud only (no map, no ground
// truth): the same code works on real Crazyflie ranger data.
//
// Input: flat Float32Array [x, y, z, ...] in world meters (contract axes,
// z = height above the take-off floor), as sent in `ScanPoints`.
//
// Steps:
// 1. Levels: floor and ceiling heights from a height histogram (robust to
//    noise and outliers; ceiling optional when there is no up-ranger).
// 2. Classify every point: floor / wall / ceiling.
// 3. Wall grid: 2D occupancy grid (default 10 cm) of wall-band points;
//    a cell is a wall with enough hits, and isolated cells are dropped
//    (spurious single returns, people, furniture edges).
// 4. Floor: cells seen by the downward sensor, grown up to `floorGrow`
//    meters, stopped by walls. Gives the explored floor area per room
//    without leaking far outside through doors or exits.

export const FLOOR = 0, WALL = 1, CEILING = 2;

const DEFAULTS = {
  res: 0.1, // m, grid cell size
  binSize: 0.05, // m, height histogram bin
  levelMinShare: 0.004, // a level needs ≥ 0.4 % of the points in its bin
  levelBand: 0.12, // m around floor / ceiling that counts as that surface
  minCeilingGap: 1.5, // m, otherwise "no ceiling detected"
  wallMinHits: 2,
  floorGrow: 1.5, // m
  maxCells: 4_000_000,
};

/** Floor and ceiling height from the height distribution. */
export function estimateLevels(pos, n, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  if (n === 0) return { floorZ: 0, ceilingZ: null };
  let zmin = Infinity, zmax = -Infinity;
  for (let i = 0; i < n; i++) {
    const z = pos[i * 3 + 2];
    if (z < zmin) zmin = z;
    if (z > zmax) zmax = z;
  }
  const bins = Math.max(1, Math.ceil((zmax - zmin) / o.binSize) + 1);
  const hist = new Uint32Array(bins);
  for (let i = 0; i < n; i++) hist[Math.floor((pos[i * 3 + 2] - zmin) / o.binSize)]++;
  const thr = Math.max(5, n * o.levelMinShare);
  let lo = -1, hi = -1;
  for (let b = 0; b < bins; b++) if (hist[b] >= thr) { lo = b; break; }
  for (let b = bins - 1; b >= 0; b--) if (hist[b] >= thr) { hi = b; break; }
  if (lo < 0) return { floorZ: 0, ceilingZ: null };
  const center = (b) => zmin + (b + 0.5) * o.binSize;
  // Positions are relative to the take-off floor: if the lowest dense level
  // is far from 0 there were no floor returns (no down sensor) → assume 0.
  const floorZ = Math.abs(center(lo)) <= 0.3 ? center(lo) : 0;
  const top = center(hi);
  const ceilingZ = top - floorZ >= o.minCeilingGap && isHorizontalLevel(pos, n, top, floorZ, o) ? top : null;
  return { floorZ, ceilingZ };
}

// A dense top level is a ceiling only if it is a horizontal surface. Ceiling
// returns come from the up-ranger above the flight path, where there are no
// wall returns lower down. A top level that is just the highest flight height
// hitting walls lies on top of other wall returns at the same xy.
function isHorizontalLevel(pos, n, levelZ, floorZ, o) {
  const cell = 0.25;
  const key = (x, y) => Math.floor(x / cell) * 1_000_003 + Math.floor(y / cell);
  const below = new Set();
  for (let i = 0; i < n; i++) {
    const z = pos[i * 3 + 2];
    if (z > floorZ + o.levelBand && z < levelZ - 0.3) below.add(key(pos[i * 3], pos[i * 3 + 1]));
  }
  let total = 0, stacked = 0;
  for (let i = 0; i < n; i++) {
    if (Math.abs(pos[i * 3 + 2] - levelZ) > o.levelBand) continue;
    total++;
    if (below.has(key(pos[i * 3], pos[i * 3 + 1]))) stacked++;
  }
  return total > 0 && stacked / total < 0.5;
}

/** Full reconstruction. Returns grids plus a class per point. */
export function reconstruct(pos, n, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const levels = estimateLevels(pos, n, o);
  const { floorZ, ceilingZ } = levels;

  const classes = new Uint8Array(n);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
    let c = WALL;
    if (z < floorZ + o.levelBand) c = FLOOR;
    else if (ceilingZ !== null && z > ceilingZ - o.levelBand) c = CEILING;
    classes[i] = c;
    if (c !== CEILING) {
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x > x1) x1 = x;
      if (y > y1) y1 = y;
    }
  }
  if (!(x1 >= x0)) return { levels, classes, grid: null };

  let res = o.res;
  const margin = 0.5;
  x0 -= margin; y0 -= margin; x1 += margin; y1 += margin;
  let w = Math.ceil((x1 - x0) / res), h = Math.ceil((y1 - y0) / res);
  while (w * h > o.maxCells) {
    res *= 1.5;
    w = Math.ceil((x1 - x0) / res);
    h = Math.ceil((y1 - y0) / res);
  }
  const cellOf = (x, y) => {
    const cx = Math.floor((x - x0) / res), cy = Math.floor((y - y0) / res);
    return cx >= 0 && cy >= 0 && cx < w && cy < h ? cy * w + cx : -1;
  };

  // Wall hits + highest wall point per cell; floor seeds.
  const hits = new Uint16Array(w * h);
  const top = new Float32Array(w * h);
  const seed = new Uint8Array(w * h);
  for (let i = 0; i < n; i++) {
    const k = cellOf(pos[i * 3], pos[i * 3 + 1]);
    if (k < 0) continue;
    if (classes[i] === WALL) {
      if (hits[k] < 65535) hits[k]++;
      if (pos[i * 3 + 2] > top[k]) top[k] = pos[i * 3 + 2];
    } else if (classes[i] === FLOOR) {
      seed[k] = 1;
    }
  }

  // Walls: enough hits and at least one occupied 8-neighbour.
  const wall = new Uint8Array(w * h);
  const wallCells = [];
  for (let cy = 0; cy < h; cy++) {
    for (let cx = 0; cx < w; cx++) {
      const k = cy * w + cx;
      if (hits[k] < o.wallMinHits) continue;
      let neighbours = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if ((dx || dy) && cx + dx >= 0 && cy + dy >= 0 && cx + dx < w && cy + dy < h &&
              hits[(cy + dy) * w + cx + dx] > 0) neighbours++;
        }
      }
      if (neighbours === 0) continue;
      wall[k] = 1;
      wallCells.push(k);
    }
  }

  // Blocking mask = walls dilated by one cell (closes small gaps between
  // noisy wall returns so the floor fill does not leak through).
  const block = new Uint8Array(w * h);
  for (const k of wallCells) {
    const cx = k % w, cy = (k / w) | 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = cx + dx, ny = cy + dy;
        if (nx >= 0 && ny >= 0 && nx < w && ny < h) block[ny * w + nx] = 1;
      }
    }
  }

  // Floor: multi-source BFS from the floor seeds, max floorGrow, 4-connected.
  const floor = new Uint8Array(w * h);
  const dist = new Uint16Array(w * h).fill(65535);
  const queue = new Int32Array(w * h);
  let qh = 0, qt = 0;
  for (let k = 0; k < w * h; k++) {
    if (seed[k] && !block[k]) {
      dist[k] = 0;
      floor[k] = 1;
      queue[qt++] = k;
    }
  }
  const maxD = Math.round(o.floorGrow / res);
  while (qh < qt) {
    const k = queue[qh++];
    const d = dist[k];
    if (d >= maxD) continue;
    const cx = k % w, cy = (k / w) | 0;
    const nb = [cx > 0 ? k - 1 : -1, cx < w - 1 ? k + 1 : -1, cy > 0 ? k - w : -1, cy < h - 1 ? k + w : -1];
    for (const m of nb) {
      if (m < 0 || block[m] || dist[m] !== 65535) continue;
      dist[m] = d + 1;
      floor[m] = 1;
      queue[qt++] = m;
    }
  }

  return {
    levels,
    classes,
    grid: { x0, y0, res, w, h, wall, wallCells, top, floor },
  };
}

/**
 * Greedy merge of a binary grid into rectangles (fewer, larger wall boxes:
 * no seams between 10 cm cells). Returns [{cx, cy, cw, ch}] in cells.
 */
export function mergeRects(mask, w, h) {
  const used = new Uint8Array(w * h);
  const rects = [];
  for (let cy = 0; cy < h; cy++) {
    for (let cx = 0; cx < w; cx++) {
      const k = cy * w + cx;
      if (!mask[k] || used[k]) continue;
      let cw = 1;
      while (cx + cw < w && mask[k + cw] && !used[k + cw]) cw++;
      let ch = 1;
      grow: while (cy + ch < h) {
        const row = (cy + ch) * w + cx;
        for (let i = 0; i < cw; i++) if (!mask[row + i] || used[row + i]) break grow;
        ch++;
      }
      for (let y = 0; y < ch; y++) used.fill(1, (cy + y) * w + cx, (cy + y) * w + cx + cw);
      rects.push({ cx, cy, cw, ch });
    }
  }
  return rects;
}
