/** What leaves the phone, and how shared copies are kept up to date. Uses a real SQLite database. */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { at, rng, steady, T0 } from '../../core/__tests__/helpers';
import { deriveActivity } from '../../core/activity';
import { decodePolyline, distance, distanceToPath, encodePolyline } from '../../core/geo';
import type { Activity, LatLon, TrackPoint } from '../../core/types';
import { deleteActivity, getActivity, insertActivity, updateActivity } from '../../db/activities';
import { addZone, deleteZone, listZones } from '../../db/library';
import { MIGRATIONS } from '../../db/schema';
import { loadSettings, saveSettings } from '../../db/settings';
import {
  answerOlder, areNotesPrivate, countOlder, countStricter, forgetLastAccount, forgetUploads, isHeldBack, listRefused, setNotesPrivate, shareAfterAll, showMore,
} from '../../db/sync';
import type { Share } from '../api';
import { BackendError } from '../errors';
import { pictureOf } from '../../features/picture';
import { buildShare, syncNow } from '../share';

/** A pretend server that remembers what each account has shared. */
const server = vi.hoisted(() => ({
  account: 'me' as string | null, posts: new Map<string, unknown>(), calls: 0,
  /** Runs before each upload. May throw, or change things on the phone meanwhile. */
  onUpload: null as ((s: { activityId: string }) => unknown) | null,
  onRemove: null as (() => unknown) | null,
  /** Lines from an earlier phone. */
  lines: [] as string[][],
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
  listMyLines: async () => { server.calls++; return server.lines; },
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
  };
}
const rows = <T>(sql: string, ...a: SQLInputValue[]) => (phone.db as { getAllAsync: (sql: string, a: SQLInputValue[]) => Promise<T[]> }).getAllAsync(sql, a);
const syncOf = async (id: string, account = 'me') => (await rows<{ state: string }>('SELECT state FROM shared_copy WHERE activity_id = ? AND account = ?', id, account))[0]?.state;
const post = (id: string, account = 'me') => server.posts.get(`${account}/${id}`) as Share | undefined;

const track = steady(1200, 3, { hr: 150, ele: (i) => 100 + i / 10 }); // 3.6 km north, 20 minutes.
let n = 0;
async function add(o: Partial<Activity> = {}, points: TrackPoint[] = track): Promise<Activity> {
  const { activity } = deriveActivity(points, { sport: 'run', source: 'recorded', now: T0, privacy: 'followers', startedAt: T0 + ++n * 1000 });
  const a = { ...activity, ...o };
  await insertActivity(a, points, []);
  return a;
}
/** The start and the end of `track`, as spots.ts would give them to buildShare(). */
const ends = [{ ...at(0, 60), radiusM: 200 }, { ...at(3600, 60), radiusM: 200 }];
/** Metres from the start of `track` to the nearest thing that is online. */
const nearest = (id: string, to: LatLon = track[0]!, account = 'me') => Math.min(...post(id, account)!.pieces.map((p) => distanceToPath(to, decodePolyline(p))));
const activity = (o: Partial<Activity> = {}): Activity => ({ ...deriveActivity(track, { sport: 'run', source: 'recorded', now: T0, privacy: 'followers' }).activity, ...o });

beforeEach(async () => {
  Object.assign(server, { account: 'me', posts: new Map(), calls: 0, onUpload: null, onRemove: null, lines: [] });
  openPhone();
  await loadSettings();
  // Signed in from the start. Activities from before that are a case of their own.
  await syncNow();
  server.calls = 0;
});

describe('buildShare', () => {
  it('contains the listed fields and nothing else', () => {
    const a = activity({ title: 'Along the river', notes: 'Nice', rpe: 7, load: 55, gearId: 'shoes', avgHr: 151, maxHr: 180, startedAt: T0 + 31_400, elapsedS: 1300.6 });
    const s = buildShare(a, track, ends)!;
    expect(Object.keys(s).sort()).toEqual(['activityId', 'audience', 'climbM', 'distanceM', 'elapsedS', 'movingS', 'notes', 'pieces', 'sport', 'startedAt', 'title']);
    expect(s).toMatchObject({ activityId: a.id, title: 'Along the river', notes: 'Nice', audience: 'followers' });
    // Close to the real 3600 m, 20 minutes, and 120 m, but worked out from the visible part.
    expect(s.distanceM).not.toBe(3600);
    for (const [shared, real] of [[s.distanceM, 3600], [s.movingS, 1200], [s.climbM, 120]] as const) expect(Math.abs(shared / real - 1)).toBeLessThan(0.05);
    // Rounded down to the quarter hour, so a post that appears right after the end does not give away the total time.
    expect(s.startedAt).toBe(T0);
    // The id is random and the route lines are encoded letters, so either could hold "151" or "hr" by chance.
    expect(JSON.stringify({ ...s, activityId: undefined, pieces: undefined })).not.toMatch(/151|180|shoes|"t"|hr|ele/);
  });

  it('is null for a private activity', () => {
    expect(buildShare(activity({ privacy: 'private' }), track, ends)).toBeNull();
  });

  it('hides the start, the end, and private places, and leaves gaps', () => {
    const zone = { ...at(1800), radiusM: 300 };
    const { pieces } = buildShare(activity(), track, [...ends, zone])!;
    expect(pieces).toHaveLength(2);
    const lines = pieces.map(decodePolyline);
    for (const p of lines.flat()) {
      for (const c of [...ends, zone]) expect(distance(p, c)).toBeGreaterThan(c.radiusM - 2);
      expect([p.lat, p.lon].every((v) => Math.abs(v * 1e5 - Math.round(v * 1e5)) < 1e-6)).toBe(true);
    }
    // A straight road needs only its two ends, so few exact positions are sent.
    expect(lines.every((l) => l.length <= 3)).toBe(true);
  });

  it('does not connect the two sides of a pause', () => {
    const points = [...steady(600, 3), ...steady(600, 3, { fromM: 2500, fromS: 900, leg: 1 })];
    expect(buildShare(activity(), points, [])!.pieces).toHaveLength(2);
  });

  it('works without a map', () => {
    expect(buildShare(activity(), [], ends)).toMatchObject({ pieces: [], distanceM: 3600 });
    // Everything lies inside the hidden circles.
    expect(buildShare(activity(), steady(20, 3), ends)!.pieces).toEqual([]);
  });

  it('keeps private notes on the phone', () => {
    const a = { ...activity({ notes: 'My knee hurts' }), notesPrivate: true };
    expect(JSON.stringify(buildShare(a, track, ends))).not.toContain('knee');
  });

  it('fits what the server accepts', () => {
    const emoji = buildShare(activity({ title: '🏃'.repeat(200), notes: `a\0b${'x'.repeat(5000)}` }), [], ends)!;
    expect([...emoji.title]).toHaveLength(120);
    expect(emoji.title).not.toMatch(/[\ud800-\udfff]/u);
    expect(emoji.notes).toHaveLength(4000);
    expect(emoji.notes).not.toContain('\0');
    expect(buildShare(activity({ title: '  ' }), [], ends)!.title).toBe('Run');
    expect(buildShare(activity({ movingS: 700, elapsedS: 650, climbM: Number.NaN, distanceM: -5 }), [], ends)).toMatchObject({ movingS: 700, elapsedS: 700, climbM: 0, distanceM: 0 });
    // Noise 60 m wide cannot be simplified at 5 m, so the line has to get coarser.
    const random = rng(1);
    const noisy: TrackPoint[] = Array.from({ length: 25_000 }, (_, i) => ({ t: T0 + i * 1000, leg: 0, ...at(i * 5, random() * 60) }));
    const { pieces } = buildShare(activity(), noisy, [ends[0]!])!;
    expect(pieces.join('').length).toBeLessThanOrEqual(100_000);
    expect(pieces).toHaveLength(1);
    // Hundreds of short pieces: the longest are kept.
    const bits = Array.from({ length: 300 }, (_, i) => steady(i % 3 ? 4 : 40, 3, { fromM: i * 200, fromS: i * 100, leg: i })).flat();
    expect(buildShare(activity(), bits, [])!.pieces).toHaveLength(100);
  });

  it('shows others the start to the quarter hour only', () => {
    // A post appears seconds after the end. With the exact start that gives the real total time.
    for (const [start, shown] of [[T0, T0], [T0 + 14 * 60_000 + 59_000, T0], [T0 + 15 * 60_000, T0 + 15 * 60_000], [T0 - 1000, T0 - 15 * 60_000]]) {
      expect(buildShare(activity({ startedAt: start }), track, ends)!.startedAt).toBe(shown);
    }
  });

  it('does not send exact numbers after a line that is hidden completely now', () => {
    const before = { distanceM: 555, movingS: 200, elapsedS: 210, climbM: 3 };
    expect(buildShare(activity(), steady(20, 3), ends, before)).toMatchObject({ pieces: [], ...before });
  });
});

describe('syncNow', () => {
  it('uploads what is shared, once', async () => {
    const [mine, shared] = [await add({ privacy: 'private' }), await add()];
    expect(await syncNow()).toEqual({ uploaded: 1, removed: 0, failed: 0, stopped: null });
    expect([post(mine.id), await syncOf(mine.id), await syncOf(shared.id)]).toEqual([undefined, undefined, 'synced']);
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
    // Kept on the phone with what was hidden on it, in case it is shared again.
    expect([post(c.id), post(d.id), await syncOf(c.id), await syncOf(d.id)]).toEqual([undefined, undefined, 'removed', undefined]);
    expect(await syncNow()).toMatchObject({ uploaded: 0, removed: 0 });
    await updateActivity(c.id, { privacy: 'followers' });
    await syncNow();
    expect(post(c.id)).toBeDefined();
  });

  it('sends everything again when more is hidden', async () => {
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

  it('does not send exact numbers when a copy that showed a line is shared again', async () => {
    // 450 m out and back, so start and end are in one place. Its circle's middle is 60 m south, so the line starts 140 m north.
    const centre = at(-60);
    await rows('INSERT INTO hidden_spot (id, lat, lon, centre_lat, centre_lon) VALUES (?, ?, ?, ?, ?)', 'home', track[0]!.lat, track[0]!.lon, centre.lat, centre.lon);
    const out = steady(150, 3);
    const turn = out[out.length - 1]!;
    const loop = [...out, ...out.slice(0, -1).reverse().map((p, i) => ({ ...p, t: turn.t + (i + 1) * 1000 }))];
    const a = await add({}, loop);
    await syncNow();
    const first = post(a.id)!;
    expect(first.pieces).not.toEqual([]);
    // 620 m of line and 200 m for each hidden end, against the real 900 m.
    expect(Math.abs(first.distanceM - a.distanceM)).toBeGreaterThan(100);
    await updateActivity(a.id, { privacy: 'private' });
    await syncNow();
    expect([post(a.id), await syncOf(a.id)]).toEqual([undefined, 'removed']);
    // Hidden completely now. Its exact length minus the line from before would be the hidden part.
    await saveSettings({ trimM: 800 });
    await updateActivity(a.id, { privacy: 'followers' });
    await syncNow();
    expect(post(a.id)).toMatchObject({ pieces: [], distanceM: first.distanceM, movingS: first.movingS, elapsedS: first.elapsedS });
    // Deleting it leaves nothing behind.
    await deleteActivity(a.id);
    await syncNow();
    expect([post(a.id), await syncOf(a.id)]).toEqual([undefined, undefined]);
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
    expect(await syncOf(a.id)).toBe('dirty');
    await syncNow();
    expect(post(a.id)!.title).toBe('Edited meanwhile');
    expect(await syncOf(a.id)).toBe('synced');
  });

  it('leaves no copy behind when an activity is deleted or made private while sending', async () => {
    const [a, c] = [await add(), await add()];
    server.onUpload = ({ activityId }) => (activityId === a.id ? deleteActivity(a.id) : updateActivity(c.id, { privacy: 'private' }));
    await syncNow();
    expect(server.posts.size).toBe(0);
    // The private one keeps what was hidden on its copy, in case it is shared again.
    expect([await syncOf(a.id), await syncOf(c.id)]).toEqual([undefined, 'removed']);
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
    expect([await syncOf(a.id), await syncOf(c.id)]).toEqual(['synced', 'sending']);
    server.onUpload = () => { throw new BackendError('rate_limited'); };
    expect(await syncNow()).toMatchObject({ uploaded: 0, stopped: 'rate_limited' });
  });

  it('does nothing without an account', async () => {
    await add();
    server.account = null;
    expect(await syncNow()).toEqual({ uploaded: 0, removed: 0, failed: 0, stopped: 'signed_out' });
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

describe('two accounts on one phone', () => {
  it('keeps the removals of one account until it comes back', async () => {
    const [hide, drop, stay] = [await add(), await add(), await add()];
    await syncNow();
    server.account = null;
    await updateActivity(hide.id, { privacy: 'private' });
    await deleteActivity(drop.id);
    server.account = 'ben';
    expect(await syncNow()).toMatchObject({ uploaded: 0, removed: 0, stopped: null });
    expect(server.posts.size).toBe(3);
    server.account = 'me';
    expect(await syncNow()).toMatchObject({ uploaded: 0, removed: 2 });
    expect([...server.posts.keys()]).toEqual([`me/${stay.id}`]);
  });

  it('never uploads older activities to a new account, unless the person says so', async () => {
    const [a, c] = [await add(), await add()];
    await syncNow();
    server.account = 'ben';
    await syncNow();
    expect([await countOlder(), await isHeldBack(a.id)]).toEqual([2, true]);
    // What Ben shares from now on goes up as always.
    const bens = await add();
    expect(await syncNow()).toMatchObject({ uploaded: 1 });
    expect(post(bens.id, 'ben')).toBeDefined();
    // An edit is not a yes. A new choice of who can see it is.
    await updateActivity(a.id, { title: 'Edited' });
    expect(await syncNow()).toMatchObject({ uploaded: 0 });
    await answerOlder(false);
    expect([await countOlder(), await syncNow()]).toEqual([0, { uploaded: 0, removed: 0, failed: 0, stopped: null }]);
    await updateActivity(a.id, { privacy: 'public' });
    await syncNow();
    expect(post(a.id, 'ben')).toMatchObject({ audience: 'public' });
    await shareAfterAll(c.id);
    await syncNow();
    expect(post(c.id, 'ben')).toBeDefined();
    // Both accounts are told when it goes.
    await deleteActivity(c.id);
    await syncNow();
    expect([post(c.id, 'ben'), !!post(c.id)]).toEqual([undefined, true]);
    server.account = 'me';
    await syncNow();
    expect(post(c.id)).toBeUndefined();
    // Coming back is not a new account, and does not ask about activities it has shared itself.
    expect(await isHeldBack(a.id)).toBe(false);
  });

  it('asks about what was saved while signed out, also when the same account comes back', async () => {
    const mine = await add();
    await syncNow();
    // What signOut() does. Someone else may use the phone now.
    server.account = null;
    await forgetLastAccount();
    const lent = await add();
    server.account = 'me';
    expect(await syncNow()).toMatchObject({ uploaded: 0, stopped: null });
    expect([await countOlder(), await isHeldBack(lent.id), await isHeldBack(mine.id), post(lent.id)]).toEqual([1, true, false, undefined]);
    // What it shared itself is kept up to date as before.
    await updateActivity(mine.id, { title: 'Edited' });
    expect(await syncNow()).toMatchObject({ uploaded: 1 });
    await answerOlder(true);
    expect(await syncNow()).toMatchObject({ uploaded: 1 });
    expect(post(lent.id)).toBeDefined();
  });

  it('asks on the very first sign-in too, and shares all of them after a yes', async () => {
    openPhone();
    const [a, c] = [await add(), await add({ privacy: 'private' })];
    expect(await syncNow()).toMatchObject({ uploaded: 0, stopped: null });
    expect(await countOlder()).toBe(1);
    await answerOlder(true);
    expect(await syncNow()).toMatchObject({ uploaded: 1 });
    expect([!!post(a.id), !!post(c.id)]).toEqual([true, false]);
  });

  it('forgets only the copies of a deleted account', async () => {
    const a = await add();
    await syncNow();
    server.account = 'ben';
    await syncNow();
    const bens = await add();
    await syncNow();
    await forgetUploads('ben');
    expect([await syncOf(bens.id, 'ben'), await syncOf(a.id)]).toEqual([undefined, 'synced']);
    server.account = 'cy';
    await syncNow();
    expect([await countOlder(), server.posts.size]).toEqual([2, 2]);
  });
});

describe('hiding less than before', () => {
  it('changes nothing that is already online until the person says yes', async () => {
    const old = await add();
    await syncNow();
    const before = post(old.id)!;
    expect(nearest(old.id)).toBeGreaterThan(90);
    await saveSettings({ trimM: 0 });
    expect(await syncNow()).toMatchObject({ uploaded: 0 });
    // Not even when it goes up again for another reason.
    await updateActivity(old.id, { title: 'New title' });
    expect(await syncNow()).toMatchObject({ uploaded: 1 });
    expect(post(old.id)).toEqual({ ...before, title: 'New title' });
    // New activities follow the setting.
    const fresh = await add();
    await syncNow();
    expect(nearest(fresh.id)).toBeLessThan(2);
    expect(post(fresh.id)!.distanceM).toBe(3600);

    expect(await countStricter(0)).toBe(1);
    await showMore(0);
    await syncNow();
    expect(nearest(old.id)).toBeLessThan(2);
    expect(await countStricter(0)).toBe(0);
  });

  it('does the same for a private place that was deleted', async () => {
    const [passes, elsewhere] = [await add(), await add({}, steady(1200, 3, { fromM: 50_000 }))];
    await addZone({ name: 'Work', ...at(1800), radiusM: 400 });
    await syncNow();
    expect(nearest(passes.id, at(1800))).toBeGreaterThan(290);
    await deleteZone((await listZones())[0]!.id);
    expect(await syncNow()).toMatchObject({ uploaded: 0 });
    // Only the activity that came near it counts.
    expect(await countStricter(200)).toBe(1);
    await updateActivity(passes.id, { title: 'Again' });
    await updateActivity(elsewhere.id, { title: 'Again' });
    await syncNow();
    expect(nearest(passes.id, at(1800))).toBeGreaterThan(290);
    await showMore(200);
    await syncNow();
    expect(nearest(passes.id, at(1800))).toBeLessThan(2);
    expect(nearest(passes.id)).toBeGreaterThan(90);
  });

  it('goes back up by itself when more is hidden again', async () => {
    const a = await add();
    await syncNow();
    await saveSettings({ trimM: 800 });
    expect(await syncNow()).toMatchObject({ uploaded: 1 });
    expect(nearest(a.id)).toBeGreaterThan(690);
    await saveSettings({ trimM: 400 });
    expect(await syncNow()).toMatchObject({ uploaded: 0 });
    expect(await countStricter(400)).toBe(1);
    expect(await countStricter(800)).toBe(0);
  });
});

describe('one circle for one place', () => {
  const spots = () => rows<{ lat: number; lon: number; centre_lat: number; centre_lon: number }>('SELECT * FROM hidden_spot');

  it('keeps its middle for every start, for a private place, and when the size changes', async () => {
    const random = rng(4);
    const go = (o: number) => steady(900, 3).map((p) => ({ ...p, ...at(((p.lat - 51.5) * 111_195) + o, (random() - 0.5) * 12) }));
    for (let i = 0; i < 10; i++) await add({}, go(random() * 20 - 10));
    await syncNow();
    const first = await spots();
    // One for the start and one for the end.
    expect(first).toHaveLength(2);
    await saveSettings({ trimM: 400 });
    await addZone({ name: 'Home', ...at(8, -6), radiusM: 800 });
    for (let i = 0; i < 10; i++) await add({}, go(random() * 20 - 10));
    await syncNow();
    expect(await spots()).toEqual(first);
    // The edge moved out around the same middle.
    const start = first.map((s) => ({ lat: s.centre_lat, lon: s.centre_lon })).sort((a, b) => a.lat - b.lat)[0]!;
    for (const s of server.posts.values()) expect(Math.min(...(s as Share).pieces.flatMap(decodePolyline).map((p) => distance(p, start)))).toBeGreaterThan(798);
  });

  it('keeps a start that joined a spot far from its middle well inside the circle', async () => {
    // An earlier start 90 m south of this one made the spot, with its middle 80 m further south.
    const [place, centre] = [at(-90), at(-170)];
    await rows('INSERT INTO hidden_spot (id, lat, lon, centre_lat, centre_lon) VALUES (?, ?, ?, ?, ?)', 'old', place.lat, place.lon, centre.lat, centre.lon);
    const a = await add();
    await syncNow();
    expect((await rows<{ id: string }>('SELECT id FROM hidden_spot')).map((s) => s.id)).toContain('old');
    // A 200 m circle would end 30 m north of the start. The next size up ends 230 m north.
    expect(nearest(a.id)).toBeGreaterThan(225);
  });

  it('is found again on a new phone from what is online', async () => {
    const old = at(50, -50);
    // Three runs from the old phone, in three directions, cut at 200 m around the old middle.
    server.lines = [[1, 0], [0, 1], [-0.7, -0.7]].map(([n, e]) => [encodePolyline([at(50 + 203 * n!, -50 + 203 * e!), at(50 + 900 * n!, -50 + 900 * e!)])]);
    openPhone();
    await syncNow();
    const a = await add();
    await syncNow();
    const [start] = (await spots()).sort((x, y) => x.lat - y.lat);
    expect(distance({ lat: start!.centre_lat, lon: start!.centre_lon }, old)).toBeLessThan(12);
    expect(nearest(a.id, old)).toBeGreaterThan(188);
    // Asked for once only.
    server.calls = 0;
    await syncNow();
    expect(server.calls).toBe(0);
  });
});

describe('a picture of an activity', () => {
  const nearestIn = (pieces: LatLon[][], to: LatLon = track[0]!) => Math.min(...pieces.map((p) => distanceToPath(to, p)));

  it('hides what a shared copy hides, and shows its numbers', async () => {
    const a = await add();
    await syncNow();
    const picture = (await pictureOf(a.id))!;
    const copy = post(a.id)!;
    const online = copy.pieces.map(decodePolyline);
    expect(picture.pieces).toHaveLength(online.length);
    // The same circles, give or take the rounding of the copy online.
    expect(nearestIn(picture.pieces)).toBeCloseTo(nearestIn(online), -1);
    expect(nearestIn(picture.pieces, track[track.length - 1])).toBeCloseTo(nearestIn(online, track[track.length - 1]), -1);
    expect(Math.round(picture.numbers.distanceM)).toBe(copy.distanceM);
    expect(Math.round(picture.numbers.movingS)).toBe(copy.movingS);
    expect(picture.numbers.distanceM).not.toBe(a.distanceM);
  });

  it('never shows more than a copy that is online, even when less is hidden now', async () => {
    const a = await add();
    await syncNow();
    const online = nearestIn(post(a.id)!.pieces.map(decodePolyline));
    await saveSettings({ trimM: 0 });
    expect(nearestIn((await pictureOf(a.id))!.pieces)).toBeCloseTo(online, -1);
  });

  it('hides the ends of an activity that was never shared', async () => {
    const a = await add({ privacy: 'private' });
    await syncNow();
    expect(post(a.id)).toBeUndefined();
    // A start is at least 100 m inside its circle, see ROOM_M.
    expect(nearestIn((await pictureOf(a.id))!.pieces)).toBeGreaterThan(99);
    expect(await pictureOf('gone')).toBeNull();
  });
});

describe('words that the server does not accept', () => {
  it('do not stop an activity from being hidden better, and are named on the phone', async () => {
    const a = await add({ title: 'Fine' });
    await syncNow();
    await updateActivity(a.id, { title: 'Rude', notes: 'Rude too', privacy: 'public' });
    server.onUpload = (s) => { if (/rude/i.test(JSON.stringify(s))) throw new BackendError('words'); };
    expect(await syncNow()).toMatchObject({ uploaded: 1, failed: 0 });
    expect(post(a.id)).toMatchObject({ title: 'Run', notes: '', audience: 'public' });
    expect(await listRefused()).toEqual([{ id: a.id, title: 'Rude' }]);
    expect((await getActivity(a.id))!.title).toBe('Rude');
    await updateActivity(a.id, { title: 'Fine again', notes: '' });
    await syncNow();
    expect(post(a.id)!.title).toBe('Fine again');
    expect(await listRefused()).toEqual([]);
  });
});
