// Persons: a simple figure (body capsule and head) coloured by status, moved
// smoothly in useFrame and turned towards where it walks. Once a drone has
// found someone a pulsing ring and a label mark them. Live (firefighter view)
// only shows found persons; in mock the ones not found yet are drawn faint, so
// the moment of discovery stands out.
import { useEffect, useMemo, useRef, type CSSProperties } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import { useShallow } from 'zustand/react/shallow';
import * as THREE from 'three';
import { useSimStore } from '../store';
import { toThree, type Person as P } from '../types';

const STATUS = {
  TRAPPED: { color: '#e0245e', label: 'vast' },
  ESCORTED: { color: '#ffb000', label: 'begeleid' },
  SAFE: { color: '#1fbf4f', label: 'veilig' },
} as const;

const SNAP_DIST = 3; // a jump this far snaps (reset) instead of walking there
const FAINT = 0.35; // opacity of a person no drone has found yet (mock only)

const bodyGeo = new THREE.CapsuleGeometry(0.17, 0.85, 4, 12).translate(0, 0.17 + 0.425 + 0.05, 0);
const headGeo = new THREE.SphereGeometry(0.13, 16, 12).translate(0, 1.38, 0);
const ringGeo = new THREE.RingGeometry(0.42, 0.52, 48);

const findPerson = (id: string): P | undefined => useSimStore.getState().state?.persons.find((p) => p.id === id);

function Person({ id, discoveredOnly }: { id: string; discoveredOnly: boolean }) {
  // only status and discovered re-render (label text); position is per frame
  const status = useSimStore((s) => s.state?.persons.find((p) => p.id === id)?.status ?? 'TRAPPED');
  const discovered = useSimStore((s) => !!s.state?.persons.find((p) => p.id === id)?.discovered);
  const priority = useSimStore((s) => s.state?.persons.find((p) => p.id === id)?.priority ?? 0);

  const mat = useMemo(() => new THREE.MeshStandardMaterial({ color: STATUS.TRAPPED.color, emissive: STATUS.TRAPPED.color, emissiveIntensity: 0.35, roughness: 0.55, transparent: true }), []);
  const ringMat = useMemo(() => new THREE.MeshBasicMaterial({ color: new THREE.Color(STATUS.TRAPPED.color).multiplyScalar(2), toneMapped: false, transparent: true, depthWrite: false }), []);
  const target = useMemo(() => new THREE.Color(STATUS.TRAPPED.color), []);
  const root = useRef<THREE.Group>(null);
  const figure = useRef<THREE.Group>(null);
  const ring = useRef<THREE.Mesh>(null);
  const init = useRef(false);

  useEffect(() => {
    target.set(STATUS[status].color);
  }, [status, target]);

  useFrame(({ clock }, dt) => {
    const p = findPerson(id);
    const g = root.current;
    if (!p || !g) return;
    g.visible = !discoveredOnly || p.discovered;
    const [tx, , tz] = toThree(p.x, p.y, 0);
    const dx = tx - g.position.x, dz = tz - g.position.z;
    const dist = Math.hypot(dx, dz);
    if (!init.current || dist > SNAP_DIST) {
      g.position.set(tx, 0, tz);
      init.current = true;
    } else {
      // state comes at 10 Hz; easing towards it hides the steps without lagging much
      const k = 1 - Math.exp(-dt * 9);
      g.position.x += dx * k;
      g.position.z += dz * k;
    }
    const speed = dist / 0.1; // ~m/s, the target is about one tick ahead
    const walking = speed > 0.25 && dist < SNAP_DIST;
    if (figure.current) {
      if (walking) {
        // face the walking direction (figure's front is +z), and a small step bob
        const yaw = Math.atan2(dx, dz);
        let d = yaw - figure.current.rotation.y;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        figure.current.rotation.y += d * Math.min(1, dt * 8);
      }
      const t = clock.elapsedTime;
      figure.current.position.y = walking ? Math.abs(Math.sin(t * 9)) * 0.04 : 0;
      figure.current.rotation.z = walking ? Math.sin(t * 9) * 0.04 : 0;
    }
    mat.color.lerp(target, Math.min(1, dt * 5));
    mat.emissive.copy(mat.color); // keeps the status colour readable in the dark alarm lighting
    mat.opacity = THREE.MathUtils.lerp(mat.opacity, p.discovered ? 1 : FAINT, Math.min(1, dt * 4));
    mat.depthWrite = mat.opacity > 0.95;
    if (ring.current) {
      ring.current.visible = p.discovered && p.status !== 'SAFE';
      const s = 1 + ((clock.elapsedTime * 0.8) % 1) * 1.4;
      ring.current.scale.setScalar(s);
      ringMat.opacity = 0.9 * (1 - ((clock.elapsedTime * 0.8) % 1));
      ringMat.color.copy(mat.color).multiplyScalar(2);
    }
  });

  const st = STATUS[status];
  return (
    <group ref={root}>
      <group ref={figure}>
        <mesh geometry={bodyGeo} material={mat} castShadow />
        <mesh geometry={headGeo} material={mat} castShadow />
      </group>
      <mesh ref={ring} geometry={ringGeo} material={ringMat} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.06, 0]} />
      {discovered && (
        <Html position={[0, 1.95, 0]} center zIndexRange={[20, 0]}>
          <div className={`plabel ${status.toLowerCase()}`} style={{ '--c': st.color } as CSSProperties}>
            <span className="pl-dot" />
            <b>{id}</b> {st.label}
            {priority > 0 && status === 'TRAPPED' ? <span className="pl-prio">P{priority}</span> : null}
          </div>
        </Html>
      )}
    </group>
  );
}

/** Persons on the live floor. Only the id list re-renders this component. */
export function Persons({ discoveredOnly }: { discoveredOnly: boolean }) {
  const ids = useSimStore(useShallow((s) => s.state?.persons.map((p) => p.id) ?? []));
  return (
    <group>
      {ids.map((id) => (
        <Person key={id} id={id} discoveredOnly={discoveredOnly} />
      ))}
    </group>
  );
}
