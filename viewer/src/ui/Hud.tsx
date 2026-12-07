import { useState } from 'react';
import { useSimStore, type ConnectionStatus } from '../store';
import type { Alert } from '../types';
import { PhaseBanner } from './PhaseBanner';

/** Status chip text per connection state, as in the tablet app. */
const CONNECTION: Record<ConnectionStatus, string> = {
  idle: 'Niet verbonden',
  connecting: 'Verbinden…',
  reconnecting: 'Opnieuw verbinden…',
  connected: 'Verbonden',
  disconnected: 'Offline',
  mock: 'Mock',
};

const LEVEL_ICON: Record<string, string> = { critical: '■', warning: '▲' };

/** Small overlay with connection, phase, coverage, drones and recent alerts. */
export function Hud() {
  const connection = useSimStore((s) => s.connection);
  const state = useSimStore((s) => s.state);
  const alerts = useSimStore((s) => s.alerts);

  return (
    <div className="hud">
      <PhaseBanner />
      <div className="panel">
        <div className="panel-head">
          <span className="overline">Status</span>
          <span className={`chip ${connection}`}>
            <span className="dot" /> {CONNECTION[connection]}
          </span>
        </div>
        {state ? (
          (() => {
            // 2-3 drones per floor: list only the ones doing something, docked ones as a count
            const busy = state.drones.filter((d) => d.mode !== 'DOCKED' || !d.linkOk);
            const docked = state.drones.length - busy.length;
            return (
              <>
                <div className="stats">
                  <div>
                    <b>{Math.round(state.coverage * 100)} %</b>
                    <span>dekking</span>
                  </div>
                  <div>
                    <b>{docked}/{state.drones.length}</b>
                    <span>in dock</span>
                  </div>
                </div>
                {busy.length > 0 && (
                  <ul className="drones">
                    {busy.slice(0, 8).map((d) => (
                      <li key={d.id} className={d.linkOk ? '' : 'lost'}>
                        <b>{d.id}</b>
                        {d.floor !== undefined && <span className="floor">V{d.floor}</span>}
                        <span className="mode">{d.mode}</span>
                        <span className="bat">{Math.round(d.battery * 100)} %</span>
                        {!d.linkOk && <span className="lost-tag">LINK LOST</span>}
                      </li>
                    ))}
                    {busy.length > 8 && <li className="more">+{busy.length - 8} meer</li>}
                  </ul>
                )}
              </>
            );
          })()
        ) : (
          <div className="waiting">wachten op state…</div>
        )}
      </div>
      {alerts.length > 0 && <Events alerts={alerts} />}
    </div>
  );
}

function AlertRow({ a }: { a: Alert }) {
  return (
    <li className={`alert ${a.level}`}>
      <span className="al-icon">{LEVEL_ICON[a.level] ?? 'i'}</span>
      {a.text}
    </li>
  );
}

/** Events card as an accordion: the latest event always shows, the older ones fold open. */
function Events({ alerts }: { alerts: Alert[] }) {
  const [open, setOpen] = useState(false);
  const [latest, ...older] = alerts;
  return (
    <div className={`panel alerts${open ? ' open' : ''}`}>
      <div className="overline">Gebeurtenissen</div>
      <ul>
        <AlertRow a={latest} />
      </ul>
      {older.length > 0 && (
        <>
          <div className="acc-body">
            <ul>
              {older.map((a, i) => (
                <AlertRow key={i} a={a} />
              ))}
            </ul>
          </div>
          <button className="acc-toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            <span>{open ? 'Verberg oudere' : `${older.length} oudere`}</span>
            <span className="acc-chevron" aria-hidden>▾</span>
          </button>
        </>
      )}
    </div>
  );
}
