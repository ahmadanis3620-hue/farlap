/**
 * Backing up everything and restoring it, with a real SQLite database: onto an
 * empty phone, onto a phone in use, twice, across phones and the browser, and
 * from files that are old, newer, incomplete or not backups at all.
 */
import { zipSync, strToU8 } from 'fflate';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BACKUP_PROBLEM, MANIFEST } from '../../core/backup';
import { steady, T0 } from '../../core/__tests__/helpers';
import { deriveActivity } from '../../core/activity';
import { packTrack, unpackTrack } from '../../core/trackcodec';
import type { Plan } from '../../core/plans';
import { insertActivity, updateActivity } from '../../db/activities';
import { addPhoto, addStretch, addZone, saveGear, saveGoal, saveRoute, setStretchEfforts } from '../../db/library';
import { MIGRATIONS } from '../../db/schema';
import { DEFAULT_SETTINGS, loadSettings, saveSettings, useSettings } from '../../db/settings';
import { backUpEverything, readSettings, restoreBackup, restoreSummary, writeBackup } from '../backup';

const world = vi.hoisted(() => ({
  db: null as unknown, os: 'ios',
  /** The phone's files, by path. */
  files: new Map<string, Uint8Array>(),
  downloads: [] as { name: string; parts: readonly (string | Uint8Array)[] }[],
  shared: [] as string[],
}));
vi.mock('react-native', () => ({ Platform: { get OS() { return world.os; } } }));
vi.mock('expo-sharing', () => ({ isAvailableAsync: async () => true, shareAsync: async (uri: string) => { world.shared.push(uri); } }));
vi.mock('../download', () => ({ downloadFile: (name: string, parts: readonly (string | Uint8Array)[]) => { world.downloads.push({ name, parts }); } }));
vi.mock('expo-file-system', () => {
  type Part = string | { uri: string };
  const join = (...parts: Part[]) => parts.map((p) => (typeof p === 'string' ? p : p.uri)).join('/');
  class File {
    uri: string;
    constructor(...parts: Part[]) { this.uri = join(...parts); }
    get exists() { return world.files.has(this.uri); }
    async bytes() { return world.files.get(this.uri)!; }
    async write(b: Uint8Array | string) { world.files.set(this.uri, typeof b === 'string' ? new TextEncoder().encode(b) : b); }
    create() { world.files.set(this.uri, new Uint8Array()); }
    delete() { world.files.delete(this.uri); }
    open() {
      const uri = this.uri;
      return {
        writeBytesSync: (c: Uint8Array) => {
          const old = world.files.get(uri)!;
          const all = new Uint8Array(old.length + c.length);
          all.set(old);
          all.set(c, old.length);
          world.files.set(uri, all);
        },
        close: () => undefined,
      };
    }
  }
  class Directory {
    uri: string;
    constructor(...parts: Part[]) { this.uri = join(...parts); }
    get exists() { return true; }
    create() { /* Folders are implied by the paths. */ }
    delete() { for (const k of [...world.files.keys()]) if (k.startsWith(`${this.uri}/`)) world.files.delete(k); }
  }
  return { File, Directory, Paths: { document: { uri: 'doc' }, cache: { uri: 'cache' } }, FileMode: { ReadOnly: 0, WriteOnly: 1 } };
});
vi.mock('../../db/database', () => {
  const getDb = async () => world.db;
  return { getDb, inTransaction: async (work: (db: unknown) => Promise<unknown>) => work(world.db) };
});

let db: DatabaseSync;
const NOW = T0 + 30 * 86_400_000;
const PLAN: Plan = { kind: 'start', startedAt: T0, days: [1, 3, 6], done: ['start-1-1', 'start-1-2'] };
const PHOTO = Uint8Array.from([0xff, 0xd8, 0xff, 1, 2, 3, 4, 0xff, 0xd9]);

