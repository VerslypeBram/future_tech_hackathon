import type { DroneMode } from '../../types';

export interface ModeStyle {
  /** label + floor marker color */
  color: string;
  /** Dutch label text */
  label: string;
  /** target prop speed, 0 (still) .. 1 (full) */
  spin: number;
}

export const MODE_STYLE: Record<DroneMode, ModeStyle> = {
  DOCKED: { color: '#8a94a3', label: 'in dock', spin: 0 },
  LAUNCHING: { color: '#f5a524', label: 'opstijgen', spin: 1 },
  MAPPING: { color: '#2f80ed', label: 'mappen', spin: 1 },
  SCANNING: { color: '#ff7a1a', label: 'scannen', spin: 1 },
  ESCORTING_PERSON: { color: '#22c55e', label: 'begeleidt persoon', spin: 1 },
  GUIDING_FIREFIGHTERS: { color: '#8b5cf6', label: 'deur verlicht', spin: 1 },
  WINDOW_INSPECTION: { color: '#14b8a6', label: 'raaminspectie', spin: 1 },
  RETURNING: { color: '#60a5fa', label: 'keert terug', spin: 1 },
  LANDING: { color: '#f5a524', label: 'landen', spin: 0.75 },
  LANDED: { color: '#8a94a3', label: 'geland', spin: 0 },
  LOST: { color: '#e11d48', label: 'verbinding kwijt', spin: 0 },
};

/** Label for a GUIDING_FIREFIGHTERS drone with its LED deck still off, i.e. on its way to the door. */
export const GUIDING_MOVING_LABEL = 'leidt brandweer';

/** Modes where the drone is (or may be) in the air and gets floor markers. */
export const AIRBORNE: ReadonlySet<DroneMode> = new Set([
  'LAUNCHING',
  'MAPPING',
  'SCANNING',
  'ESCORTING_PERSON',
  'GUIDING_FIREFIGHTERS',
  'WINDOW_INSPECTION',
  'RETURNING',
  'LANDING',
]);

/** A drone is shown as lost when its mode says so or the backend reports the link down. */
export const isLost = (mode: DroneMode, linkOk: boolean) => mode === 'LOST' || !linkOk;
