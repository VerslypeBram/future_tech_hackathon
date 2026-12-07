// Where a dock's wall console sits. The contract only gives the dock point,
// so the console is hung on the nearest wall, facing into the room.
import { CELL, type Dock, type SimMap } from '../../types';

/** dock pad radius in real meters (scaled with the drones) */
export const PAD_R = 0.075;
const PAD_GAP = 0.012; // pad edge to wall plate
const WALL_HALF_T = 0.07; // half the interior wall thickness drawn by Building

export interface DockFrame {
  dock: Dock;
  /** nearest point on the wall's center line, world meters */
  wx: number;
  wy: number;
  /** unit normal from the wall into the room */
  nx: number;
  ny: number;
}

type Seg = [number, number, number, number];

function nearestOnSeg(px: number, py: number, [ax, ay, bx, by]: Seg) {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
  const x = ax + t * dx, y = ay + t * dy;
  return { x, y, d: Math.hypot(px - x, py - y), dx, dy };
}

function segments(map: SimMap): Seg[] {
  const segs: Seg[] = (map.walls ?? []).map((w) => [w[0], w[1], w[2], w[3]]);
  const o = map.outline ?? [];
  for (let i = 0; i < o.length; i++) {
    const a = o[i], b = o[(i + 1) % o.length];
    segs.push([a[0], a[1], b[0], b[1]]);
  }
  if (segs.length) return segs;
  // no vector walls: use the edges of wall/window cells
  const cs = map.cellSize;
  for (let cy = 0; cy < map.height; cy++)
    for (let cx = 0; cx < map.width; cx++) {
      const c = map.cells[cy * map.width + cx];
      if (c !== CELL.WALL && c !== CELL.WINDOW) continue;
      const x = (cx + 0.5) * cs, y = (cy + 0.5) * cs;
      segs.push([x - cs / 2, y, x + cs / 2, y], [x, y - cs / 2, x, y + cs / 2]);
    }
  return segs;
}

const cache = new WeakMap<SimMap, DockFrame[]>();

export function dockFrames(map: SimMap): DockFrame[] {
  let frames = cache.get(map);
  if (frames) return frames;
  const segs = segments(map);
  frames = map.docks.map((dock) => {
    let best: ReturnType<typeof nearestOnSeg> | null = null;
    for (const s of segs) {
      const n = nearestOnSeg(dock.x, dock.y, s);
      if (!best || n.d < best.d) best = n;
    }
    if (!best) return { dock, wx: dock.x, wy: dock.y, nx: 1, ny: 0 };
    let nx: number, ny: number;
    if (best.d > 1e-3) {
      nx = (dock.x - best.x) / best.d;
      ny = (dock.y - best.y) / best.d;
    } else {
      // dock exactly on the wall line: take the segment normal
      const l = Math.hypot(best.dx, best.dy) || 1;
      nx = -best.dy / l;
      ny = best.dx / l;
    }
    return { dock, wx: best.x, wy: best.y, nx, ny };
  });
  cache.set(map, frames);
  return frames;
}

/** Center of the dock pad for a given drone scale, world meters (x, y). */
export function padCenter(f: DockFrame, scale: number): [number, number] {
  const out = WALL_HALF_T + (PAD_R + PAD_GAP) * scale;
  return [f.wx + f.nx * out, f.wy + f.ny * out];
}
