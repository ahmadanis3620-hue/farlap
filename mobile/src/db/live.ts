import type { Session } from '../recording/session';
import type { TrackPoint } from '../core/types';
import { getDb, inTransaction } from './database';
import type { SQLiteDatabase } from 'expo-sqlite';

/** Storage for the recording in progress. */

export async function saveLive(session: Session, points: readonly TrackPoint[]): Promise<void> {
  await inTransaction(async (db) => {
    await db.runAsync('INSERT INTO live_session (one, json) VALUES (1, ?) ON CONFLICT (one) DO UPDATE SET json = excluded.json', [JSON.stringify(session)]);
    for (const p of points) {
      await db.runAsync(
        'INSERT INTO live_point (t, lat, lon, ele, acc, hr, cad, pwr, leg, still) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [Math.round(p.t), p.lat, p.lon, p.ele ?? null, p.acc ?? null, p.hr ?? null, p.cad ?? null, p.pwr ?? null, p.leg, p.still ? 1 : 0],
      );
    }
  });
}

export async function loadLive(): Promise<{ session: Session; points: TrackPoint[] } | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ json: string }>('SELECT json FROM live_session WHERE one = 1');
  if (!row) return null;
  const points = await db.getAllAsync<Omit<TrackPoint, 'still'> & { still: number }>('SELECT t, lat, lon, ele, acc, hr, cad, pwr, leg, still FROM live_point ORDER BY seq');
  return { session: JSON.parse(row.json) as Session, points: points.map((p) => ({ ...p, still: p.still === 1 })) };
}

export async function clearLiveIn(db: SQLiteDatabase): Promise<void> {
  await db.runAsync('DELETE FROM live_session');
  await db.runAsync('DELETE FROM live_point');
}

export const clearLive = (): Promise<void> => inTransaction(clearLiveIn);
