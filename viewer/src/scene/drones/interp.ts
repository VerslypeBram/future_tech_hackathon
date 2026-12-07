// Snapshot interpolation for drone poses.
//
// State arrives at 10 Hz. Each drone is drawn RENDER_DELAY in the past and
// blended linearly between the two samples around that moment, so it moves at
// an even speed instead of easing towards every new packet. Sample times come
// from `state.tick` (100 ms per tick), so network jitter does not show up as
// jitter on screen.
import { useSimStore } from '../../store';
import type { Drone, SimState } from '../../types';

const TICK_S = 0.1;
/** how far in the past drones are drawn; one tick plus room for a late packet */
export const RENDER_DELAY = 0.12;
/** past the newest sample, keep moving at the last speed for at most this long */
const MAX_EXTRAPOLATE = 0.2;
/** a jump larger than this between two samples snaps instead of sliding (reset, teleport) */
const SNAP_DIST = 6; // the mock's fast-forwarded scan moves up to ~4.5 m per state
const MAX_SAMPLES = 20;

interface Sample {
  ts: number; // tick time, seconds
  x: number;
  y: number;
  z: number;
  yaw: number; // unwrapped, so consecutive samples never differ by more than pi
}

interface Track {
  samples: Sample[];
  latest: Drone;
}

const tracks = new Map<string, Track>();
let lastTick = -Infinity;
/** clock offset: tick time + offset = local arrival time of an on-time packet */
let offset = Infinity;
let lastArrival = 0;

const now = () => performance.now() / 1000;

function ingest(state: SimState) {
  const t = now();
  if (state.tick < lastTick) {
    // backend restarted or reset: forget everything
    tracks.clear();
    offset = Infinity;
  }
  if (state.tick === lastTick) return;
  lastTick = state.tick;

  const ts = state.tick * TICK_S;
  // the smallest arrival - tick time is the on-time latency; let it creep up slowly so clock drift is absorbed
  offset = Math.min(t - ts, offset + (t - lastArrival) * 0.05);
  if (!Number.isFinite(offset)) offset = t - ts;
  lastArrival = t;

  const seen = new Set<string>();
  for (const d of state.drones) {
    seen.add(d.id);
    let tr = tracks.get(d.id);
    if (!tr) {
      tr = { samples: [], latest: d };
      tracks.set(d.id, tr);
    }
    tr.latest = d;
    const prev = tr.samples[tr.samples.length - 1];
    let yaw = d.yaw;
    if (prev) {
      yaw = prev.yaw + Math.atan2(Math.sin(d.yaw - prev.yaw), Math.cos(d.yaw - prev.yaw));
      if (Math.hypot(d.x - prev.x, d.y - prev.y, d.z - prev.z) > SNAP_DIST) tr.samples.length = 0;
    }
    tr.samples.push({ ts, x: d.x, y: d.y, z: d.z, yaw });
    if (tr.samples.length > MAX_SAMPLES) tr.samples.shift();
  }
  for (const id of tracks.keys()) if (!seen.has(id)) tracks.delete(id);
}

useSimStore.subscribe((s, prev) => {
  if (s.state && s.state !== prev.state) ingest(s.state);
});
{
  const s = useSimStore.getState().state;
  if (s) ingest(s);
}

export interface Pose {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

/** Interpolated world pose of a drone right now, or null when unknown. Writes into `out`. */
export function samplePose(id: string, out: Pose): Pose | null {
  const tr = tracks.get(id);
  if (!tr || !tr.samples.length) return null;
  const s = tr.samples;
  const rt = now() - offset - RENDER_DELAY;

  let a = s[0], b = s[0], k = 0;
  if (rt <= s[0].ts || s.length === 1) {
    a = b = s[0];
  } else if (rt >= s[s.length - 1].ts) {
    // ran out of samples: extrapolate a little, then hold
    b = s[s.length - 1];
    a = s[s.length - 2];
    const over = Math.min(rt - b.ts, MAX_EXTRAPOLATE);
    k = 1 + over / (b.ts - a.ts || TICK_S);
  } else {
    for (let i = s.length - 1; i > 0; i--) {
      if (s[i - 1].ts <= rt) {
        a = s[i - 1];
        b = s[i];
        k = (rt - a.ts) / (b.ts - a.ts || TICK_S);
        break;
      }
    }
  }
  out.x = a.x + (b.x - a.x) * k;
  out.y = a.y + (b.y - a.y) * k;
  out.z = a.z + (b.z - a.z) * k;
  out.yaw = a.yaw + (b.yaw - a.yaw) * k;
  return out;
}

/** The newest raw state of a drone (mode, battery, led, ...). */
export function latestDrone(id: string): Drone | undefined {
  return tracks.get(id)?.latest;
}
