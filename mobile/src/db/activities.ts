import type { EffortRow } from '../core/activity';
import { packTrack, unpackTrack } from '../core/trackcodec';
import type { Activity, Sport, TrackPoint } from '../core/types';
import { getDb, inTransaction } from './database';
import { bump } from './changes';

type Row = Record<string, string | number | null>;

const toActivity = (r: Row): Activity => ({
  id: r.id as string, sport: r.sport as Sport, title: r.title as string, notes: r.notes as string,
  startedAt: r.started_at as number, elapsedS: r.elapsed_s as number, movingS: r.moving_s as number,
  distanceM: r.distance_m as number, climbM: r.climb_m as number, avgHr: r.avg_hr as number | null,
  maxHr: r.max_hr as number | null, maxSpeed: r.max_speed as number | null, rpe: r.rpe as number | null,
  load: r.load as number | null, gearId: r.gear_id as string | null, source: r.source as Activity['source'],
  privacy: r.privacy as Activity['privacy'], preview: r.preview as string | null,
  importKey: r.import_key as string | null, createdAt: r.created_at as number, updatedAt: r.updated_at as number,
});

const COLUMNS: Record<keyof Omit<Activity, 'id'>, string> = {
  sport: 'sport', title: 'title', notes: 'notes', startedAt: 'started_at', elapsedS: 'elapsed_s',
  movingS: 'moving_s', distanceM: 'distance_m', climbM: 'climb_m', avgHr: 'avg_hr', maxHr: 'max_hr',
  maxSpeed: 'max_speed', rpe: 'rpe', load: 'load', gearId: 'gear_id', source: 'source', privacy: 'privacy',
  preview: 'preview', importKey: 'import_key', createdAt: 'created_at', updatedAt: 'updated_at',
};
const KEYS = Object.keys(COLUMNS) as (keyof typeof COLUMNS)[];

/**
 * Saves a new activity with its track. `alsoInside` runs in the same transaction,
 * so finishing a recording and clearing the live copy happen together or not at all.
 */
export async function insertActivity(
  a: Activity, points: readonly TrackPoint[], efforts: readonly EffortRow[], laps: readonly number[] = [],
  alsoInside?: (db: Awaited<ReturnType<typeof getDb>>) => Promise<void>,
): Promise<void> {
  const packed = points.length ? packTrack(points) : null;
  await inTransaction(async (db) => {
    await db.runAsync(
      `INSERT INTO activity (id, ${KEYS.map((k) => COLUMNS[k]).join(', ')}) VALUES (?${', ?'.repeat(KEYS.length)})`,
      [a.id, ...KEYS.map((k) => a[k])],
    );
    if (packed) {
      await db.runAsync('INSERT INTO track (activity_id, data, laps) VALUES (?, ?, ?)', [a.id, packed, JSON.stringify(laps)]);
    }
    for (const e of efforts) {
      await db.runAsync('INSERT INTO effort (activity_id, key, seconds, start_t) VALUES (?, ?, ?, ?)', [a.id, e.key, e.seconds, Math.round(e.startT)]);
    }
    await alsoInside?.(db);
  });
  bump('activity');
}

export async function updateActivity(id: string, patch: Partial<Omit<Activity, 'id' | 'createdAt'>>): Promise<void> {
  const keys = KEYS.filter((k) => k in patch && k !== 'updatedAt' && k !== 'createdAt');
  if (!keys.length) return;
  await inTransaction((db) => db.runAsync(
    `UPDATE activity SET ${keys.map((k) => `${COLUMNS[k]} = ?`).join(', ')}, updated_at = ?,
       sync = CASE sync WHEN 'synced' THEN 'dirty' ELSE sync END WHERE id = ?`,
    [...keys.map((k) => patch[k as keyof typeof patch] ?? null), Date.now(), id],
  ));
  bump('activity');
}

export async function deleteActivity(id: string): Promise<void> {
  await inTransaction(async (db) => {
    // Remember to remove the shared copy too, even if the phone is offline now.
    await db.runAsync("INSERT OR IGNORE INTO remote_delete (activity_id) SELECT id FROM activity WHERE id = ? AND sync <> 'local'", [id]);
    await db.runAsync('DELETE FROM activity WHERE id = ?', [id]);
  });
  bump('activity');
}

export interface ActivityQuery { from?: number; to?: number; sport?: Sport | null; limit?: number; offset?: number }

export async function listActivities(q: ActivityQuery = {}): Promise<Activity[]> {
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (q.from != null) { where.push('started_at >= ?'); args.push(q.from); }
  if (q.to != null) { where.push('started_at < ?'); args.push(q.to); }
  if (q.sport) { where.push('sport = ?'); args.push(q.sport); }
  const db = await getDb();
  const rows = await db.getAllAsync<Row>(
    `SELECT * FROM activity ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY started_at DESC LIMIT ? OFFSET ?`,
    [...args, q.limit ?? -1, q.offset ?? 0],
  );
  return rows.map(toActivity);
}

/** How many activities were recorded with Farlap itself, not brought in from elsewhere. */
export async function countRecorded(): Promise<number> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ n: number }>("SELECT COUNT(*) AS n FROM activity WHERE source = 'recorded'");
  return row?.n ?? 0;
}

export async function getActivity(id: string): Promise<Activity | null> {
  const db = await getDb();
  const r = await db.getFirstAsync<Row>('SELECT * FROM activity WHERE id = ?', [id]);
  return r ? toActivity(r) : null;
}

export async function getTrack(id: string): Promise<{ points: TrackPoint[]; laps: number[] }> {
  const db = await getDb();
  const r = await db.getFirstAsync<{ data: Uint8Array; laps: string }>('SELECT data, laps FROM track WHERE activity_id = ?', [id]);
  return r ? { points: unpackTrack(r.data), laps: JSON.parse(r.laps) as number[] } : { points: [], laps: [] };
}

export async function importKeyExists(key: string): Promise<boolean> {
  const db = await getDb();
  return (await db.getFirstAsync('SELECT 1 FROM activity WHERE import_key = ?', [key])) != null;
}

export interface RecordRow extends EffortRow { activityId: string; startedAt: number; title: string }

/** Best time for each distance across all activities. */
/** The fastest time for each effort distance in activities since `since`, by key. */
export async function recentBest(since: number): Promise<Record<string, number>> {
  const db = await getDb();
  const rows = await db.getAllAsync<Row>(
    'SELECT e.key, MIN(e.seconds) AS seconds FROM effort e JOIN activity a ON a.id = e.activity_id WHERE a.started_at >= ? GROUP BY e.key',
    [since],
  );
  return Object.fromEntries(rows.map((r) => [r.key as string, r.seconds as number]));
}

export async function bestEfforts(): Promise<RecordRow[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<Row>(
    `SELECT e.key, e.seconds, e.start_t, e.activity_id, a.started_at, a.title FROM effort e
     JOIN activity a ON a.id = e.activity_id
     WHERE NOT EXISTS (SELECT 1 FROM effort f WHERE f.key = e.key
       AND (f.seconds < e.seconds OR (f.seconds = e.seconds AND f.activity_id < e.activity_id)))`,
  );
  return rows.map((r) => ({
    key: r.key as string, seconds: r.seconds as number, startT: r.start_t as number,
    activityId: r.activity_id as string, startedAt: r.started_at as number, title: r.title as string,
  }));
}
