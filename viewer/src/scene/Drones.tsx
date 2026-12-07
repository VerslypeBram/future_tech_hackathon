import { useShallow } from 'zustand/react/shallow';
import { useSimStore } from '../store';
import type { SimMap } from '../types';
import { Drone } from './drones/Drone';

/** All drones of the live floor. Only the id list re-renders React; poses update per frame. */
export function Drones({ map, scale }: { map: SimMap; scale: number }) {
  const ids = useSimStore(useShallow((s) => s.state?.drones.map((d) => d.id) ?? []));
  return (
    <>
      {ids.map((id, i) => (
        <Drone key={id} id={id} map={map} scale={scale} phase={i * 1.7} />
      ))}
    </>
  );
}
