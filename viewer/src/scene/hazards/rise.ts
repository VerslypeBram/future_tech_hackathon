import { FLOOR_H } from '../../building';
import type { SimMap } from '../../types';

/**
 * For every cell of the live (ground) floor: how many storeys above it are open, i.e. how
 * far smoke can rise through the atrium voids. Upper floors use their own grids and origins,
 * so their void cells are projected back onto the ground grid in building meters.
 * Only voids that are open from the first floor up count (a void on floor 2 above a solid
 * floor 1 slab does not let smoke through).
 */
export function riseMask(ground: SimMap, floors: SimMap[]): Uint8Array {
  const { width: W, height: H, cellSize: cs } = ground;
  const gx0 = ground.originX ?? 0, gy0 = ground.originY ?? 0;
  const base = ground.floor ?? 0;
  const out = new Uint8Array(W * H);
  const above = floors.filter((f) => (f.floor ?? 0) > base).sort((a, b) => (a.floor ?? 0) - (b.floor ?? 0));
  let open: Uint8Array | null = null;
  above.forEach((f, level) => {
    const here = new Uint8Array(W * H);
    const ox = f.originX ?? 0, oy = f.originY ?? 0, fcs = f.cellSize;
    for (const r of f.rooms) {
      if (!r.void) continue;
      for (const [cx, cy] of r.cells) {
        // the void cell covers a square; mark every ground cell its area touches
        const x0 = ox + cx * fcs - gx0, y0 = oy + cy * fcs - gy0;
        for (let gy = Math.floor(y0 / cs); gy < Math.ceil((y0 + fcs) / cs); gy++)
          for (let gx = Math.floor(x0 / cs); gx < Math.ceil((x0 + fcs) / cs); gx++)
            if (gx >= 0 && gy >= 0 && gx < W && gy < H) here[gy * W + gx] = 1;
      }
    }
    for (let i = 0; i < W * H; i++) {
      if (here[i] && (!open || open[i])) out[i] = level + 1;
      else here[i] = 0;
    }
    open = here;
  });
  return out;
}

/** Height (world z, relative to the live floor) of the roof above an atrium column `levels` storeys high. */
export const columnTop = (levels: number) => levels * FLOOR_H + 2.6;
