// Fire, smoke and heat/gas from state.hazards, ported from the React viewer
// (/viewer/src/scene/hazards). Each effect is one draw call, animated in its
// shader; the CPU only touches the buffers when a new state arrives. Only
// hazards a drone has found (`discovered`) are drawn, like the rest of the app.
import * as THREE from 'three';
import { cellCenter, toThree } from '../../viewer/src/types.ts';
import { FadePool, noiseTexture, particleGeometry, syncParticles } from '../../viewer/src/scene/hazards/pool.ts';

const FIRE_CELLS = 800;
const FLAMES_PER_CELL = 5;
const EMBERS_PER_CELL = 2;
const MAX_FIRE_LIGHTS = 3; // every light costs shader time on all lit materials (tablets)

// ---------- fire (viewer Fire.tsx) ----------

const flameVert = /* glsl */ `
  attribute vec3 aCenter;
  attribute float aSeed;
  attribute float aValue;
  uniform float uTime;
  varying vec2 vUv;
  varying float vLife;
  varying float vAlpha;
  varying float vSeed;
  void main() {
    vUv = uv;
    vSeed = aSeed;
    float rank = fract(aSeed * 17.31);
    float show = smoothstep(rank * 0.8, rank * 0.8 + 0.15, aValue);
    float speed = 0.7 + aSeed * 0.6;
    float life = fract(uTime * speed + aSeed * 7.13);
    vLife = life;
    float height = 0.5 + 1.3 * aValue;
    vec3 c = aCenter;
    float a = aSeed * 6.2831;
    float r = 0.16 * (1.0 - life * 0.6) * (0.4 + aValue);
    c.x += cos(a) * r + sin(uTime * 2.7 + aSeed * 40.0) * 0.05 * life;
    c.z += sin(a) * r + cos(uTime * 2.3 + aSeed * 30.0) * 0.05 * life;
    c.y += 0.05 + life * height * (0.6 + 0.4 * life);
    float size = (0.45 + 0.6 * aValue) * mix(0.75, 1.25, fract(aSeed * 5.3)) * (1.0 - life * 0.5) * show;
    vAlpha = show * step(0.001, aValue);
    vec4 mv = modelViewMatrix * vec4(c, 1.0);
    mv.xy += position.xy * size * vec2(1.0, 1.25);
    gl_Position = projectionMatrix * mv;
  }
`;

const flameFrag = /* glsl */ `
  uniform float uTime;
  uniform sampler2D uNoise;
  varying vec2 vUv;
  varying float vLife;
  varying float vAlpha;
  varying float vSeed;
  void main() {
    if (vAlpha <= 0.0) discard;
    vec2 p = vUv - 0.5;
    p.x *= 1.0 + vUv.y * 0.5;
    float r = length(p) * 2.0;
    float n = texture2D(uNoise, vUv * vec2(0.5, 0.35) + vec2(vSeed * 3.7, vSeed * 1.3 - uTime * 0.9)).r;
    float shape = 1.0 - smoothstep(0.1, 1.0, r + (n - 0.5) * 0.55);
    shape *= shape;
    float fadeIn = smoothstep(0.0, 0.08, vLife);
    float fadeOut = 1.0 - smoothstep(0.45, 1.0, vLife);
    float a = shape * fadeIn * fadeOut * vAlpha;
    if (a < 0.003) discard;
    vec3 hot = vec3(1.0, 0.72, 0.32) * 1.7;
    vec3 mid = vec3(1.0, 0.3, 0.04) * 1.15;
    vec3 cool = vec3(0.5, 0.06, 0.01) * 0.6;
    vec3 col = mix(hot, mid, smoothstep(0.0, 0.35, vLife + (1.0 - shape) * 0.3));
    col = mix(col, cool, smoothstep(0.35, 0.85, vLife));
    gl_FragColor = vec4(col, a * 0.4);
  }
`;

const emberVert = /* glsl */ `
  attribute vec3 aCenter;
  attribute float aSeed;
  attribute float aValue;
  uniform float uTime;
  varying float vLife;
  varying float vAlpha;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    float life = fract(uTime * (0.25 + aSeed * 0.2) + aSeed * 11.7);
    vLife = life;
    float rank = fract(aSeed * 23.1);
    vAlpha = step(rank, aValue) * step(0.001, aValue);
    vec3 c = aCenter;
    float a = aSeed * 6.2831 + uTime * (0.6 + aSeed);
    c.x += cos(a) * (0.1 + life * 0.6) + sin(uTime * 3.0 + aSeed * 50.0) * 0.1;
    c.z += sin(a) * (0.1 + life * 0.6);
    c.y += 0.3 + life * (2.0 + aValue * 1.2);
    vec4 mv = modelViewMatrix * vec4(c, 1.0);
    mv.xy += position.xy * 0.045 * (1.0 - life * 0.5);
    gl_Position = projectionMatrix * mv;
  }
`;