/** A new, empty phone. */
async function newPhone(os = 'ios'): Promise<DatabaseSync> {
  world.os = os;
  db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  for (const m of MIGRATIONS) db.exec(m);
  const d = db;
  world.db = {
    getAllAsync: async (sql: string, a: SQLInputValue[] = []) => d.prepare(sql).all(...a),
    getFirstAsync: async (sql: string, a: SQLInputValue[] = []) => d.prepare(sql).get(...a) ?? null,
    runAsync: async (sql: string, a: SQLInputValue[] = []) => d.prepare(sql).run(...a),
    execAsync: async (sql: string) => d.exec(sql),
  };
  useSettings.setState({ ...DEFAULT_SETTINGS });
  await loadSettings();
  return d;
}

/** A phone after a few weeks of use: every kind of thing a backup has to carry. */
async function usedPhone(): Promise<{ run: string; walk: string; ride: string }> {
  const points = steady(600, 3, { hr: 150, ele: (i) => 20 + (i % 50) });
  const run = deriveActivity(points, { sport: 'run', source: 'recorded', now: T0, title: 'Morning run', notes: 'Felt good' });
  run.activity.rpe = 6;
  run.activity.load = 55;
  await insertActivity(run.activity, points, run.efforts, [T0 + 300_000]);

  const walk = deriveActivity([], { sport: 'walk', source: 'manual', now: T0, startedAt: T0 + 86_400_000, title: 'Walk by hand', elapsedS: 2700 });
  Object.assign(walk.activity, { movingS: 2700, distanceM: 4200, climbM: 30 });
  await insertActivity(walk.activity, [], []);

  const ridePoints = steady(900, 8, { fromS: 2 * 86_400 });
  const ride = deriveActivity(ridePoints, { sport: 'ride', source: 'imported', now: T0, importKey: 'file-abc', privacy: 'followers' });
  await insertActivity(ride.activity, ridePoints, ride.efforts);

  const shoes = await saveGear({ name: 'Blue shoes', kind: 'shoes', startM: 100_000, retireAtM: 600_000, retired: false });
  await updateActivity(run.activity.id, { gearId: shoes });
  await saveGoal({ sport: null, metric: 'distance', period: 'week', target: 20_000 });
  await saveRoute({ name: 'River loop', line: '_p~iF~ps|U_ulLnnqC', distanceM: 5000, climbM: 12 });
  const stretch = await addStretch({ name: 'Hill', sport: 'run', line: '_p~iF~ps|U_ulL', distanceM: 400 });
  await setStretchEfforts(stretch, run.activity.id, [{ startT: T0 + 60_000, seconds: 130 }]);
  await addZone({ name: 'Home', lat: 51.5, lon: -0.12, radiusM: 400 });
  db.exec("INSERT INTO hidden_spot VALUES ('spot1', 51.5, -0.12, 51.501, -0.121); UPDATE zone SET spot_id = 'spot1'");
  world.files.set('doc/photos/p1.jpg', PHOTO);
  await addPhoto(run.activity.id, 'photos/p1.jpg');
  await saveSettings({ units: 'imperial', trimM: 400, plan: PLAN, maxHr: 190, welcomed: true, locationExplained: true, backupLaterCount: 5 });
  return { run: run.activity.id, walk: walk.activity.id, ride: ride.activity.id };
}

const rows = (sql: string) => db.prepare(sql).all().map((r) => ({ ...r }));
/** Everything a person would notice, in a form that can be compared between phones. */
function contents() {
  return {
    activities: rows('SELECT * FROM activity ORDER BY id'),
    tracks: rows('SELECT activity_id, data, laps FROM track ORDER BY activity_id')
      .map((t) => ({ id: t.activity_id, laps: t.laps, points: unpackTrack(t.data as Uint8Array) })),
    efforts: rows('SELECT * FROM effort ORDER BY activity_id, key'),
    gear: rows('SELECT * FROM gear'), goals: rows('SELECT * FROM goal'), routes: rows('SELECT * FROM route'),
    stretches: rows('SELECT * FROM stretch'), stretchEfforts: rows('SELECT * FROM stretch_effort'),
    zones: rows('SELECT * FROM zone'), spots: rows('SELECT * FROM hidden_spot'),
    photos: rows('SELECT activity_id, uri FROM photo').map((p) => ({ activity: p.activity_id, bytes: world.files.get(`doc/${p.uri as string}`) })),
  };
}

