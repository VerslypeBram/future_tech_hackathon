// The building drawn from the backend map, ported from the React viewer
// (/viewer/src/scene/Building.tsx); grid-to-shape code is shared with it.
//
// Two looks:
// - scan:  while the drones map, only scanned cells show: floor tiles flash in
//          and wall pieces build up with a cyan scan line (viewer scan.ts)
// - full:  once the map is done: slab, curved glass facade with a white band,
//          interior walls, real doors, stairs, tinted open spaces
// Exits and room labels are separate (markers.js), they show in every view mode.
import * as THREE from 'three';
import { CELL, cellCenter, toThree } from '../../viewer/src/types.ts';
import { chaikin, contours, exteriorMask, wallSegments } from '../../viewer/src/scene/geometry.ts';
import { doorBoxes, placeDoors } from '../../viewer/src/scene/doors.ts';
import { makeScanMaterial, STAGGER, UNKNOWN } from '../../viewer/src/scene/scan.ts';
import { BUILDING as COL } from './theme.js';

export const WALL_H = 2.6;
const BAND_H = 0.7; // white floor band above the glass, like the Penta facade
const WALL_T = 0.14; // interior wall thickness

// ---------- helpers ----------

/** Offsets a closed counter-clockwise loop outward (d > 0) or inward (d < 0). */
function offsetLoop(loop, d) {
  return loop.map((p, i) => {
    const a = loop[(i - 1 + loop.length) % loop.length], b = loop[(i + 1) % loop.length];
    const tx = b[0] - a[0], ty = b[1] - a[1];
    const len = Math.hypot(tx, ty) || 1;
    return [p[0] + (ty / len) * d, p[1] - (tx / len) * d];
  });
}

const shapeFrom = (loop) => new THREE.Shape(loop.map(([x, y]) => new THREE.Vector2(x, y)));
const pathFrom = (loop) => new THREE.Path(loop.map(([x, y]) => new THREE.Vector2(x, y)));

