// Smoke: soft, slowly turning noise sprites. Cells are merged into ~1 m blocks to keep the
// sprite count down. In rooms the smoke hangs as a layer under the ceiling; where the
// atrium is open above, it climbs as a column through the open storeys and spreads under the roof.
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useSimStore } from '../../store';
import { toThree, type SimMap, type SimState } from '../../types';
import { FadePool, noiseTexture, particleGeometry, syncParticles } from './pool';
import { columnTop } from './rise';

const MAX_ENTRIES = 4096;
const PUFFS = 3;
const MIN_INTENSITY = 0.05;
const CEILING_Z = 2.15;
const LEVEL_STEP = 1.8; // meters between puff layers in an atrium column

const vert = /* glsl */ `
  attribute vec3 aCenter;
  attribute float aSeed;
  attribute float aValue;
  uniform float uTime;
  uniform float uScale;
  varying vec2 vUv;
  varying float vAlpha;
  varying float vSeed;
  varying float vHeight;
  void main() {
    vSeed = aSeed;
    float life = fract(uTime * (0.035 + aSeed * 0.03) + aSeed * 5.1);
    vec3 c = aCenter;
    float spread = 0.45 + 0.05 * c.y;
    float a = aSeed * 6.2831 + uTime * 0.08 * (aSeed - 0.5);
    c.x += cos(a) * spread * fract(aSeed * 3.3) + sin(uTime * 0.21 + aSeed * 9.0) * 0.25;
    c.z += sin(a) * spread * fract(aSeed * 7.7) + cos(uTime * 0.17 + aSeed * 13.0) * 0.25;
    c.y += (life - 0.3) * 0.7;
    vHeight = c.y;
    // fade in and out over the loop so the restart is invisible
    vAlpha = aValue * smoothstep(0.0, 0.25, life) * (1.0 - smoothstep(0.65, 1.0, life));
    float size = uScale * (0.9 + 0.9 * aValue) * (0.8 + 0.4 * life) * (1.0 + 0.05 * aCenter.y) * step(0.001, aValue);
    // slow spin of the sprite
    float rot = aSeed * 6.2831 + uTime * 0.1 * (aSeed - 0.5);
    vec2 q = vec2(cos(rot) * position.x - sin(rot) * position.y, sin(rot) * position.x + cos(rot) * position.y);
    vUv = uv;
    vec4 mv = modelViewMatrix * vec4(c, 1.0);
    mv.xy += q * size;
    gl_Position = projectionMatrix * mv;
  }
`;

const frag = /* glsl */ `
  uniform sampler2D uNoise;
  uniform float uTime;
  uniform float uOpacity;
  varying vec2 vUv;
  varying float vAlpha;
  varying float vSeed;
  varying float vHeight;
  void main() {
    if (vAlpha <= 0.0) discard;
    vec2 p = vUv - 0.5;
    float r = length(p) * 2.0;
    vec4 n = texture2D(uNoise, vUv * 0.7 + vec2(vSeed * 4.1, vSeed * 2.3) + uTime * 0.01);
    float billow = n.g * 0.6 + n.b * 0.4;
    float shape = 1.0 - smoothstep(0.2, 1.0, r + (0.5 - billow) * 0.8);
    float a = shape * vAlpha * uOpacity;
    if (a < 0.004) discard;
    // darker at the bottom of each puff, a bit lighter where the top catches the light
    vec3 dark = vec3(0.035, 0.035, 0.04);
    vec3 light = vec3(0.17, 0.17, 0.18);
    vec3 col = mix(dark, light, clamp(billow * 0.8 + p.y * 0.6 + 0.2, 0.0, 1.0));
    gl_FragColor = vec4(col, a);
  }
`;

interface Props {
  map: SimMap;
  discoveredOnly: boolean;
  /** per ground cell: storeys open above it (atrium), see riseMask */
  rise: Uint8Array | null;
}

export function Smoke({ map, discoveredOnly, rise }: Props) {
  const pool = useMemo(() => new FadePool(MAX_ENTRIES), []);
  const geo = useMemo(() => particleGeometry(MAX_ENTRIES, PUFFS), []);
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: vert,
        fragmentShader: frag,
        uniforms: { uTime: { value: 0 }, uNoise: { value: noiseTexture() }, uScale: { value: 1.5 }, uOpacity: { value: 0.6 } },
        transparent: true,
        depthWrite: false,
      }),
    [],
  );
  const lastState = useRef<SimState | null>(null);
  const lastFilter = useRef(discoveredOnly);
  const lastRise = useRef(rise);
  const blockMax = useRef<Float32Array | null>(null);
  const blockRise = useRef<Uint8Array | null>(null);

  useEffect(() => () => { geo.dispose(); mat.dispose(); }, [geo, mat]);

  const B = Math.max(1, Math.round(1 / map.cellSize)); // cells per block side
  const BW = Math.ceil(map.width / B), BH = Math.ceil(map.height / B);

  useFrame(({ clock }, dt) => {
    mat.uniforms.uTime.value = clock.elapsedTime;
    const state = useSimStore.getState().state;
    if (state !== lastState.current || discoveredOnly !== lastFilter.current || rise !== lastRise.current) {
      lastState.current = state;
      lastFilter.current = discoveredOnly;
      lastRise.current = rise;
      if (!blockMax.current || blockMax.current.length !== BW * BH) {
        blockMax.current = new Float32Array(BW * BH);
        blockRise.current = new Uint8Array(BW * BH);
      }
      const bmax = blockMax.current;
      const brise = blockRise.current!;
      bmax.fill(0);
      brise.fill(0);
      for (const h of state?.hazards ?? []) {
        if (h.type !== 'smoke' || h.intensity < MIN_INTENSITY || (discoveredOnly && !h.discovered)) continue;
        const [cx, cy] = h.cell;
        const b = Math.floor(cy / B) * BW + Math.floor(cx / B);
        if (h.intensity > bmax[b]) bmax[b] = h.intensity;
        const up = rise ? rise[cy * map.width + cx] : 0;
        if (up > brise[b]) brise[b] = up;
      }
      pool.begin();
      const size = B * map.cellSize;
      for (let b = 0; b < bmax.length; b++) {
        const v = bmax[b];
        if (v <= 0) continue;
        const x = ((b % BW) + 0.5) * size, y = (Math.floor(b / BW) + 0.5) * size;
        const [tx, , tz] = toThree(x, y, 0);
        pool.set(b * 32, tx, CEILING_Z, tz, v);
        const up = brise[b];
        if (!up) continue;
        // atrium column: thinner on the way up, thicker where it collects under the roof
        const top = columnTop(up) - 0.6;
        const n = Math.min(31, Math.floor((top - CEILING_Z) / LEVEL_STEP));
        for (let j = 1; j <= n; j++) {
          const f = j / n;
          const z = j === n ? top : CEILING_Z + j * LEVEL_STEP;
          pool.set(b * 32 + j, tx, z, tz, Math.min(1, v * (j === n ? 1.15 : 0.75 - 0.15 * f)));
        }
      }
      pool.end();
    }
    pool.step(dt, 1.2);
    syncParticles(geo, pool, PUFFS);
  });

  return <mesh geometry={geo} material={mat} frustumCulled={false} renderOrder={2} />;
}
