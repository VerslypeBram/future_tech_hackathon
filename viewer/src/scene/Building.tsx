import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { CELL, cellCenter, toThree, type SimMap, type Stair } from '../types';
import { makeScanMaterial, STAGGER, UNKNOWN } from './scan';
import { chaikin, contours, exteriorMask, wallSegments, type Pt } from './geometry';
import { doorBoxes, placeDoors, type DoorBox, type DoorKind } from './doors';

export const WALL_H = 2.6;
const BAND_H = 0.7; // white floor band above the glass, like the Penta facade
const WALL_T = 0.14; // interior wall thickness

const COLORS = {
  wall: '#f2f1ee',
  band: '#fbfbfa',
  slab: '#e7e5e0',
  glass: '#a8d2ec',
  wood: '#c99a62',
  step: '#f4f4f2',
  rooms: { corridor: '#d6e7d3', atrium: '#efe6d6', lobby: '#e2e8ef', stair: '#d4e2a6' } as Record<string, string>,
};

// ---------- helpers ----------

/** Offsets a closed counter-clockwise loop outward (d > 0) or inward (d < 0) along vertex normals. */
function offsetLoop(loop: Pt[], d: number): Pt[] {
  return loop.map((p, i) => {
    const a = loop[(i - 1 + loop.length) % loop.length], b = loop[(i + 1) % loop.length];
    const tx = b[0] - a[0], ty = b[1] - a[1];
    const len = Math.hypot(tx, ty) || 1;
    return [p[0] + (ty / len) * d, p[1] - (tx / len) * d];
  });
}

const shapeFrom = (loop: Pt[]) => new THREE.Shape(loop.map(([x, y]) => new THREE.Vector2(x, y)));

