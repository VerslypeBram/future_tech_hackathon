// Routes: one dashed line per route, green for an escort, orange for the
// firefighters, with dashes flowing towards the end of the route and a soft
// glow strip underneath. React only re-renders when the list of route ids
// changes; new points are pushed into the line geometry in useFrame.
import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Line } from '@react-three/drei';
import { useShallow } from 'zustand/react/shallow';
import * as THREE from 'three';
import { LineGeometry, type Line2, type LineMaterial } from 'three-stdlib';
import { useSimStore } from '../store';
import { toThree, type Route } from '../types';

const LINE_Z = 0.07; // just above the floor tiles and the hazard overlay
const FLOW = 1.4; // dash speed, m/s

// HDR colours (toneMapped off) so the dashes pick up a little bloom
const STYLE = {
  escort: { core: new THREE.Color('#22e06b').multiplyScalar(1.6), glow: '#22e06b' },
  firefighter: { core: new THREE.Color('#ff8a1f').multiplyScalar(1.6), glow: '#ff8a1f' },
} as const;

const ringGeo = new THREE.RingGeometry(0.28, 0.4, 40);

const flat = (pts: [number, number][]) => pts.flatMap(([x, y]) => toThree(x, y, LINE_Z));
/** cheap change check: count plus first and last point */
const keyOf = (pts: [number, number][]) => {
  const a = pts[0], b = pts[pts.length - 1];
  return a && b ? `${pts.length}|${a[0]},${a[1]}|${b[0]},${b[1]}` : '';
};
const findRoute = (id: string): Route | undefined => useSimStore.getState().state?.routes.find((r) => r.id === id);

function RouteLine({ id }: { id: string }) {
  const first = useMemo(() => findRoute(id), [id]);
  const kind = first?.kind ?? 'escort';
  const style = STYLE[kind];
  // the points prop stays as it was at mount; later changes go straight into the geometry
  const initial = useMemo(() => {
    const p = first?.points ?? [];
    return (p.length >= 2 ? p : [[0, 0], [0, 0]]).map(([x, y]) => toThree(x, y, LINE_Z));
  }, [first]);
  const core = useRef<Line2>(null);
  const glow = useRef<Line2>(null);
  const end = useRef<THREE.Mesh>(null);
  const last = useRef(keyOf(first?.points ?? []));

  useFrame(({ clock }, dt) => {
    const r = findRoute(id);
    if (!r || r.points.length < 2) return;
    const k = keyOf(r.points);
    if (k !== last.current) {
      last.current = k;
      const pos = flat(r.points);
      for (const l of [core.current, glow.current]) {
        if (!l) continue;
        // three keeps an instanced geometry's first instance count for good, so a route that
        // gets shorter (escort: segments drop off behind the person) needs a fresh geometry
        const n = l.geometry.attributes.instanceStart?.count ?? 0;
        if (n !== r.points.length - 1) {
          l.geometry.dispose();
          l.geometry = new LineGeometry();
        }
        l.geometry.setPositions(pos);
        l.computeLineDistances();
      }
    }
    if (core.current) (core.current.material as LineMaterial).dashOffset -= dt * FLOW;
    if (end.current) {
      const [x, y] = r.points[r.points.length - 1];
      end.current.position.set(...toThree(x, y, LINE_Z + 0.005));
      const s = 1 + 0.25 * Math.sin(clock.elapsedTime * 4);
      end.current.scale.setScalar(s);
    }
  });

  return (
    <group>
      <Line ref={glow} points={initial} color={style.glow} lineWidth={11} transparent opacity={0.22} depthWrite={false} toneMapped={false} />
      <Line ref={core} points={initial} color={style.core} lineWidth={4} dashed dashSize={0.55} gapSize={0.3} toneMapped={false} />
      <mesh ref={end} geometry={ringGeo} rotation={[-Math.PI / 2, 0, 0]}>
        <meshBasicMaterial color={style.core} toneMapped={false} transparent opacity={0.9} depthWrite={false} />
      </mesh>
    </group>
  );
}

/** All routes of the live floor. */
export function Routes() {
  // key on id and kind, so a route that changes kind is rebuilt with its colour
  const keys = useSimStore(useShallow((s) => s.state?.routes.filter((r) => r.points.length >= 2).map((r) => `${r.id}:${r.kind}`) ?? []));
  return (
    <>
      {keys.map((k) => (
        <RouteLine key={k} id={k.slice(0, k.lastIndexOf(':'))} />
      ))}
    </>
  );
}
