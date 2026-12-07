// Shared plumbing for the hazard effects: a slot pool that keeps one GPU slot per
// hazard key (so particles never jump between cells) and fades values in and out.
import * as THREE from 'three';

/**
 * Fixed-capacity slots keyed by an integer (cell or block index).
 * `set` is called once per state update (10 Hz) for every live key; keys that are
 * not set again fade out and their slot is freed once invisible. `step` eases every
 * slot's shown value toward its target each frame, so hazards fade in on discovery
 * and grow smoothly between the 10 Hz updates.
 */
export class FadePool {
  readonly cap: number;
  readonly value: Float32Array;
  readonly target: Float32Array;
  /** world-space (three.js) position per slot */
  readonly pos: Float32Array;
  /** set when a slot was (re)assigned, so the instance buffers can copy the position */
  readonly dirty: Uint8Array;
  private readonly keys: Int32Array;
  private readonly seen: Uint8Array;
  private readonly slotOf = new Map<number, number>();
  private readonly free: number[] = [];
  /** highest slot in use + 1: instance count to draw */
  used = 0;

  constructor(cap: number) {
    this.cap = cap;
    this.value = new Float32Array(cap);
    this.target = new Float32Array(cap);
    this.pos = new Float32Array(cap * 3);
    this.dirty = new Uint8Array(cap);
    this.keys = new Int32Array(cap).fill(-1);
    this.seen = new Uint8Array(cap);
    for (let i = cap - 1; i >= 0; i--) this.free.push(i);
  }

  /** Start of a state update: every key not set before `end()` fades out. */
  begin() {
    this.seen.fill(0);
  }

  set(key: number, x: number, y: number, z: number, target: number) {
    let s = this.slotOf.get(key);
    if (s === undefined) {
      s = this.free.pop();
      if (s === undefined) return; // full: drop, the effect is capped
      this.slotOf.set(key, s);
      this.keys[s] = key;
      this.value[s] = 0;
      if (s + 1 > this.used) this.used = s + 1;
    }
    if (this.pos[s * 3] !== x || this.pos[s * 3 + 1] !== y || this.pos[s * 3 + 2] !== z) {
      this.pos[s * 3] = x;
      this.pos[s * 3 + 1] = y;
      this.pos[s * 3 + 2] = z;
      this.dirty[s] = 1;
    }
    this.target[s] = target;
    this.seen[s] = 1;
  }

  end() {
    for (const s of this.slotOf.values()) if (!this.seen[s]) this.target[s] = 0;
  }

  /** Eases shown values toward targets; `rate` is 1/seconds. */
  step(dt: number, rate = 2.5) {
    const k = 1 - Math.exp(-dt * rate);
    let top = 0;
    for (let s = 0; s < this.used; s++) {
      if (this.keys[s] < 0) continue;
      const v = this.value[s] + (this.target[s] - this.value[s]) * k;
      if (this.target[s] === 0 && v < 0.005) {
        this.slotOf.delete(this.keys[s]);
        this.keys[s] = -1;
        this.value[s] = 0;
        this.free.push(s);
        continue;
      }
      this.value[s] = v;
      top = s + 1;
    }
    this.used = top;
  }

  clear() {
    this.slotOf.clear();
    this.keys.fill(-1);
    this.value.fill(0);
    this.target.fill(0);
    this.free.length = 0;
    for (let i = this.cap - 1; i >= 0; i--) this.free.push(i);
    this.used = 0;
  }
}

/**
 * A camera-facing quad repeated `perSlot` times for every pool slot. Each instance has
 * aCenter (vec3), aSeed (float, 0..1) and aValue (float, the slot's eased intensity).
 */
export function particleGeometry(cap: number, perSlot: number) {
  const base = new THREE.PlaneGeometry(1, 1);
  const g = new THREE.InstancedBufferGeometry();
  g.index = base.index;
  g.setAttribute('position', base.getAttribute('position'));
  g.setAttribute('uv', base.getAttribute('uv'));
  const n = cap * perSlot;
  const seeds = new Float32Array(n);
  for (let i = 0; i < n; i++) seeds[i] = Math.random();
  const center = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
  const value = new THREE.InstancedBufferAttribute(new Float32Array(n), 1);
  center.setUsage(THREE.DynamicDrawUsage);
  value.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('aCenter', center);
  g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1));
  g.setAttribute('aValue', value);
  g.instanceCount = 0;
  return g;
}

/** Copies pool slots into a particle geometry (positions only where a slot changed). */
export function syncParticles(g: THREE.InstancedBufferGeometry, pool: FadePool, perSlot: number, cutoff = 0) {
  const center = g.getAttribute('aCenter') as THREE.InstancedBufferAttribute;
  const value = g.getAttribute('aValue') as THREE.InstancedBufferAttribute;
  const c = center.array as Float32Array;
  const v = value.array as Float32Array;
  let moved = false;
  for (let s = 0; s < pool.used; s++) {
    const val = pool.value[s] > cutoff ? pool.value[s] : 0;
    const dirty = pool.dirty[s];
    for (let k = 0; k < perSlot; k++) {
      const i = s * perSlot + k;
      v[i] = val;
      if (dirty) {
        c[i * 3] = pool.pos[s * 3];
        c[i * 3 + 1] = pool.pos[s * 3 + 1];
        c[i * 3 + 2] = pool.pos[s * 3 + 2];
      }
    }
    if (dirty) {
      pool.dirty[s] = 0;
      moved = true;
    }
  }
  value.needsUpdate = true;
  if (moved) center.needsUpdate = true;
  g.instanceCount = pool.used * perSlot;
}

let noiseTex: THREE.DataTexture | null = null;

/** A tileable fractal value-noise texture (generated once), for flames, smoke and the floor glow. */
export function noiseTexture(): THREE.DataTexture {
  if (noiseTex) return noiseTex;
  const N = 128;
  const data = new Uint8Array(N * N * 4);
  const lattice = (period: number) => {
    const g = new Float32Array(period * period);
    for (let i = 0; i < g.length; i++) g[i] = Math.random();
    return (x: number, y: number) => {
      const x0 = Math.floor(x), y0 = Math.floor(y);
      const fx = x - x0, fy = y - y0;
      const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
      const at = (i: number, j: number) => g[(((j % period) + period) % period) * period + (((i % period) + period) % period)];
      const a = at(x0, y0), b = at(x0 + 1, y0), c = at(x0, y0 + 1), d = at(x0 + 1, y0 + 1);
      return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
    };
  };
  // four channels of independent noise, each 4 octaves
  for (let ch = 0; ch < 4; ch++) {
    const octaves = [4, 8, 16, 32].map(lattice);
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        let v = 0, amp = 0.5, tot = 0;
        octaves.forEach((f, o) => {
          const p = [4, 8, 16, 32][o];
          v += f((x / N) * p, (y / N) * p) * amp;
          tot += amp;
          amp *= 0.5;
        });
        data[(y * N + x) * 4 + ch] = Math.round((v / tot) * 255);
      }
  }
  noiseTex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  noiseTex.wrapS = noiseTex.wrapT = THREE.RepeatWrapping;
  noiseTex.magFilter = THREE.LinearFilter;
  noiseTex.minFilter = THREE.LinearFilter;
  noiseTex.needsUpdate = true;
  return noiseTex;
}
