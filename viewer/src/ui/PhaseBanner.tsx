import type { CSSProperties } from 'react';
import { useSimStore } from '../store';
import type { Phase } from '../types';
import { colors } from './theme';

const PHASE: Record<Phase, { title: string; sub: string; color: string }> = {
  PRE_MAPPING: { title: 'Klaar om te scannen', sub: 'Drones in hun dock, druk op Start scan', color: colors.inkTertiary },
  MAPPING: { title: 'Gebouw wordt gescand', sub: 'Drones brengen het gebouw in kaart', color: colors.primary },
  MAPPING_COMPLETE: { title: 'Scan compleet', sub: 'Kaart wacht op goedkeuring', color: colors.info },
  READY_FOR_EMERGENCY: { title: 'Paraat', sub: 'Kaart goedgekeurd, klaar voor een noodgeval', color: colors.success },
  ALARM: { title: 'ALARM', sub: 'Evacuatie en interventie lopen', color: colors.critical },
  LANDING_ALL: { title: 'Alle drones landen', sub: 'Noodlanding op de vloer', color: colors.warning },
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
  const sub = phase === 'ALARM' && persons > 0 ? `${persons} ${persons === 1 ? 'persoon' : 'personen'} nog binnen` : showBar ? `${p.sub} · ${pct} %` : p.sub;
  return (
    <div className={`phase ${phase === 'ALARM' ? 'alarm' : ''}`} style={{ '--c': p.color } as CSSProperties}>
      <div className="ph-code">{phase.replaceAll('_', ' ')}</div>
      <div className="ph-top">
        <span className="ph-dot" />
        <span className="ph-title">{p.title}</span>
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
