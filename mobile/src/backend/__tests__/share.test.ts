/** What leaves the phone, and how shared copies are kept up to date. Uses a real SQLite database. */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { at, rng, steady, T0 } from '../../core/__tests__/helpers';
import { deriveActivity } from '../../core/activity';
import { decodePolyline, distance } from '../../core/geo';
import type { Activity, TrackPoint } from '../../core/types';
import { deleteActivity, getActivity, insertActivity, updateActivity } from '../../db/activities';
import { addZone, listZones } from '../../db/library';
import { MIGRATIONS } from '../../db/schema';
import { loadSettings, saveSettings } from '../../db/settings';
import { areNotesPrivate, setNotesPrivate } from '../../db/sync';
import type { Share } from '../api';
import { BackendError } from '../errors';
import { buildShare, syncNow } from '../share';

/** A pretend server that remembers what each account has shared. */
const server = vi.hoisted(() => ({
  account: 'me' as string | null, posts: new Map<string, unknown>(), calls: 0,
  /** Runs before each upload. May throw, or change things on the phone meanwhile. */
  onUpload: null as ((s: { activityId: string }) => unknown) | null,
  onRemove: null as (() => unknown) | null,
}));
vi.mock('../client', () => ({ supabase: {}, isSocialAvailable: () => true }));
vi.mock('../request', async () => {
  const errors = await import('../errors');
  return { request: vi.fn(), myId: async () => { if (!server.account) throw new errors.BackendError('signed_out'); return server.account; } };
});
vi.mock('../safety', () => ({ finishStops: async () => true }));
vi.mock('../api', () => ({
  sharePost: async (s: Share) => {
    server.calls++;
    await server.onUpload?.(s);
    server.posts.set(`${server.account}/${s.activityId}`, s);
    return 'post';
  },
  removePosts: async (ids: string[]) => {
    server.calls++;
    await server.onRemove?.();
    for (const id of ids) server.posts.delete(`${server.account}/${id}`);
  },
}));

const phone = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('../../db/database', () => {
  const getDb = async () => phone.db;
  return { getDb, inTransaction: async (work: (db: unknown) => Promise<unknown>) => work(phone.db) };
});

function openPhone(): void {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  for (const m of MIGRATIONS) db.exec(m);
  phone.db = {
    getAllAsync: async (sql: string, a: SQLInputValue[] = []) => db.prepare(sql).all(...a),
    getFirstAsync: async (sql: string, a: SQLInputValue[] = []) => db.prepare(sql).get(...a) ?? null,
    runAsync: async (sql: string, a: SQLInputValue[] = []) => db.prepare(sql).run(...a),
    syncOf: (id: string) => (db.prepare('SELECT sync FROM activity WHERE id = ?').get(id) as { sync: string } | undefined)?.sync,
  };
}
const syncOf = (id: string) => (phone.db as { syncOf: (id: string) => string }).syncOf(id);
const post = (id: string, account = 'me') => server.posts.get(`${account}/${id}`) as Share | undefined;

const track = steady(1200, 3, { hr: 150, ele: (i) => 100 + i / 10 }); // 3.6 km north, 20 minutes.
let n = 0;
async function add(o: Partial<Activity> = {}, points: TrackPoint[] = track): Promise<Activity> {
  const { activity } = deriveActivity(points, { sport: 'run', source: 'recorded', now: T0, privacy: 'followers', startedAt: T0 + ++n * 1000 });
  const a = { ...activity, ...o };
  await insertActivity(a, points, []);
  return a;
}
const settings = { trimM: 200, secret: 'secret' };
const activity = (o: Partial<Activity> = {}): Activity => ({ ...deriveActivity(track, { sport: 'run', source: 'recorded', now: T0, privacy: 'followers' }).activity, ...o });

beforeEach(async () => {
  Object.assign(server, { account: 'me', posts: new Map(), calls: 0, onUpload: null, onRemove: null });
  openPhone();
  await loadSettings();
});