/** Vertical band along a closed loop, from z0 to z1 (world meters). */
function ribbon(loop: Pt[], z0: number, z1: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  loop.forEach(([x, y], i) => {
    pos.push(...toThree(x, y, z0), ...toThree(x, y, z1));
    const j = (i + 1) % loop.length;
    idx.push(2 * i, 2 * j, 2 * i + 1, 2 * i + 1, 2 * j, 2 * j + 1);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Flat shape (world x, y) lifted to height z; ShapeGeometry lies in XY, rotated onto the floor. */
function Flat({ shape, z, color }: { shape: THREE.Shape; z: number; color: string }) {
  const geo = useMemo(() => new THREE.ShapeGeometry(shape), [shape]);
  return (
    <mesh geometry={geo} rotation={[-Math.PI / 2, 0, 0]} position={[0, z, 0]} receiveShadow>
      <meshStandardMaterial color={color} roughness={0.95} side={THREE.DoubleSide} />
    </mesh>
  );
}

interface Seg { pos: [number, number, number]; len: number; angle: number; h: number; t: number }

function Segments({ segs, color, opacity = 1 }: { segs: Seg[]; color: string; opacity?: number }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    segs.forEach((s, i) => {
      q.setFromAxisAngle(up, s.angle);
      m.compose(new THREE.Vector3(...s.pos), q, new THREE.Vector3(s.len, s.h, s.t));
      mesh.setMatrixAt(i, m);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [segs]);
  if (!segs.length) return null;
  return (
    <instancedMesh key={segs.length} ref={ref} args={[undefined, undefined, segs.length]} castShadow receiveShadow>
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial color={color} roughness={0.9} transparent={opacity < 1} opacity={opacity} />
    </instancedMesh>
  );
}

/** A segment a->b in world meters as a box from height y0 to y0 + h. */
function seg(a: Pt, b: Pt, y0: number, h: number, t: number, extend = 0): Seg {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  const [x, , z] = toThree((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0);
  return { pos: [x, y0 + h / 2, z], len: len + extend, angle: Math.atan2(dy, dx), h, t };
}

// ---------- stairs ----------

function StairMesh({ s }: { s: Stair }) {
  const { steps, rails } = useMemo(() => {
    const rise = s.kind === 'seating' ? 0.4 : 0.18;
    const n = Math.max(2, Math.round(Math.abs(s.z1 - s.z0) / rise));
    const dx = s.to[0] - s.from[0], dy = s.to[1] - s.from[1];
    const len = Math.hypot(dx, dy);
    const ux = dx / len, uy = dy / len;
    const run = len / n;
    const steps: Seg[] = [];
    for (let i = 0; i < n; i++) {
      const top = s.z0 + ((s.z1 - s.z0) * (i + 1)) / n;
      const c = (i + 0.5) * run;
      const mid: Pt = [s.from[0] + ux * c, s.from[1] + uy * c];
      // a tread across the full width, perpendicular to the run
      const a: Pt = [mid[0] - uy * s.width / 2, mid[1] + ux * s.width / 2];
      const b: Pt = [mid[0] + uy * s.width / 2, mid[1] - ux * s.width / 2];
      // seating steps are solid blocks down to the floor; a stair down only shows thin treads
      const bottom = s.kind === 'seating' ? s.z0 : top - 0.12;
      steps.push(seg(a, b, bottom, top - bottom, run + 0.01));
    }
    const off = s.width / 2 + 0.05;
    const rails = s.kind === 'stair'
      ? [1, -1].map((k) => seg([s.from[0] - uy * off * k, s.from[1] + ux * off * k], [s.to[0] - uy * off * k, s.to[1] + ux * off * k], 0, 1.0, 0.03))
      : [];
    return { steps, rails };
  }, [s]);
  return (
    <>
      <Segments segs={steps} color={s.kind === 'seating' ? COLORS.wood : COLORS.step} />
      <Segments segs={rails} color={COLORS.glass} opacity={0.35} />
    </>
  );
}

// ---------- doors ----------

const DOOR_LOOK: Record<DoorKind, { color: string; roughness: number; metalness?: number; glass?: boolean; wall?: boolean }> = {
  frame: { color: '#8f9396', roughness: 0.6 },
  leaf: { color: '#7d8185', roughness: 0.55 },
  header: { color: COLORS.wall, roughness: 0.9, wall: true },
  wood: { color: COLORS.wood, roughness: 0.7 },
  glass: { color: COLORS.glass, roughness: 0.05, metalness: 0.1, glass: true },
  handle: { color: '#d4d6d8', roughness: 0.3, metalness: 0.8 },
};

/** One kind of door part for all doors, instanced; doors whose cells aren't scanned yet are hidden. */
function DoorPart({ kind, boxes, known, cells, opacity }: { kind: DoorKind; boxes: DoorBox[]; known: Set<number> | null; cells: number[][]; opacity: number }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const segs = useMemo(() => boxes.map((b) => seg(b.a, b.b, b.y0, b.h, b.t)), [boxes]);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    segs.forEach((s, i) => {
      if (known && !cells[boxes[i].door].some((c) => known.has(c))) { mesh.setMatrixAt(i, zero); return; }
      q.setFromAxisAngle(up, s.angle);
      m.compose(new THREE.Vector3(...s.pos), q, new THREE.Vector3(s.len, s.h, s.t));
      mesh.setMatrixAt(i, m);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [segs, boxes, known, cells]);
  if (!segs.length) return null;
  const look = DOOR_LOOK[kind];
  const a = look.glass ? 0.3 * Math.max(opacity, 0.3) : opacity;
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, segs.length]} castShadow={!look.glass} receiveShadow>
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial color={look.color} roughness={look.roughness} metalness={look.metalness ?? 0} transparent={a < 1} opacity={a} depthWrite={!look.glass} />
    </instancedMesh>
  );
}

function Doors({ boxes, known, opacity }: { boxes: { doors: Record<DoorKind, DoorBox[]>; cells: number[][] }; known: Set<number> | null; opacity: number }) {
  return (
    <>
      {(Object.keys(boxes.doors) as DoorKind[]).map((k) => (
        <DoorPart key={k} kind={k} boxes={boxes.doors[k]} known={known} cells={boxes.cells} opacity={opacity} />
      ))}
    </>
  );
}

// ---------- building ----------

interface Props {
  map: SimMap;
  wallOpacity: number;
  showLabels: boolean;
  showGround?: boolean;
  /** Live mode: only these cell indices (state.knownCells) are drawn; null draws the whole map. */
  known?: Set<number> | null;
}

/** Reveal times per instance, kept across renders; reset when knownCells shrinks (mock restart, reset). */
function useRevealTimes(n: number) {
  return useMemo(() => ({ t: new Float32Array(n).fill(UNKNOWN), known: 0, init: false }), [n]);
}

/** The live floor's walls, all pieces in one instanced mesh; the scan shader hides the unknown ones. */
function ScanWalls({ pieces, map, known, opacity }: { pieces: { s: Seg; cx: number; cy: number }[]; map: SimMap; known: Set<number>; opacity: number }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const scan = useMemo(() => makeScanMaterial({ color: COLORS.wall, roughness: 0.9 }, true), []);
  const rev = useRevealTimes(pieces.length);
  const attr = useMemo(() => new THREE.InstancedBufferAttribute(rev.t, 1), [rev]);
  const clock = useThree((s) => s.clock);
  useFrame(({ clock }) => (scan.uniforms.uTime.value = clock.elapsedTime));
  useEffect(() => {
    scan.material.transparent = opacity < 1;
    scan.material.opacity = opacity;
    scan.material.needsUpdate = true;
  }, [scan, opacity]);

  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    pieces.forEach(({ s }, i) => {
      q.setFromAxisAngle(up, s.angle);
      m.compose(new THREE.Vector3(...s.pos), q, new THREE.Vector3(s.len, s.h, s.t));
      mesh.setMatrixAt(i, m);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [pieces]);

  useLayoutEffect(() => {
    const now = clock.elapsedTime;
    // first run (floor shown, toggle flipped): what is already known is drawn solid, no replay
    const first = !rev.init;
    rev.init = true;
    if (known.size < rev.known) rev.t.fill(UNKNOWN);
    rev.known = known.size;
    const W = map.width;
    const near = (cx: number, cy: number) => {
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (known.has((cy + dy) * W + cx + dx)) return true;
      return false;
    };
    let changed = false;
    pieces.forEach((p, i) => {
      if (rev.t[i] !== UNKNOWN || !near(p.cx, p.cy)) return;
      rev.t[i] = first ? -100 : now + Math.random() * STAGGER;
      changed = true;
    });
    if (changed || known.size === 0) attr.needsUpdate = true;
  }, [known, pieces, map.width, rev, attr, clock]);

  if (!pieces.length) return null;
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, pieces.length]} material={scan.material} customDepthMaterial={scan.depth} castShadow receiveShadow frustumCulled={false}>
      <boxGeometry args={[1, 1, 1]}>
        <primitive object={attr} attach="attributes-aReveal" />
      </boxGeometry>
    </instancedMesh>
  );
}

/** Floor plates for the scanned walkable cells; a slot is handed out the first time a cell is seen. */
function ScanTiles({ map, known }: { map: SimMap; known: Set<number> }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const cap = map.width * map.height;
  const scan = useMemo(() => makeScanMaterial({ color: COLORS.slab, roughness: 0.95 }, false), []);
  const rev = useRevealTimes(cap);
  const attr = useMemo(() => new THREE.InstancedBufferAttribute(rev.t, 1), [rev]);
  const slots = useMemo(() => ({ of: new Map<number, number>() }), [cap]);
  const clock = useThree((s) => s.clock);
  useFrame(({ clock }) => (scan.uniforms.uTime.value = clock.elapsedTime));

  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const now = clock.elapsedTime;
    const first = !rev.init;
    rev.init = true;
    if (known.size < rev.known) {
      slots.of.clear();
      rev.t.fill(UNKNOWN);
    }
    rev.known = known.size;
    const m = new THREE.Matrix4();
    for (const i of known) {
      if (slots.of.has(i)) continue;
      const c = map.cells[i];
      if (c === undefined || c === CELL.WALL || c === CELL.OUTSIDE) continue;
      const n = slots.of.size;
      slots.of.set(i, n);
      const cx = i % map.width, cy = (i - cx) / map.width;
      const [x, y] = cellCenter(map, cx, cy);
      m.makeTranslation(...toThree(x, y, 0.01));
      mesh.setMatrixAt(n, m);
      rev.t[n] = first ? -100 : now + Math.random() * STAGGER * 0.5;
    }
    mesh.count = slots.of.size;
    mesh.instanceMatrix.needsUpdate = true;
    attr.needsUpdate = true;
  }, [map, known, rev, attr, slots, clock]);

  return (
    <instancedMesh ref={ref} args={[undefined, undefined, cap]} material={scan.material} receiveShadow frustumCulled={false}>
      <boxGeometry args={[map.cellSize, 0.02, map.cellSize]}>
        <primitive object={attr} attach="attributes-aReveal" />
      </boxGeometry>
    </instancedMesh>
  );
}