const emberFrag = /* glsl */ `
  varying float vLife;
  varying float vAlpha;
  varying vec2 vUv;
  void main() {
    float r = length(vUv - 0.5) * 2.0;
    float a = (1.0 - smoothstep(0.0, 1.0, r)) * vAlpha * (1.0 - smoothstep(0.6, 1.0, vLife));
    if (a < 0.01) discard;
    gl_FragColor = vec4(vec3(1.0, 0.5, 0.12) * 3.0, a);
  }
`;

const additive = (vertexShader, fragmentShader, uniforms) =>
  new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });

/** Up to MAX_FIRE_LIGHTS fire cells far apart, strongest first, with the intensity around each summed up. */
function lightSpots(cells) {
  const spots = [];
  for (const c of [...cells].sort((a, b) => b.v - a.v)) {
    const near = spots.find((s) => Math.hypot(s.x - c.x, s.y - c.y) < 6);
    if (near) near.v += c.v * 0.15;
    else if (spots.length < MAX_FIRE_LIGHTS) spots.push({ ...c });
  }
  return spots;
}

function createFire(group) {
  const pool = new FadePool(FIRE_CELLS);
  const flames = particleGeometry(FIRE_CELLS, FLAMES_PER_CELL);
  const embers = particleGeometry(FIRE_CELLS, EMBERS_PER_CELL);
  const uniforms = { uTime: { value: 0 }, uNoise: { value: noiseTexture() } };
  const flameMesh = new THREE.Mesh(flames, additive(flameVert, flameFrag, uniforms));
  const emberMesh = new THREE.Mesh(embers, additive(emberVert, emberFrag, uniforms));
  flameMesh.frustumCulled = emberMesh.frustumCulled = false;
  flameMesh.renderOrder = 3;
  emberMesh.renderOrder = 4;
  const lights = Array.from({ length: MAX_FIRE_LIGHTS }, () => new THREE.PointLight('#ff7a2a', 0, 12, 1.6));
  group.add(flameMesh, emberMesh, ...lights);
  let spots = [];
  return {
    set(map, hazards) {
      pool.begin();
      const cells = [];
      for (const h of hazards) {
        if (h.type !== 'fire' || !h.discovered) continue;
        const [x, y] = cellCenter(map, h.cell[0], h.cell[1]);
        const [tx, ty, tz] = toThree(x, y, 0);
        pool.set(h.cell[1] * map.width + h.cell[0], tx, ty, tz, Math.max(0.05, h.intensity));
        cells.push({ x, y, v: h.intensity });
      }
      pool.end();
      spots = lightSpots(cells);
    },
    clear() {
      pool.clear();
      spots = [];
    },
    update(t, dt) {
      uniforms.uTime.value = t;
      pool.step(dt, 1.8);
      // both geometries copy positions from the same dirty flags
      const dirty = pool.dirty.slice(0, pool.used);
      syncParticles(flames, pool, FLAMES_PER_CELL);
      pool.dirty.set(dirty);
      syncParticles(embers, pool, EMBERS_PER_CELL);
      lights.forEach((l, i) => {
        const s = spots[i];
        if (!s) {
          l.intensity += (0 - l.intensity) * Math.min(1, dt * 3);
          return;
        }
        l.position.set(...toThree(s.x, s.y, 1.1));
        const flicker = 0.85 + 0.1 * Math.sin(t * 17 + i * 3) + 0.08 * Math.sin(t * 7.3 + i);
        l.intensity += (Math.min(25, 5 + s.v * 6) * flicker - l.intensity) * Math.min(1, dt * 6);
      });
    },
  };
}

// ---------- smoke (viewer Smoke.tsx): ~1 m blocks of slowly turning noise puffs under the ceiling ----------

const SMOKE_ENTRIES = 4096;
const PUFFS = 3;
const CEILING_Z = 2.15;

