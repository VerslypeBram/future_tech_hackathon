import { useEffect, useMemo, useState } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { OrbitControls, PerformanceMonitor, Stats } from '@react-three/drei';
import { Leva, button, useControls } from 'leva';
import { useSimStore } from './store';
import { connect, sendCommand } from './net/connection';
import { Building } from './scene/Building';
import { Drones } from './scene/Drones';
import { Docks } from './scene/drones/Docks';
import { Detectors } from './scene/Detectors';
import { Hazards } from './scene/Hazards';
import { Persons } from './scene/Persons';
import { Routes } from './scene/Routes';
import { Effects, Lighting } from './scene/Lighting';
import { riseMask } from './scene/hazards/rise';
import { FIRE_QUALITY, type FireQuality } from './scene/hazards/Fire';
import { fireCluster } from './net/planner';
import { Hud } from './ui/Hud';
import { Controls } from './ui/Controls';
import { levaTheme } from './ui/theme';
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
  // mock: the other floors' scans, summed up only to know when to rebuild their sets
  const knownOtherCount = useSimStore((s) => Object.values(s.state?.knownByFloor ?? {}).reduce((n, a) => n + a.length, 0));
  // while the drones map the floor it builds itself up from knownCells, also in mock (where the toggle is off)
  const scanning = useSimStore((s) => s.state?.phase === 'PRE_MAPPING' || s.state?.phase === 'MAPPING' || s.state?.phase === 'MAPPING_COMPLETE');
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
  const fx = useControls('Effecten', {
    bloom: { value: true, label: 'bloom' },
    smoke: { value: true, label: 'rook' },
    heat: { value: true, label: 'hitte/gas' },
    fireQuality: { value: 'midden' as FireQuality, options: Object.keys(FIRE_QUALITY) as FireQuality[], label: 'vuur' },
    fireLights: { value: true, label: 'vuurlicht' },
    dimOnAlarm: { value: true, label: 'donker bij alarm' },
    lowPower: { value: false, label: 'zwakke laptop' },
  });
  useControls('Test', {
    '50 branden': button(() => {
      const m = useSimStore.getState().map;
      if (m) for (const cell of fireCluster(m, 50)) sendCommand({ type: 'ignite', cell });
    }),
  });
  // drops to dpr 1 by itself when fps falls under ~45, 'zwakke laptop' pins it there
  const [autoDpr, setAutoDpr] = useState(1.5);
  const dpr = fx.lowPower ? 1 : autoDpr;
  // knownCells only grows (until a reset), so its length is enough to know when to rebuild the set
  const useKnown = scannedOnly || scanning;
  const known = useMemo(
    () => (useKnown ? new Set(useSimStore.getState().state?.knownCells ?? []) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [useKnown, knownCount],
  );
  const knownOther = useMemo(() => {
    if (!useKnown) return null;
    const by = useSimStore.getState().state?.knownByFloor;
    return by ? new Map(Object.entries(by).map(([f, cells]) => [Number(f), new Set(cells)])) : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [useKnown, knownOtherCount]);

  useEffect(() => connect(), []);

  // the live map (backend or mock) replaces the static plan of its own floor
  const liveFloor = map?.floor ?? 0;
  const floors = FLOORS.map((f) => (map && (f.floor ?? 0) === liveFloor ? map : f));

  const w = map ? map.width * map.cellSize : 20;
  const h = map ? map.height * map.cellSize : 12;
  const center: [number, number, number] = [w / 2, 0, -h / 2];
  // smoke climbs through the atrium voids of the floors above the live floor
  const rise = useMemo(() => (map ? riseMask(map, FLOORS) : null), [map]);
  const showAll = floor === 'all';

  return (
    <>
      <Canvas
        dpr={dpr}
        shadows
        camera={{ position: [w / 2, Math.max(w, h) * 0.9, h * 0.6], fov: 50, near: 0.1, far: 500 }}
      >
        <PerformanceMonitor bounds={() => [45, 58]} flipflops={4} onDecline={() => setAutoDpr(1)} onIncline={() => setAutoDpr(1.5)} onFallback={() => setAutoDpr(1)} />
        <Lighting w={w} h={h} shadows={!fx.lowPower} dimOnAlarm={fx.dimOnAlarm} />

        {floors.map((m) => {
          const f = m.floor ?? 0;
          if (floor !== 'all' && String(f) !== floor) return null;
          // the live floor uses knownCells; other floors only have a scan in mock (knownByFloor), else stay hidden
          const floorKnown = !known ? null : f === liveFloor ? known : knownOther?.get(f);
          if (floorKnown === undefined) return null;
          return (
            <group key={f} position={floorPos(m)}>
              <Building map={m} wallOpacity={wallOpacity} showLabels={showLabels && (floor !== 'all' || f === liveFloor)} showGround={f === 0 || floor !== 'all'} known={floorKnown} />
              <Docks map={m} live={!!map} scale={droneScale} liveFloor={liveFloor} />
              <Detectors map={m} known={floorKnown} />
              {map && <Drones map={m} scale={droneScale} liveFloor={liveFloor} />}
            </group>
          );
        })}
        {map && (floor === 'all' || String(liveFloor) === floor) && (
          <group position={floorPos(map)}>
            {/* live: firefighter view, only what the drones found; mock: the simulated truth */}
            <Hazards map={map} discoveredOnly={scannedOnly} rise={showAll ? rise : null} settings={fx} />
            <Routes />
            <Persons discoveredOnly={scannedOnly} />
          </group>
        )}

        <CameraRig w={w} h={h} />
        <OrbitControls target={center} makeDefault maxPolarAngle={Math.PI / 2.05} />
        {showStats && <Stats />}
        {fx.bloom && <Effects multisampling={fx.lowPower ? 0 : 4} />}
      </Canvas>
      <Leva theme={levaTheme} />
      <Hud />
      <Controls />
    </>
  );
}
