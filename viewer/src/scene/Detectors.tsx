// Ceiling fire/smoke detectors (placed by detectorsOf, the same spots the mock
// uses). A small green LED while quiet; once fire or smoke reaches one it
// blinks red with a pulsing halo. Three instanced meshes per floor, updated
// in useFrame, so the 10 Hz state never re-renders React.
import { useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useSimStore } from '../store';
import { detectorsOf } from '../building';
import { toThree, type SimMap } from '../types';
import { WALL_H } from './Building';

const Y = WALL_H - 0.02; // just under the ceiling line
/** drawn larger than real (12 cm) so they read in an overview of a 60 m building, like the drones */
const S = 2.5;
const QUIET = new THREE.Color('#22c55e').multiplyScalar(0.9);
const RED_ON = new THREE.Color('#ff2a3d').multiplyScalar(3); // HDR, picked up by the bloom
const RED_OFF = new THREE.Color('#4a0a10');

const bodyGeo = new THREE.CylinderGeometry(0.11 * S, 0.12 * S, 0.04 * S, 20);
const ledGeo = new THREE.SphereGeometry(0.032 * S, 10, 8);
const haloGeo = new THREE.RingGeometry(0.16 * S, 0.26 * S, 32).rotateX(-Math.PI / 2);
const bodyMat = new THREE.MeshStandardMaterial({ color: '#f4f4f2', roughness: 0.5 });
const ledMat = new THREE.MeshBasicMaterial({ toneMapped: false });
const haloMat = new THREE.MeshBasicMaterial({ color: RED_ON, toneMapped: false, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });

const m4 = new THREE.Matrix4();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

/** The detectors of one floor; `known` (scan view) hides the ones in rooms not scanned yet. */
export function Detectors({ map, known }: { map: SimMap; known: Set<number> | null }) {
  const dets = useMemo(() => detectorsOf(map), [map]);
  const body = useRef<THREE.InstancedMesh>(null);
  const led = useRef<THREE.InstancedMesh>(null);
  const halo = useRef<THREE.InstancedMesh>(null);
  const shown = useMemo(() => new Uint8Array(dets.length), [dets]);
  const last = useRef({ key: '', blink: -1 });

  useLayoutEffect(() => {
    const b = body.current, l = led.current;
    if (!b || !l) return;
    dets.forEach((d, i) => {
      const vis = !known || known.has(d.cell[1] * map.width + d.cell[0]);
      shown[i] = vis ? 1 : 0;
      if (vis) {
        m4.makeTranslation(...toThree(d.x, d.y, Y));
        b.setMatrixAt(i, m4);
        m4.makeTranslation(...toThree(d.x, d.y, Y - 0.035 * S));
        l.setMatrixAt(i, m4);
      } else {
        b.setMatrixAt(i, ZERO);
        l.setMatrixAt(i, ZERO);
      }
    });
    b.instanceMatrix.needsUpdate = true;
    l.instanceMatrix.needsUpdate = true;
    b.computeBoundingSphere();
    l.computeBoundingSphere();
    last.current.key = ''; // colours again
  }, [dets, known, map.width, shown]);

  useFrame(({ clock }) => {
    const l = led.current, h = halo.current;
    if (!l || !h) return;
    const ids = useSimStore.getState().state?.detectorsTripped ?? [];
    const blink = Math.floor(clock.elapsedTime * 3) % 2;
    const key = ids.join(',');
    if (key !== last.current.key || blink !== last.current.blink) {
      last.current = { key, blink };
      const set = new Set(ids);
      let n = 0;
      dets.forEach((d, i) => {
        const on = set.has(d.id);
        l.setColorAt(i, on ? (blink ? RED_ON : RED_OFF) : QUIET);
        if (on && shown[i]) {
          m4.makeTranslation(...toThree(d.x, d.y, Y + 0.025 * S));
          h.setMatrixAt(n++, m4);
        }
      });
      if (l.instanceColor) l.instanceColor.needsUpdate = true;
      h.count = n;
      h.instanceMatrix.needsUpdate = true;
      h.computeBoundingSphere();
    }
    // the halo breathes
    haloMat.opacity = 0.35 + 0.45 * (0.5 + 0.5 * Math.sin(clock.elapsedTime * 6));
  });

  if (!dets.length) return null;
  return (
    <group>
      <instancedMesh ref={body} args={[bodyGeo, bodyMat, dets.length]} castShadow={false} />
      <instancedMesh ref={led} args={[ledGeo, ledMat, dets.length]} />
      <instancedMesh ref={halo} args={[haloGeo, haloMat, dets.length]} frustumCulled={false} />
    </group>
  );
}