/** Vertical band along a closed loop, from z0 to z1 (world meters). */
function ribbon(loop, z0, z1) {
  const pos = [], idx = [];
  loop.forEach(([x, y], i) => {
    pos.push(...toThree(x, y, z0), ...toThree(x, y, z1));
    const j = (i + 1) % loop.length;
    idx.push(2 * i, 2 * j, 2 * i + 1, 2 * i + 1, 2 * j, 2 * j + 1);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** A segment a->b (world meters) as a box from height y0 to y0 + h, t thick. */
function seg(a, b, y0, h, t, extend = 0) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const [x, , z] = toThree((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0);
  return { pos: [x, y0 + h / 2, z], len: Math.hypot(dx, dy) + extend, angle: Math.atan2(dy, dx), h, t };
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const segMatrix = (s) => _m.compose(_p.set(...s.pos), _q.setFromAxisAngle(UP, s.angle), _s.set(s.len, s.h, s.t));
const unitBox = new THREE.BoxGeometry(1, 1, 1);

/** All segments as one instanced box mesh. */
function segments(segs, material, shadows = true) {
  const mesh = new THREE.InstancedMesh(unitBox, material, Math.max(1, segs.length));
  segs.forEach((s, i) => mesh.setMatrixAt(i, segMatrix(s)));
  mesh.count = segs.length;
  mesh.castShadow = shadows;
  mesh.receiveShadow = true;
  mesh.computeBoundingSphere();
  return mesh;
}

const std = (p) => new THREE.MeshStandardMaterial(p);
const flat = (shape, z, material) => {
  const m = new THREE.Mesh(new THREE.ShapeGeometry(shape), material);
  m.rotation.x = -Math.PI / 2;
  m.position.y = z;
  m.receiveShadow = true;
  return m;
};

// ---------- stairs ----------

function stairMeshes(s) {
  const rise = s.kind === 'seating' ? 0.4 : 0.18;
  const n = Math.max(2, Math.round(Math.abs(s.z1 - s.z0) / rise));
  const dx = s.to[0] - s.from[0], dy = s.to[1] - s.from[1];
  const len = Math.hypot(dx, dy), ux = dx / len, uy = dy / len, run = len / n;
  const steps = [];
  for (let i = 0; i < n; i++) {
    const top = s.z0 + ((s.z1 - s.z0) * (i + 1)) / n;
    const c = (i + 0.5) * run;
    const mid = [s.from[0] + ux * c, s.from[1] + uy * c];
    const a = [mid[0] - (uy * s.width) / 2, mid[1] + (ux * s.width) / 2];
    const b = [mid[0] + (uy * s.width) / 2, mid[1] - (ux * s.width) / 2];
    // seating steps are solid blocks down to the floor; a stair down only shows thin treads
    const bottom = s.kind === 'seating' ? s.z0 : top - 0.12;
    steps.push(seg(a, b, bottom, top - bottom, run + 0.01));
  }
  const off = s.width / 2 + 0.05;
  const rails = s.kind === 'stair'
    ? [1, -1].map((k) => seg([s.from[0] - uy * off * k, s.from[1] + ux * off * k], [s.to[0] - uy * off * k, s.to[1] + ux * off * k], 0, 1.0, 0.03))
    : [];
  const out = [segments(steps, std({ color: s.kind === 'seating' ? COL.wood : COL.step, roughness: 0.9 }))];
  if (rails.length) out.push(segments(rails, std({ color: COL.glass, roughness: 0.9, transparent: true, opacity: 0.35 }), false));
  return out;
}

// ---------- doors ----------

const DOOR_LOOK = {
  frame: { color: '#8f9396', roughness: 0.6 },
  leaf: { color: '#7d8185', roughness: 0.55 },
  header: { color: COL.wall, roughness: 0.9 },
  wood: { color: COL.wood, roughness: 0.7 },
  glass: { color: COL.glass, roughness: 0.05, metalness: 0.1, glass: true },
  handle: { color: '#d4d6d8', roughness: 0.3, metalness: 0.8 },
};

/** One instanced mesh per door part; `show(known)` hides doors none of whose cells is scanned. */
function doorParts(boxes, cells) {
  const group = new THREE.Group();
  const parts = [];
  for (const [kind, list] of Object.entries(boxes)) {
    if (!list.length) continue;
    const look = DOOR_LOOK[kind];
    const mat = std({
      color: look.color, roughness: look.roughness, metalness: look.metalness ?? 0,
      transparent: !!look.glass, opacity: look.glass ? 0.3 : 1, depthWrite: !look.glass,
    });
    const segs = list.map((b) => seg(b.a, b.b, b.y0, b.h, b.t));
    const mesh = segments(segs, mat, !look.glass);
    parts.push({ mesh, segs, list });
    group.add(mesh);
  }
  const show = (known) => {
    for (const { mesh, segs, list } of parts) {
      segs.forEach((s, i) => mesh.setMatrixAt(i, known && !cells[list[i].door].some((c) => known.has(c)) ? ZERO : segMatrix(s)));
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
  };
  return { group, show };
}

// ---------- scan reveal (live floor while mapping) ----------

/** Wall pieces: one instance each, hidden until a cell next to it is scanned, then built up by the scan shader. */
function scanWalls(pieces, map) {
  const scan = makeScanMaterial({ color: COL.wall, roughness: 0.9 }, true);
  const t = new Float32Array(Math.max(1, pieces.length)).fill(UNKNOWN);
  const geo = unitBox.clone();
  const attr = new THREE.InstancedBufferAttribute(t, 1);
  geo.setAttribute('aReveal', attr);
  const mesh = new THREE.InstancedMesh(geo, scan.material, Math.max(1, pieces.length));
  mesh.customDepthMaterial = scan.depth;
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  pieces.forEach(({ s }, i) => mesh.setMatrixAt(i, segMatrix(s)));
  mesh.count = pieces.length;
  const st = { init: false, known: 0 };
  const W = map.width;
  const near = (known, cx, cy) => {
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (known.has((cy + dy) * W + cx + dx)) return true;
    return false;
  };
  return {
    mesh,
    uniforms: scan.uniforms,
    reveal(known, now) {
      const first = !st.init; // what is already known when the view opens is drawn solid, no replay
      st.init = true;
      if (known.size < st.known) t.fill(UNKNOWN);
      st.known = known.size;
      let changed = known.size === 0;
      pieces.forEach((p, i) => {
        if (t[i] !== UNKNOWN || !near(known, p.cx, p.cy)) return;
        t[i] = first ? -100 : now + Math.random() * STAGGER;
        changed = true;
      });
      if (changed) attr.needsUpdate = true;
    },
  };
}

/** Floor tiles for the scanned walkable cells; a slot is handed out the first time a cell is seen. */
function scanTiles(map) {
  const cap = map.width * map.height;
  const scan = makeScanMaterial({ color: COL.slab, roughness: 0.95 }, false);
  const t = new Float32Array(cap).fill(UNKNOWN);
  const geo = new THREE.BoxGeometry(map.cellSize, 0.02, map.cellSize);
  const attr = new THREE.InstancedBufferAttribute(t, 1);
  geo.setAttribute('aReveal', attr);
  const mesh = new THREE.InstancedMesh(geo, scan.material, cap);
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.count = 0;
  const slots = new Map();
  const st = { init: false, known: 0 };
  return {
    mesh,
    uniforms: scan.uniforms,
    reveal(known, now) {
      const first = !st.init;
      st.init = true;
      if (known.size < st.known) {
        slots.clear();
        t.fill(UNKNOWN);
      }
      st.known = known.size;
      for (const i of known) {
        if (slots.has(i)) continue;
        const c = map.cells[i];
        if (c === undefined || c === CELL.WALL || c === CELL.OUTSIDE) continue;
        const n = slots.size;
        slots.set(i, n);
        const cx = i % map.width, cy = (i - cx) / map.width;
        const [x, y] = cellCenter(map, cx, cy);
        mesh.setMatrixAt(n, _m.makeTranslation(...toThree(x, y, 0.01)));
        t[n] = first ? -100 : now + Math.random() * STAGGER * 0.5;
      }
      mesh.count = slots.size;
      mesh.instanceMatrix.needsUpdate = true;
      attr.needsUpdate = true;
    },
  };
}

// ---------- building ----------

/**
 * Builds both looks for a map. `update(known, full, now)`: `full` shows the
 * finished building, otherwise only what `known` (cell indices) holds.
 */
export function createBuilding(map) {
  const group = new THREE.Group();
  const exterior = exteriorMask(map);
  const outline = map.outline?.length
    ? map.outline
    : (contours(map, (i) => !exterior[i], 1.2).sort((a, b) => b.length - a.length)[0] ?? []);
  const facade = outline.length ? chaikin(outline, 3) : [];
  const w = map.width * map.cellSize, h = map.height * map.cellSize;

  const traced = map.walls?.length ? map.walls.map(([x1, y1, x2, y2]) => [[x1, y1], [x2, y2]]) : wallSegments(map, exterior);
  // real doors where the plan has door cells, cut out of the walls
  const { doors, walls: wallLines } = placeDoors(map, traced);
  const boxes = doorBoxes(doors, WALL_H, WALL_T);
  const doorCells = doors.map((d) => d.cells);

  // ----- full building -----
  const full = new THREE.Group();
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(w + 40, h + 40), std({ color: COL.ground, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(w / 2, -0.31, -h / 2);
  ground.receiveShadow = true;
  full.add(ground);

  if (facade.length) {
    // floor slab, with holes where a stair goes down and for atrium voids
    const slab = shapeFrom(offsetLoop(facade, 0.25));
    for (const s of map.stairs ?? []) {
      if (s.z1 >= s.z0) continue;
      const dx = s.to[0] - s.from[0], dy = s.to[1] - s.from[1];
      const len = Math.hypot(dx, dy), ux = dx / len, uy = dy / len, hw = s.width / 2;
      slab.holes.push(pathFrom([
        [s.from[0] + uy * hw, s.from[1] - ux * hw], [s.to[0] + uy * hw, s.to[1] - ux * hw],
        [s.to[0] - uy * hw, s.to[1] + ux * hw], [s.from[0] - uy * hw, s.from[1] + ux * hw],
      ]));
    }
    for (const r of map.rooms) {
      if (!r.void) continue;
      const set = new Set(r.cells.map(([x, y]) => y * map.width + x));
      for (const l of contours(map, (i) => set.has(i), 1.0)) slab.holes.push(pathFrom([...l].reverse()));
    }
    const slabMesh = new THREE.Mesh(new THREE.ExtrudeGeometry(slab, { depth: 0.3, bevelEnabled: false }), std({ color: COL.slab, roughness: 0.95 }));
    slabMesh.rotation.x = -Math.PI / 2;
    slabMesh.position.y = -0.3;
    slabMesh.receiveShadow = true;
    full.add(slabMesh);

    const bandMat = std({ color: COL.band, roughness: 0.6, side: THREE.DoubleSide });
    full.add(new THREE.Mesh(ribbon(offsetLoop(facade, 0.25), -0.3, 0.05), bandMat));
    full.add(new THREE.Mesh(ribbon(facade, 0, WALL_H), std({
      color: COL.glass, roughness: 0.1, metalness: 0.1, transparent: true, opacity: 0.27, side: THREE.DoubleSide, depthWrite: false,
    })));
    const band = new THREE.Mesh(ribbon(offsetLoop(facade, 0.35), WALL_H, WALL_H + BAND_H), bandMat);
    band.castShadow = true;
    full.add(band);
    // top band: a white ring with some depth, like the floor edges in the photos
    const ring = shapeFrom(offsetLoop(facade, 0.35));
    ring.holes.push(pathFrom(offsetLoop(facade, -0.6).reverse()));
    full.add(flat(ring, WALL_H + BAND_H, bandMat));
  }

  // tinted floors for the open spaces and stairwells
  for (const r of map.rooms) {
    if (r.void) continue;
    const color = COL.rooms[r.id] ?? (r.id.startsWith('stair') ? COL.rooms.stair : undefined);
    if (!color) continue;
    const set = new Set(r.cells.map(([x, y]) => y * map.width + x));
    const mat = std({ color, roughness: 0.95, side: THREE.DoubleSide });
    for (const l of contours(map, (i) => set.has(i), 1.0)) full.add(flat(shapeFrom(l), 0.004, mat));
  }

  full.add(segments(wallLines.map(([a, b]) => seg(a, b, 0, WALL_H, WALL_T, WALL_T)), std({ color: COL.wall, roughness: 0.9 })));
  // glass balustrade around atrium voids
  const rails = [];
  for (const r of map.rooms) {
    if (!r.void) continue;
    const set = new Set(r.cells.map(([x, y]) => y * map.width + x));
    for (const l of contours(map, (i) => set.has(i), 1.0)) l.forEach((p, i) => rails.push(seg(p, l[(i + 1) % l.length], 0, 1.0, 0.04, 0.04)));
  }
  if (rails.length) full.add(segments(rails, std({ color: COL.glass, roughness: 0.9, transparent: true, opacity: 0.4 }), false));
  const fullDoors = doorParts(boxes, doorCells);
  fullDoors.show(null);
  full.add(fullDoors.group);
  for (const s of map.stairs ?? []) full.add(...stairMeshes(s));

  // ----- scan reveal -----
  const scanned = new THREE.Group();
  // the same walls cut into short pieces, so only scanned parts show
  const pieces = [];
  for (const [a, b] of wallLines) {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.ceil(len / 0.5));
    for (let k = 0; k < n; k++) {
      const p = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
      const q = [a[0] + ((b[0] - a[0]) * (k + 1)) / n, a[1] + ((b[1] - a[1]) * (k + 1)) / n];
      const cx = Math.floor((p[0] + q[0]) / 2 / map.cellSize), cy = Math.floor((p[1] + q[1]) / 2 / map.cellSize);
      pieces.push({ s: seg(p, q, 0, WALL_H, WALL_T, WALL_T), cx, cy });
    }
  }
  const tiles = scanTiles(map);
  const walls = scanWalls(pieces, map);
  const scanDoors = doorParts(boxes, doorCells);
  scanned.add(tiles.mesh, walls.mesh, scanDoors.group);

  group.add(full, scanned);
  let lastKnown = null;
  return {
    group,
    update(known, showFull, now) {
      full.visible = showFull;
      scanned.visible = !showFull;
      if (showFull || known === lastKnown) return;
      lastKnown = known;
      tiles.reveal(known, now);
      walls.reveal(known, now);
      scanDoors.show(known);
    },
    tick(now) {
      tiles.uniforms.uTime.value = now;
      walls.uniforms.uTime.value = now;
    },
  };
}
