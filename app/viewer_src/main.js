// 3D view for the Flutter app (design: app/DESIGN_SYSTEM.md).
// Everything is generated on the fly from the data the app forwards, in the
// same format as the backend contract:
//   {type:'map', map}                          → room names, exits, docks; grid for "Kaart"
//   {type:'state', state}                      → drones, hazards, persons, routes
//   {type:'points', reset, points:[x,y,z,...]} → scan point cloud
//   {type:'view', mode:'model'|'scan'|'map'}
//   {type:'select', id}                        → highlight a person (ring + beam), null = none
//   {type:'flash', droneId}                    → draw that drone's route thicker, null = normal
// Back to the app: {type:'ready'}, {type:'cell', cell:[cx,cy]} (tap on floor).
//
// View modes:
//   model: building reconstructed from the scan points only (reconstruction.js),
//          walls cut at SECTION_H like a floor plan
//   scan:  the raw point cloud (ceiling hidden, like a section view)
//   map:   the backend's grid map (cells in knownCells)
//
// Axes: contract world (x, y, z) → three (x, z, -y).

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { reconstruct, mergeRects, FLOOR, WALL } from './reconstruction.js';

// --- design tokens (DESIGN_SYSTEM.md §2) ---------------------------------------

const C = {
  primary: 0xff5a1f,
  ink: 0x111111,
  inkSecondary: 0x5b5b5b,
  inkTertiary: 0x8e8e8e,
  lineStrong: 0xcfcfcf,
  wallTop: 0x9a9a9a,
  surface: 0xffffff,
  canvas: 0xededed,
  canvasEmergency: 0xe2e2e2,
  success: 0x1f9d55,
  warning: 0xf2a900,
  critical: 0xd92d20,
  info: 0x2f6fde,
  fireOuter: 0xff8a3d,
  smoke: 0x6b6b6b,
  glass: 0xbfd6f2,
};
const css = (hex) => '#' + hex.toString(16).padStart(6, '0');

const STANDBY = new Set(['PRE_MAPPING', 'MAPPING', 'MAPPING_COMPLETE', 'READY_FOR_EMERGENCY']);
const CELL = { floor: 0, wall: 1, door: 2, window: 3, exit: 4 };
const PERSON_COLORS = { TRAPPED: C.critical, ESCORTED: C.primary, SAFE: C.success };
// Escort = blue, firefighter = orange (DESIGN_SYSTEM.md §2.3).
const ROUTE_COLORS = { escort: C.info, firefighter: C.primary };
const DEFAULT_WALL_H = 2.6;
// Walls are drawn as a horizontal section (like a floor plan) so every room,
// person and fire stays visible from above. Full height: "Scan" mode.
const SECTION_H = 1.2;
const DRONE_SCALE = 5; // a Crazyflie is ~10 cm: scaled up to stay visible
const MAX_POINTS = 1_000_000;

const w2t = (x, y, z = 0) => new THREE.Vector3(x, z, -y);
const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

// --- host bridge (Android WebView channel or iframe parent) --------------------

function post(msg) {
  const s = JSON.stringify(msg);
  if (window.FlutterChannel) window.FlutterChannel.postMessage(s);
  else if (window.parent !== window) window.parent.postMessage(s, '*');
}

window.viewerReceive = (msg) => handle(typeof msg === 'string' ? JSON.parse(msg) : msg);
window.addEventListener('message', (e) => {
  if (e.source === window) return;
  try {
    handle(typeof e.data === 'string' ? JSON.parse(e.data) : e.data);
  } catch (_) { /* not for us */ }
});

// --- scene ----------------------------------------------------------------------

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(C.canvas);

const camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.05, 500);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI / 2 - 0.08;

