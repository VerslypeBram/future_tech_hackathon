// Routes (viewer Routes.tsx): a dashed line per route, green for an escort,
// orange for the firefighters, dashes flowing towards the end, a soft glow
// strip underneath and a pulsing ring at the end. A route the app flashes
// ("Route gewijzigd") is drawn thicker for a moment.
import * as THREE from 'three';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { toThree } from '../../viewer/src/types.ts';
import { ROUTE_STYLE } from './theme.js';

const LINE_Z = 0.07; // just above the floor tiles and the hazard overlay
const FLOW = 1.4; // dash speed, m/s
const endGeo = new THREE.RingGeometry(0.28, 0.4, 40).rotateX(-Math.PI / 2);
const flat = (pts) => pts.flatMap(([x, y]) => toThree(x, y, LINE_Z));
const keyOf = (pts) => pts.map((p) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(';');

function createRoute(kind, parent, resolution) {
  const style = ROUTE_STYLE[kind] ?? ROUTE_STYLE.escort;
  const core = new THREE.Color(style.core).multiplyScalar(1.6); // HDR: a little bloom
  const glowMat = new LineMaterial({ color: style.glow, linewidth: 11, transparent: true, opacity: 0.22, depthWrite: false, resolution });
  const coreMat = new LineMaterial({ color: core, linewidth: 4, dashed: true, dashSize: 0.55, gapSize: 0.3, resolution });
  const glow = new Line2(new LineGeometry(), glowMat);
  const line = new Line2(new LineGeometry(), coreMat);
  const end = new THREE.Mesh(endGeo, new THREE.MeshBasicMaterial({ color: core, transparent: true, opacity: 0.9, depthWrite: false }));
  parent.add(glow, line, end);
  let key = '';
  return {
    set(r, flashed) {
      coreMat.linewidth = flashed ? 8 : 4;
      glowMat.linewidth = flashed ? 18 : 11;
      const k = keyOf(r.points);
      if (k === key) return;
      key = k;
      const pos = flat(r.points);
      for (const l of [glow, line]) {
        // an instanced line geometry keeps its first instance count: a new one for every change
        l.geometry.dispose();
        l.geometry = new LineGeometry().setPositions(pos);
        l.computeLineDistances();
      }
      const [x, y] = r.points[r.points.length - 1];
      end.position.set(...toThree(x, y, LINE_Z + 0.005));
    },
    update(t, dt) {
      coreMat.dashOffset -= dt * FLOW;
      end.scale.setScalar(1 + 0.25 * Math.sin(t * 4));
    },
    dispose() {
      parent.remove(glow, line, end);
      for (const l of [glow, line]) l.geometry.dispose();
      glowMat.dispose();
      coreMat.dispose();
      end.material.dispose();
    },
  };
}

export function createRoutes(resolution) {
  const group = new THREE.Group();
  const routes = new Map(); // `${id}:${kind}` → route
  let flashDrone = null, last = [];
  const apply = () => {
    const seen = new Set();
    for (const r of last) {
      if (!r.points || r.points.length < 2) continue;
      const k = `${r.id}:${r.kind}`;
      seen.add(k);
      let o = routes.get(k);
      if (!o) routes.set(k, (o = createRoute(r.kind, group, resolution)));
      o.set(r, !!r.droneId && r.droneId === flashDrone);
    }
    for (const [k, o] of routes) {
      if (seen.has(k)) continue;
      o.dispose();
      routes.delete(k);
    }
  };
  return {
    group,
    onRoutes(list) {
      last = list;
      apply();
    },
    flash(droneId) {
      flashDrone = droneId ?? null;
      apply();
    },
    update(t, dt) {
      for (const o of routes.values()) o.update(t, dt);
    },
  };
}