describe('buildShare', () => {
  it('contains the listed fields and nothing else', () => {
    const a = activity({ title: 'Along the river', notes: 'Nice', rpe: 7, load: 55, gearId: 'shoes', avgHr: 151, maxHr: 180, startedAt: T0 + 31_400, elapsedS: 1300.6 });
    const s = buildShare(a, track, settings, [])!;
    expect(Object.keys(s).sort()).toEqual(['activityId', 'audience', 'climbM', 'distanceM', 'elapsedS', 'movingS', 'notes', 'pieces', 'sport', 'startedAt', 'title']);
    expect(s).toMatchObject({ activityId: a.id, title: 'Along the river', notes: 'Nice', audience: 'followers', elapsedS: 1301, movingS: 1200, distanceM: 3600 });
    expect(s.startedAt).toBe(T0 + 60_000);
    expect(JSON.stringify(s)).not.toMatch(/151|180|shoes|"t"|hr|ele/);
  });

  it('is null for a private activity', () => {
    expect(buildShare(activity({ privacy: 'private' }), track, settings, [])).toBeNull();
  });

  it('hides the start, the end, and private places, and leaves gaps', () => {
    const zone = { ...at(1800), radiusM: 300 };
    const { pieces } = buildShare(activity(), track, settings, [zone])!;
    expect(pieces).toHaveLength(2);
    const lines = pieces.map(decodePolyline);
    for (const p of lines.flat()) {
      expect(distance(p, track[0]!)).toBeGreaterThan(90);
      expect(distance(p, track[track.length - 1]!)).toBeGreaterThan(90);
      expect(distance(p, zone)).toBeGreaterThan(140);
      expect([p.lat, p.lon].every((v) => Math.abs(v * 1e5 - Math.round(v * 1e5)) < 1e-6)).toBe(true);
    }
    // A straight road needs only its two ends, so few exact positions are sent.
    expect(lines.every((l) => l.length <= 3)).toBe(true);
  });

  it('does not connect the two sides of a pause', () => {
    const points = [...steady(600, 3), ...steady(600, 3, { fromM: 2500, fromS: 900, leg: 1 })];
    expect(buildShare(activity(), points, { ...settings, trimM: 0 }, [])!.pieces).toHaveLength(2);
  });

  it('works without a map', () => {
    expect(buildShare(activity(), [], settings, [])).toMatchObject({ pieces: [], distanceM: 3600 });
    // Everything lies inside the hidden circles.
    expect(buildShare(activity(), steady(20, 3), settings, [])!.pieces).toEqual([]);
  });

  it('keeps private notes on the phone', () => {
    const a = { ...activity({ notes: 'My knee hurts' }), notesPrivate: true };
    expect(JSON.stringify(buildShare(a, track, settings, []))).not.toContain('knee');
  });

  it('fits what the server accepts', () => {
    const emoji = buildShare(activity({ title: '🏃'.repeat(200), notes: `a\0b${'x'.repeat(5000)}` }), [], settings, [])!;
    expect([...emoji.title]).toHaveLength(120);
    expect(emoji.title).not.toMatch(/[\ud800-\udfff]/u);
    expect(emoji.notes).toHaveLength(4000);
    expect(emoji.notes).not.toContain('\0');
    expect(buildShare(activity({ title: '  ' }), [], settings, [])!.title).toBe('Run');
    expect(buildShare(activity({ movingS: 700, elapsedS: 650, climbM: Number.NaN, distanceM: -5 }), [], settings, [])).toMatchObject({ movingS: 700, elapsedS: 700, climbM: 0, distanceM: 0 });
    // Noise 60 m wide cannot be simplified at 5 m, so the line has to get coarser.
    const random = rng(1);
    const noisy: TrackPoint[] = Array.from({ length: 25_000 }, (_, i) => ({ t: T0 + i * 1000, leg: 0, ...at(i * 5, random() * 60) }));
    const { pieces } = buildShare(activity(), noisy, settings, [])!;
    expect(pieces.join('').length).toBeLessThanOrEqual(100_000);
    expect(pieces).toHaveLength(1);
    // Hundreds of short pieces: the longest are kept.
    const bits = Array.from({ length: 300 }, (_, i) => steady(i % 3 ? 4 : 40, 3, { fromM: i * 200, fromS: i * 100, leg: i })).flat();
    expect(buildShare(activity(), bits, { ...settings, trimM: 0 }, [])!.pieces).toHaveLength(100);
  });

  it('refuses to run before the settings are loaded', () => {
    expect(() => buildShare(activity(), track, { trimM: 200, secret: '' }, [])).toThrow();
  });
});