// Light from the top-left (§2.3).
scene.add(new THREE.HemisphereLight(0xffffff, 0xd8d8d8, 2.2));
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.position.set(-12, 30, -8);
scene.add(sun);

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// Layers per view mode.
const modelLayer = new THREE.Group(); // reconstruction from points
const scanLayer = new THREE.Group(); // raw points
const mapLayer = new THREE.Group(); // backend grid
const markers = new THREE.Group(); // labels, exits, docks (from map metadata)
scene.add(modelLayer, scanLayer, mapLayer, markers);

let viewMode = 'model';
function setViewMode(m) {
  if (!['model', 'scan', 'map'].includes(m)) return;
  viewMode = m;
  modelLayer.visible = m === 'model';
  scanLayer.visible = m === 'scan';
  mapLayer.visible = m === 'map';
  if (m === 'model' || m === 'scan') scheduleRebuild(0);
}

// --- labels (canvas textures; Inter is bundled with the app) ------------------------

const fontReady = document.fonts?.load('500 32px Inter').catch(() => {}) ?? Promise.resolve();

/** Map label (§6.10): `label` style on a white 80 % pill. */
function labelSprite(text, { fg = css(C.ink), bg = 'rgba(255,255,255,0.8)', height = 0.6 } = {}) {
  const px = 48; // font size in texture pixels
  const cv = document.createElement('canvas');
  const ctx = cv.getContext('2d');
  const font = `500 ${px}px Inter, system-ui, sans-serif`;
  ctx.font = font;
  const tw = Math.ceil(ctx.measureText(text).width);
  const padX = px * 0.6, padY = px * 0.35;
  cv.width = tw + padX * 2;
  cv.height = px + padY * 2;
  ctx.font = font;
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.roundRect(0, 0, cv.width, cv.height, 4);
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, padX, cv.height / 2 + 2);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  sprite.scale.set((height * cv.width) / cv.height, height, 1);
  sprite.renderOrder = 10;
  return sprite;
}

// --- map metadata: room labels, exits, docks + grid for "Kaart" ---------------------

let map = null;
let known = new Set();
let knownCount = -1;
let floorPlane = null; // for tap → cell
const wallMat = new THREE.MeshStandardMaterial({ color: C.lineStrong, roughness: 0.95 });
const wallTopMat = new THREE.MeshStandardMaterial({ color: C.wallTop, roughness: 0.95 });
const glassMat = new THREE.MeshStandardMaterial({ color: C.glass, transparent: true, opacity: 0.55, depthWrite: false });
const exitMat = new THREE.MeshStandardMaterial({ color: C.success });
const floorMat = new THREE.MeshStandardMaterial({ color: C.surface, roughness: 1 });
let grid = null; // instanced meshes for map mode
const roomLabels = new Map(); // room id → sprite

