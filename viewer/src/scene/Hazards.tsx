import { Fire, type FireQuality } from './hazards/Fire';
import { Smoke } from './hazards/Smoke';
import { FloorOverlay } from './hazards/FloorOverlay';
import type { SimMap } from '../types';

export interface HazardSettings {
  smoke: boolean;
  heat: boolean;
  fireQuality: FireQuality;
  fireLights: boolean;
}

interface Props {
  map: SimMap;
  /** firefighter view: only hazards a drone has found (`discovered`); off shows the simulated truth */
  discoveredOnly: boolean;
  settings: HazardSettings;
  /** storeys open above each cell (atrium), null keeps smoke under the ceiling */
  rise: Uint8Array | null;
}

/**
 * Fire, smoke and heat/gas from `state.hazards`. Each effect is one draw call and reads the
 * store in its own frame loop, so the 10 Hz state never re-renders React here.
 */
export function Hazards({ map, discoveredOnly, settings, rise }: Props) {
  return (
    <group>
      <FloorOverlay map={map} discoveredOnly={discoveredOnly} showHeat={settings.heat} />
      <Fire key={settings.fireQuality} map={map} discoveredOnly={discoveredOnly} quality={settings.fireQuality} lights={settings.fireLights} />
      {settings.smoke && <Smoke map={map} discoveredOnly={discoveredOnly} rise={rise} />}
    </group>
  );
}
