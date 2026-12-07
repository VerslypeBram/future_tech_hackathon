// All Penta floors, traced from the evacuation plans (see /shared/tools/trace-floorplan).
// Shown stacked in 3D; the live `map` from the backend or mock replaces its own floor.
import pm1 from '../../shared/floors/penta-p-1.json';
import p0 from '../../shared/map.json';
import p1 from '../../shared/floors/penta-p1.json';
import p2 from '../../shared/floors/penta-p2.json';
import p3 from '../../shared/floors/penta-p3.json';
import type { SimMap } from './types';

export const FLOOR_H = 3.6; // storey height in meters

export const FLOORS: SimMap[] = [pm1, p0, p1, p2, p3] as unknown as SimMap[];

export const floorLabel = (f: number) => (f === 0 ? 'gelijkvloers (0)' : `verdieping ${f}`);
