// Wall-console docks (viewer Docks.tsx): an aluminium bracket on the nearest
// wall with a charging pad on top. A ring light shows the status: green while
// a drone charges, pulsing amber while one launches or comes in, grey when empty.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { dockFrames, padCenter, PAD_R } from '../../viewer/src/scene/drones/dockFrame.ts';
import { DRONE_SCALE } from './drones.js';

const PLATE_X = -(PAD_R + 0.012); // wall face, local x
const STATUS = { empty: new THREE.Color('#5b6472'), charging: new THREE.Color('#22c55e'), busy: new THREE.Color('#f5a524') };
const bracketMat = new THREE.MeshStandardMaterial({ color: '#d3d8de', roughness: 0.42, metalness: 0.2 });
const padMat = new THREE.MeshStandardMaterial({ color: '#2a2f37', roughness: 0.6, metalness: 0.2 });
const inlayMat = new THREE.MeshStandardMaterial({ color: '#3b424d', roughness: 0.35, metalness: 0.6 });
const GEO = {
  pad: new THREE.CylinderGeometry(PAD_R, PAD_R * 0.96, 0.008, 48),
  inlay: new THREE.CircleGeometry(PAD_R * 0.62, 40).rotateX(-Math.PI / 2),
  ring: new THREE.RingGeometry(PAD_R * 0.82, PAD_R * 0.9, 48).rotateX(-Math.PI / 2),
  shelf: new RoundedBoxGeometry(-PLATE_X + PAD_R * 0.4, 0.012, 0.05, 3, 0.003),
  plate: new RoundedBoxGeometry(0.008, 0.12, 0.085, 3, 0.003),
  brace: new RoundedBoxGeometry(0.085, 0.009, 0.03, 3, 0.0035),
};

function makeConsole(frame) {
  const ringMat = new THREE.MeshStandardMaterial({ color: '#20242b', emissive: STATUS.empty.clone(), emissiveIntensity: 1.6 });
  const outer = new THREE.Group();
  const [px, py] = padCenter(frame, DRONE_SCALE);
  outer.position.set(px, frame.dock.z, -py);
  outer.rotation.y = Math.atan2(frame.ny, frame.nx);
  const g = new THREE.Group();
  g.scale.setScalar(DRONE_SCALE);
  const add = (geo, mat, x, y, shadow = true) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, 0);
    m.castShadow = shadow;
    g.add(m);
    return m;
  };
  add(GEO.pad, padMat, 0, -0.004).receiveShadow = true;
  add(GEO.inlay, inlayMat, 0, 0.0003, false);
  add(GEO.ring, ringMat, 0, 0.0004, false);
  add(GEO.shelf, bracketMat, (PLATE_X + PAD_R * 0.4) / 2, -0.014);
  add(GEO.plate, bracketMat, PLATE_X - 0.004, -0.045);
  add(GEO.brace, bracketMat, PLATE_X + 0.03, -0.05).rotation.z = Math.PI / 4;
  outer.add(g);
  return { obj: outer, ringMat, dock: frame.dock };
}

export function createDocks() {
  const group = new THREE.Group();
  let consoles = [];
  return {
    group,
    setMap(map) {
      group.clear();
      for (const c of consoles) c.ringMat.dispose();
      consoles = dockFrames(map).map(makeConsole);
      for (const c of consoles) group.add(c.obj);
    },
    update(t, drones) {
      for (const c of consoles) {
        const d = c.dock;
        let status = 'empty';
        for (const dr of drones) {
          const dist = Math.hypot(dr.x - d.x, dr.y - d.y, dr.z - d.z);
          if (dr.mode === 'DOCKED' && dist < 0.5) { status = 'charging'; break; }
          if ((dr.mode === 'LAUNCHING' || dr.mode === 'RETURNING' || dr.mode === 'LANDING') && dist < 1.5) status = 'busy';
        }
        c.ringMat.emissive.copy(STATUS[status]);
        c.ringMat.emissiveIntensity = status === 'busy' ? 1 + Math.sin(t * 6) * 0.8 : status === 'charging' ? 1.6 : 0.6;
      }
    },
  };
}