const smokeVert = /* glsl */ `
  attribute vec3 aCenter;
  attribute float aSeed;
  attribute float aValue;
  uniform float uTime;
  uniform float uScale;
  varying vec2 vUv;
  varying float vAlpha;
  varying float vSeed;
  void main() {
    vSeed = aSeed;
    float life = fract(uTime * (0.035 + aSeed * 0.03) + aSeed * 5.1);
    vec3 c = aCenter;
    float spread = 0.45 + 0.05 * c.y;
    float a = aSeed * 6.2831 + uTime * 0.08 * (aSeed - 0.5);
    c.x += cos(a) * spread * fract(aSeed * 3.3) + sin(uTime * 0.21 + aSeed * 9.0) * 0.25;
    c.z += sin(a) * spread * fract(aSeed * 7.7) + cos(uTime * 0.17 + aSeed * 13.0) * 0.25;
    c.y += (life - 0.3) * 0.7;
    vAlpha = aValue * smoothstep(0.0, 0.25, life) * (1.0 - smoothstep(0.65, 1.0, life));
    float size = uScale * (0.9 + 0.9 * aValue) * (0.8 + 0.4 * life) * (1.0 + 0.05 * aCenter.y) * step(0.001, aValue);
    float rot = aSeed * 6.2831 + uTime * 0.1 * (aSeed - 0.5);
    vec2 q = vec2(cos(rot) * position.x - sin(rot) * position.y, sin(rot) * position.x + cos(rot) * position.y);
    vUv = uv;
    vec4 mv = modelViewMatrix * vec4(c, 1.0);
    mv.xy += q * size;
    gl_Position = projectionMatrix * mv;
  }
`;

const smokeFrag = /* glsl */ `
  uniform sampler2D uNoise;
  uniform float uTime;
  uniform float uOpacity;
  varying vec2 vUv;
  varying float vAlpha;
  varying float vSeed;
  void main() {
    if (vAlpha <= 0.0) discard;
    vec2 p = vUv - 0.5;
    float r = length(p) * 2.0;
    vec4 n = texture2D(uNoise, vUv * 0.7 + vec2(vSeed * 4.1, vSeed * 2.3) + uTime * 0.01);
    float billow = n.g * 0.6 + n.b * 0.4;
    float shape = 1.0 - smoothstep(0.2, 1.0, r + (0.5 - billow) * 0.8);
    float a = shape * vAlpha * uOpacity;
    if (a < 0.004) discard;
    vec3 dark = vec3(0.035, 0.035, 0.04);
    vec3 light = vec3(0.17, 0.17, 0.18);
    vec3 col = mix(dark, light, clamp(billow * 0.8 + p.y * 0.6 + 0.2, 0.0, 1.0));
    gl_FragColor = vec4(col, a);
  }
`;

