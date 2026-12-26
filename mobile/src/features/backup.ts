/**
 * Backing up everything to one file, and bringing it back. See core/backup.ts for
 * what is in the file. Restoring adds to what is on the phone and never deletes:
 * things that are here already are skipped, so restoring twice changes nothing.
 */
import { Directory, File, FileMode, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { strFromU8, strToU8, Zip, ZipPassThrough } from 'fflate';
import { Platform } from 'react-native';
import { BRAND } from '../config/brand';
import {
  BACKUP_FORMAT, BACKUP_PROBLEM, BACKUP_VERSION, BackupError, MANIFEST, readBackup,
  type BackupActivity, type BackupFile, type BackupGear, type BackupPlace, type BackupSpot, type BackupStretch,
} from '../core/backup';
import { ImportError, listZip, readZipEntry, type ByteSource, type ZipEntry } from '../core/import';
import { newId } from '../core/id';
import { PLAN_INFO } from '../core/plans';
import { unpackTrack } from '../core/trackcodec';
import { SPORTS, type Activity, type TrackPoint } from '../core/types';
import { insertActivity, listActivities } from '../db/activities';
import { bump, type Topic } from '../db/changes';
import { getDb, inTransaction } from '../db/database';
import { listGoals, listRoutes } from '../db/library';
import { DEFAULT_SETTINGS, saveSettings, useSettings, type Settings } from '../db/settings';
import { downloadFile } from './download';
import { fileTitle, freshFile, ZipText } from './exporting';
import { openSource, type PickedFile } from './importing';
import { breathe } from './stretches';

const web = () => Platform.OS === 'web';

/** Settings that belong to this phone, not to the person, so they are never copied to another phone. */
const PHONE_ONLY: readonly (keyof Settings)[] = [
  'welcomed', 'locationExplained', 'healthSave', 'healthReadAt', 'reviewAsked', 'backupAt', 'backupCount', 'backupLaterCount',
];
const PHOTO_FOLDER = 'photos';
/** A backup holds a route and maybe photos for each activity, so it can have far more files than an import. */
const MOST_FILES = 200_000;
/** Each route and photo is read on its own, so this limit is per file, not for the whole backup. */
const MOST_BYTES = 200 * 1024 * 1024;
const TOPICS: readonly Topic[] = ['activity', 'gear', 'route', 'stretch', 'goal', 'zone', 'photo'];

type Row = Record<string, string | number | null>;

// ---------------------------------------------------------------- Backing up

export interface BackupProgress { done: number; total: number }

/**
 * Makes the backup file and hands it to the share sheet, where the person picks
 * where to keep it: Files, iCloud Drive, Google Drive, an email to themselves.
 * The browser version saves it as a download. Returns what went into it.
 */
export async function backUpEverything(
  o: { app?: string | null; onProgress?: (p: BackupProgress) => void } = {},
): Promise<{ activities: number; photos: number }> {
  const now = Date.now();
  const name = `${fileTitle({ startedAt: now, title: `${BRAND.name} backup` })}.zip`;
  let made = { activities: 0, photos: 0 };
  if (web()) {
    const chunks: Uint8Array[] = [];
    made = await writeBackup((c) => chunks.push(c), now, o);
    downloadFile(name, chunks, 'application/zip');
  } else {
    const file = await freshFile(name);
    file.create();
    const out = file.open(FileMode.WriteOnly);
    try {
      made = await writeBackup((c) => out.writeBytesSync(c), now, o);
    } finally {
      out.close();
    }
    await Sharing.shareAsync(file.uri, { mimeType: 'application/zip', UTI: 'public.zip-archive', dialogTitle: 'Save your backup' });
  }
  await saveSettings({ backupAt: now, backupCount: made.activities });
  return made;
}

/** Writes the whole backup zip, handing each finished piece to `write`. Exported for tests. */
export async function writeBackup(
  write: (chunk: Uint8Array) => void, now: number, o: { app?: string | null; onProgress?: (p: BackupProgress) => void } = {},
): Promise<{ activities: number; photos: number }> {
  let problem: Error | null = null;
  const zip = new Zip((err, chunk) => {
    if (err) problem = err;
    else write(chunk);
  });
  const check = () => { if (problem) throw problem; };
  /** Routes and photos are compressed already, so they are stored as they are. */
  const store = (path: string, bytes: Uint8Array) => {
    const entry = new ZipPassThrough(path);
    zip.add(entry);
    entry.push(bytes, true);
    check();
  };

  const db = await getDb();
  const list = await listActivities();
  const activities: BackupActivity[] = [];
  let photos = 0;
  for (const [i, a] of list.entries()) {
    o.onProgress?.({ done: i, total: list.length });
    if (i % 20 === 0) await breathe();
    const track = await db.getFirstAsync<{ data: Uint8Array; laps: string }>('SELECT data, laps FROM track WHERE activity_id = ?', [a.id]);
    let path: string | null = null;
    if (track) {
      path = `tracks/${i + 1}.gz`;
      store(path, track.data);
    }
    const efforts = await db.getAllAsync<Row>('SELECT key, seconds, start_t FROM effort WHERE activity_id = ?', [a.id]);
    const saved: string[] = [];
    if (!web()) {
      const rows = await db.getAllAsync<{ uri: string }>('SELECT uri FROM photo WHERE activity_id = ? ORDER BY created_at', [a.id]);
      for (const p of rows) {
        const bytes = await readPhoto(p.uri);
        if (!bytes) continue;
        const inZip = `photos/${++photos}${extensionOf(p.uri)}`;
        store(inZip, bytes);
        saved.push(inZip);
      }
    }
    activities.push({
      ...a, laps: track ? (JSON.parse(track.laps) as number[]) : [], track: path, photos: saved,
      efforts: efforts.map((e) => ({ key: e.key as string, seconds: e.seconds as number, startT: e.start_t as number })),
    });
  }

  const gear = (await db.getAllAsync<Row>('SELECT * FROM gear ORDER BY created_at')).map((r) => ({
    id: r.id as string, name: r.name as string, kind: r.kind as BackupGear['kind'], startM: r.start_m as number,
    retireAtM: r.retire_at_m as number | null, retired: r.retired === 1, createdAt: r.created_at as number,
  }));
  const stretchEfforts = await db.getAllAsync<Row>('SELECT * FROM stretch_effort');
  const stretches: BackupStretch[] = (await db.getAllAsync<Row>('SELECT * FROM stretch ORDER BY created_at')).map((r) => ({
    id: r.id as string, name: r.name as string, sport: r.sport as BackupStretch['sport'], line: r.line as string,
    distanceM: r.distance_m as number, createdAt: r.created_at as number,
    efforts: stretchEfforts.filter((e) => e.stretch_id === r.id)
      .map((e) => ({ activityId: e.activity_id as string, startT: e.start_t as number, seconds: e.seconds as number })),
  }));
  const places: BackupPlace[] = (await db.getAllAsync<Row>('SELECT * FROM zone ORDER BY name')).map((r) => ({
    id: r.id as string, name: r.name as string, lat: r.lat as number, lon: r.lon as number, radiusM: r.radius_m as number, spotId: r.spot_id as string | null,
  }));
  const spots: BackupSpot[] = (await db.getAllAsync<Row>('SELECT * FROM hidden_spot')).map((r) => ({
    id: r.id as string, lat: r.lat as number, lon: r.lon as number, centreLat: r.centre_lat as number, centreLon: r.centre_lon as number,
  }));
  const settings: Record<string, unknown> = { ...useSettings.getState() };
  delete settings.ready;
  for (const k of PHONE_ONLY) delete settings[k];

  const manifest: BackupFile = {
    format: BACKUP_FORMAT, version: BACKUP_VERSION, createdAt: now, app: o.app ?? null,
    activities, gear, goals: await listGoals(), routes: await listRoutes(), stretches, places, spots, settings,
  };
  const entry = new ZipText(MANIFEST);
  zip.add(entry);
  entry.push(strToU8(JSON.stringify(manifest)), true);
  zip.end();
  check();
  o.onProgress?.({ done: list.length, total: list.length });
  return { activities: list.length, photos };
}

const extensionOf = (path: string): string => /\.(jpe?g|png|heic|webp)$/i.exec(path)?.[0].toLowerCase() ?? '.jpg';

async function readPhoto(uri: string): Promise<Uint8Array | null> {
  try {
    const file = new File(Paths.document, uri);
    return file.exists ? await file.bytes() : null;
  } catch {
    // A photo that cannot be read must not stop the backup of everything else.
    return null;
  }
}

// ---------------------------------------------------------------- Restoring

export interface RestoreResult {
  activities: number;
  /** Activities that were here already. */
  duplicates: number;
  /** Activities that could not be added. */
  failed: number;
  /** Activities brought back without their route, because the route was missing or damaged in the file. */
  withoutRoute: number;
  photos: number;
  /** Photos that the browser version cannot keep. */
  photosLeftOut: number;
  gear: number; goals: number; routes: number; stretches: number; places: number;
  /** 'all': settings came back, because the phone was empty. 'plan': only the training plan. 'kept': the phone's own stayed. */
  settings: 'all' | 'plan' | 'kept';
  /** Rows in the file that could not be read. */
  skipped: number;
}

/** Restores the backup in a picked file. */
export async function restoreFromFile(file: PickedFile, onProgress?: (p: BackupProgress) => void): Promise<RestoreResult> {
  let src: Awaited<ReturnType<typeof openSource>>;
  try {
    src = await openSource(file.uri);
  } catch {
    throw new BackupError('The file could not be opened. Save it to this phone first, then pick it again.');
  }
  try {
    return await restoreBackup(src, onProgress);
  } finally {
    src.close();
  }
}

/** Reads one file in the zip, with errors that make sense for a backup. */
async function readEntry(src: ByteSource, e: ZipEntry): Promise<Uint8Array> {
  try {
    return await readZipEntry(src, e, MOST_BYTES);
  } catch (err) {
    throw err instanceof ImportError ? new BackupError(BACKUP_PROBLEM.damaged) : err;
  }
}

export async function restoreBackup(src: ByteSource, onProgress?: (p: BackupProgress) => void): Promise<RestoreResult> {
  let entries: ZipEntry[];
  try {
    entries = await listZip(src, () => true, MOST_FILES);
  } catch {
    throw new BackupError(BACKUP_PROBLEM.notBackup);
  }
  const files = new Map(entries.map((e) => [e.name, e]));
  const head = files.get(MANIFEST);
  if (!head) throw new BackupError(BACKUP_PROBLEM.notBackup);
  const { backup, skipped } = readBackup(strFromU8(await readEntry(src, head)));

  const result: RestoreResult = {
    activities: 0, duplicates: 0, failed: 0, withoutRoute: 0, photos: 0, photosLeftOut: 0,
    gear: 0, goals: 0, routes: 0, stretches: 0, places: 0, settings: 'kept', skipped,
  };
  const db = await getDb();
  const before = (await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM activity'))?.n ?? 0;

  // The small things first, so activities find their gear.
  await inTransaction(async (tx) => {
    const add = async (sql: string, args: (string | number | null)[]) => ((await tx.runAsync(sql, args)).changes > 0 ? 1 : 0);
    for (const g of backup.gear) {
      result.gear += await add('INSERT OR IGNORE INTO gear (id, name, kind, start_m, retire_at_m, retired, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [g.id, g.name, g.kind, g.startM, g.retireAtM, g.retired ? 1 : 0, g.createdAt]);
    }
    for (const g of backup.goals) {
      result.goals += await add('INSERT OR IGNORE INTO goal (id, sport, metric, period, target, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        [g.id, g.sport, g.metric, g.period, g.target, g.createdAt]);
    }
    for (const r of backup.routes) {
      result.routes += await add('INSERT OR IGNORE INTO route (id, name, line, distance_m, climb_m, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        [r.id, r.name, r.line, r.distanceM, r.climbM, r.createdAt]);
    }
    for (const s of backup.stretches) {
      result.stretches += await add('INSERT OR IGNORE INTO stretch (id, name, sport, line, distance_m, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        [s.id, s.name, s.sport, s.line, s.distanceM, s.createdAt]);
    }
    // The hidden circle of a place stays where it was, so activities shared before and after look the same.
    for (const s of backup.spots) {
      await tx.runAsync('INSERT OR IGNORE INTO hidden_spot (id, lat, lon, centre_lat, centre_lon) VALUES (?, ?, ?, ?, ?)', [s.id, s.lat, s.lon, s.centreLat, s.centreLon]);
    }
    for (const p of backup.places) {
      const spot = p.spotId && backup.spots.some((s) => s.id === p.spotId) ? p.spotId : null;
      result.places += await add('INSERT OR IGNORE INTO zone (id, name, lat, lon, radius_m, spot_id) VALUES (?, ?, ?, ?, ?, ?)',
        [p.id, p.name, p.lat, p.lon, p.radiusM, spot]);
    }
  });

  for (const [i, a] of backup.activities.entries()) {
    onProgress?.({ done: i, total: backup.activities.length });
    if (i % 20 === 0) await breathe();
    try {
      if (await isHere(a)) { result.duplicates++; continue; }
      let points: TrackPoint[] = [];
      if (a.track) {
        const entry = files.get(a.track);
        try {
          if (!entry) throw new Error('missing');
          points = unpackTrack(await readEntry(src, entry));
        } catch {
          result.withoutRoute++;
        }
      }
      const photos = await keepPhotos(src, files, a.photos, result);
      const activity: Activity = { ...a };
      for (const k of ['laps', 'track', 'efforts', 'photos'] as const) delete (activity as Partial<BackupActivity>)[k];
      try {
        await insertActivity(activity, points, a.efforts, points.length ? a.laps : [], async (tx) => {
          for (const uri of photos) {
            await tx.runAsync('INSERT INTO photo (id, activity_id, uri, created_at) VALUES (?, ?, ?, ?)', [newId(), a.id, uri, Date.now()]);
          }
        });
      } catch (e) {
        for (const uri of photos) removePhoto(uri);
        throw e;
      }
      result.activities++;
      result.photos += photos.length;
    } catch {
      result.failed++;
    }
  }

  // Stretch times, now that their activities are here.
  await inTransaction(async (tx) => {
    for (const s of backup.stretches) {
      for (const e of s.efforts) {
        await tx.runAsync(`INSERT OR IGNORE INTO stretch_effort (stretch_id, activity_id, start_t, seconds)
          SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM stretch WHERE id = ?) AND EXISTS (SELECT 1 FROM activity WHERE id = ?)`,
        [s.id, e.activityId, Math.round(e.startT), e.seconds, s.id, e.activityId]);
      }
    }
  });

  result.settings = await restoreSettings(backup, before === 0, result.activities);
  onProgress?.({ done: backup.activities.length, total: backup.activities.length });
  for (const t of TOPICS) bump(t);
  return result;
}

/**
 * True when this activity is on the phone already: the same one, the same imported
 * file, or one that began at almost the same moment with almost the same distance,
 * like the same run imported on two phones.
 */
async function isHere(a: BackupActivity): Promise<boolean> {
  const db = await getDb();
  if (await db.getFirstAsync('SELECT 1 FROM activity WHERE id = ?', [a.id])) return true;
  if (a.importKey && await db.getFirstAsync('SELECT 1 FROM activity WHERE import_key = ?', [a.importKey])) return true;
  if (a.source === 'manual') return false;
  const close = await listActivities({ from: a.startedAt - 90_000, to: a.startedAt + 90_000 });
  return close.some((b) => b.source !== 'manual' && Math.abs(b.distanceM - a.distanceM) <= Math.max(150, a.distanceM * 0.03));
}

/** Copies the photos of one activity out of the zip. Returns their paths in the document folder. */
async function keepPhotos(src: ByteSource, files: Map<string, ZipEntry>, paths: readonly string[], result: RestoreResult): Promise<string[]> {
  if (!paths.length) return [];
  if (web()) {
    result.photosLeftOut += paths.length;
    return [];
  }
  const kept: string[] = [];
  for (const p of paths) {
    const entry = files.get(p);
    if (!entry) continue;
    const uri = `${PHOTO_FOLDER}/${newId()}${extensionOf(p)}`;
    try {
      const folder = new Directory(Paths.document, PHOTO_FOLDER);
      if (!folder.exists) folder.create({ intermediates: true });
      await new File(Paths.document, uri).write(await readEntry(src, entry));
      kept.push(uri);
    } catch {
      removePhoto(uri);
    }
  }
  return kept;
}

function removePhoto(uri: string): void {
  try {
    const f = new File(Paths.document, uri);
    if (f.exists) f.delete();
  } catch {
    // A leftover file only wastes a little space.
  }
}

/** Settings that take one of a few words. Any other word would leave screens without a way to show it. */
const WORDS: Partial<Record<keyof Settings, readonly unknown[]>> = {
  units: ['metric', 'imperial'], lastSport: SPORTS, voiceEvery: ['split', 'half', 'min5', 'min10'],
  appearance: ['system', 'light', 'dark'], defaultPrivacy: ['private', 'followers', 'public'],
};

/** Only values that this version understands are used. Anything else keeps the phone's own value. Exported for tests. */
export function readSettings(saved: Record<string, unknown>): Partial<Settings> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(saved)) {
    if (!(k in DEFAULT_SETTINGS) || PHONE_ONLY.includes(k as keyof Settings)) continue;
    const key = k as keyof Settings;
    const usual = DEFAULT_SETTINGS[key];
    let fits: boolean;
    if (key === 'plan') fits = v === null || isPlan(v);
    else if (WORDS[key]) fits = WORDS[key].includes(v);
    else if (usual === null) fits = v === null || (typeof v === 'number' && Number.isFinite(v));
    else fits = typeof v === typeof usual && (typeof v !== 'number' || Number.isFinite(v));
    if (fits) out[k] = v;
  }
  return out as Partial<Settings>;
}

const isPlan = (v: unknown): v is NonNullable<Settings['plan']> => {
  const p = v as Settings['plan'];
  return !!p && typeof p === 'object' && p.kind in PLAN_INFO && typeof p.startedAt === 'number'
    && Array.isArray(p.days) && Array.isArray(p.done) && p.done.every((d) => typeof d === 'string');
};

/**
 * On an empty phone, the settings from the backup come back too. On a phone that
 * is in use, its own settings stay, and only a training plan is taken when this
 * phone has none.
 */
async function restoreSettings(backup: BackupFile, empty: boolean, restored: number): Promise<RestoreResult['settings']> {
  const saved = readSettings(backup.settings);
  if (empty) {
    await saveSettings({ ...saved, backupAt: backup.createdAt || null, backupCount: restored });
    return 'all';
  }
  if (saved.plan && !useSettings.getState().plan) {
    await saveSettings({ plan: saved.plan });
    return 'plan';
  }
  return 'kept';
}

/** One or two sentences about what a restore did, for the person to read. */
export function restoreSummary(r: RestoreResult): string {
  const some = (n: number, one: string, many: string) => (n ? [`${n.toLocaleString()} ${n === 1 ? one : many}`] : []);
  const added = [
    ...some(r.activities, 'activity', 'activities'), ...some(r.photos, 'photo', 'photos'), ...some(r.routes, 'route', 'routes'),
    ...some(r.gear, 'piece of gear', 'pieces of gear'), ...some(r.goals, 'goal', 'goals'), ...some(r.stretches, 'stretch', 'stretches'),
    ...some(r.places, 'private place', 'private places'),
  ];
  const parts = [added.length ? `Brought back ${joinWords(added)}.` : 'Nothing new to bring back.'];
  if (r.duplicates) parts.push(`${r.duplicates.toLocaleString()} ${r.duplicates === 1 ? 'activity was' : 'activities were'} here already.`);
  if (r.settings === 'all') parts.push('Your settings and training plan came back too.');
  if (r.settings === 'plan') parts.push('Your training plan came back. This phone kept its own settings.');
  if (r.withoutRoute) parts.push(`${r.withoutRoute.toLocaleString()} came back without a route, because it was damaged in the file.`);
  if (r.failed || r.skipped) parts.push(`${(r.failed + r.skipped).toLocaleString()} could not be read and ${r.failed + r.skipped === 1 ? 'was' : 'were'} left out.`);
  if (r.photosLeftOut) parts.push(`The browser version cannot keep photos, so ${r.photosLeftOut.toLocaleString()} stayed in the file. Restore it in the phone app to get them.`);
  return parts.join(' ');
}

const joinWords = (words: string[]): string => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);
