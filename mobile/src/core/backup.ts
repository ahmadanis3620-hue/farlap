/**
 * The backup file. There is no account, so this one file is how a new or reset
 * phone gets everything back: activities with their routes and photos, gear,
 * goals, routes, stretches, private places, the training plan and settings.
 *
 * It is a zip, so a person can open it on a computer too:
 *   farlap-backup.json   everything below, as described by BackupFile
 *   tracks/<n>.gz        each route, packed as trackcodec.ts does (with its own version inside)
 *   photos/<n>.jpg       the photos of activities
 *
 * Every later version of Farlap must read every earlier backup. So fields are only
 * ever added, and readers fill in what is missing. A change that an older reader
 * would misunderstand needs a new BACKUP_VERSION and a step in upgrade() that
 * turns the older shape into the new one. Older Farlaps refuse newer backups with
 * a clear message rather than guess.
 */
import { SPORTS, type Activity, type ActivitySource, type Privacy, type Sport } from './types';

export const BACKUP_FORMAT = 'farlap-backup';
export const BACKUP_VERSION = 1;
export const MANIFEST = 'farlap-backup.json';

export interface BackupEffort { key: string; seconds: number; startT: number }
export interface BackupActivity extends Activity {
  laps: number[];
  /** Path of the route inside the zip, or null when there is none, as in an activity added by hand. */
  track: string | null;
  efforts: BackupEffort[];
  /** Paths of photos inside the zip. */
  photos: string[];
}
export interface BackupGear { id: string; name: string; kind: 'shoes' | 'bike' | 'other'; startM: number; retireAtM: number | null; retired: boolean; createdAt: number }
export interface BackupGoal { id: string; sport: Sport | null; metric: 'distance' | 'time' | 'climb' | 'count'; period: 'week' | 'month' | 'year'; target: number; createdAt: number }
export interface BackupRoute { id: string; name: string; line: string; distanceM: number; climbM: number | null; createdAt: number }
export interface BackupStretchEffort { activityId: string; startT: number; seconds: number }
export interface BackupStretch { id: string; name: string; sport: Sport; line: string; distanceM: number; createdAt: number; efforts: BackupStretchEffort[] }
/** A private place. `spotId` points at the shifted middle of its hidden circle, kept so the circle stays where it was. */
export interface BackupPlace { id: string; name: string; lat: number; lon: number; radiusM: number; spotId: string | null }
export interface BackupSpot { id: string; lat: number; lon: number; centreLat: number; centreLon: number }

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  version: number;
  createdAt: number;
  /** The version of Farlap that made it, for help with problems. */
  app: string | null;
  activities: BackupActivity[];
  gear: BackupGear[];
  goals: BackupGoal[];
  routes: BackupRoute[];
  stretches: BackupStretch[];
  places: BackupPlace[];
  spots: BackupSpot[];
  /** Settings by name. The app checks each one before it uses it. */
  settings: Record<string, unknown>;
}

export class BackupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackupError';
  }
}

export const BACKUP_PROBLEM = {
  notBackup: 'This file is not a Farlap backup. To bring in GPX, TCX or FIT files from another app, use Import activities instead.',
  damaged: 'This backup is damaged and could not be read. If you saved it in more than one place, try another copy.',
  newer: 'This backup was made by a newer version of Farlap. Update Farlap, then try again.',
} as const;

// ---------------------------------------------------------------- Reading

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const num = (v: unknown, or: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : or);
const maybeNum = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const text = (v: unknown, or: string): string => (typeof v === 'string' ? v : or);
const maybeText = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const id = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 && v.length <= 200 ? v : null);
const oneOf = <T extends string>(v: unknown, options: readonly T[], or: T): T => (options.includes(v as T) ? (v as T) : or);
const sport = (v: unknown): Sport | null => (SPORTS.includes(v as Sport) ? (v as Sport) : null);

const SOURCES: readonly ActivitySource[] = ['recorded', 'imported', 'manual'];
const PRIVACY: readonly Privacy[] = ['private', 'followers', 'public'];

