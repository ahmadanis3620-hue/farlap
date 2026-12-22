/** Deleting everything on the phone, with a real SQLite database and a server that can be out of reach. */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { steady, T0 } from '../../core/__tests__/helpers';
import { deriveActivity } from '../../core/activity';
import type { Privacy } from '../../core/types';
import { insertActivity } from '../../db/activities';
import { addZone } from '../../db/library';
import { MIGRATIONS } from '../../db/schema';
import { loadSettings, saveSettings, useSettings } from '../../db/settings';
import { beginSync, markSending, markSent, pendingRemovals } from '../../db/sync';
import { LinkStillVisible, wipeEverything } from '../wipe';

const world = vi.hoisted(() => ({
  db: null as unknown, recording: false,
  /** Until when a link shows positions, and whether the server can be told to end it. */
  link: null as number | null, online: true, signedIn: true,
  /** The link was started with an account that is not signed in. */
  others: false,
}));
vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));
vi.mock('expo-file-system', () => ({}));
vi.mock('../../recording/recorder', () => ({ useRecorder: { getState: () => ({ session: world.recording ? {} : null }) } }));
vi.mock('../../backend/safety', () => ({
  stop: async () => { if (world.online && world.signedIn) world.link = null; return world.link === null; },
  visibleUntil: async () => world.link,
  leftByOther: async () => world.others,
}));
vi.mock('../../backend/auth', () => ({ signOut: async () => { world.signedIn = false; return world.link; } }));
vi.mock('../../db/database', () => {
  const getDb = async () => world.db;
  return { getDb, inTransaction: async (work: (db: unknown) => Promise<unknown>) => work(world.db) };
});

let db: DatabaseSync;
const count = (table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get() as { n: number }).n;
const tables = () => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite%'").all() as { name: string }[]).map((t) => t.name);
let n = 0;
async function add(privacy: Privacy): Promise<string> {
  const points = steady(300, 3);
  const { activity } = deriveActivity(points, { sport: 'run', source: 'recorded', now: T0, privacy, startedAt: T0 + ++n * 1000 });
  await insertActivity(activity, points, []);
  return activity.id;
}
async function shareAs(account: string, id: string): Promise<void> {
  await markSending(account, id);
  await markSent(account, id, false);
}

beforeEach(async () => {
  Object.assign(world, { recording: false, link: null, online: true, signedIn: true });
  db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  for (const m of MIGRATIONS) db.exec(m);
  world.db = {
    getAllAsync: async (sql: string, a: SQLInputValue[] = []) => db.prepare(sql).all(...a),
    getFirstAsync: async (sql: string, a: SQLInputValue[] = []) => db.prepare(sql).get(...a) ?? null,
    runAsync: async (sql: string, a: SQLInputValue[] = []) => db.prepare(sql).run(...a),
    execAsync: async (sql: string) => db.exec(sql),
  };
  await loadSettings();
});

describe('deleting everything', () => {
  it('leaves nothing but the ids of shared copies that still have to go', async () => {
    await beginSync('ana', 200);
    const [open, hide, gone] = [await add('followers'), await add('followers'), await add('public')];
    for (const id of [open, hide, gone]) await shareAs('ana', id);
    db.prepare("UPDATE activity SET privacy = 'private' WHERE id = ?").run(hide);
    db.prepare('DELETE FROM activity WHERE id = ?').run(gone);
    await addZone({ name: 'Home', lat: 51.5, lon: -0.1, radiusM: 400 });
    db.exec("INSERT INTO hidden_spot VALUES ('s', 51.5, -0.1, 51.5, -0.1); INSERT INTO line_end VALUES (51.5, -0.1); UPDATE shared_copy SET rules = '{}'");
    await saveSettings({ trimM: 800 });

    await wipeEverything();
    expect(world.signedIn).toBe(false);
    expect(tables().filter((t) => count(t) > 0).sort()).toEqual(['setting', 'shared_copy']);
    // A new random value that settings.ts makes at every fresh start.
    expect(db.prepare('SELECT key FROM setting').all().map((r) => r.key)).toEqual(['secret']);
    expect(db.prepare('SELECT account, activity_id, rules FROM shared_copy ORDER BY activity_id').all().map((r) => Object.values(r)))
      .toEqual([hide, gone].sort().map((id) => ['ana', id, null]));
    expect((await pendingRemovals('ana')).sort()).toEqual([hide, gone].sort());
    expect(useSettings.getState().trimM).toBe(200);
  });

  it('ends a Safety link before signing out', async () => {
    world.link = Date.now() + 3_600_000;
    await add('private');
    await wipeEverything();
    expect([world.link, world.signedIn, count('activity')]).toEqual([null, false, 0]);
  });

  it('stops before deleting anything when the link cannot be ended, and goes on when told to', async () => {
    const until = Date.now() + 3_600_000;
    Object.assign(world, { link: until, online: false });
    await add('private');
    const refused = await wipeEverything().catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(LinkStillVisible);
    expect((refused as LinkStillVisible).until).toBe(until);
    expect((refused as LinkStillVisible).others).toBe(false);
    expect([world.signedIn, count('activity')]).toEqual([true, 1]);
    // Going online does not help with a link of an account that is not signed in, so the message must not say so.
    world.others = true;
    expect(((await wipeEverything().catch((e: unknown) => e)) as LinkStillVisible).others).toBe(true);
    world.others = false;
    await wipeEverything({ leaveLink: true });
    expect([world.signedIn, count('activity')]).toEqual([false, 0]);
  });

  it('refuses while recording', async () => {
    await add('private');
    world.recording = true;
    await expect(wipeEverything()).rejects.toThrow(/recording/);
    world.recording = false;
    db.exec("INSERT INTO live_session VALUES (1, '{}')");
    await expect(wipeEverything()).rejects.toThrow(/recording/);
    expect(count('activity')).toBe(1);
  });
});
