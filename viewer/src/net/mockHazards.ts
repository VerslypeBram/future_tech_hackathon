// Grid hazard simulation for the mock, shaped like the backend's (HazardSimulation.cs):
// fire spreads to neighbouring cells every few seconds, smoke is produced by fire and
// diffuses through walkable cells, heat is a ring around each fire, gas leaks from a source.
// A hazard becomes `discovered` when a flying drone comes within sensor range.
import { CELL, type Drone, type GridPos, type Hazard, type SimMap } from '../types';

const FIRE_STEP_S = 3;
const FIRE_SPREAD = 0.2;
const DOOR_FACTOR = 0.25;
const FIRE_START = 0.3;
const FIRE_GROWTH = 0.1;
const SMOKE_STEP_S = 0.5;
const SMOKE_PRODUCTION = 0.3; // per second per unit fire
const SMOKE_DIFFUSION = 0.5;
const SMOKE_DECAY = 0.996;
const MIN = 0.02;
const HEAT_RADIUS = 3;
const SENSOR_RANGE = 3; // meters

const TYPES = ['fire', 'smoke', 'heat', 'gas'] as const;
const N4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];

export interface Source {
  cell: GridPos;
  /** units per second */
  rate: number;
}

export class MockHazards {
  private readonly W: number;
  private readonly H: number;
  private readonly open: Uint8Array;
  private readonly fire: Float32Array;
  private readonly smoke: Float32Array;
  private readonly gas: Float32Array;
  private readonly heat: Float32Array;
  private readonly found: Uint8Array[];
  private fireAcc = 0;
  private smokeAcc = 0;
  /** extra smoke and gas sources (smoke flowing into the atrium, a gas leak) */
  smokeSources: Source[] = [];
  gasSources: Source[] = [];

