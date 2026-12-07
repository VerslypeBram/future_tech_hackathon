// 3D view for the Flutter app. The look follows the React viewer's simulation
// (/viewer/src/scene); pure helpers (grid to shapes, doors, scan shader,
// particle pool, dock placement, textures) are imported from there directly.
//
// Everything is generated on the fly from the data the app forwards, in the
// same format as the backend contract:
//   {type:'map', map}                          → building, rooms, exits, docks
//   {type:'state', state}                      → drones, hazards, persons, routes, phase
//   {type:'points', reset, points:[x,y,z,...]} → scan point cloud
//   {type:'view', mode:'model'|'scan'|'map'}
//   {type:'select', id}                        → highlight a person (ring + beam), null = none
//   {type:'flash', droneId}                    → draw that drone's route thicker, null = normal
//   {type:'ignite', cell}                      → ripple confirming tap-to-ignite
// Back to the app: {type:'ready'}, {type:'cell', cell:[cx,cy]} (tap on floor).
//
// View modes:
//   model: building reconstructed from the scan points only (reconstruction.js)
//   scan:  the raw point cloud
//   map:   the building from the backend map: built up with a scan effect while
//          the drones map, the finished building (facade, doors, stairs) after
// Drones, docks, hazards, persons, routes, exits and room labels show in all three.
// The scene dims to dusk during an alarm so the fire stands out (bloom on HDR fire).
//
// Axes: contract world (x, y, z) → three (x, z, -y).

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { reconstruct, mergeRects, FLOOR, WALL } from './reconstruction.js';
import { labelRenderer } from './labels.js';
import { createBuilding, WALL_H } from './building.js';
import { createMarkers } from './markers.js';
import { createDrones } from './drones.js';
import { createDocks } from './docks.js';
import { createHazards } from './hazards.js';
import { createPersons } from './persons.js';
import { createRoutes } from './routes.js';
import { BUILDING, C, DARK_PHASES, DAY, DUSK, MAPPING_PHASES } from './theme.js';

const MAX_POINTS = 1_000_000;
const w2t = (x, y, z = 0) => new THREE.Vector3(x, z, -y);
const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
// ?lite=1: no bloom, no shadows, pixel ratio 1 (it also drops there by itself when slow)
const lite = new URLSearchParams(location.search).has('lite');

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

// --- renderer, post-processing ------------------------------------------------------

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
let dpr = lite ? 1 : Math.min(window.devicePixelRatio, 1.5);
renderer.setPixelRatio(dpr);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = !lite;
renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const bg = new THREE.Color(DAY.bg);
scene.background = bg;
scene.fog = new THREE.Fog(bg.clone(), 80, 200);

const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 500);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI / 2.05;

// Bloom only picks up the HDR fire, LEDs and scan line (threshold above the brightest wall).
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth / 2, window.innerHeight / 2), 0.8, 0.7, 1.0);
composer.addPass(bloom);
composer.addPass(new OutputPass());
let useBloom = !lite;

/** Fat-line materials need the canvas size in pixels. */
const resolution = new THREE.Vector2(window.innerWidth, window.innerHeight);

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  composer.setPixelRatio(dpr);
  composer.setSize(w, h);
  bloom.resolution.set(w / 2, h / 2);
  labelRenderer.setSize(w, h);
  resolution.set(w, h);
  scene.traverse((o) => o.material?.isLineMaterial && o.material.resolution.copy(resolution));
}
window.addEventListener('resize', resize);
labelRenderer.setSize(window.innerWidth, window.innerHeight);

// --- lighting: day, easing to dusk while the phase is ALARM or LANDING_ALL -----------

const ambient = new THREE.AmbientLight(0xffffff, DAY.ambient);
const hemi = new THREE.HemisphereLight(0xffffff, 0xb9b4a8, DAY.hemi);
const sun = new THREE.DirectionalLight(0xffffff, DAY.sun);
sun.castShadow = !lite;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0005;
sun.shadow.normalBias = 0.03;
Object.assign(sun.shadow.camera, { left: -75, right: 75, top: 75, bottom: -75, near: 0.5, far: 150 });
scene.add(ambient, hemi, sun, sun.target);
const dayBg = new THREE.Color(DAY.bg), duskBg = new THREE.Color(DUSK.bg);
let dusk = 0, dark = false;

function animateLight(dt) {
  const t = dark ? 1 : 0;
  if (Math.abs(dusk - t) < 0.001) return;
  dusk += (t - dusk) * (reduceMotion ? 1 : Math.min(1, dt * 0.8));
  bg.lerpColors(dayBg, duskBg, dusk);
  scene.fog.color.copy(bg);
  ambient.intensity = THREE.MathUtils.lerp(DAY.ambient, DUSK.ambient, dusk);
  hemi.intensity = THREE.MathUtils.lerp(DAY.hemi, DUSK.hemi, dusk);
  sun.intensity = THREE.MathUtils.lerp(DAY.sun, DUSK.sun, dusk);
}

