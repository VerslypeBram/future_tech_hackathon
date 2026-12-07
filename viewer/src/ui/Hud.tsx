import { useSimStore } from '../store';
import { PhaseBanner } from './PhaseBanner';

/** Small overlay with connection, phase, coverage, drones and recent alerts. */
export function Hud() {
  const connection = useSimStore((s) => s.connection);
  const state = useSimStore((s) => s.state);
  const alerts = useSimStore((s) => s.alerts);

  return (
    <div className="hud">
      <PhaseBanner />
      <div className="panel">
        <div>
          <span className={`dot ${connection}`} /> {connection}
        </div>
        {state ? (
          <>
            <div>tick {state.tick} · dekking {Math.round(state.coverage * 100)}%</div>
            {(() => {
              // 2-3 drones per floor: list only the ones doing something, docked ones as a count
              const busy = state.drones.filter((d) => d.mode !== 'DOCKED' || !d.linkOk);
              const docked = state.drones.length - busy.length;
              return (
                <>
                  <div>{state.drones.length} drones · {docked} in dock</div>
                  <ul className="drones">
                    {busy.slice(0, 8).map((d) => (
                      <li key={d.id}>
                        <b>{d.id}</b>{d.floor !== undefined ? ` (V${d.floor})` : ''} {d.mode} · {Math.round(d.battery * 100)}%{d.linkOk ? '' : ' · LINK LOST'}
                      </li>
                    ))}
                    {busy.length > 8 && <li>+{busy.length - 8} meer</li>}
                  </ul>
                </>
              );
            })()}
          </>
        ) : (
          <div>wachten op state…</div>
        )}
      </div>
      {alerts.length > 0 && (
        <ul className="panel alerts">
          {alerts.slice(0, 5).map((a, i) => (
            <li key={i} className={a.level}>{a.text}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
