// Exits (green disc + EXIT label) and room labels, in every view mode. Both
// show once one of their cells is scanned (state.knownCells).
import * as THREE from 'three';
import { cellCenter, toThree } from '../../viewer/src/types.ts';
import { makeLabel } from './labels.js';
import { BUILDING } from './theme.js';
import { WALL_H } from './building.js';

export function createMarkers(map) {
  const group = new THREE.Group();
  const items = []; // { objs, cells }
  const exitMat = new THREE.MeshBasicMaterial({ color: BUILDING.exit });
  const disc = new THREE.CircleGeometry(map.cellSize * 0.9, 20);
  // upper floors list their stairwells as exits: they lead down to the real exits
  const exitText = (map.floor ?? 0) === 0 ? 'EXIT' : 'TRAP';

  for (const [cx, cy] of map.exits || []) {
    const [x, y] = cellCenter(map, cx, cy);
    const m = new THREE.Mesh(disc, exitMat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(...toThree(x, y, 0.02));
    const lbl = makeLabel('label exit', exitText);
    lbl.position.set(...toThree(x, y, 1.2));
    group.add(m, lbl);
    items.push({ objs: [m, lbl], cells: [cy * map.width + cx] });
  }

  for (const r of map.rooms || []) {
    if (!r.cells?.length || r.id.startsWith('space')) continue;
    const n = r.cells.length;
    const mx = r.cells.reduce((a, c) => a + c[0], 0) / n, my = r.cells.reduce((a, c) => a + c[1], 0) / n;
    // the room's own cell nearest the centroid, so ring-shaped rooms get the label on themselves
    let best = r.cells[0];
    for (const c of r.cells) if (Math.hypot(c[0] - mx, c[1] - my) < Math.hypot(best[0] - mx, best[1] - my)) best = c;
    const [x, y] = cellCenter(map, best[0], best[1]);
    const lbl = makeLabel('label', r.name);
    lbl.position.set(...toThree(x, y, WALL_H + 0.3));
    group.add(lbl);
    items.push({ objs: [lbl], cells: r.cells.map(([a, b]) => b * map.width + a) });
  }

  let lastSize = -1;
  return {
    group,
    /** null shows everything */
    update(known) {
      const size = known ? known.size : -2;
      if (size === lastSize) return;
      lastSize = size;
      for (const it of items) {
        const v = !known || it.cells.some((k) => known.has(k));
        for (const o of it.objs) o.visible = v;
      }
    },
  };
}