  constructor(private readonly map: SimMap) {
    this.W = map.width;
    this.H = map.height;
    const n = this.W * this.H;
    this.open = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const c = map.cells[i];
      this.open[i] = c === CELL.FLOOR || c === CELL.DOOR || c === CELL.EXIT ? 1 : 0;
    }
    this.fire = new Float32Array(n);
    this.smoke = new Float32Array(n);
    this.gas = new Float32Array(n);
    this.heat = new Float32Array(n);
    this.found = TYPES.map(() => new Uint8Array(n));
  }

  reset() {
    this.fire.fill(0);
    this.smoke.fill(0);
    this.gas.fill(0);
    this.heat.fill(0);
    this.found.forEach((f) => f.fill(0));
    this.smokeSources = [];
    this.gasSources = [];
    this.fireAcc = this.smokeAcc = 0;
  }

  /** Puts out every fire: the heat goes with it, the smoke that is already there clears by itself. */
  extinguish() {
    this.fire.fill(0);
    this.heat.fill(0);
    this.found[0].fill(0);
    this.found[2].fill(0);
    this.smokeSources = [];
    this.fireAcc = 0;
  }

  ignite([cx, cy]: GridPos, intensity = FIRE_START) {
    const i = cy * this.W + cx;
    if (this.open[i] && this.fire[i] < intensity) this.fire[i] = intensity;
  }

  /**
   * Marks everything within sensor range of a flying drone as discovered. `canSee` (grid cells)
   * says whether the drone can see or smell a cell: walls and closed doors stop it.
   */
  detect(drones: Drone[], canSee?: (x0: number, y0: number, x1: number, y1: number) => boolean) {
    const r = Math.ceil(SENSOR_RANGE / this.map.cellSize);
    for (const d of drones) {
      if (d.mode === 'DOCKED' || d.mode === 'LANDED' || d.mode === 'LOST') continue;
      const dcx = Math.floor(d.x / this.map.cellSize), dcy = Math.floor(d.y / this.map.cellSize);
      for (let y = Math.max(0, dcy - r); y <= Math.min(this.H - 1, dcy + r); y++)
        for (let x = Math.max(0, dcx - r); x <= Math.min(this.W - 1, dcx + r); x++) {
          if (Math.hypot(x - dcx, y - dcy) > r) continue;
          if (canSee && !canSee(dcx, dcy, x, y)) continue;
          const i = y * this.W + x;
          if (this.fire[i] > 0) this.found[0][i] = 1;
          if (this.smoke[i] >= MIN) this.found[1][i] = 1;
          if (this.heat[i] > 0) this.found[2][i] = 1;
          if (this.gas[i] >= MIN) this.found[3][i] = 1;
        }
    }
  }

  /** Marks these hazard kinds in these cells as discovered, where present (a look through a door's glass). */
  reveal(cells: number[], kinds: readonly (typeof TYPES)[number][]) {
    const fields = [this.fire, this.smoke, this.heat, this.gas];
    for (const k of kinds) {
      const t = TYPES.indexOf(k);
      for (const i of cells) if (fields[t][i] >= (t === 0 || t === 2 ? 1e-3 : MIN)) this.found[t][i] = 1;
    }
  }

  /** The strongest heat, gas and smoke in these cells: what a drone measures there. */
  sample(cells: number[]): { heat: number; gas: number; smoke: number } {
    let heat = 0, gas = 0, smoke = 0;
    for (const i of cells) {
      heat = Math.max(heat, this.heat[i]);
      gas = Math.max(gas, this.gas[i]);
      smoke = Math.max(smoke, this.smoke[i]);
    }
    return { heat, gas, smoke };
  }

  advance(dt: number) {
    this.fireAcc += dt;
    this.smokeAcc += dt;
    while (this.fireAcc >= FIRE_STEP_S) {
      this.fireAcc -= FIRE_STEP_S;
      this.stepFire();
    }
    while (this.smokeAcc >= SMOKE_STEP_S) {
      this.smokeAcc -= SMOKE_STEP_S;
      for (let i = 0; i < this.fire.length; i++) if (this.fire[i] > 0) this.smoke[i] += this.fire[i] * SMOKE_PRODUCTION * SMOKE_STEP_S;
      for (const s of this.smokeSources) this.smoke[s.cell[1] * this.W + s.cell[0]] += s.rate * SMOKE_STEP_S;
      for (const s of this.gasSources) this.gas[s.cell[1] * this.W + s.cell[0]] += s.rate * SMOKE_STEP_S;
      this.diffuse(this.smoke);
      this.diffuse(this.gas);
    }
    this.updateHeat();
  }

  private stepFire() {
    const { W, H, fire, open } = this;
    const ignite: number[] = [];
    for (let i = 0; i < fire.length; i++) {
      if (fire[i] < FIRE_START) continue;
      const x = i % W, y = (i - x) / W;
      for (const [dx, dy] of N4) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const k = ny * W + nx;
        if (!open[k] || fire[k] > 0) continue;
        const chance = FIRE_SPREAD * (this.map.cells[k] === CELL.DOOR ? DOOR_FACTOR : 1);
        if (Math.random() < chance) ignite.push(k);
      }
    }
    for (let i = 0; i < fire.length; i++) if (fire[i] > 0) fire[i] = Math.min(1, fire[i] + FIRE_GROWTH);
    for (const k of ignite) fire[k] = FIRE_START;
  }

  private diffuse(f: Float32Array) {
    const { W, H, open } = this;
    const next = new Float32Array(f.length);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (!open[i]) continue;
        let sum = 0, n = 0;
        for (const [dx, dy] of N4) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const k = ny * W + nx;
          if (!open[k]) continue;
          sum += f[k];
          n++;
        }
        const v = n ? f[i] + (sum / n - f[i]) * SMOKE_DIFFUSION : f[i];
        next[i] = Math.min(1, v * SMOKE_DECAY);
        if (next[i] < MIN * 0.5) next[i] = 0;
      }
    f.set(next);
  }

  private updateHeat() {
    const { W, H, fire, heat, open } = this;
    heat.fill(0);
    const R = HEAT_RADIUS;
    for (let i = 0; i < fire.length; i++) {
      const v = fire[i];
      if (v <= 0) continue;
      const x = i % W, y = (i - x) / W;
      for (let dy = -R; dy <= R; dy++)
        for (let dx = -R; dx <= R; dx++) {
          const d = Math.abs(dx) + Math.abs(dy);
          if (d > R) continue;
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H || !open[ny * W + nx]) continue;
          const h = v * (1 - d / (R + 1));
          const k = ny * W + nx;
          if (h > heat[k]) heat[k] = h;
        }
    }
  }

  hazards(): Hazard[] {
    const out: Hazard[] = [];
    const fields = [this.fire, this.smoke, this.heat, this.gas];
    for (let i = 0; i < this.fire.length; i++) {
      for (let t = 0; t < 4; t++) {
        const v = fields[t][i];
        if (v < (t === 0 || t === 2 ? 1e-3 : MIN)) continue;
        const x = i % this.W;
        out.push({ cell: [x, (i - x) / this.W], type: TYPES[t], intensity: Math.round(v * 100) / 100, discovered: !!this.found[t][i] });
      }
    }
    return out;
  }
}
