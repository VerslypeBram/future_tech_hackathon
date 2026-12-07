import { create } from 'zustand';
import type { Alert, SimMap, SimState } from './types';

export type ConnectionStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'disconnected' | 'mock';

interface SimStore {
  map: SimMap | null;
  state: SimState | null;
  alerts: Alert[];
  connection: ConnectionStatus;
  setMap: (map: SimMap) => void;
  setState: (state: SimState) => void;
  pushAlert: (alert: Alert) => void;
  setConnection: (c: ConnectionStatus) => void;
}

const MAX_ALERTS = 20;

export const useSimStore = create<SimStore>((set) => ({
  map: null,
  state: null,
  alerts: [],
  connection: 'idle',
  setMap: (map) => set({ map }),
  setState: (state) => set({ state }),
  pushAlert: (alert) => set((s) => ({ alerts: [alert, ...s.alerts].slice(0, MAX_ALERTS) })),
  setConnection: (connection) => set({ connection }),
}));
