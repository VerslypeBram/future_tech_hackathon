// Connects the store to either the SignalR hub or the local mock.
//   ?mock=1             use the local mock generator
//   ?hub=<url>          override the hub URL
//   VITE_HUB_URL        default hub URL (else http://<page host>:5000/hub)
import { HubConnectionBuilder, HubConnectionState, LogLevel } from '@microsoft/signalr';
import { useSimStore } from '../store';
import type { Alert, Command, SimMap, SimState } from '../types';
import { startMock } from './mock';

let sendImpl: (cmd: Command) => void = () => console.warn('[viewer] not connected, command dropped');

export function sendCommand(cmd: Command) {
  sendImpl(cmd);
}

export function isMockMode(): boolean {
  return new URLSearchParams(window.location.search).get('mock') === '1';
}

function hubUrl(): string {
  const fromQuery = new URLSearchParams(window.location.search).get('hub');
  if (fromQuery) return fromQuery;
  if (import.meta.env.VITE_HUB_URL) return import.meta.env.VITE_HUB_URL as string;
  return `${window.location.protocol}//${window.location.hostname}:5000/hub`;
}

/** Starts the connection; returns a cleanup function. */
export function connect(): () => void {
  const store = useSimStore.getState();
  const handlers = {
    onMap: (m: SimMap) => useSimStore.getState().setMap(m),
    onState: (s: SimState) => useSimStore.getState().setState(s),
    onAlert: (a: Alert) => useSimStore.getState().pushAlert(a),
  };

  if (isMockMode()) {
    store.setConnection('mock');
    const mock = startMock(handlers);
    sendImpl = mock.send;
    return () => {
      mock.stop();
      sendImpl = () => {};
    };
  }

  const conn = new HubConnectionBuilder()
    .withUrl(hubUrl())
    .withAutomaticReconnect()
    .configureLogging(LogLevel.Warning)
    .build();

  conn.on('Map', handlers.onMap);
  conn.on('State', handlers.onState);
  conn.on('Alert', handlers.onAlert);
  conn.onreconnecting(() => useSimStore.getState().setConnection('reconnecting'));
  conn.onreconnected(() => useSimStore.getState().setConnection('connected'));
  conn.onclose(() => useSimStore.getState().setConnection('disconnected'));

  let stopped = false;
  let retry: ReturnType<typeof setTimeout> | undefined;

  // withAutomaticReconnect only covers drops after a successful start, so retry the first start too
  const start = async () => {
    useSimStore.getState().setConnection('connecting');
    try {
      await conn.start();
      if (!stopped) useSimStore.getState().setConnection('connected');
    } catch (err) {
      if (stopped) return;
      console.warn('[viewer] hub connect failed, retrying in 3 s', err);
      useSimStore.getState().setConnection('disconnected');
      retry = setTimeout(start, 3000);
    }
  };
  start();

  sendImpl = (cmd) => {
    if (conn.state === HubConnectionState.Connected) {
      conn.invoke('Command', cmd).catch((e) => console.warn('[viewer] command failed', e));
    } else {
      console.warn('[viewer] not connected, command dropped', cmd);
    }
  };

  return () => {
    stopped = true;
    clearTimeout(retry);
    conn.stop();
    sendImpl = () => {};
  };
}