function onMap(m) {
  map = m;
  knownCount = -1;
  mapLayer.clear();
  markers.clear();
  roomLabels.clear();
  const cs = m.cellSize, W = m.width * cs, H = m.height * cs;

  // Invisible plane for taps, always there.
  if (floorPlane) scene.remove(floorPlane);
  floorPlane = new THREE.Mesh(new THREE.PlaneGeometry(W * 3, H * 3), new THREE.MeshBasicMaterial({ visible: false }));
  floorPlane.rotation.x = -Math.PI / 2;
  floorPlane.position.copy(w2t(W / 2, H / 2, 0));
  scene.add(floorPlane);

  // Map mode: instanced cells.
  const count = (v) => Math.max(1, m.cells.filter((c) => c === v).length);
  const box = (h) => new THREE.BoxGeometry(cs, h, cs);
  grid = {
    floor: new THREE.InstancedMesh(new THREE.BoxGeometry(cs, 0.02, cs), floorMat, Math.max(1, m.cells.length)),
    glass: new THREE.InstancedMesh(new THREE.BoxGeometry(cs, SECTION_H, cs * 0.35), glassMat, count(CELL.window)),
  };
  grid.walls = new THREE.Group(); // merged boxes, rebuilt in updateKnown
  mapLayer.add(...Object.values(grid));

  // Exits (§2.3: green door + "EXIT" label) and docks.
  for (const [cx, cy] of m.exits || []) {
    const p = w2t((cx + 0.5) * cs, (cy + 0.5) * cs, 0);
    const tile = new THREE.Mesh(new THREE.BoxGeometry(cs * 1.6, 0.04, cs * 1.6), exitMat);
    tile.position.copy(p);
    const lbl = labelSprite('EXIT', { fg: '#ffffff', bg: css(C.success), height: 0.36 });
    lbl.position.copy(p).setY(SECTION_H + 0.5);
    markers.add(tile, lbl);
  }
  for (const d of m.docks || []) {
    const dock = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.02, 0.18), new THREE.MeshStandardMaterial({ color: C.inkTertiary }));
    dock.position.copy(w2t(d.x, d.y, d.z - 0.03));
    markers.add(dock);
  }

  // Room labels, shown once a room has been seen.
  fontReady.then(() => {
    for (const r of m.rooms || []) {
      if (!r.cells?.length) continue;
      let sx = 0, sy = 0;
      for (const [cx, cy] of r.cells) { sx += cx; sy += cy; }
      const lbl = labelSprite(r.name);
      lbl.position.copy(w2t(((sx / r.cells.length) + 0.5) * cs, ((sy / r.cells.length) + 0.5) * cs, 0.35));
      lbl.userData.cells = r.cells.map(([cx, cy]) => cy * m.width + cx);
      lbl.visible = false;
      roomLabels.set(r.id, lbl);
      markers.add(lbl);
    }
    updateKnown(true);
  });
  updateKnown(true);
  if (!cameraPlaced) resetCamera();
}

function updateKnown(force = false) {
  if (!map || (!force && known.size === knownCount)) return;
  knownCount = known.size;
  for (const lbl of roomLabels.values()) lbl.visible = lbl.userData.cells.some((k) => known.has(k));
  if (!grid) return;
  const cs = map.cellSize, m4 = new THREE.Matrix4();
  const n = { floor: 0, glass: 0 };
  const wallMask = new Uint8Array(map.width * map.height);
  for (const i of known) {
    const v = map.cells[i];
    const x = ((i % map.width) + 0.5) * cs, y = (Math.floor(i / map.width) + 0.5) * cs;
    if (v === CELL.wall) wallMask[i] = 1;
    else if (v === CELL.window) grid.glass.setMatrixAt(n.glass++, m4.makeTranslation(w2t(x, y, SECTION_H / 2)));
    else grid.floor.setMatrixAt(n.floor++, m4.makeTranslation(w2t(x, y, -0.01)));
  }
  for (const k of ['floor', 'glass']) {
    grid[k].count = n[k];
    grid[k].instanceMatrix.needsUpdate = true;
  }
  mapLayer.remove(grid.walls);
  grid.walls = wallBoxes(mergeRects(wallMask, map.width, map.height), 0, 0, cs, 0, SECTION_H);
  mapLayer.add(grid.walls);
}

/** Wall section boxes (light grey) with a darker top edge, from grid rects. */
function wallBoxes(rects, x0, y0, res, floorZ, height) {
  const g = new THREE.Group();
  const n = Math.max(1, rects.length);
  const walls = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), wallMat, n);
  const tops = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), wallTopMat, n);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  rects.forEach((r, i) => {
    const w = r.cw * res, d = r.ch * res;
    const x = x0 + r.cx * res + w / 2, y = y0 + r.cy * res + d / 2;
    walls.setMatrixAt(i, m4.compose(w2t(x, y, floorZ + height / 2), q, s.set(w, height, d)));
    tops.setMatrixAt(i, m4.compose(w2t(x, y, floorZ + height + 0.01), q, s.set(w, 0.02, d)));
  });
  walls.count = tops.count = rects.length;
  g.add(walls, tops);
  return g;
}

// --- scan points: storage + reconstruction ------------------------------------------

