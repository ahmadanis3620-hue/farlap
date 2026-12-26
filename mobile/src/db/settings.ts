import { create } from 'zustand';
import type { Plan } from '../core/plans';
import type { Privacy, Sport, Units } from '../core/types';
import { newId } from '../core/id';
import { getDb, inTransaction } from './database';

export interface Settings {
  units: Units;
  lastSport: Sport;
  autoPause: boolean;
  voice: boolean;
  /** When spoken updates come: every km or mile, every half, or every 5 or 10 minutes. */
  voiceEvery: VoiceEvery;
  /** Counts down from 3 before a recording starts. */
  countdown: boolean;
  /** Light or dark screens, or as the phone is set. */
  appearance: 'system' | 'light' | 'dark';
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
  /** Says each step of a guided workout out loud. */
  stepVoice: boolean;
  /** The training plan being followed, if any. */
  plan: Plan | null;
  /** New recordings are saved to Apple Health or Health Connect too. */
  healthSave: boolean;
  /** When workouts were last brought in from the health app, so the next time only reads newer ones. */
  healthReadAt: number | null;
  /** Set once Farlap has asked for a rating in the store. It never asks again. */
  reviewAsked: boolean;
  /** When the last backup file was made, and how many activities there were then. */
  backupAt: number | null;
  backupCount: number;
  /** How many activities there were when the person last said "Not now" to a backup reminder. */
  backupLaterCount: number;
}

export const DEFAULT_SETTINGS: Settings = {
  units: 'metric', lastSport: 'run', autoPause: true, voice: true, keepAwake: false,
  defaultPrivacy: 'private', trimM: 200, maxHr: null, restHr: null, weekStartsMonday: true,
  welcomed: false, locationExplained: false, secret: '', healthSave: false, healthReadAt: null,
  stepVoice: true, plan: null, voiceEvery: 'split', countdown: false, appearance: 'system', reviewAsked: false,
  backupAt: null, backupCount: 0, backupLaterCount: 0,
};

export type VoiceEvery = 'split' | 'half' | 'min5' | 'min10';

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
