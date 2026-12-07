import { useSimStore } from '../store';
import { toThree } from '../types';

const COLORS = { SAFE: '#1fbf4f', ESCORTED: '#ffb000', TRAPPED: '#e0245e' } as const;

/** Persons as capsules. Live (firefighter view) shows only the ones a drone has found. */
export function Persons({ discoveredOnly }: { discoveredOnly: boolean }) {
  const persons = useSimStore((s) => s.state?.persons);
  return (
    <group>
      {persons
        ?.filter((p) => !discoveredOnly || p.discovered)
        .map((p) => (
          <mesh key={p.id} position={toThree(p.x, p.y, 0.85)} castShadow>
            <capsuleGeometry args={[0.2, 1.2, 4, 12]} />
            <meshStandardMaterial color={COLORS[p.status]} />
          </mesh>
        ))}
    </group>
  );
}
