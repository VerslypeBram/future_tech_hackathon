import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useSimStore } from '../store';
import { cellCenter, toThree, type Hazard, type SimMap } from '../types';

const COLORS: Record<Hazard['type'], string> = {
  fire: '#ff5a1f',
  smoke: '#666666',
  heat: '#ffb000',
  gas: '#9be22d',
};

function HazardMarker({ map, hazard }: { map: SimMap; hazard: Hazard }) {
  const ref = useRef<THREE.Mesh>(null);
  const [x, y] = cellCenter(map, hazard.cell[0], hazard.cell[1]);
  useFrame(({ clock }) => {
    if (!ref.current) return;
    const s = 0.4 + hazard.intensity * 0.8 + Math.sin(clock.elapsedTime * 12) * 0.05;
    ref.current.scale.set(s, s * 1.6, s);
  });
  return (
    <mesh ref={ref} position={toThree(x, y, 0.4)}>
      <coneGeometry args={[0.35, 0.8, 16]} />
      <meshStandardMaterial color={COLORS[hazard.type]} emissive={COLORS[hazard.type]} emissiveIntensity={1.5} transparent opacity={0.85} />
    </mesh>
  );
}

/** Fire/smoke markers and persons. Re-renders at 10 Hz, which is fine for a handful of items. */
export function Hazards({ map }: { map: SimMap }) {
  const hazards = useSimStore((s) => s.state?.hazards);
  const persons = useSimStore((s) => s.state?.persons);
  return (
    <group>
      {hazards?.map((h, i) => <HazardMarker key={`${h.cell[0]}-${h.cell[1]}-${i}`} map={map} hazard={h} />)}
      {persons?.map((p) => (
        <mesh key={p.id} position={toThree(p.x, p.y, 0.85)}>
          <capsuleGeometry args={[0.2, 1.2, 4, 12]} />
          <meshStandardMaterial color={p.status === 'SAFE' ? '#1fbf4f' : p.status === 'ESCORTED' ? '#ffb000' : '#e0245e'} />
        </mesh>
      ))}
    </group>
  );
}
