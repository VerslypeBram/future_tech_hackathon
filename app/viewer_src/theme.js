// Colours and per-status styles of the 3D view. The scene follows the React
// viewer (/viewer/src/scene); labels use the app's Dutch wording (lib/ui/labels.dart).

/** App design tokens (DESIGN_SYSTEM.md §2), for labels and markers. */
export const C = {
  primary: 0xff5a1f,
  ink: 0x111111,
  inkSecondary: 0x5b5b5b,
  inkTertiary: 0x8e8e8e,
  surface: 0xffffff,
  success: 0x1f9d55,
  warning: 0xf2a900,
  critical: 0xd92d20,
  criticalPressed: 0xa8231a,
  info: 0x2f6fde,
};

/** Building materials (viewer Building.tsx). */
export const BUILDING = {
  wall: '#f2f1ee',
  band: '#fbfbfa',
  slab: '#e7e5e0',
  glass: '#a8d2ec',
  wood: '#c99a62',
  step: '#f4f4f2',
  ground: '#c3d1b8',
  exit: '#1fbf4f',
  rooms: { corridor: '#d6e7d3', atrium: '#efe6d6', lobby: '#e2e8ef', stair: '#d4e2a6' },
};

/** Day light, and the dusk the scene eases into during an alarm (viewer Lighting.tsx). */
export const DAY = { bg: '#eef2f6', ambient: 0.35, hemi: 0.9, sun: 1.1 };
export const DUSK = { bg: '#141a26', ambient: 0.06, hemi: 0.16, sun: 0.1 };
export const DARK_PHASES = new Set(['ALARM', 'LANDING_ALL']);
export const MAPPING_PHASES = new Set(['PRE_MAPPING', 'MAPPING', 'MAPPING_COMPLETE']);

/**
 * Per drone mode: label/marker colour, label text, prop speed (0..1),
 * airborne (floor markers, bank, bob).
 */
export const MODE_STYLE = {
  DOCKED: { color: '#8a94a3', label: 'Gedockt', spin: 0 },
  LAUNCHING: { color: '#f5a524', label: 'Opstijgen', spin: 1, air: true },
  MAPPING: { color: '#2f80ed', label: 'Mappen', spin: 1, air: true },
  SCANNING: { color: '#ff7a1a', label: 'Scannen', spin: 1, air: true },
  ESCORTING_PERSON: { color: '#22c55e', label: 'Begeleiden', spin: 1, air: true },
  GUIDING_FIREFIGHTERS: { color: '#8b5cf6', label: 'Deur verlicht', spin: 1, air: true },
  WINDOW_INSPECTION: { color: '#14b8a6', label: 'Raam', spin: 1, air: true },
  RETURNING: { color: '#60a5fa', label: 'Terug', spin: 1, air: true },
  LANDING: { color: '#f5a524', label: 'Landen', spin: 0.75, air: true },
  LANDED: { color: '#8a94a3', label: 'Geland', spin: 0 },
  LOST: { color: '#e11d48', label: 'Kwijt', spin: 0 },
  EMERGENCY_LANDING: { color: '#ff5a1f', label: 'Noodlanding', spin: 0.8, air: true },
  FAULT: { color: '#f2a900', label: 'Storing', spin: 0 },
  CRASHED: { color: '#a8231a', label: 'Neergestort', spin: 0 },
};
export const UNKNOWN_MODE = { color: '#8e8e8e', label: '?', spin: 0 };
/** GUIDING_FIREFIGHTERS with the LED deck still off: on its way to the door (#23). */
export const GUIDING_MOVING_LABEL = 'Leidt brandweer';

export const PERSON_STYLE = {
  TRAPPED: { color: '#e0245e', label: 'Vast' },
  UNRESPONSIVE: { color: '#a8231a', label: 'Reageert niet' },
  ESCORTED: { color: '#ffb000', label: 'Begeleid' },
  SAFE: { color: '#1fbf4f', label: 'Veilig' },
};

/** Routes: HDR core (blooms a little) and a soft glow strip. */
export const ROUTE_STYLE = {
  escort: { core: '#22e06b', glow: '#22e06b' },
  firefighter: { core: '#ff8a1f', glow: '#ff8a1f' },
};

export const css = (hex) => '#' + hex.toString(16).padStart(6, '0');