let pts = new Float32Array(3 * 65536); // world coords, grows
let nPts = 0;

function onPoints(reset, list) {
  if (reset) nPts = 0;
  const need = (nPts + list.length / 3) * 3;
  if (need > pts.length) {
    const grown = new Float32Array(Math.min(MAX_POINTS * 3, Math.max(need, pts.length * 2)));
    grown.set(pts.subarray(0, nPts * 3));
    pts = grown;
  }
  for (let i = 0; i + 2 < list.length && nPts < MAX_POINTS; i += 3, nPts++) {
    pts[nPts * 3] = list[i];
    pts[nPts * 3 + 1] = list[i + 1];
    pts[nPts * 3 + 2] = list[i + 2];
  }
  scheduleRebuild();
}

let rebuildTimer = null;
function scheduleRebuild(delay) {
  if (rebuildTimer !== null) return;
  // Throttle: rebuilding is O(points); slower for very large clouds.
  const d = delay ?? (nPts > 200_000 ? 1000 : 250);
  rebuildTimer = setTimeout(() => {
    rebuildTimer = null;
    rebuild();
  }, d);
}

function rebuild() {
  if (!modelLayer.visible && !scanLayer.visible) return;
  const r = reconstruct(pts, nPts);
  buildScan(r);
  buildModel(r);
}

// Raw cloud: walls dark by height, floor light, ceiling hidden (section view).
function buildScan(r) {
  scanLayer.clear();
  let nw = 0, nf = 0;
  for (let i = 0; i < nPts; i++) {
    if (r.classes[i] === WALL) nw++;
    else if (r.classes[i] === FLOOR) nf++;
  }
  const wallPos = new Float32Array(nw * 3), wallCol = new Float32Array(nw * 3), floorPos = new Float32Array(nf * 3);
  const lo = new THREE.Color(C.inkTertiary), hi = new THREE.Color(C.ink), tmp = new THREE.Color();
  const top = r.levels.ceilingZ ?? DEFAULT_WALL_H;
  let a = 0, b = 0;
  for (let i = 0; i < nPts; i++) {
    const x = pts[i * 3], y = pts[i * 3 + 1], z = pts[i * 3 + 2];
    if (r.classes[i] === WALL) {
      wallPos[a * 3] = x; wallPos[a * 3 + 1] = z; wallPos[a * 3 + 2] = -y;
      tmp.copy(lo).lerp(hi, Math.min(1, Math.max(0, z / top)));
      wallCol[a * 3] = tmp.r; wallCol[a * 3 + 1] = tmp.g; wallCol[a * 3 + 2] = tmp.b;
      a++;
    } else if (r.classes[i] === FLOOR) {
      floorPos[b * 3] = x; floorPos[b * 3 + 1] = z; floorPos[b * 3 + 2] = -y;
      b++;
    }
  }
  const pointsOf = (pos, col, material) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    if (col) g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const p = new THREE.Points(g, material);
    p.frustumCulled = false;
    return p;
  };
  scanLayer.add(
    pointsOf(floorPos, null, new THREE.PointsMaterial({ size: 0.04, color: C.lineStrong })),
    pointsOf(wallPos, wallCol, new THREE.PointsMaterial({ size: 0.035, vertexColors: true })),
  );
  const g = r.grid;
  if (g) {
    const base = new THREE.Mesh(new THREE.PlaneGeometry(g.w * g.res, g.h * g.res), new THREE.MeshBasicMaterial({ color: C.surface, transparent: true, opacity: 0.5 }));
    base.rotation.x = -Math.PI / 2;
    base.position.copy(w2t(g.x0 + (g.w * g.res) / 2, g.y0 + (g.h * g.res) / 2, -0.02));
    scanLayer.add(base);
  }
}