function readActivity(r: unknown): BackupActivity | null {
  if (!isObject(r)) return null;
  const key = id(r.id);
  const kind = sport(r.sport);
  const startedAt = maybeNum(r.startedAt);
  if (!key || !kind || startedAt == null) return null;
  const movingS = Math.max(0, num(r.movingS, 0));
  return {
    id: key, sport: kind, title: text(r.title, ''), notes: text(r.notes, ''), startedAt,
    elapsedS: Math.max(movingS, num(r.elapsedS, movingS)), movingS, distanceM: Math.max(0, num(r.distanceM, 0)),
    climbM: Math.max(0, num(r.climbM, 0)), avgHr: maybeNum(r.avgHr), maxHr: maybeNum(r.maxHr), maxSpeed: maybeNum(r.maxSpeed),
    rpe: maybeNum(r.rpe), load: maybeNum(r.load), gearId: maybeText(r.gearId), source: oneOf(r.source, SOURCES, 'imported'),
    privacy: oneOf(r.privacy, PRIVACY, 'private'), preview: maybeText(r.preview), importKey: maybeText(r.importKey),
    createdAt: num(r.createdAt, startedAt), updatedAt: num(r.updatedAt, num(r.createdAt, startedAt)),
    laps: list(r.laps).filter((t): t is number => typeof t === 'number' && Number.isFinite(t)),
    track: maybeText(r.track),
    efforts: list(r.efforts).flatMap((e) => (isObject(e) && typeof e.key === 'string' && maybeNum(e.seconds) != null && maybeNum(e.startT) != null
      ? [{ key: e.key, seconds: e.seconds as number, startT: e.startT as number }] : [])),
    photos: list(r.photos).filter((p): p is string => typeof p === 'string' && p.length > 0),
  };
}

function readGear(r: unknown): BackupGear | null {
  if (!isObject(r) || !id(r.id) || typeof r.name !== 'string') return null;
  return {
    id: r.id as string, name: r.name, kind: oneOf(r.kind, ['shoes', 'bike', 'other'] as const, 'other'),
    startM: Math.max(0, num(r.startM, 0)), retireAtM: maybeNum(r.retireAtM), retired: r.retired === true, createdAt: num(r.createdAt, 0),
  };
}

function readGoal(r: unknown): BackupGoal | null {
  if (!isObject(r) || !id(r.id)) return null;
  const metric = oneOf(r.metric, ['distance', 'time', 'climb', 'count'] as const, 'distance');
  const period = oneOf(r.period, ['week', 'month', 'year'] as const, 'week');
  const target = maybeNum(r.target);
  if (target == null || target <= 0 || r.metric !== metric || r.period !== period) return null;
  return { id: r.id as string, sport: sport(r.sport), metric, period, target, createdAt: num(r.createdAt, 0) };
}

function readRoute(r: unknown): BackupRoute | null {
  if (!isObject(r) || !id(r.id) || typeof r.line !== 'string' || !r.line) return null;
  return { id: r.id as string, name: text(r.name, 'Route'), line: r.line, distanceM: Math.max(0, num(r.distanceM, 0)), climbM: maybeNum(r.climbM), createdAt: num(r.createdAt, 0) };
}

function readStretch(r: unknown): BackupStretch | null {
  const kind = isObject(r) ? sport(r.sport) : null;
  if (!isObject(r) || !id(r.id) || !kind || typeof r.line !== 'string' || !r.line) return null;
  return {
    id: r.id as string, name: text(r.name, 'Stretch'), sport: kind, line: r.line, distanceM: Math.max(0, num(r.distanceM, 0)), createdAt: num(r.createdAt, 0),
    efforts: list(r.efforts).flatMap((e) => (isObject(e) && id(e.activityId) && maybeNum(e.startT) != null && maybeNum(e.seconds) != null
      ? [{ activityId: e.activityId as string, startT: e.startT as number, seconds: e.seconds as number }] : [])),
  };
}

