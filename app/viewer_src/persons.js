// Persons (viewer Persons.tsx): a simple figure coloured by status that walks
// smoothly between the 10 Hz states, a pulsing ring while help is needed and a
// label with status and priority. Only persons a drone has found are drawn.
// App extras: UNRESPONSIVE lies on the floor; the person selected in the list
// gets a white/ink ring and a tall beam.
import * as THREE from 'three';
import { toThree } from '../../viewer/src/types.ts';
import { makeLabel, escapeHtml } from './labels.js';
import { C, PERSON_STYLE } from './theme.js';

const SNAP_DIST = 3; // a jump this far snaps (reset) instead of walking
const bodyGeo = new THREE.CapsuleGeometry(0.17, 0.85, 4, 12).translate(0, 0.17 + 0.425 + 0.05, 0);
const headGeo = new THREE.SphereGeometry(0.13, 16, 12).translate(0, 1.38, 0);
const ringGeo = new THREE.RingGeometry(0.42, 0.52, 48).rotateX(-Math.PI / 2);
const selGeo = [new THREE.RingGeometry(0.6, 0.78, 48).rotateX(-Math.PI / 2), new THREE.RingGeometry(0.66, 0.74, 48).rotateX(-Math.PI / 2)];
const beamGeo = new THREE.CylinderGeometry(0.02, 0.02, 2.6, 6).translate(0, 1.3, 0);
const styleOf = (s) => PERSON_STYLE[s] ?? PERSON_STYLE.TRAPPED;

function createPerson(id, parent) {
  const color = new THREE.Color(PERSON_STYLE.TRAPPED.color);
  const mat = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.35, roughness: 0.55 });
  const ringMat = new THREE.MeshBasicMaterial({ color: color.clone(), transparent: true, depthWrite: false });
  const root = new THREE.Group();
  const figure = new THREE.Group();
  const body = new THREE.Mesh(bodyGeo, mat), head = new THREE.Mesh(headGeo, mat);
  body.castShadow = head.castShadow = true;
  figure.add(body, head);
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.position.y = 0.06;
  const sel = new THREE.Group();
  selGeo.forEach((g, i) => {
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: i ? C.ink : 0xffffff, depthTest: false }));
    m.position.y = 0.07;
    m.renderOrder = 12;
    sel.add(m);
  });
  const beam = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color: C.ink, transparent: true, opacity: 0.85 }));
  sel.add(beam);
  sel.visible = false;
  const label = makeLabel('plabel', '', 'bottom');
  label.position.y = 1.75;
  root.add(figure, ring, sel, label);
  parent.add(root);

  const target = new THREE.Color().copy(color);
  const st = { init: false, x: 0, z: 0, key: '', person: null };

  return {
    set(p, selected) {
      st.person = p;
      target.set(styleOf(p.status).color);
      sel.visible = selected;
      const s = styleOf(p.status);
      const key = `${p.status}|${p.priority}`;
      if (key !== st.key) {
        st.key = key;
        const el = label.element;
        el.className = `plabel ${String(p.status).toLowerCase()}`;
        el.style.setProperty('--s', s.color);
        const prio = p.priority > 0 && (p.status === 'TRAPPED' || p.status === 'UNRESPONSIVE') ? `<span class="pl-prio">P${p.priority}</span>` : '';
        el.innerHTML = `<span class="pl-dot"></span><b>${escapeHtml(p.id)}</b> ${s.label}${prio}`;
      }
    },
    update(t, dt) {
      const p = st.person;
      if (!p) return;
      const [tx, , tz] = toThree(p.x, p.y, 0);
      const dx = tx - root.position.x, dz = tz - root.position.z;
      const dist = Math.hypot(dx, dz);
      if (!st.init || dist > SNAP_DIST) {
        root.position.set(tx, 0, tz);
        st.init = true;
      } else {
        const k = 1 - Math.exp(-dt * 9);
        root.position.x += dx * k;
        root.position.z += dz * k;
      }
      const walking = dist / 0.1 > 0.25 && dist < SNAP_DIST;
      if (walking) {
        // face the walking direction (front is +z), small step bob
        let d = Math.atan2(dx, dz) - figure.rotation.y;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        figure.rotation.y += d * Math.min(1, dt * 8);
      }
      const lying = p.status === 'UNRESPONSIVE';
      figure.rotation.x = THREE.MathUtils.damp(figure.rotation.x, lying ? -Math.PI / 2 : 0, 6, dt);
      figure.position.y = lying ? 0.2 : walking ? Math.abs(Math.sin(t * 9)) * 0.04 : 0;
      // lying, the body points along -z (rotation order XYZ): shift it back so it lies centred on its ring
      figure.position.z = THREE.MathUtils.damp(figure.position.z, lying ? 0.75 : 0, 6, dt);
      figure.rotation.z = walking ? Math.sin(t * 9) * 0.04 : 0;
      label.position.y = lying ? 0.7 : 1.75;
      mat.color.lerp(target, Math.min(1, dt * 5));
      mat.emissive.copy(mat.color); // keeps the status readable in the dark alarm lighting
      ring.visible = p.status !== 'SAFE';
      const ph = (t * 0.8) % 1;
      ring.scale.setScalar(1 + ph * 1.4);
      ringMat.opacity = 0.9 * (1 - ph);
      ringMat.color.copy(mat.color).multiplyScalar(2);
    },
    dispose() {
      parent.remove(root);
      mat.dispose();
      ringMat.dispose();
    },
  };
}

export function createPersons() {
  const group = new THREE.Group();
  const persons = new Map();
  let selectedId = null, last = [];
  const apply = () => {
    const seen = new Set();
    for (const p of last) {
      if (!p.discovered) continue;
      seen.add(p.id);
      let o = persons.get(p.id);
      if (!o) persons.set(p.id, (o = createPerson(p.id, group)));
      o.set(p, p.id === selectedId);
    }
    for (const [id, o] of persons) {
      if (seen.has(id)) continue;
      o.dispose();
      persons.delete(id);
    }
  };
  return {
    group,
    onPersons(list) {
      last = list;
      apply();
    },
    select(id) {
      selectedId = id ?? null;
      apply();
    },
    update(t, dt) {
      for (const o of persons.values()) o.update(t, dt);
    },
  };
}