// Reconstructed building: white floor where the drones saw floor, walls as
// light-grey extrusions with a darker top edge (§2.3).
function buildModel(r) {
  modelLayer.clear();
  const g = r.grid;
  if (!g) return;
  const floorZ = r.levels.floorZ;
  const ceil = r.levels.ceilingZ;

  // Floor: one texture, one pixel per grid cell.
  const cv = document.createElement('canvas');
  cv.width = g.w;
  cv.height = g.h;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(g.w, g.h);
  for (let cy = 0; cy < g.h; cy++) {
    for (let cx = 0; cx < g.w; cx++) {
      const k = cy * g.w + cx;
      if (!g.floor[k] && !g.wall[k]) continue;
      // Image rows go down, world y goes up → flip.
      const o = ((g.h - 1 - cy) * g.w + cx) * 4;
      img.data[o] = img.data[o + 1] = img.data[o + 2] = 255;
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(g.w * g.res, g.h * g.res), new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 1 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.copy(w2t(g.x0 + (g.w * g.res) / 2, g.y0 + (g.h * g.res) / 2, floorZ - 0.01));
  modelLayer.add(floor);

  // Walls: merged rectangles, cut at the section height (never above the
  // ceiling when one was measured).
  const h = Math.min(SECTION_H, (ceil ?? Infinity) - floorZ);
  modelLayer.add(wallBoxes(mergeRects(g.wall, g.w, g.h), g.x0, g.y0, g.res, floorZ, h));
}

// --- drones: primary square marker with heading tick (§6.10) ------------------------

const drones = new Map();

function makeDrone() {
  const g = new THREE.Group();
  const orange = new THREE.MeshStandardMaterial({ color: C.primary, roughness: 0.6 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.014, 0.045), orange);
  const outline = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.01, 0.052), new THREE.MeshBasicMaterial({ color: C.surface }));
  outline.position.y = -0.004;
  g.add(outline, body);
  const armMat = new THREE.MeshStandardMaterial({ color: C.ink });
  for (const a of [Math.PI / 4, -Math.PI / 4]) {
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.005, 0.007), armMat);
    arm.rotation.y = a;
    g.add(arm);
  }
  const rotorMat = new THREE.MeshStandardMaterial({ color: C.inkSecondary, transparent: true, opacity: 0.45 });
  for (const [x, z] of [[0.033, 0.033], [-0.033, 0.033], [0.033, -0.033], [-0.033, -0.033]]) {
    const r = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.002, 20), rotorMat);
    r.position.set(x, 0.008, z);
    g.add(r);
  }
  // Heading tick.
  const tick = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.006, 0.008), new THREE.MeshBasicMaterial({ color: C.ink }));
  tick.position.set(0.045, 0.006, 0);
  g.add(tick);
  const led = new THREE.Mesh(new THREE.SphereGeometry(0.008, 12, 8), new THREE.MeshBasicMaterial({ color: C.ink }));
  led.position.set(0, -0.01, 0);
  g.add(led);
  g.scale.setScalar(DRONE_SCALE);

  // Height stem + shadow help to read the z position.
  const stem = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, -1, 0)]),
    new THREE.LineBasicMaterial({ color: C.primary, transparent: true, opacity: 0.5 }));
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.14, 24), new THREE.MeshBasicMaterial({ color: C.ink, transparent: true, opacity: 0.15, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2;
  scene.add(g, stem, shadow);
  return { group: g, body, led, stem, shadow, target: null };
}

function onDrones(list) {
  const seen = new Set();
  for (const d of list) {
    seen.add(d.id);
    let o = drones.get(d.id);
    if (!o) {
      o = makeDrone();
      drones.set(d.id, o);
      o.group.position.copy(w2t(d.x, d.y, d.z));
    }
    o.target = { p: w2t(d.x, d.y, d.z), yaw: (d.yaw * Math.PI) / 180 };
    o.led.material.color.set(d.led && d.led !== '#000000' ? d.led : C.ink);
    o.body.material.color.set(d.linkOk === false ? C.inkTertiary : C.primary);
  }
  for (const [id, o] of drones) {
    if (!seen.has(id)) {
      scene.remove(o.group, o.stem, o.shadow);
      drones.delete(id);
    }
  }
}

function animateDrones(dt) {
  const k = 1 - Math.exp(-dt * 12); // ~100 ms smoothing between 10 Hz states
  for (const o of drones.values()) {
    if (!o.target) continue;
    o.group.position.lerp(o.target.p, k);
    const cur = o.group.rotation.y;
    const diff = Math.atan2(Math.sin(o.target.yaw - cur), Math.cos(o.target.yaw - cur));
    o.group.rotation.y = cur + diff * k;
    const p = o.group.position;
    o.stem.position.copy(p);
    o.stem.scale.y = Math.max(0.001, p.y);
    o.shadow.position.set(p.x, 0.01, p.z);
  }
}

// --- hazards: soft radial areas (§6.10), persons, routes ---------------------------

function radialTexture(inner, outer) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const ctx = cv.getContext('2d');
  const grd = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, inner);
  grd.addColorStop(0.55, outer);
  grd.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grd;
  ctx.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const fireTex = radialTexture('rgba(217,45,32,0.95)', 'rgba(255,138,61,0.55)');
