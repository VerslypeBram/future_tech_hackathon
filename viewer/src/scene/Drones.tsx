import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import { useShallow } from 'zustand/react/shallow';
import * as THREE from 'three';
import { useSimStore } from '../store';
import { toThree } from '../types';

const LERP_RATE = 10; // higher = snappier; state arrives at 10 Hz

/** One box-drone. Reads its target from the store every frame, so 10 Hz updates don't re-render React. */
function DroneMesh({ id }: { id: string }) {
  const group = useRef<THREE.Group>(null);
  const led = useRef<THREE.MeshBasicMaterial>(null);
  const label = useRef<HTMLDivElement>(null);
  const initialized = useRef(false);
  const target = useRef(new THREE.Vector3());

  useFrame((_, dt) => {
    const d = useSimStore.getState().state?.drones.find((x) => x.id === id);
    const g = group.current;
    if (!d || !g) return;

    target.current.set(...toThree(d.x, d.y, d.z));
    if (!initialized.current) {
      g.position.copy(target.current);
      initialized.current = true;
    } else {
      g.position.lerp(target.current, 1 - Math.exp(-LERP_RATE * dt));
    }

    // world yaw (around z, from +x) -> three rotation around y
    const targetYaw = d.yaw;
    let diff = targetYaw - g.rotation.y;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    g.rotation.y += diff * (1 - Math.exp(-LERP_RATE * dt));

    if (led.current) led.current.color.set(d.linkOk ? d.led : '#ff0000');
    if (label.current) label.current.textContent = `${d.id} · ${d.mode} · ${Math.round(d.battery * 100)}%`;
  });

  return (
    <group ref={group}>
      <mesh castShadow>
        <boxGeometry args={[0.3, 0.08, 0.3]} />
        <meshStandardMaterial color="#20242b" />
      </mesh>
      {/* nose, points along +x (yaw 0) */}
      <mesh position={[0.17, 0, 0]}>
        <boxGeometry args={[0.06, 0.04, 0.06]} />
        <meshBasicMaterial ref={led} color="#00aaff" />
      </mesh>
      <Html position={[0, 0.35, 0]} center zIndexRange={[20, 10]}>
        <div ref={label} className="label drone">{id}</div>
      </Html>
    </group>
  );
}

export function Drones() {
  const ids = useSimStore(useShallow((s) => s.state?.drones.map((d) => d.id) ?? []));
  return (
    <>
      {ids.map((id) => (
        <DroneMesh key={id} id={id} />
      ))}
    </>
  );
}