describe('syncNow', () => {
  it('uploads what is shared, once', async () => {
    const [mine, shared] = [await add({ privacy: 'private' }), await add()];
    expect(await syncNow()).toEqual({ uploaded: 1, removed: 0, failed: 0, stopped: null });
    expect([post(mine.id), syncOf(mine.id), syncOf(shared.id)]).toEqual([undefined, 'local', 'synced']);
    expect(post(shared.id)).toMatchObject({ audience: 'followers' });
    server.calls = 0;
    expect(await syncNow()).toEqual({ uploaded: 0, removed: 0, failed: 0, stopped: null });
    // Nothing to do means no network at all.
    expect(server.calls).toBe(0);
  });

  it('sends edits, and removes copies that became private or were deleted', async () => {
    const [a, c, d] = [await add(), await add(), await add()];
    await syncNow();
    await updateActivity(a.id, { title: 'New title', privacy: 'public' });
    await updateActivity(c.id, { privacy: 'private' });
    await deleteActivity(d.id);
    expect(await syncNow()).toEqual({ uploaded: 1, removed: 2, failed: 0, stopped: null });
    expect(post(a.id)).toMatchObject({ title: 'New title', audience: 'public' });
    expect([post(c.id), post(d.id), syncOf(c.id)]).toEqual([undefined, undefined, 'local']);
    expect(await syncNow()).toMatchObject({ uploaded: 0, removed: 0 });
    await updateActivity(c.id, { privacy: 'followers' });
    await syncNow();
    expect(post(c.id)).toBeDefined();
  });

  it('sends everything again when a private place or the trimming changes', async () => {
    const a = await add();
    await syncNow();
    expect(post(a.id)!.pieces).toHaveLength(1);
    await addZone({ name: 'Work', ...at(1800), radiusM: 300 });
    expect(await syncNow()).toMatchObject({ uploaded: 1 });
    expect(post(a.id)!.pieces).toHaveLength(2);
    await saveSettings({ trimM: 5000 });
    expect(await syncNow()).toMatchObject({ uploaded: 1 });
    expect(post(a.id)!.pieces).toEqual([]);
    expect(await listZones()).toHaveLength(1);
    expect(await syncNow()).toMatchObject({ uploaded: 0 });
  });

  it('keeps an edit that was made while sending', async () => {
    const a = await add();
    let once = true;
    server.onUpload = async () => {
      if (!once) return;
      once = false;
      await new Promise((r) => setTimeout(r, 5));
      await updateActivity(a.id, { title: 'Edited meanwhile' });
    };
    await syncNow();
    expect(syncOf(a.id)).toBe('dirty');
    await syncNow();
    expect(post(a.id)!.title).toBe('Edited meanwhile');
    expect(syncOf(a.id)).toBe('synced');
  });

  it('leaves no copy behind when an activity is deleted or made private while sending', async () => {
    const [a, c] = [await add(), await add()];
    server.onUpload = ({ activityId }) => (activityId === a.id ? deleteActivity(a.id) : updateActivity(c.id, { privacy: 'private' }));
    await syncNow();
    expect(server.posts.size).toBe(0);
    expect(syncOf(c.id)).toBe('local');
  });

  it('can be cut off at any moment and still ends up right', async () => {
    const a = await add();
    // The upload arrives, but the phone never hears back.
    server.onUpload = (s) => { server.posts.set(`me/${s.activityId}`, s); throw new BackendError('offline'); };
    expect(await syncNow()).toEqual({ uploaded: 0, removed: 0, failed: 0, stopped: 'offline' });
    await deleteActivity(a.id);
    server.onRemove = () => { throw new BackendError('offline'); };
    expect(await syncNow()).toMatchObject({ stopped: 'offline', removed: 0 });
    server.onRemove = null;
    expect(await syncNow()).toMatchObject({ stopped: null, removed: 1 });
    expect(server.posts.size).toBe(0);
  });

  it('runs once at a time, and goes round again for a call made meanwhile', async () => {
    const a = await add();
    let late: Activity | null = null;
    let second: Promise<unknown> | null = null;
    server.onUpload = async ({ activityId }) => {
      if (activityId !== a.id) return;
      late = await add();
      second = syncNow();
    };
    const first = syncNow();
    expect(await first).toMatchObject({ uploaded: 2 });
    expect(await second).toEqual(await first);
    expect(post(late!.id)).toBeDefined();
    expect(server.calls).toBe(2);
  });

  it('skips one refused activity but stops when the server says to wait', async () => {
    const [a, c] = [await add(), await add()];
    server.onUpload = ({ activityId }) => { if (activityId === c.id) throw new BackendError('invalid'); };
    expect(await syncNow()).toEqual({ uploaded: 1, removed: 0, failed: 1, stopped: null });
    expect([syncOf(a.id), syncOf(c.id)]).toEqual(['synced', 'dirty']);
    server.onUpload = () => { throw new BackendError('rate_limited'); };
    expect(await syncNow()).toMatchObject({ uploaded: 0, stopped: 'rate_limited' });
  });

  it('does nothing without an account, and starts fresh with another one', async () => {
    const a = await add();
    server.account = null;
    expect(await syncNow()).toEqual({ uploaded: 0, removed: 0, failed: 0, stopped: 'signed_out' });
    server.account = 'me';
    await syncNow();
    server.account = 'other';
    await syncNow();
    expect([post(a.id, 'me'), post(a.id, 'other')].every(Boolean)).toBe(true);
    // Making it private now removes the copy of the account that is signed in.
    await updateActivity(a.id, { privacy: 'private' });
    await syncNow();
    expect(post(a.id, 'other')).toBeUndefined();
  });

  it('remembers which notes stay private', async () => {
    const a = await add({ notes: 'My knee hurts' });
    await syncNow();
    expect(post(a.id)!.notes).toBe('My knee hurts');
    await setNotesPrivate(a.id, true);
    expect(await areNotesPrivate(a.id)).toBe(true);
    await syncNow();
    expect(post(a.id)!.notes).toBe('');
    expect((await getActivity(a.id))!.notes).toBe('My knee hurts');
    // Unknown names in the settings table must not disturb the settings.
    await expect(loadSettings()).resolves.toMatchObject({ trimM: 200 });
    await deleteActivity(a.id);
    await syncNow();
    expect(await areNotesPrivate(a.id)).toBe(false);
  });
});