// --- layers per view mode, and what every mode shows ----------------------------------

const modelLayer = new THREE.Group(); // reconstruction from points
const scanLayer = new THREE.Group(); // raw points
const mapLayer = new THREE.Group(); // building from the backend map
const markerLayer = new THREE.Group(); // exits, room labels
const docks = createDocks();
const drones = createDrones(scene, resolution);
const hazards = createHazards();
const persons = createPersons();
const routes = createRoutes(resolution);
scene.add(modelLayer, scanLayer, mapLayer, markerLayer, docks.group, hazards.group, persons.group, routes.group);

let viewMode = 'model';
function setViewMode(m) {
  if (!['model', 'scan', 'map'].includes(m)) return;
  viewMode = m;
  modelLayer.visible = m === 'model';
  scanLayer.visible = m === 'scan';
  mapLayer.visible = m === 'map';
  if (m === 'model' || m === 'scan') scheduleRebuild(0);
}

// --- map --------------------------------------------------------------------------------

let map = null;
let building = null, markers = null;
let known = new Set(), knownLen = -1;
let phase = null;
let lastDrones = [];
let floorPlane = null; // for tap → cell

function disposeTree(o) {
  o.traverse((c) => {
    c.geometry?.dispose();
    if (c.material && !Array.isArray(c.material)) c.material.dispose();
  });
}

function onMap(m) {
  map = m;
  knownLen = -1;
  for (const layer of [mapLayer, markerLayer]) {
    disposeTree(layer);
    layer.clear();
  }
  building = createBuilding(m);
  markers = createMarkers(m);
  mapLayer.add(building.group);
  markerLayer.add(markers.group);
  docks.setMap(m);
  drones.setMap(m);
  hazards.setMap(m);

  const W = m.width * m.cellSize, H = m.height * m.cellSize;
  if (floorPlane) scene.remove(floorPlane);
  floorPlane = new THREE.Mesh(new THREE.PlaneGeometry(W * 3, H * 3), new THREE.MeshBasicMaterial({ visible: false }));
  floorPlane.rotation.x = -Math.PI / 2;
  floorPlane.position.copy(w2t(W / 2, H / 2, 0));
  scene.add(floorPlane);
  // sun high over the building (from the front-left, as in the viewer), shadows framed on it
  sun.target.position.set(W / 2, 0, -H / 2);
  sun.position.set(W * 0.2, 30, H * 0.4);
  updateBuilding();
  if (!cameraPlaced) resetCamera();
}