export function Building({ map, wallOpacity, showLabels, showGround = true, known = null }: Props) {
  const geo = useMemo(() => {
    const exterior = exteriorMask(map);
    const outline: Pt[] = map.outline?.length ? map.outline : (contours(map, (i) => !exterior[i], 1.2).sort((a, b) => b.length - a.length)[0] ?? []);
    const facade = outline.length ? chaikin(outline, 3) : [];

    // floor slab, with holes where a stair goes down
    const slab = shapeFrom(offsetLoop(facade, 0.25));
    for (const s of map.stairs ?? []) {
      if (s.z1 >= s.z0) continue;
      const dx = s.to[0] - s.from[0], dy = s.to[1] - s.from[1];
      const len = Math.hypot(dx, dy), ux = dx / len, uy = dy / len, w = s.width / 2;
      const hole: Pt[] = [
        [s.from[0] + uy * w, s.from[1] - ux * w], [s.to[0] + uy * w, s.to[1] - ux * w],
        [s.to[0] - uy * w, s.to[1] + ux * w], [s.from[0] - uy * w, s.from[1] + ux * w],
      ];
      slab.holes.push(new THREE.Path(hole.map(([x, y]) => new THREE.Vector2(x, y))));
    }
    // atrium voids: open to the floors below and above
    for (const r of map.rooms) {
      if (!r.void) continue;
      const set = new Set(r.cells.map(([x, y]) => y * map.width + x));
      for (const l of contours(map, (i) => set.has(i), 1.0)) slab.holes.push(new THREE.Path([...l].reverse().map(([x, y]) => new THREE.Vector2(x, y))));
    }
    const slabGeo = new THREE.ExtrudeGeometry(slab, { depth: 0.3, bevelEnabled: false });

    // top band: a white ring with some depth, like the floor edges in the photos
    const ring = shapeFrom(offsetLoop(facade, 0.35));
    ring.holes.push(new THREE.Path(offsetLoop(facade, -0.6).reverse().map(([x, y]) => new THREE.Vector2(x, y))));
    const ringGeo = new THREE.ShapeGeometry(ring);

    // tinted floors for the open spaces and stairwells
    const roomFloors: { id: string; shape: THREE.Shape; color: string }[] = [];
    for (const r of map.rooms) {
      if (r.void) continue;
      const color = COLORS.rooms[r.id] ?? (r.id.startsWith('stair') ? COLORS.rooms.stair : undefined);
      if (!color) continue;
      const set = new Set(r.cells.map(([x, y]) => y * map.width + x));
      contours(map, (i) => set.has(i), 1.0).forEach((l, k) => roomFloors.push({ id: `${r.id}-${k}`, shape: shapeFrom(l), color }));
    }

    const tracedWalls: [Pt, Pt][] = map.walls?.length
      ? map.walls.map(([x1, y1, x2, y2]) => [[x1, y1], [x2, y2]] as [Pt, Pt])
      : wallSegments(map, exterior);
    // real doors (with a sidelight) where the plan has door cells, cut out of the walls
    const { doors, walls: wallLines } = placeDoors(map, tracedWalls);
    const walls = wallLines.map(([a, b]) => seg(a, b, 0, WALL_H, WALL_T, WALL_T));
    // the same walls cut into short pieces, for live mode where only scanned parts show
    const wallPieces: { s: Seg; cx: number; cy: number }[] = [];
    for (const [a, b] of wallLines) {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const n = Math.max(1, Math.ceil(len / 0.5));
      for (let k = 0; k < n; k++) {
        const p: Pt = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
        const q: Pt = [a[0] + ((b[0] - a[0]) * (k + 1)) / n, a[1] + ((b[1] - a[1]) * (k + 1)) / n];
        const cx = Math.floor((p[0] + q[0]) / 2 / map.cellSize), cy = Math.floor((p[1] + q[1]) / 2 / map.cellSize);
        wallPieces.push({ s: seg(p, q, 0, WALL_H, WALL_T, WALL_T), cx, cy });
      }
    }
    const rails: Seg[] = [];
    for (const r of map.rooms) {
      if (!r.void) continue;
      const set = new Set(r.cells.map(([x, y]) => y * map.width + x));
      for (const l of contours(map, (i) => set.has(i), 1.0))
        l.forEach((p, i) => rails.push(seg(p, l[(i + 1) % l.length], 0, 1.0, 0.04, 0.04)));
    }

    const exits: [number, number, number][] = [];
    map.cells.forEach((c, i) => {
      if (c !== CELL.EXIT) return;
      const cx = i % map.width, cy = (i - cx) / map.width;
      const [x, y] = cellCenter(map, cx, cy);
      exits.push(toThree(x, y, 0.02));
    });

    return {
      glassGeo: facade.length ? ribbon(facade, 0, WALL_H) : null,
      bandGeo: facade.length ? ribbon(offsetLoop(facade, 0.35), WALL_H, WALL_H + BAND_H) : null,
      baseGeo: facade.length ? ribbon(offsetLoop(facade, 0.25), -0.3, 0.05) : null,
      slabGeo,
      ringGeo,
      roomFloors,
      walls,
      wallPieces,
      rails,
      exits,
      doors: { doors: doorBoxes(doors, WALL_H, WALL_T), cells: doors.map((d) => d.cells) },
    };
  }, [map]);

  const roomLabels = useMemo(
    () =>
      map.rooms.filter((r) => !r.id.startsWith('space')).map((r) => {
        const n = r.cells.length || 1;
        const cx = r.cells.reduce((a, c) => a + c[0], 0) / n;
        const cy = r.cells.reduce((a, c) => a + c[1], 0) / n;
        // snap to the room's own cell nearest the centroid, so ring-shaped rooms get a label on themselves
        let best = r.cells[0] ?? [cx, cy];
        for (const c of r.cells) if (Math.hypot(c[0] - cx, c[1] - cy) < Math.hypot(best[0] - cx, best[1] - cy)) best = c;
        const [x, y] = cellCenter(map, best[0], best[1]);
        return { id: r.id, name: r.name, pos: toThree(x, y, WALL_H + 0.3) };
      }),
    [map],
  );

  // upper floors list their stairwells as exits: they lead down to the real exits
  const exitLabel = (map.floor ?? 0) === 0 ? 'EXIT' : 'TRAP';
  const seen = (cells: [number, number][]) => !known || cells.some(([x, y]) => known.has(y * map.width + x));
  // a stair appears once the drones have scanned any cell along it
  const stairSeen = (st: Stair) => {
    if (!known) return true;
    for (let i = 0; i <= 20; i++) {
      const x = st.from[0] + ((st.to[0] - st.from[0]) * i) / 20;
      const y = st.from[1] + ((st.to[1] - st.from[1]) * i) / 20;
      if (known.has(Math.floor(y / map.cellSize) * map.width + Math.floor(x / map.cellSize))) return true;
    }
    return false;
  };

  if (known) {
    return (
      <group>
        <ScanTiles map={map} known={known} />
        <ScanWalls pieces={geo.wallPieces} map={map} known={known} opacity={wallOpacity} />
        <Doors boxes={geo.doors} known={known} opacity={wallOpacity} />
        {(map.stairs ?? []).filter(stairSeen).map((st) => (
          <StairMesh key={st.id} s={st} />
        ))}
        {map.exits.filter((e) => seen([e])).map(([cx, cy], i) => {
          const [x, y] = cellCenter(map, cx, cy);
          return (
            <Html key={`exit-${i}`} position={toThree(x, y, 1.2)} center zIndexRange={[10, 0]}>
              <div className="label exit">{exitLabel}</div>
            </Html>
          );
        })}
        {showLabels && roomLabels.filter((r) => seen(map.rooms.find((x) => x.id === r.id)?.cells ?? [])).map((r) => (
          <Html key={r.id} position={r.pos} center zIndexRange={[10, 0]}>
            <div className="label">{r.name}</div>
          </Html>
        ))}
      </group>
    );
  }

  const w = map.width * map.cellSize;
  const h = map.height * map.cellSize;
  const bandOpacity = Math.max(wallOpacity, 0.15);

  return (
    <group>
      {/* ground */}
      {showGround && <mesh rotation={[-Math.PI / 2, 0, 0]} position={[w / 2, -0.31, -h / 2]} receiveShadow>
        <planeGeometry args={[w + 40, h + 40]} />
        <meshStandardMaterial color="#c3d1b8" roughness={1} />
      </mesh>}

      {/* floor slab and tinted open spaces */}
      <mesh geometry={geo.slabGeo} rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.3, 0]} receiveShadow>
        <meshStandardMaterial color={COLORS.slab} roughness={0.95} />
      </mesh>
      {geo.roomFloors.map((f) => (
        <Flat key={f.id} shape={f.shape} z={0.004} color={f.color} />
      ))}

      {/* facade: white base, curved glass, white band on top */}
      {geo.baseGeo && (
        <mesh geometry={geo.baseGeo}>
          <meshStandardMaterial color={COLORS.band} roughness={0.6} side={THREE.DoubleSide} />
        </mesh>
      )}
      {geo.glassGeo && (
        <mesh geometry={geo.glassGeo}>
          <meshStandardMaterial color={COLORS.glass} roughness={0.1} metalness={0.1} transparent opacity={0.22 * wallOpacity + 0.05} side={THREE.DoubleSide} depthWrite={false} />
        </mesh>
      )}
      {geo.bandGeo && (
        <mesh geometry={geo.bandGeo} castShadow>
          <meshStandardMaterial color={COLORS.band} roughness={0.6} side={THREE.DoubleSide} transparent={bandOpacity < 1} opacity={bandOpacity} />
        </mesh>
      )}
      <mesh geometry={geo.ringGeo} rotation={[-Math.PI / 2, 0, 0]} position={[0, WALL_H + BAND_H, 0]}>
        <meshStandardMaterial color={COLORS.band} roughness={0.6} side={THREE.DoubleSide} transparent={bandOpacity < 1} opacity={bandOpacity} />
      </mesh>

      {/* interior walls, glass balustrade around atrium voids */}
      <Segments segs={geo.walls} color={COLORS.wall} opacity={wallOpacity} />
      <Segments segs={geo.rails} color={COLORS.glass} opacity={0.4} />
      <Doors boxes={geo.doors} known={null} opacity={wallOpacity} />

      {(map.stairs ?? []).map((s) => (
        <StairMesh key={s.id} s={s} />
      ))}

      {/* exits */}
      {geo.exits.map((p, i) => (
        <mesh key={i} position={p} rotation={[-Math.PI / 2, 0, 0]}>
          <circleGeometry args={[map.cellSize * 0.9, 20]} />
          <meshBasicMaterial color="#1fbf4f" />
        </mesh>
      ))}
      {map.exits.map(([cx, cy], i) => {
        const [x, y] = cellCenter(map, cx, cy);
        return (
          <Html key={`exit-${i}`} position={toThree(x, y, 1.2)} center zIndexRange={[10, 0]}>
            <div className="label exit">{exitLabel}</div>
          </Html>
        );
      })}

      {showLabels &&
        roomLabels.map((r) => (
          <Html key={r.id} position={r.pos} center zIndexRange={[10, 0]}>
            <div className="label">{r.name}</div>
          </Html>
        ))}
    </group>
  );
}
