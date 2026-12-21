import { create } from 'zustand';
import type { Privacy, Sport, Units } from '../core/types';
import { newId } from '../core/id';
import { getDb, inTransaction } from './database';

export interface Settings {
  units: Units;
  lastSport: Sport;
  autoPause: boolean;
  voice: boolean;
  keepAwake: boolean;
  defaultPrivacy: Privacy;
  /** Metres hidden around the start and end of shared activities. */
  trimM: number;
  maxHr: number | null;
  restHr: number | null;
  weekStartsMonday: boolean;
  welcomed: boolean;
  /** Set once the person has read why location is needed. */
  locationExplained: boolean;
  /** Secret for privacy.ts. Never uploaded. */
  secret: string;
}

export const DEFAULT_SETTINGS: Settings = {
  units: 'metric', lastSport: 'run', autoPause: true, voice: true, keepAwake: false,
  defaultPrivacy: 'private', trimM: 200, maxHr: null, restHr: null, weekStartsMonday: true,
  welcomed: false, locationExplained: false, secret: '',
};

interface Store extends Settings { ready: boolean }
export const useSettings = create<Store>(() => ({ ...DEFAULT_SETTINGS, ready: false }));

export async function loadSettings(): Promise<Settings> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ key: string; value: string }>('SELECT key, value FROM setting');
  const saved: Partial<Record<keyof Settings, unknown>> = {};
  for (const r of rows) if (r.key in DEFAULT_SETTINGS) saved[r.key as keyof Settings] = JSON.parse(r.value);
  const s = { ...DEFAULT_SETTINGS, ...(saved as Partial<Settings>) };
  if (!s.secret) {
    s.secret = newId();
    await saveSettings({ secret: s.secret });
  }
  useSettings.setState({ ...s, ready: true });
  return s;
}

export async function saveSettings(patch: Partial<Settings>): Promise<void> {
  useSettings.setState(patch);
  await inTransaction(async (db) => {
    for (const [k, v] of Object.entries(patch)) {
      await db.runAsync('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [k, JSON.stringify(v)]);
    }
  });
}
