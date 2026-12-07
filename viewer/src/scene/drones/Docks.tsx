// Wall-console docks: an aluminium bracket on the nearest wall with a charging
// pad on top, 2.2 m up. A ring light shows the status: green while a drone is
// charging, amber while one is launching from it or coming in, gray when empty.
import { useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import { RoundedBox } from '@react-three/drei';
import * as THREE from 'three';
import { useSimStore } from '../../store';
import type { SimMap } from '../../types';
import { dockFrames, padCenter, PAD_R, type DockFrame } from './dockFrame';

const PLATE_X = -(PAD_R + 0.012); // wall face, local x
const STATUS = { empty: new THREE.Color('#5b6472'), charging: new THREE.Color('#22c55e'), busy: new THREE.Color('#f5a524') };

const bracketMat = new THREE.MeshStandardMaterial({ color: '#d3d8de', roughness: 0.42, metalness: 0.2 });
const padMat = new THREE.MeshStandardMaterial({ color: '#2a2f37', roughness: 0.6, metalness: 0.2 });
const inlayMat = new THREE.MeshStandardMaterial({ color: '#3b424d', roughness: 0.35, metalness: 0.6 });

function Console({ frame, live, scale, floor, liveFloor }: { frame: DockFrame; live: boolean; scale: number; floor: number; liveFloor: number }) {
  const ringMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: '#20242b', emissive: STATUS.empty.clone(), emissiveIntensity: 1.6, toneMapped: false }),
    [],
  );
  const [px, py] = padCenter(frame, scale);
  const yaw = Math.atan2(frame.ny, frame.nx);
  const d = frame.dock;

  useFrame(({ clock }) => {
    let status: keyof typeof STATUS = 'empty';
    if (live) {
      for (const dr of useSimStore.getState().state?.drones ?? []) {
        if ((dr.floor ?? liveFloor) !== floor) continue;
        const dist = Math.hypot(dr.x - d.x, dr.y - d.y, dr.z - d.z);
        if (dr.mode === 'DOCKED' && dist < 0.5) { status = 'charging'; break; }
        if ((dr.mode === 'LAUNCHING' || dr.mode === 'RETURNING' || dr.mode === 'LANDING') && dist < 1.5) status = 'busy';
      }
    }
    ringMat.emissive.copy(STATUS[status]);
    ringMat.emissiveIntensity = status === 'busy' ? 1 + Math.sin(clock.elapsedTime * 6) * 0.8 : status === 'charging' ? 1.6 : 0.6;
  });

  return (
    <group position={[px, d.z, -py]} rotation={[0, yaw, 0]}>
      <group scale={scale}>
        {/* charging pad, its top is the dock height */}
        <mesh position={[0, -0.004, 0]} material={padMat} castShadow receiveShadow>
          <cylinderGeometry args={[PAD_R, PAD_R * 0.96, 0.008, 48]} />
        </mesh>
        <mesh position={[0, 0.0003, 0]} rotation={[-Math.PI / 2, 0, 0]} material={inlayMat}>
          <circleGeometry args={[PAD_R * 0.62, 40]} />
        </mesh>
        <mesh position={[0, 0.0004, 0]} rotation={[-Math.PI / 2, 0, 0]} material={ringMat}>
          <ringGeometry args={[PAD_R * 0.82, PAD_R * 0.9, 48]} />
        </mesh>
        {/* shelf arm from the wall under the pad */}
        <RoundedBox args={[-PLATE_X + PAD_R * 0.4, 0.012, 0.05]} radius={0.003} smoothness={3} position={[(PLATE_X + PAD_R * 0.4) / 2, -0.014, 0]} material={bracketMat} castShadow />
        {/* wall plate */}
        <RoundedBox args={[0.008, 0.12, 0.085]} radius={0.003} smoothness={3} position={[PLATE_X - 0.004, -0.045, 0]} material={bracketMat} castShadow />
        {/* diagonal brace */}
        <RoundedBox
          args={[0.085, 0.009, 0.03]}
          radius={0.0035}
          smoothness={3}
          position={[PLATE_X + 0.03, -0.05, 0]}
          rotation={[0, 0, Math.atan2(0.06, 0.06)]}
          material={bracketMat}
          castShadow
        />
      </group>
    </group>
  );
}

export function Docks({ map, live, scale, liveFloor = 0 }: { map: SimMap; live: boolean; scale: number; liveFloor?: number }) {
  const frames = useMemo(() => dockFrames(map), [map]);
  return (
    <group>
      {frames.map((f) => (
        <Console key={f.dock.id} frame={f} live={live} scale={scale} floor={map.floor ?? 0} liveFloor={liveFloor} />
      ))}
    </group>
  );
}