/** Scan reveal while the drones map, the finished building once the map is done. */
function updateBuilding() {
  if (!map || !building) return;
  const showFull = phase !== null && !MAPPING_PHASES.has(phase);
  building.update(known, showFull, timer.getElapsed());
  markers.update(showFull ? null : known);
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
  // throttle: rebuilding is O(points)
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

function clearLayer(layer) {
  disposeTree(layer);
  layer.clear();
}

// Raw cloud: floor points warm grey, wall points from deep teal to scan cyan by height.
const SCAN_LO = new THREE.Color('#1f5f78'), SCAN_HI = new THREE.Color('#38d6ff');
function buildScan(r) {
  clearLayer(scanLayer);
  let nw = 0, nf = 0;
  for (let i = 0; i < nPts; i++) {
    if (r.classes[i] === WALL) nw++;
    else if (r.classes[i] === FLOOR) nf++;
  }
  const wallPos = new Float32Array(nw * 3), wallCol = new Float32Array(nw * 3), floorPos = new Float32Array(nf * 3);
  const tmp = new THREE.Color();
  const top = r.levels.ceilingZ ?? WALL_H;
  let a = 0, b = 0;
  for (let i = 0; i < nPts; i++) {
    const x = pts[i * 3], y = pts[i * 3 + 1], z = pts[i * 3 + 2];
    if (r.classes[i] === WALL) {
      wallPos[a * 3] = x; wallPos[a * 3 + 1] = z; wallPos[a * 3 + 2] = -y;
      tmp.copy(SCAN_LO).lerp(SCAN_HI, Math.min(1, Math.max(0, z / top)));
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
    pointsOf(floorPos, null, new THREE.PointsMaterial({ size: 0.04, color: '#b9b5ab' })),
    pointsOf(wallPos, wallCol, new THREE.PointsMaterial({ size: 0.035, vertexColors: true })),
  );
}

// Reconstructed building in the map's materials: slab-coloured floor where the
// drones saw floor, walls as full-height extrusions that cast shadows.
function buildModel(r) {
  clearLayer(modelLayer);
  const g = r.grid;
  if (!g) return;
  const floorZ = r.levels.floorZ;
  const ceil = r.levels.ceilingZ;
  const cv = document.createElement('canvas');
  cv.width = g.w;
  cv.height = g.h;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(g.w, g.h);
  const slab = new THREE.Color(BUILDING.slab);
  for (let cy = 0; cy < g.h; cy++) {
    for (let cx = 0; cx < g.w; cx++) {
      const k = cy * g.w + cx;
      if (!g.floor[k] && !g.wall[k]) continue;
      const o = ((g.h - 1 - cy) * g.w + cx) * 4; // image rows go down, world y goes up
      img.data[o] = slab.r * 255;
      img.data[o + 1] = slab.g * 255;
      img.data[o + 2] = slab.b * 255;
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.magFilter = THREE.NearestFilter;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(g.w * g.res, g.h * g.res), new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.95 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.copy(w2t(g.x0 + (g.w * g.res) / 2, g.y0 + (g.h * g.res) / 2, floorZ - 0.01));
  floor.receiveShadow = true;
  modelLayer.add(floor);

  const height = Math.min(WALL_H, (ceil ?? Infinity) - floorZ);
  const rects = mergeRects(g.wall, g.w, g.h);
  const walls = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: BUILDING.wall, roughness: 0.9 }), Math.max(1, rects.length));
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  rects.forEach((rc, i) => {
    const w = rc.cw * g.res, d = rc.ch * g.res;
    walls.setMatrixAt(i, m4.compose(w2t(g.x0 + rc.cx * g.res + w / 2, g.y0 + rc.cy * g.res + d / 2, floorZ + height / 2), q, s.set(w, height, d)));
  });
  walls.count = rects.length;
  walls.castShadow = walls.receiveShadow = true;
  walls.computeBoundingSphere();
  modelLayer.add(walls);
}

// --- ignite ripple ---------------------------------------------------------------------

// Confirms a tap-to-ignite: two red rings grow from the cell and fade (0.7 s).
// With reduced motion: one static ring that fades out.
const ripples = [];
const RIPPLE_SECONDS = 0.7;
function addRipple(cell) {
  if (!map || !Array.isArray(cell) || cell.length !== 2) return;
  const cs = map.cellSize;
  const pos = w2t((cell[0] + 0.5) * cs, (cell[1] + 0.5) * cs, 0.08);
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
      const cells = s.knownCells || [];
      // knownCells only grows until a reset: its length says when to rebuild the set
      if (cells.length !== knownLen) {
        knownLen = cells.length;
        known = new Set(cells);
      }
      phase = s.phase ?? null;
      dark = DARK_PHASES.has(phase);
      lastDrones = s.drones || [];
      updateBuilding();
      drones.onState(s);
      hazards.onHazards(s.hazards || []);
      persons.onPersons(s.persons || []);
      routes.onRoutes(s.routes || []);
      break;
    }
    case 'points':
      onPoints(!!msg.reset, msg.points || []);
      break;
    case 'view':
      setViewMode(msg.mode);
      break;
    case 'select':
      persons.select(msg.id);
      break;
    case 'ignite':
      addRipple(msg.cell);
      break;
    case 'flash':
      // a route changed ("Route gewijzigd"): draw it thicker for a moment
      routes.flash(msg.droneId);
      break;
  }
}

// --- camera & tap-to-cell ---------------------------------------------------------------

let cameraPlaced = false;
function resetCamera() {
  if (!map) return;
  const W = map.width * map.cellSize, H = map.height * map.cellSize;
  const c = w2t(W / 2, H / 2, 0);
  camera.position.set(c.x, Math.max(W, H) * 0.72, c.z + H * 0.85);
  controls.target.copy(c);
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

// --- performance: drop bloom, then resolution, when a tablet can't keep up -------------

const perf = { frames: 0, time: 0, slow: 0 };
function watchPerformance(dt) {
  if (document.hidden) return;
  perf.frames++;
  perf.time += dt;
  if (perf.time < 2) return;
  const fps = perf.frames / perf.time;
  perf.frames = perf.time = 0;
  perf.slow = fps < 40 ? perf.slow + 1 : 0;
  if (perf.slow < 2) return;
  perf.slow = 0;
  if (useBloom) {
    useBloom = false;
  } else if (dpr > 1) {
    dpr = 1;
    renderer.setPixelRatio(1);
    resize();
  } else if (renderer.shadowMap.enabled) {
    renderer.shadowMap.enabled = false;
    scene.traverse((o) => o.material && (o.material.needsUpdate = true));
  }
}

// --- loop ------------------------------------------------------------------------------

setViewMode(viewMode);
const timer = new THREE.Timer();
renderer.setAnimationLoop((ms) => {
  timer.update(ms);
  const dt = Math.min(timer.getDelta(), 0.1);
  const t = timer.getElapsed();
  animateLight(dt);
  building?.tick(t);
  drones.update(t, dt);
  docks.update(t, lastDrones);
  hazards.update(t, dt);
  persons.update(t, dt);
  routes.update(t, dt);
  animateRipples(dt);
  controls.update();
  if (useBloom) composer.render(dt);
  else renderer.render(scene, camera);
  labelRenderer.render(scene, camera);
  watchPerformance(dt);
});

// ?debug: scene handles for the browser console
if (new URLSearchParams(location.search).has('debug')) window.__viewer = { scene, camera, controls, renderer };

post({ type: 'ready' });