function createSmoke(group) {
  const pool = new FadePool(SMOKE_ENTRIES);
  const geo = particleGeometry(SMOKE_ENTRIES, PUFFS);
  const mat = new THREE.ShaderMaterial({
    vertexShader: smokeVert,
    fragmentShader: smokeFrag,
    uniforms: { uTime: { value: 0 }, uNoise: { value: noiseTexture() }, uScale: { value: 1.5 }, uOpacity: { value: 0.6 } },
    transparent: true,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  group.add(mesh);
  return {
    set(map, hazards) {
      const B = Math.max(1, Math.round(1 / map.cellSize)); // cells per block side
      const BW = Math.ceil(map.width / B);
      const blocks = new Map();
      for (const h of hazards) {
        if (h.type !== 'smoke' || h.intensity < 0.05 || !h.discovered) continue;
        const b = Math.floor(h.cell[1] / B) * BW + Math.floor(h.cell[0] / B);
        blocks.set(b, Math.max(blocks.get(b) ?? 0, h.intensity));
      }
      pool.begin();
      const size = B * map.cellSize;
      for (const [b, v] of blocks) {
        const [tx, , tz] = toThree(((b % BW) + 0.5) * size, (Math.floor(b / BW) + 0.5) * size, 0);
        pool.set(b, tx, CEILING_Z, tz, v);
      }
      pool.end();
    },
    clear: () => pool.clear(),
    update(t, dt) {
      mat.uniforms.uTime.value = t;
      pool.step(dt, 1.2);
      syncParticles(geo, pool, PUFFS);
    },
  };
}

// ---------- heat and gas glow on the floor (viewer FloorOverlay.tsx) ----------

const overlayVert = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const overlayFrag = /* glsl */ `
  uniform sampler2D uField;
  uniform sampler2D uNoise;
  uniform float uTime;
  uniform vec2 uSize;
  varying vec2 vUv;
  void main() {
    vec4 f = texture2D(uField, vUv);
    vec2 m = vUv * uSize;
    float n1 = texture2D(uNoise, m / 9.0 + vec2(uTime * 0.02, uTime * 0.015)).r;
    float n2 = texture2D(uNoise, m / 3.5 - vec2(0.0, uTime * 0.12)).g;
    float n3 = texture2D(uNoise, m / 6.0 + vec2(uTime * 0.05, -uTime * 0.03)).b;
    float heat = smoothstep(0.02, 0.85, f.r);
    float gas = smoothstep(0.02, 0.85, f.g);
    float fire = smoothstep(0.05, 0.9, f.b);
    vec3 heatCol = mix(vec3(1.0, 0.78, 0.25), vec3(0.95, 0.18, 0.04), heat);
    float heatA = heat * (0.42 + 0.22 * n2);
    float pulse = 0.5 + 0.5 * sin(uTime * 1.4 + n1 * 6.2831);
    vec3 gasCol = mix(vec3(0.62, 0.92, 0.18), vec3(0.85, 0.95, 0.25), n3);
    float gasA = gas * (0.28 + 0.2 * pulse) * (0.7 + 0.6 * n1);
    vec3 fireCol = vec3(1.0, 0.32, 0.05) * (1.6 + 1.6 * n2);
    float fireA = fire * (0.55 + 0.35 * n1);
    vec3 col = heatCol * heatA;
    float a = heatA;
    col = col * (1.0 - gasA) + gasCol * gasA;
    a = a + gasA * (1.0 - a);
    col += fireCol * fireA;
    a = max(a, fireA * 0.6);
    if (a < 0.004) discard;
    gl_FragColor = vec4(col, a);
  }
`;

function createFloorOverlay(group, map) {
  const { width: W, height: H, cellSize: cs } = map;
  const raw = new Float32Array(W * H * 3), target = new Float32Array(W * H * 3), shown = new Float32Array(W * H * 3);
  const tex = new THREE.DataTexture(new Uint8Array(W * H * 4), W, H, THREE.RGBAFormat);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  const mat = new THREE.ShaderMaterial({
    vertexShader: overlayVert,
    fragmentShader: overlayFrag,
    uniforms: { uField: { value: tex }, uNoise: { value: noiseTexture() }, uTime: { value: 0 }, uSize: { value: new THREE.Vector2(W * cs, H * cs) } },
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(W * cs, H * cs), mat);
  mesh.position.set((W * cs) / 2, 0.04, -(H * cs) / 2);
  mesh.rotation.x = -Math.PI / 2;
  mesh.renderOrder = 1;
  group.add(mesh);
  let active = false;
  return {
    set(hazards) {
      raw.fill(0);
      for (const h of hazards) {
        if (!h.discovered) continue;
        const ch = h.type === 'heat' ? 0 : h.type === 'gas' ? 1 : h.type === 'fire' ? 2 : -1;
        if (ch < 0) continue;
        const i = (h.cell[1] * W + h.cell[0]) * 3 + ch;
        if (h.intensity > raw[i]) raw[i] = h.intensity;
      }
      // 3x3 blur keeps the cell grid from showing; a cell's own value wins over its blur
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++)
          for (let ch = 0; ch < 3; ch++) {
            let s = 0, w = 0;
            for (let dy = -1; dy <= 1; dy++) {
              const yy = y + dy;
              if (yy < 0 || yy >= H) continue;
              for (let dx = -1; dx <= 1; dx++) {
                const xx = x + dx;
                if (xx < 0 || xx >= W) continue;
                const k = dx === 0 && dy === 0 ? 4 : dx === 0 || dy === 0 ? 2 : 1;
                s += raw[(yy * W + xx) * 3 + ch] * k;
                w += k;
              }
            }
            const i = (y * W + x) * 3 + ch;
            target[i] = Math.max(raw[i] * 0.85, s / w);
          }
      active = true;
    },
    update(t, dt) {
      mat.uniforms.uTime.value = t;
      if (!active) return;
      // ease toward the target so changes and discoveries fade in instead of popping
      const k = 1 - Math.exp(-dt * 3);
      const data = tex.image.data;
      let moving = false;
      for (let i = 0, j = 0; i < shown.length; i += 3, j += 4) {
        for (let ch = 0; ch < 3; ch++) {
          const d = target[i + ch] - shown[i + ch];
          if (Math.abs(d) > 0.002) moving = true;
          shown[i + ch] += d * k;
          data[j + ch] = Math.min(255, Math.round(shown[i + ch] * 255));
        }
        data[j + 3] = 255;
      }
      tex.needsUpdate = true;
      if (!moving) active = false;
    },
    dispose() {
      group.remove(mesh);
      mesh.geometry.dispose();
      mat.dispose();
      tex.dispose();
    },
  };
}

// ---------- all hazards ----------

export function createHazards() {
  const group = new THREE.Group();
  const fire = createFire(group);
  const smoke = createSmoke(group);
  let overlay = null, map = null, last = null;
  return {
    group,
    setMap(m) {
      map = m;
      overlay?.dispose();
      overlay = createFloorOverlay(group, m);
      fire.clear();
      smoke.clear();
      last = null;
    },
    onHazards(list) {
      if (!map || list === last) return;
      last = list;
      fire.set(map, list);
      smoke.set(map, list);
      overlay.set(list);
    },
    update(t, dt) {
      fire.update(t, dt);
      smoke.update(t, dt);
      overlay?.update(t, dt);
    },
  };
}
