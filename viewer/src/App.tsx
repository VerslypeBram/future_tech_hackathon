import { useEffect, useMemo } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { OrbitControls, Stats } from '@react-three/drei';
import { useControls } from 'leva';
import { useSimStore } from './store';
import { connect } from './net/connection';
import { Building } from './scene/Building';
import { Drones } from './scene/Drones';
import { Docks } from './scene/drones/Docks';
import { Hazards } from './scene/Hazards';
import { Hud } from './ui/Hud';
import { FLOORS, FLOOR_H, floorLabel } from './building';
import type { SimMap } from './types';

/** Places a floor at its grid origin and storey height. */
const floorPos = (m: SimMap): [number, number, number] => [m.originX ?? 0, (m.floor ?? 0) * FLOOR_H, -(m.originY ?? 0)];

/** Frames the building whenever a new map arrives. */
function CameraRig({ w, h }: { w: number; h: number }) {
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls) as unknown as { target: { set: (x: number, y: number, z: number) => void }; update: () => void } | null;
  useEffect(() => {
    camera.position.set(w / 2, Math.max(w, h) * 0.9, h * 0.6);
    if (controls) {
      controls.target.set(w / 2, 0, -h / 2);
      controls.update();
    } else {
      camera.lookAt(w / 2, 0, -h / 2);
    }
  }, [camera, controls, w, h]);
  return null;
}

export default function App() {
  const map = useSimStore((s) => s.map);
  const isMock = new URLSearchParams(window.location.search).get('mock') === '1';
  const knownCount = useSimStore((s) => s.state?.knownCells.length ?? 0);
  const { floor, wallOpacity, showLabels, showStats, scannedOnly } = useControls('Weergave', {
    floor: {
      value: 'all',
      label: 'verdieping',
      options: { 'alle verdiepingen': 'all', ...Object.fromEntries([...FLOORS].reverse().map((f) => [floorLabel(f.floor ?? 0), String(f.floor ?? 0)])) },
    },
    wallOpacity: { value: 1, min: 0.1, max: 1, step: 0.05, label: 'muren' },
    showLabels: { value: true, label: 'labels' },
    showStats: { value: false, label: 'fps' },
    // live: only what the drones have scanned (state.knownCells), never the full map up front
    scannedOnly: { value: !isMock, label: 'enkel gescand' },
  });
  // a Crazyflie is 10 cm across: true size is a few pixels in a 60 m building
  const { droneScale } = useControls('Drones', {
    droneScale: { value: 4, min: 1, max: 6, step: 0.5, label: 'schaal (1 = echt)' },
  });
  // knownCells only grows, so its length is enough to know when to rebuild the set
  const known = useMemo(
    () => (scannedOnly ? new Set(useSimStore.getState().state?.knownCells ?? []) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scannedOnly, knownCount],
  );

  useEffect(() => connect(), []);

  // the live map (backend or mock) replaces the static plan of its own floor
  const liveFloor = map?.floor ?? 0;
  const floors = FLOORS.map((f) => (map && (f.floor ?? 0) === liveFloor ? map : f));

  const w = map ? map.width * map.cellSize : 20;
  const h = map ? map.height * map.cellSize : 12;
  const center: [number, number, number] = [w / 2, 0, -h / 2];

  return (
    <>
      <Canvas
        dpr={[1, 1.5]}
        shadows
        camera={{ position: [w / 2, Math.max(w, h) * 0.9, h * 0.6], fov: 50, near: 0.1, far: 500 }}
      >
        <color attach="background" args={['#eef2f6']} />
        <fog attach="fog" args={['#eef2f6', 80, 200]} />
        <ambientLight intensity={0.35} />
        <hemisphereLight args={['#ffffff', '#b9b4a8', 0.9]} />
        <directionalLight position={[w * 0.2, 30, h * 0.4]} intensity={1.1} castShadow shadow-mapSize={[2048, 2048]} shadow-bias={-0.0005} shadow-normalBias={0.03}>
          <orthographicCamera attach="shadow-camera" args={[-75, 75, 75, -75, 0.5, 150]} />
        </directionalLight>

        {floors.map((m) => {
          const f = m.floor ?? 0;
          if (floor !== 'all' && String(f) !== floor) return null;
          if (known && f !== liveFloor) return null; // unscanned floors stay hidden live
          return (
            <group key={f} position={floorPos(m)}>
              <Building map={m} wallOpacity={wallOpacity} showLabels={showLabels && (floor !== 'all' || f === liveFloor)} showGround={f === 0 || floor !== 'all'} known={known && f === liveFloor ? known : null} />
              <Docks map={m} live={!!map && f === liveFloor} scale={droneScale} />
            </group>
          );
        })}
        {map && (floor === 'all' || String(liveFloor) === floor) && (
          <group position={floorPos(map)}>
            <Hazards map={map} />
            <Drones map={map} scale={droneScale} />
          </group>
        )}

        <CameraRig w={w} h={h} />
        <OrbitControls target={center} makeDefault maxPolarAngle={Math.PI / 2.05} />
        {showStats && <Stats />}
      </Canvas>
      <Hud />
    </>
  );
}
