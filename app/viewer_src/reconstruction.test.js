// node --test   (no dependencies)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estimateLevels, reconstruct, mergeRects, FLOOR, WALL, CEILING } from './reconstruction.js';

// Deterministic noise.
let seed = 1;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const noise = (s) => (rand() - 0.5) * 2 * s;

/**
 * Simulated scan of a 6 × 4 m room (ceiling 2.6 m) with an interior wall at
 * x = 3 from y = 0 to 2.5 (1.5 m gap = doorway), like ranger returns:
 * wall points at two flight heights, floor + ceiling points along the path.
 */
function room({ ceiling = true, outliers = 0 } = {}) {
  const pts = [];
  const add = (x, y, z) => pts.push(x + noise(0.015), y + noise(0.015), z + noise(0.015));
  for (const z of [0.7, 1.8]) {
    for (let t = 0; t <= 6; t += 0.05) { add(t, 0, z); add(t, 4, z); }
    for (let t = 0; t <= 4; t += 0.05) { add(0, t, z); add(6, t, z); }
    for (let t = 0; t <= 2.5; t += 0.05) add(3, t, z);
  }
  for (let x = 0.5; x <= 5.5; x += 0.1) {
    for (const y of [1, 3.2]) {
      add(x, y, 0);
      if (ceiling) add(x, y, 2.6);
    }
  }
  for (let i = 0; i < outliers; i++) pts.push(rand() * 6, rand() * 4, 0.3 + rand() * 2);
  return new Float32Array(pts);
}

test('levels: floor ≈ 0, ceiling ≈ 2.6', () => {
  const p = room();
  const { floorZ, ceilingZ } = estimateLevels(p, p.length / 3);
  assert.ok(Math.abs(floorZ) < 0.05, `floor ${floorZ}`);
  assert.ok(Math.abs(ceilingZ - 2.6) < 0.05, `ceiling ${ceilingZ}`);
});

test('levels: no up sensor → no ceiling, walls stay walls', () => {
  const p = room({ ceiling: false });
  const r = reconstruct(p, p.length / 3);
  assert.equal(r.levels.ceilingZ, null);
  assert.ok(!r.classes.includes(CEILING));
});

test('classifies floor, wall and ceiling points', () => {
  const p = room();
  const n = p.length / 3;
  const r = reconstruct(p, n);
  for (let i = 0; i < n; i++) {
    const z = p[i * 3 + 2];
    const expected = z < 0.2 ? FLOOR : z > 2.4 ? CEILING : WALL;
    assert.equal(r.classes[i], expected, `point z=${z}`);
  }
});

test('wall grid finds the walls, keeps the doorway open, drops outliers', () => {
  const p = room({ outliers: 40 });
  const { grid: g } = reconstruct(p, p.length / 3);
  const at = (x, y) => g.wall[Math.floor((y - g.y0) / g.res) * g.w + Math.floor((x - g.x0) / g.res)];
  assert.equal(at(3, 1.2), 1, 'interior wall');
  assert.equal(at(1.5, 0), 1, 'outer wall');
  assert.equal(at(3, 3.4), 0, 'doorway open');
  // Random outliers in the middle of the room are not walls.
  let stray = 0;
  for (let y = 0.8; y <= 3.2; y += 0.1) for (let x = 0.8; x <= 2.2; x += 0.1) stray += at(x, y);
  assert.ok(stray <= 2, `stray wall cells: ${stray}`);
});

test('floor fills the rooms but not far outside', () => {
  const p = room();
  const { grid: g } = reconstruct(p, p.length / 3);
  const at = (x, y) => g.floor[Math.floor((y - g.y0) / g.res) * g.w + Math.floor((x - g.x0) / g.res)];
  assert.equal(at(1.5, 2), 1);
  assert.equal(at(4.5, 2), 1);
  assert.equal(at(-0.4, 2), 0, 'outside the outer wall');
});

test('empty input', () => {
  const r = reconstruct(new Float32Array(0), 0);
  assert.equal(r.grid, null);
});

test('mergeRects covers every set cell exactly once', () => {
  const p = room();
  const { grid: g } = reconstruct(p, p.length / 3);
  const rects = mergeRects(g.wall, g.w, g.h);
  const cover = new Uint8Array(g.w * g.h);
  for (const r of rects) {
    for (let y = r.cy; y < r.cy + r.ch; y++) for (let x = r.cx; x < r.cx + r.cw; x++) cover[y * g.w + x]++;
  }
  for (let k = 0; k < cover.length; k++) assert.equal(cover[k], g.wall[k], `cell ${k}`);
  assert.ok(rects.length < g.wallCells.length / 3, `${rects.length} rects for ${g.wallCells.length} cells`);
});