const smokeTex = radialTexture('rgba(107,107,107,0.35)', 'rgba(107,107,107,0.2)');
const heatTex = radialTexture('rgba(242,169,0,0.6)', 'rgba(242,169,0,0.25)');
const gasTex = radialTexture('rgba(242,169,0,0.45)', 'rgba(160,92,224,0.2)');

const hazardGroup = new THREE.Group();
const personGroup = new THREE.Group();
const routeGroup = new THREE.Group();
scene.add(hazardGroup, personGroup, routeGroup);
const pulsing = [];
let hazardKey = '', personKey = '', routeKey = '';
let selectedId = null, flashDrone = null, lastPersons = [], lastRoutes = [];

function onHazards(list) {
  const vis = list.filter((h) => h.discovered);
  const key = vis.map((h) => `${h.type}${h.cell}:${h.intensity.toFixed(1)}`).join('|');
  if (key === hazardKey) return;
  hazardKey = key;
  hazardGroup.clear();
  pulsing.length = 0;
  const cs = map ? map.cellSize : 0.5;
  for (const h of vis) {
    const x = (h.cell[0] + 0.5) * cs, y = (h.cell[1] + 0.5) * cs;
    if (h.type === 'fire') {
      // Area on the floor (radius = intensity) + a standing glow.
      const r = cs * (1.4 + 1.6 * h.intensity);
      const area = new THREE.Mesh(new THREE.PlaneGeometry(r * 2, r * 2), new THREE.MeshBasicMaterial({ map: fireTex, transparent: true, depthWrite: false }));
      area.rotation.x = -Math.PI / 2;
      area.position.copy(w2t(x, y, 0.03));
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: fireTex, transparent: true, depthWrite: false, opacity: 0.7 }));
      glow.position.copy(w2t(x, y, 0.5 + 0.4 * h.intensity));
      glow.scale.setScalar(0.8 + 1.0 * h.intensity);
      area.userData.base = 1;
      glow.userData.base = glow.scale.x;
      hazardGroup.add(area, glow);
      pulsing.push(area, glow);
    } else {
      const tex = h.type === 'smoke' ? smokeTex : h.type === 'heat' ? heatTex : gasTex;
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
      s.position.copy(w2t(x, y, h.type === 'smoke' ? 1.9 : 0.4));
      s.scale.setScalar(1.0 + 1.2 * h.intensity);
      hazardGroup.add(s);
    }
  }
}

