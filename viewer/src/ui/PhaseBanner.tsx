import type { CSSProperties } from 'react';
import { useSimStore } from '../store';
import type { Phase } from '../types';

const PHASE: Record<Phase, { title: string; sub: string; color: string }> = {
  PRE_MAPPING: { title: 'Klaar om te scannen', sub: 'Drones in hun dock, druk op Start scan', color: '#94a3b8' },
  MAPPING: { title: 'Gebouw wordt gescand', sub: 'Drones brengen het gebouw in kaart', color: '#38d6ff' },
  MAPPING_COMPLETE: { title: 'Scan compleet', sub: 'Kaart wacht op goedkeuring', color: '#2dd4bf' },
  READY_FOR_EMERGENCY: { title: 'Paraat', sub: 'Kaart goedgekeurd, klaar voor een noodgeval', color: '#1fbf4f' },
  ALARM: { title: 'ALARM', sub: 'Evacuatie en interventie lopen', color: '#f43f5e' },
  LANDING_ALL: { title: 'Alle drones landen', sub: 'Noodlanding op de vloer', color: '#f59e0b' },
};

/** The current phase, big and coloured, with the scan coverage while mapping. */
export function PhaseBanner() {
  const phase = useSimStore((s) => s.state?.phase);
  const coverage = useSimStore((s) => s.state?.coverage ?? 0);
  const persons = useSimStore((s) => s.state?.persons.filter((p) => p.discovered && p.status !== 'SAFE').length ?? 0);
  if (!phase) return null;
  const p = PHASE[phase];
  const pct = Math.round(coverage * 100);
  const showBar = phase === 'MAPPING' || phase === 'MAPPING_COMPLETE';
  const sub = phase === 'ALARM' && persons > 0 ? `${persons} ${persons === 1 ? 'persoon' : 'personen'} nog binnen` : showBar ? `${p.sub} · ${pct}%` : p.sub;
  return (
    <div className={`phase ${phase === 'ALARM' ? 'alarm' : ''}`} style={{ '--c': p.color } as CSSProperties}>
      <div className="ph-top">
        <span className="ph-dot" />
        <span className="ph-title">{p.title}</span>
        <span className="ph-code">{phase.replaceAll('_', ' ')}</span>
      </div>
      <div className="ph-sub">{sub}</div>
      {showBar && (
        <div className="ph-bar">
          <i style={{ width: `${pct}%` }} />
        </div>
      )}
    </div>
  );
}
