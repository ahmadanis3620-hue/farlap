import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { steady, T0 } from '../../core/__tests__/helpers';
import { deriveActivity } from '../../core/activity';
import type { ActivitySource } from '../../core/types';
import { insertActivity } from '../../db/activities';
import { MIGRATIONS } from '../../db/schema';
import { DEFAULT_SETTINGS, useSettings } from '../../db/settings';
import { askForReviewOnce } from '../review';

// Real SQL against the real schema, with Node's SQLite in place of the phone's.
const box = vi.hoisted(() => ({ db: null as unknown, store: true, asked: 0 }));
vi.mock('../../db/database', () => {
  type Args = SQLInputValue[];
  const sql = () => box.db as DatabaseSync;
  const api = {
    getAllAsync: async (q: string, a: Args = []) => sql().prepare(q).all(...a),
    getFirstAsync: async (q: string, a: Args = []) => sql().prepare(q).get(...a) ?? null,
    runAsync: async (q: string, a: Args = []) => sql().prepare(q).run(...a),
  };
  return { getDb: async () => api, inTransaction: async (work: (db: typeof api) => Promise<unknown>) => work(api) };
});
vi.mock('expo-store-review', () => ({
  hasAction: async () => box.store,
  requestReview: async () => { box.asked++; },
}));

let n = 0;
const save = (source: ActivitySource) => {
  const d = deriveActivity(steady(60, 3), { id: `a${++n}`, sport: 'run', source, now: T0 });
  return insertActivity(d.activity, [], []);
};
const noWait = async () => undefined;

describe('asking for a rating', () => {
  beforeEach(() => {
    const db = new DatabaseSync(':memory:');
    for (const m of MIGRATIONS) db.exec(m);
    box.db = db;
    box.store = true;
    box.asked = 0;
    useSettings.setState({ ...DEFAULT_SETTINGS });
  });

  it('happens once, after the third recording', async () => {
    for (let i = 0; i < 2; i++) await save('recorded');
    expect(await askForReviewOnce(noWait)).toBe(false);
    await save('recorded');
    expect(await askForReviewOnce(noWait)).toBe(true);
    expect(box.asked).toBe(1);
    expect(useSettings.getState().reviewAsked).toBe(true);
    await save('recorded');
    expect(await askForReviewOnce(noWait)).toBe(false);
    expect(box.asked).toBe(1);
  });

  it('does not count activities brought in from elsewhere', async () => {
    for (let i = 0; i < 5; i++) await save('imported');
    await save('recorded');
    expect(await askForReviewOnce(noWait)).toBe(false);
  });

  it('waits for a phone with a store, without using up its one question', async () => {
    for (let i = 0; i < 3; i++) await save('recorded');
    box.store = false;
    expect(await askForReviewOnce(noWait)).toBe(false);
    expect(useSettings.getState().reviewAsked).toBe(false);
  });
});
