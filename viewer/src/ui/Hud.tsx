import { useSimStore } from '../store';

/** Small overlay with connection, phase, coverage, drones and recent alerts. */
export function Hud() {
  const connection = useSimStore((s) => s.connection);
  const state = useSimStore((s) => s.state);
  const alerts = useSimStore((s) => s.alerts);

  return (
    <div className="hud">
      <div className="panel">
        <div>
          <span className={`dot ${connection}`} /> {connection}
        </div>
        {state ? (
          <>
            <div>fase: <b>{state.phase}</b></div>
            <div>tick {state.tick} · dekking {Math.round(state.coverage * 100)}%</div>
            <ul className="drones">
              {state.drones.map((d) => (
                <li key={d.id}>
                  <b>{d.id}</b> {d.mode} · {Math.round(d.battery * 100)}%{d.linkOk ? '' : ' · LINK LOST'}
                </li>
              ))}
            </ul>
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
