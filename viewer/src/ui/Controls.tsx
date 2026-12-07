// The demo's control buttons. Nothing happens by itself: each button sends one
// contract command, to the mock or to the real backend.
import { useSimStore } from '../store';
import { sendCommand } from '../net/connection';
import { demoFireCell } from '../net/planner';
import type { Command, Phase } from '../types';

interface Btn {
  label: string;
  hint: string;
  kind: 'primary' | 'fire' | 'water' | 'alarm' | 'warn' | 'plain';
  cmd: () => Command | null;
  /** when the button can be pressed */
  on: (phase: Phase, flying: boolean, fire: boolean, paused?: boolean) => boolean;
}

const BUTTONS: Btn[] = [
  { label: 'Start scan', hint: 'Drones van elke verdieping brengen hun verdieping in kaart', kind: 'primary', cmd: () => ({ type: 'start_mapping' }), on: (p) => p === 'PRE_MAPPING' },
  { label: 'Kaart goedkeuren', hint: 'Keur de gescande kaart goed', kind: 'primary', cmd: () => ({ type: 'approve_map' }), on: (p) => p === 'MAPPING_COMPLETE' },
  {
    label: 'Brand starten',
    hint: 'Steekt een brand aan in het grootste lokaal van het gelijkvloers',
    kind: 'fire',
    cmd: () => {
      const map = useSimStore.getState().map;
      return map ? { type: 'ignite', cell: demoFireCell(map) } : null;
    },
    on: (p) => p !== 'LANDING_ALL',
  },
  { label: 'Brand blussen', hint: 'Blust elke brand: de drones die patrouilleren of een deur verlichten vliegen terug', kind: 'water', cmd: () => ({ type: 'extinguish' }), on: (_p, _f, fire) => fire },
  { label: 'Alarm', hint: 'Brandalarm: alle drones vertrekken', kind: 'alarm', cmd: () => ({ type: 'trigger_alarm' }), on: (p) => p !== 'ALARM' && p !== 'LANDING_ALL' },
  { label: 'Alle drones landen', hint: 'Noodlanding van elke vliegende drone', kind: 'warn', cmd: () => ({ type: 'land_all' }), on: (p, flying) => flying && p !== 'LANDING_ALL' },
  { label: 'Terug naar dock', hint: 'Elke vliegende drone vliegt terug naar zijn dock en laadt op', kind: 'warn', cmd: () => ({ type: 'return_home' }), on: (p, flying, _f, paused) => flying && !paused && p !== 'LANDING_ALL' },
  { label: 'Hervat', hint: 'De drones vertrekken opnieuw en gaan verder waar ze waren', kind: 'primary', cmd: () => ({ type: 'resume' }), on: (p, _fl, _f, paused) => !!paused && p === 'MAPPING' },
  { label: 'Kaart wissen', hint: 'Wis de opgeslagen kaart en begin opnieuw met scannen', kind: 'plain', cmd: () => ({ type: 'clear_map' }), on: (p) => p !== 'MAPPING' && p !== 'ALARM' },
  { label: 'Reset', hint: 'Alles terug naar het begin, drones in hun dock', kind: 'plain', cmd: () => ({ type: 'reset' }), on: () => true },
];

const AIR = new Set(['DOCKED', 'LANDED', 'LOST']);

/** Bottom bar with one button per step of the demo. */
export function Controls() {
  const phase = useSimStore((s) => s.state?.phase);
  const flying = useSimStore((s) => !!s.state?.drones.some((d) => !AIR.has(d.mode)));
  const fire = useSimStore((s) => !!s.state?.hazards.some((h) => h.type === 'fire'));
  const paused = useSimStore((s) => !!s.state?.paused);
  const connected = useSimStore((s) => s.connection === 'connected' || s.connection === 'mock');
  if (!phase) return null;
  return (
    <div className="controls">
      {BUTTONS.map((b) => {
        const enabled = connected && b.on(phase, flying, fire, paused);
        return (
          <button
            key={b.label}
            className={`ctl ${b.kind}`}
            title={b.hint}
            disabled={!enabled}
            onClick={() => {
              const c = b.cmd();
              if (c) sendCommand(c);
            }}
          >
            {b.label}
          </button>
        );
      })}
    </div>
  );
}