/** Person marker (§6.10): circle in status color with glyph + priority badge. */
function personSprite(status, priority) {
  const color = PERSON_COLORS[status] ?? C.critical;
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.arc(56, 64, 48, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = css(color);
  ctx.beginPath(); ctx.arc(56, 64, 42, 0, Math.PI * 2); ctx.fill();
  // Glyph: SAFE = check, otherwise a person.
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#ffffff';
  if (status === 'SAFE') {
    ctx.lineWidth = 10; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(36, 66); ctx.lineTo(51, 81); ctx.lineTo(78, 50); ctx.stroke();
  } else {
    ctx.beginPath(); ctx.arc(56, 46, 11, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.roundRect(40, 60, 32, 30, [14, 14, 4, 4]); ctx.fill();
  }
  if (priority != null) {
    ctx.fillStyle = css(C.ink);
    ctx.fillRect(84, 8, 38, 38);
    ctx.fillStyle = '#ffffff';
    ctx.font = '600 28px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(String(priority), 103, 28);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
  s.scale.setScalar(0.75);
  s.renderOrder = 11;
  return s;
}

function onPersons(list) {
  lastPersons = list;
  const vis = list.filter((p) => p.discovered);
  const key = selectedId + '#' + vis.map((p) => `${p.id}${p.status}${p.priority}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join('|');
  if (key === personKey) return;
  personKey = key;
  personGroup.clear();
  for (const p of vis) {
    const marker = personSprite(p.status, p.priority);
    marker.position.copy(w2t(p.x, p.y, 1.5));
    const stem = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([w2t(p.x, p.y, 0), w2t(p.x, p.y, 1.2)]),
      new THREE.LineBasicMaterial({ color: PERSON_COLORS[p.status] ?? C.critical }));
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.32, 0.4, 32),
      new THREE.MeshBasicMaterial({ color: PERSON_COLORS[p.status] ?? C.critical, transparent: true, opacity: 0.8, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.copy(w2t(p.x, p.y, 0.03));
    personGroup.add(marker, stem, ring);
    if (p.id === selectedId) {
      // Selected in the list: white + ink ring on the floor and a tall beam.
      for (const [r0, r1, color] of [[0.6, 0.78, 0xffffff], [0.66, 0.74, C.ink]]) {
        const sel = new THREE.Mesh(new THREE.RingGeometry(r0, r1, 40),
          new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, depthTest: false }));
        sel.rotation.x = -Math.PI / 2;
        sel.position.copy(w2t(p.x, p.y, 0.05));
        sel.renderOrder = 12;
        personGroup.add(sel);
      }
      const beam = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([w2t(p.x, p.y, 0), w2t(p.x, p.y, 2.6)]),
        new THREE.LineBasicMaterial({ color: C.ink, depthTest: false }));
      beam.renderOrder = 12;
      personGroup.add(beam);
    }
  }
}

function onRoutes(list) {
  lastRoutes = list;
  const key = flashDrone + '#' + JSON.stringify(list);
  if (key === routeKey) return;
  routeKey = key;
  routeGroup.clear();
  for (const r of list) {
    if (!r.points || r.points.length < 2) continue;
    const curve = new THREE.CatmullRomCurve3(r.points.map(([x, y]) => w2t(x, y, 0.15)), false, 'catmullrom', 0);
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, r.points.length * 8, r.droneId && r.droneId === flashDrone ? 0.11 : 0.05, 6),
      new THREE.MeshBasicMaterial({ color: ROUTE_COLORS[r.kind] ?? C.ink }));
    routeGroup.add(tube);
  }
}

// --- ignite ripple ---------------------------------------------------------------------

// Confirms a tap-to-ignite: two red rings grow from the cell and fade (0.7 s).
// With reduced motion: one static ring that fades out.
const ripples = [];
const RIPPLE_SECONDS = 0.7;
function addRipple(cell) {
  if (!map || !Array.isArray(cell) || cell.length !== 2) return;
  const cs = map.cellSize;
  const pos = w2t((cell[0] + 0.5) * cs, (cell[1] + 0.5) * cs, 0.06);
  for (const delay of reduceMotion ? [0] : [0, 0.18]) {
    const m = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 48),
      new THREE.MeshBasicMaterial({ color: C.critical, transparent: true, depthTest: false, side: THREE.DoubleSide }));
    m.rotation.x = -Math.PI / 2;
    m.position.copy(pos);
    m.renderOrder = 13;
    m.visible = false;
    scene.add(m);
    ripples.push({ m, age: -delay, cs });
  }
}
function animateRipples(dt) {
  for (let i = ripples.length - 1; i >= 0; i--) {
    const r = ripples[i];
    r.age += dt;
    if (r.age >= RIPPLE_SECONDS) {
      scene.remove(r.m);
      r.m.geometry.dispose();
      r.m.material.dispose();
      ripples.splice(i, 1);
      continue;
    }
    if (r.age < 0) continue;
    const t = r.age / RIPPLE_SECONDS;
    r.m.visible = true;
    r.m.scale.setScalar(reduceMotion ? r.cs * 3 : r.cs * (1 + 5 * t));
    r.m.material.opacity = 1 - t;
  }
}

// --- messages ------------------------------------------------------------------------

function handle(msg) {
  if (!msg || typeof msg !== 'object') return;
  switch (msg.type) {
    case 'map':
      onMap(msg.map);
      break;
    case 'state': {
      const s = msg.state;
      known = new Set(s.knownCells || []);
      updateKnown();
      onDrones(s.drones || []);
      onHazards(s.hazards || []);
      onPersons(s.persons || []);
      onRoutes(s.routes || []);
      scene.background.set(STANDBY.has(s.phase) ? C.canvas : C.canvasEmergency);
      break;
    }
    case 'points':
      onPoints(!!msg.reset, msg.points || []);
      break;
    case 'view':
      setViewMode(msg.mode);
      break;
    case 'select':
      selectedId = msg.id ?? null;
      onPersons(lastPersons);
      break;
    case 'ignite':
      addRipple(msg.cell);
      break;
    case 'flash':
      // A route changed ("Route gewijzigd"): draw it thicker for a moment.
      flashDrone = msg.droneId ?? null;
      onRoutes(lastRoutes);
      break;
  }
}

// --- camera & tap-to-cell ---------------------------------------------------------------

let cameraPlaced = false;
function resetCamera() {
  if (!map) return;
  const W = map.width * map.cellSize, H = map.height * map.cellSize;
  const c = w2t(W / 2, H / 2, 0);
  const r = Math.max(W, H);
  controls.target.copy(c);
  // Isometric-like overview from the front-left.
  camera.position.set(c.x - r * 0.35, r * 0.95, c.z + r * 0.85);
  controls.update();
  cameraPlaced = true;
}
renderer.domElement.addEventListener('dblclick', resetCamera);

const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
let down = null;
renderer.domElement.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY }; });
renderer.domElement.addEventListener('pointerup', (e) => {
  if (!down || !map || !floorPlane) return;
  const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
  down = null;
  if (moved > 6) return; // a drag (orbit), not a tap
  ndc.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const hit = ray.intersectObject(floorPlane)[0];
  if (!hit) return;
  const cx = Math.floor(hit.point.x / map.cellSize), cy = Math.floor(-hit.point.z / map.cellSize);
  if (cx >= 0 && cy >= 0 && cx < map.width && cy < map.height) post({ type: 'cell', cell: [cx, cy] });
});

// --- loop ------------------------------------------------------------------------------

setViewMode(viewMode);
const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.1);
  const t = clock.elapsedTime;
  animateDrones(dt);
  animateRipples(dt);
  if (!reduceMotion) {
    // Fire pulse: 1.6 s sine loop (§8).
    const pulse = 1 + 0.12 * Math.sin((t * 2 * Math.PI) / 1.6);
    for (const p of pulsing) {
      if (p.isSprite) p.scale.setScalar(p.userData.base * pulse);
      else p.scale.set(pulse, pulse, 1);
    }
  }
  controls.update();
  renderer.render(scene, camera);
});

post({ type: 'ready' });