async function backupBytes(): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  await writeBackup((c) => chunks.push(c), NOW, { app: '1.0.0' });
  return join(chunks);
}
const join = (chunks: readonly Uint8Array[]): Uint8Array => {
  const all = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.length; }
  return all;
};
const source = (bytes: Uint8Array) => ({ size: bytes.length, read: async (at: number, n: number) => bytes.slice(at, at + n) });

beforeEach(() => {
  world.files.clear();
  world.downloads = [];
  world.shared = [];
});

describe('backing up and restoring', () => {
  it('brings everything back on a new phone', async () => {
    await newPhone();
    await usedPhone();
    const before = contents();
    const bytes = await backupBytes();

    await newPhone('android');
    world.files.clear();
    const result = await restoreBackup(source(bytes));
    expect(result).toMatchObject({
      activities: 3, duplicates: 0, failed: 0, withoutRoute: 0, photos: 1, photosLeftOut: 0,
      gear: 1, goals: 1, routes: 1, stretches: 1, places: 1, settings: 'all', skipped: 0,
    });
    expect(contents()).toEqual(before);
    // The person's settings and plan come back. What belongs to the old phone does not.
    expect(useSettings.getState()).toMatchObject({ units: 'imperial', trimM: 400, plan: PLAN, maxHr: 190, welcomed: false, locationExplained: false, backupLaterCount: 0 });
    expect(useSettings.getState()).toMatchObject({ backupAt: NOW, backupCount: 3 });
    expect(restoreSummary(result)).toBe('Brought back 3 activities, 1 photo, 1 route, 1 piece of gear, 1 goal, 1 stretch and 1 private place. Your settings and training plan came back too.');
  });

  it('changes nothing when the same backup is restored again', async () => {
    await newPhone();
    await usedPhone();
    const bytes = await backupBytes();
    const before = contents();
    const again = await restoreBackup(source(bytes));
    expect(again).toMatchObject({ activities: 0, duplicates: 3, photos: 0, gear: 0, goals: 0, routes: 0, stretches: 0, places: 0, settings: 'kept' });
    expect(contents()).toEqual(before);
    expect(restoreSummary(again)).toBe('Nothing new to bring back. 3 activities were here already.');
  });

  it('adds to a phone that is in use, without deleting anything or changing its settings', async () => {
    await newPhone();
    const ids = await usedPhone();
    const bytes = await backupBytes();

    await newPhone();
    const own = steady(300, 3, { fromS: 10 * 86_400 });
    const mine = deriveActivity(own, { sport: 'run', source: 'recorded', now: NOW });
    await insertActivity(mine.activity, own, mine.efforts);
    // The same imported file, brought in on this phone too, has another id.
    const same = deriveActivity(steady(900, 8, { fromS: 2 * 86_400 }), { sport: 'ride', source: 'imported', now: NOW, importKey: 'file-abc' });
    await insertActivity(same.activity, [], []);
    await saveSettings({ units: 'metric', trimM: 800 });

    const result = await restoreBackup(source(bytes));
    expect(result).toMatchObject({ activities: 2, duplicates: 1, settings: 'plan' });
    const all = rows('SELECT id FROM activity').map((r) => r.id);
    expect(all.sort()).toEqual([mine.activity.id, same.activity.id, ids.run, ids.walk].sort());
    expect(useSettings.getState()).toMatchObject({ units: 'metric', trimM: 800, plan: PLAN });
  });

  it('finds the same activity recorded on two phones, even with another id', async () => {
    await newPhone();
    await usedPhone();
    const bytes = await backupBytes();
    await newPhone();
    const points = steady(600, 3, { hr: 150, ele: (i) => 20 + (i % 50) });
    const copy = deriveActivity(points, { sport: 'run', source: 'recorded', now: T0 });
    await insertActivity(copy.activity, points, copy.efforts);
    expect((await restoreBackup(source(bytes))).duplicates).toBe(1);
  });

  it('shares the file on a phone, saves it as a download in the browser, and remembers when', async () => {
    await newPhone('ios');
    await usedPhone();
    expect(await backUpEverything({ app: '1.0.0' })).toEqual({ activities: 3, photos: 1 });
    expect(world.shared).toEqual([expect.stringMatching(/^cache\/export\/\d{4}-\d\d-\d\d Farlap backup\.zip$/)]);
    const shared = world.files.get(world.shared[0]!)!;
    expect(useSettings.getState().backupCount).toBe(3);
    expect(useSettings.getState().backupAt).toBeGreaterThan(0);

    // A backup made in the browser has no photos, because the browser version keeps none.
    world.os = 'web';
    expect(await backUpEverything()).toEqual({ activities: 3, photos: 0 });
    expect(world.downloads).toHaveLength(1);
    const downloaded = join(world.downloads[0]!.parts as Uint8Array[]);

    // The phone's file restores in the browser, without the photo; the browser's restores on a phone.
    await newPhone('web');
    const inBrowser = await restoreBackup(source(shared));
    expect(inBrowser).toMatchObject({ activities: 3, photos: 0, photosLeftOut: 1 });
    expect(restoreSummary(inBrowser)).toContain('The browser version cannot keep photos, so 1 stayed in the file.');
    await newPhone('android');
    expect(await restoreBackup(source(downloaded))).toMatchObject({ activities: 3, photos: 0, photosLeftOut: 0, settings: 'all' });
  });
});

