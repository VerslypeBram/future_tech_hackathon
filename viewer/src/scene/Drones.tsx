import { useShallow } from 'zustand/react/shallow';
import { useSimStore } from '../store';
import type { SimMap } from '../types';
import { Drone } from './drones/Drone';

/** The drones of one floor. Only the id list re-renders React; poses update per frame. */
export function Drones({ map, scale, liveFloor }: { map: SimMap; scale: number; liveFloor: number }) {
  const floor = map.floor ?? 0;
  // drones without a `floor` are on the live map's floor
  const ids = useSimStore(useShallow((s) => s.state?.drones.filter((d) => (d.floor ?? liveFloor) === floor).map((d) => d.id) ?? []));
  return (
    <>
      {ids.map((id, i) => (
        <Drone key={id} id={id} map={map} scale={scale} phase={i * 1.7} />
      ))}
    </>
  );
}
