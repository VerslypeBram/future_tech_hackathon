// Heat and gas as a soft glow on the floor: one texture the size of the grid
// (R = heat, G = gas, B = fire), blurred and eased on the CPU, drawn on a single plane.
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useSimStore } from '../../store';
import type { SimMap, SimState } from '../../types';
import { noiseTexture } from './pool';

const vert = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const frag = /* glsl */ `
  uniform sampler2D uField;
  uniform sampler2D uNoise;
  uniform float uTime;
  uniform vec2 uSize;
  varying vec2 vUv;
  void main() {
    vec4 f = texture2D(uField, vUv);
    vec2 m = vUv * uSize; // meters
    float n1 = texture2D(uNoise, m / 9.0 + vec2(uTime * 0.02, uTime * 0.015)).r;
    float n2 = texture2D(uNoise, m / 3.5 - vec2(0.0, uTime * 0.12)).g;
    float n3 = texture2D(uNoise, m / 6.0 + vec2(uTime * 0.05, -uTime * 0.03)).b;

    float heat = smoothstep(0.02, 0.85, f.r);
    float gas = smoothstep(0.02, 0.85, f.g);
    float fire = smoothstep(0.05, 0.9, f.b);

    // heat: yellow at the edge, red near the fire, with a slow shimmer
    vec3 heatCol = mix(vec3(1.0, 0.78, 0.25), vec3(0.95, 0.18, 0.04), heat);
    float heatA = heat * (0.42 + 0.22 * n2);

    // gas: green-yellow, slowly breathing
    float pulse = 0.5 + 0.5 * sin(uTime * 1.4 + n1 * 6.2831);
    vec3 gasCol = mix(vec3(0.62, 0.92, 0.18), vec3(0.85, 0.95, 0.25), n3);
    float gasA = gas * (0.28 + 0.2 * pulse) * (0.7 + 0.6 * n1);

    // fire: glowing embers on the floor (above 1, so it blooms)
    vec3 fireCol = vec3(1.0, 0.32, 0.05) * (1.6 + 1.6 * n2);
    float fireA = fire * (0.55 + 0.35 * n1);

    // premultiplied: heat and gas cover the floor, the fire glow adds light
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

interface Props {
  map: SimMap;
  discoveredOnly: boolean;
  showHeat: boolean;
}

export function FloorOverlay({ map, discoveredOnly, showHeat }: Props) {
  const { width: W, height: H, cellSize: cs } = map;
  const target = useMemo(() => new Float32Array(W * H * 3), [W, H]);
  const shown = useMemo(() => new Float32Array(W * H * 3), [W, H]);
  const raw = useMemo(() => new Float32Array(W * H * 3), [W, H]);
  const tex = useMemo(() => {
    const t = new THREE.DataTexture(new Uint8Array(W * H * 4), W, H, THREE.RGBAFormat);
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    return t;
  }, [W, H]);
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: vert,
        fragmentShader: frag,
        uniforms: { uField: { value: tex }, uNoise: { value: noiseTexture() }, uTime: { value: 0 }, uSize: { value: new THREE.Vector2(W * cs, H * cs) } },
        transparent: true,
        premultipliedAlpha: true,
        depthWrite: false,
        toneMapped: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    [tex, W, H, cs],
  );
  const lastState = useRef<SimState | null>(null);
  const lastKey = useRef('');
  const active = useRef(false);

  useEffect(() => () => { tex.dispose(); mat.dispose(); }, [tex, mat]);

  useFrame(({ clock }, dt) => {
    mat.uniforms.uTime.value = clock.elapsedTime;
    const state = useSimStore.getState().state;
    const key = `${discoveredOnly}-${showHeat}`;
    if (state !== lastState.current || key !== lastKey.current) {
      lastState.current = state;
      lastKey.current = key;
      raw.fill(0);
      for (const h of state?.hazards ?? []) {
        if (discoveredOnly && !h.discovered) continue;
        const ch = h.type === 'heat' ? 0 : h.type === 'gas' ? 1 : h.type === 'fire' ? 2 : -1;
        if (ch < 0 || (ch < 2 && !showHeat)) continue;
        const i = (h.cell[1] * W + h.cell[0]) * 3 + ch;
        if (h.intensity > raw[i]) raw[i] = h.intensity;
      }
      // 3x3 blur keeps the cell grid from showing; a cell's own value always wins over its blur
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
      active.current = true;
    }
    if (!active.current) return;
    // ease toward the target so changes and discoveries fade instead of popping
    const k = 1 - Math.exp(-dt * 3);
    const data = tex.image.data as Uint8Array;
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
    if (!moving) active.current = false;
  });

  return (
    <mesh position={[(W * cs) / 2, 0.04, -(H * cs) / 2]} rotation={[-Math.PI / 2, 0, 0]} material={mat} renderOrder={1}>
      <planeGeometry args={[W * cs, H * cs]} />
    </mesh>
  );
}