describe('backup files of every kind', () => {
  const zipOf = (manifest: unknown, more: Record<string, Uint8Array> = {}) =>
    zipSync({ [MANIFEST]: strToU8(typeof manifest === 'string' ? manifest : JSON.stringify(manifest)), ...more });

  it('restores the smallest file an early version could write, and one with a route missing', async () => {
    await newPhone();
    const points = steady(120, 3);
    const file = zipOf({
      format: 'farlap-backup', version: 1,
      activities: [
        { id: 'only', sport: 'walk', startedAt: T0, distanceM: 360, movingS: 120, track: 'tracks/1.gz' },
        { id: 'lost', sport: 'run', startedAt: T0 + 86_400_000, distanceM: 1000, movingS: 300, track: 'tracks/2.gz' },
      ],
    }, { 'tracks/1.gz': packTrack(points) });
    const result = await restoreBackup(source(file));
    expect(result).toMatchObject({ activities: 2, withoutRoute: 1, failed: 0, settings: 'all' });
    expect(rows('SELECT activity_id FROM track').map((r) => r.activity_id)).toEqual(['only']);
    expect(rows("SELECT distance_m FROM activity WHERE id = 'lost'")).toEqual([{ distance_m: 1000 }]);
    // Nothing about settings was in the file, so they stay as they are.
    expect(useSettings.getState().units).toBe('metric');
    expect(restoreSummary(result)).toContain('1 came back without a route');
  });

  it('refuses a newer backup, a damaged one, and files that are not backups', async () => {
    await newPhone();
    await expect(restoreBackup(source(zipOf({ format: 'farlap-backup', version: 2, activities: [] })))).rejects.toThrow(BACKUP_PROBLEM.newer);
    await expect(restoreBackup(source(zipOf('{"format":"farlap-backup","vers')))).rejects.toThrow(BACKUP_PROBLEM.damaged);
    await expect(restoreBackup(source(zipSync({ 'activities/run.gpx': strToU8('<gpx/>'), 'activities.csv': strToU8('a,b') })))).rejects.toThrow(BACKUP_PROBLEM.notBackup);
    await expect(restoreBackup(source(strToU8('<gpx></gpx>')))).rejects.toThrow(BACKUP_PROBLEM.notBackup);
    expect(rows('SELECT id FROM activity')).toEqual([]);
  });

  it('uses only settings it understands', () => {
    expect(readSettings({
      units: 'furlongs', appearance: 'dark', maxHr: 'high', restHr: 52, trimM: 400, voice: 'yes', countdown: true,
      welcomed: true, secret: 's3', plan: { kind: 'marathon', startedAt: 1, days: [], done: [] }, newThing: 1,
    })).toEqual({ appearance: 'dark', restHr: 52, trimM: 400, countdown: true, secret: 's3' });
    expect(readSettings({ plan: PLAN, maxHr: null })).toEqual({ plan: PLAN, maxHr: null });
  });
});