const isLat = (v: unknown): v is number => typeof v === 'number' && v >= -90 && v <= 90;
const isLon = (v: unknown): v is number => typeof v === 'number' && v >= -180 && v <= 180;

function readPlace(r: unknown): BackupPlace | null {
  if (!isObject(r) || !id(r.id) || !isLat(r.lat) || !isLon(r.lon) || !(num(r.radiusM, 0) > 0)) return null;
  return { id: r.id as string, name: text(r.name, 'Private place'), lat: r.lat, lon: r.lon, radiusM: r.radiusM as number, spotId: id(r.spotId) };
}

function readSpot(r: unknown): BackupSpot | null {
  if (!isObject(r) || !id(r.id) || !isLat(r.lat) || !isLon(r.lon) || !isLat(r.centreLat) || !isLon(r.centreLon)) return null;
  return { id: r.id as string, lat: r.lat, lon: r.lon, centreLat: r.centreLat, centreLon: r.centreLon };
}

/**
 * Turns an older backup into the current shape. Each version adds one step here,
 * and the steps run in order. Version 1 is the first, so there is nothing to do yet.
 */
function upgrade(raw: Raw): Raw {
  return raw;
}

/**
 * Reads farlap-backup.json. Anything missing gets a sensible value, and rows that
 * cannot be used are left out and counted in `skipped`, so one bad row never stops
 * the rest. Throws BackupError when the whole file cannot be used.
 */
export function readBackup(json: string): { backup: BackupFile; skipped: number } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new BackupError(BACKUP_PROBLEM.damaged);
  }
  if (!isObject(parsed) || parsed.format !== BACKUP_FORMAT) throw new BackupError(BACKUP_PROBLEM.notBackup);
  const version = parsed.version;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) throw new BackupError(BACKUP_PROBLEM.damaged);
  if (version > BACKUP_VERSION) throw new BackupError(BACKUP_PROBLEM.newer);
  const raw = upgrade(parsed);

  let skipped = 0;
  const rows = <T>(v: unknown, read: (r: unknown) => T | null): T[] => {
    const out: T[] = [];
    const seen = new Set<string>();
    for (const r of list(v)) {
      const row = read(r);
      // Two rows with one id would be one thing twice. The first one counts.
      const key = row && (row as { id?: string }).id;
      if (!row || (key && seen.has(key))) { skipped++; continue; }
      if (key) seen.add(key);
      out.push(row);
    }
    return out;
  };
  return {
    backup: {
      format: BACKUP_FORMAT, version: BACKUP_VERSION, createdAt: num(raw.createdAt, 0), app: maybeText(raw.app),
      activities: rows(raw.activities, readActivity), gear: rows(raw.gear, readGear), goals: rows(raw.goals, readGoal),
      routes: rows(raw.routes, readRoute), stretches: rows(raw.stretches, readStretch), places: rows(raw.places, readPlace),
      spots: rows(raw.spots, readSpot), settings: isObject(raw.settings) ? raw.settings : {},
    },
    skipped,
  };
}

// ---------------------------------------------------------------- Reminders

/** After this many new activities without a backup, Farlap reminds the person once. */
export const REMIND_AFTER = 10;

/**
 * True when it is time for a gentle reminder: at least REMIND_AFTER activities
 * since the last backup, and since the person last said "Not now".
 */
export function backupDue(count: number, atLastBackup: number, atLastLater: number): boolean {
  return count - Math.max(atLastBackup, atLastLater) >= REMIND_AFTER;
}

/** For example "Last backup: today" or "No backup yet". */
export function lastBackupText(at: number | null, now: number): string {
  if (at == null) return 'No backup yet';
  const day = (t: number) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
  const days = Math.round((day(now) - day(at)) / 86_400_000);
  if (days <= 0) return 'Last backup: today';
  if (days === 1) return 'Last backup: yesterday';
  if (days < 60) return `Last backup: ${days} days ago`;
  return `Last backup: ${new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}`;
}
