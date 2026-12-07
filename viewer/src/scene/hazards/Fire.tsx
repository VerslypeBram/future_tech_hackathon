// Fire: per burning cell a handful of camera-facing flame sprites plus a few embers,
// all animated in the vertex shader (no per-particle CPU work). Colors go above 1 so
// the Bloom pass picks them up. Up to four point lights follow the biggest fires.
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useSimStore } from '../../store';
import { cellCenter, toThree, type SimMap, type SimState } from '../../types';
import { FadePool, noiseTexture, particleGeometry, syncParticles } from './pool';

const MAX_CELLS = 800;
const MAX_LIGHTS = 4;

export const FIRE_QUALITY = { laag: 3, midden: 5, hoog: 8 } as const;
export type FireQuality = keyof typeof FIRE_QUALITY;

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
    // weaker fires show fewer flames: the highest ranks only appear at high intensity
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
    // teardrop: narrower at the top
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

function additive(vertexShader: string, fragmentShader: string, uniforms: Record<string, THREE.IUniform>) {
  return new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
}

interface Props {
  map: SimMap;
  discoveredOnly: boolean;
  quality: FireQuality;
  lights: boolean;
}

/** Up to MAX_LIGHTS fire cells that are far apart, strongest first, with the summed intensity around each. */
function lightSpots(cells: { x: number; y: number; v: number }[]) {
  const spots: { x: number; y: number; v: number }[] = [];
  const sorted = [...cells].sort((a, b) => b.v - a.v);
  for (const c of sorted) {
    const near = spots.find((s) => Math.hypot(s.x - c.x, s.y - c.y) < 6);
    if (near) near.v += c.v * 0.15;
    else if (spots.length < MAX_LIGHTS) spots.push({ ...c });
  }
  return spots;
}

export function Fire({ map, discoveredOnly, quality, lights }: Props) {
  const per = FIRE_QUALITY[quality];
  const embersPer = quality === 'laag' ? 0 : 2;
  const pool = useMemo(() => new FadePool(MAX_CELLS), []);
  const flames = useMemo(() => particleGeometry(MAX_CELLS, per), [per]);
  const embers = useMemo(() => particleGeometry(MAX_CELLS, Math.max(1, embersPer)), [embersPer]);
  const uniforms = useMemo(() => ({ uTime: { value: 0 }, uNoise: { value: noiseTexture() } }), []);
  const flameMat = useMemo(() => additive(flameVert, flameFrag, uniforms), [uniforms]);
  const emberMat = useMemo(() => additive(emberVert, emberFrag, uniforms), [uniforms]);
  const lightRefs = useRef<(THREE.PointLight | null)[]>([]);
  const spots = useRef<{ x: number; y: number; v: number }[]>([]);
  const lastState = useRef<SimState | null>(null);
  const lastFilter = useRef(discoveredOnly);

  // a new geometry starts empty: every slot has to copy its position again
  useEffect(() => {
    pool.dirty.fill(1);
    return () => flames.dispose();
  }, [flames, pool]);
  useEffect(() => {
    pool.dirty.fill(1);
    return () => embers.dispose();
  }, [embers, pool]);
  useEffect(() => () => { flameMat.dispose(); emberMat.dispose(); }, [flameMat, emberMat]);

  useFrame(({ clock }, dt) => {
    uniforms.uTime.value = clock.elapsedTime;
    const state = useSimStore.getState().state;
    if (state !== lastState.current || discoveredOnly !== lastFilter.current) {
      lastState.current = state;
      lastFilter.current = discoveredOnly;
      pool.begin();
      const cells: { x: number; y: number; v: number }[] = [];
      for (const h of state?.hazards ?? []) {
        if (h.type !== 'fire' || (discoveredOnly && !h.discovered)) continue;
        const [x, y] = cellCenter(map, h.cell[0], h.cell[1]);
        const [tx, ty, tz] = toThree(x, y, 0);
        pool.set(h.cell[1] * map.width + h.cell[0], tx, ty, tz, Math.max(0.05, h.intensity));
        cells.push({ x, y, v: h.intensity });
      }
      pool.end();
      spots.current = lightSpots(cells);
    }
    pool.step(dt, 1.8);
    // positions are copied once per slot change; the two geometries share the pool's dirty flags
    const dirty = pool.dirty.slice(0, pool.used);
    syncParticles(flames, pool, per);
    pool.dirty.set(dirty);
    syncParticles(embers, pool, Math.max(1, embersPer));
    embers.instanceCount = embersPer ? embers.instanceCount : 0;

    const t = clock.elapsedTime;
    for (let i = 0; i < MAX_LIGHTS; i++) {
      const l = lightRefs.current[i];
      if (!l) continue;
      const s = spots.current[i];
      if (!lights || !s) {
        l.intensity += (0 - l.intensity) * Math.min(1, dt * 3);
        continue;
      }
      l.position.set(...toThree(s.x, s.y, 1.1));
      const flicker = 0.85 + 0.1 * Math.sin(t * 17 + i * 3) + 0.08 * Math.sin(t * 7.3 + i);
      const target = Math.min(25, 5 + s.v * 6) * flicker;
      l.intensity += (target - l.intensity) * Math.min(1, dt * 6);
    }
  });

  return (
    <group>
      <mesh geometry={flames} material={flameMat} frustumCulled={false} renderOrder={3} />
      <mesh geometry={embers} material={emberMat} frustumCulled={false} renderOrder={4} />
      {Array.from({ length: MAX_LIGHTS }, (_, i) => (
        <pointLight key={i} ref={(l) => { lightRefs.current[i] = l; }} color="#ff7a2a" intensity={0} distance={12} decay={1.6} />
      ))}
    </group>
  );
}
