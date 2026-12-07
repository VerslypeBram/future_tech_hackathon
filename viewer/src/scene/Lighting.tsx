import { useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Bloom, EffectComposer, ToneMapping } from '@react-three/postprocessing';
import { ToneMappingMode } from 'postprocessing';
import * as THREE from 'three';
import { useSimStore } from '../store';

const DAY = { bg: new THREE.Color('#eef2f6'), ambient: 0.35, hemi: 0.9, sun: 1.1 };
const DUSK = { bg: new THREE.Color('#141a26'), ambient: 0.06, hemi: 0.16, sun: 0.1 };

interface Props {
  w: number;
  h: number;
  shadows: boolean;
  /** slowly dim the scene during an alarm so the fire stands out */
  dimOnAlarm: boolean;
}

/** Background, fog and lights; eases from day to dusk while the phase is ALARM or LANDING_ALL. */
export function Lighting({ w, h, shadows, dimOnAlarm }: Props) {
  const phase = useSimStore((s) => s.state?.phase);
  const scene = useThree((s) => s.scene);
  const ambient = useRef<THREE.AmbientLight>(null);
  const hemi = useRef<THREE.HemisphereLight>(null);
  const sun = useRef<THREE.DirectionalLight>(null);
  const mix = useRef(0);
  const bg = useMemo(() => DAY.bg.clone(), []);
  const fog = useMemo(() => new THREE.Fog(DAY.bg.clone(), 80, 200), []);

  const dark = dimOnAlarm && (phase === 'ALARM' || phase === 'LANDING_ALL');

  useFrame((_, dt) => {
    if (scene.background !== bg) scene.background = bg;
    if (scene.fog !== fog) scene.fog = fog;
    const t = dark ? 1 : 0;
    if (Math.abs(mix.current - t) < 0.001 && bg.equals(t ? DUSK.bg : DAY.bg)) return;
    mix.current += (t - mix.current) * Math.min(1, dt * 0.8);
    const m = mix.current;
    bg.lerpColors(DAY.bg, DUSK.bg, m);
    fog.color.copy(bg);
    if (ambient.current) ambient.current.intensity = THREE.MathUtils.lerp(DAY.ambient, DUSK.ambient, m);
    if (hemi.current) hemi.current.intensity = THREE.MathUtils.lerp(DAY.hemi, DUSK.hemi, m);
    if (sun.current) sun.current.intensity = THREE.MathUtils.lerp(DAY.sun, DUSK.sun, m);
  });

  return (
    <>
      <ambientLight ref={ambient} intensity={DAY.ambient} />
      <hemisphereLight ref={hemi} args={['#ffffff', '#b9b4a8', DAY.hemi]} />
      <directionalLight
        ref={sun}
        position={[w * 0.2, 30, h * 0.4]}
        intensity={DAY.sun}
        castShadow={shadows}
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.0005}
        shadow-normalBias={0.03}
      >
        <orthographicCamera attach="shadow-camera" args={[-75, 75, 75, -75, 0.5, 150]} />
      </directionalLight>
    </>
  );
}

/** Bloom on the HDR fire colors only (threshold above the brightest wall), then the usual ACES tone mapping. */
export function Effects({ multisampling }: { multisampling: number }) {
  // a 0x0 canvas (minimized window, hidden tab) leaves the bloom mipmaps broken for good:
  // unmount the composer while there is nothing to draw and build it fresh afterwards
  const empty = useThree((s) => s.size.width < 1 || s.size.height < 1);
  if (empty) return null;
  return (
    <EffectComposer multisampling={multisampling}>
      <Bloom mipmapBlur luminanceThreshold={1.0} luminanceSmoothing={0.2} intensity={0.8} radius={0.7} />
      <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
    </EffectComposer>
  );
}
