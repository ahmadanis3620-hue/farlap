/** Small tables: gear, routes, stretches, goals, private zones, and photos. */
import { newId } from '../core/id';
import type { Goal } from '../core/period';
import type { PrivateZone } from '../core/privacy';
import type { Sport } from '../core/types';
import { bump } from './changes';
import { getDb, inTransaction } from './database';

type Row = Record<string, string | number | null>;
const all = async (sql: string, args: (string | number)[] = []) => (await getDb()).getAllAsync<Row>(sql, args);
const run = (sql: string, args: (string | number | null)[]) => inTransaction((db) => db.runAsync(sql, args));

export type GearKind = 'shoes' | 'bike' | 'other';
export interface Gear { id: string; name: string; kind: GearKind; startM: number; retireAtM: number | null; retired: boolean; createdAt: number; /** Start distance plus all activities. */ totalM: number }

export async function listGear(): Promise<Gear[]> {
  const rows = await all(`SELECT g.*, g.start_m + COALESCE((SELECT SUM(distance_m) FROM activity a WHERE a.gear_id = g.id), 0) AS total
    FROM gear g ORDER BY g.retired, g.created_at DESC`);
  return rows.map((r) => ({
    id: r.id as string, name: r.name as string, kind: r.kind as GearKind, startM: r.start_m as number,
    retireAtM: r.retire_at_m as number | null, retired: r.retired === 1, createdAt: r.created_at as number, totalM: r.total as number,
  }));
}
export async function saveGear(g: Pick<Gear, 'name' | 'kind' | 'startM' | 'retireAtM' | 'retired'> & { id?: string }): Promise<string> {
  const id = g.id ?? newId();
  await run(`INSERT INTO gear (id, name, kind, start_m, retire_at_m, retired, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (id) DO UPDATE SET name = excluded.name, kind = excluded.kind, start_m = excluded.start_m,
      retire_at_m = excluded.retire_at_m, retired = excluded.retired`, [id, g.name, g.kind, g.startM, g.retireAtM, g.retired ? 1 : 0, Date.now()]);
  bump('gear');
  return id;
}
/** Activities keep their history but lose the link. */
export async function deleteGear(id: string): Promise<void> {
  await inTransaction(async (db) => {
    await db.runAsync('UPDATE activity SET gear_id = NULL WHERE gear_id = ?', [id]);
    await db.runAsync('DELETE FROM gear WHERE id = ?', [id]);
  });
  bump('gear'); bump('activity');
}

/** `line` is an encoded polyline, see geo.ts. */
export interface SavedRoute { id: string; name: string; line: string; distanceM: number; climbM: number | null; createdAt: number }
const toRoute = (r: Row): SavedRoute => ({ id: r.id as string, name: r.name as string, line: r.line as string, distanceM: r.distance_m as number, climbM: r.climb_m as number | null, createdAt: r.created_at as number });
export const listRoutes = async (): Promise<SavedRoute[]> => (await all('SELECT * FROM route ORDER BY created_at DESC')).map(toRoute);
export async function getRoute(id: string): Promise<SavedRoute | null> {
  const [r] = await all('SELECT * FROM route WHERE id = ?', [id]);
  return r ? toRoute(r) : null;
}
export async function saveRoute(r: Pick<SavedRoute, 'name' | 'line' | 'distanceM' | 'climbM'> & { id?: string }): Promise<string> {
  const id = r.id ?? newId();
  await run(`INSERT INTO route (id, name, line, distance_m, climb_m, created_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (id) DO UPDATE SET name = excluded.name, line = excluded.line, distance_m = excluded.distance_m, climb_m = excluded.climb_m`,
  [id, r.name, r.line, r.distanceM, r.climbM, Date.now()]);
  bump('route');
  return id;
}
export async function deleteRoute(id: string): Promise<void> { await run('DELETE FROM route WHERE id = ?', [id]); bump('route'); }

export interface Stretch { id: string; name: string; sport: Sport; line: string; distanceM: number; createdAt: number }
export interface StretchEffort { stretchId: string; activityId: string; startT: number; seconds: number }
const toStretch = (r: Row): Stretch => ({ id: r.id as string, name: r.name as string, sport: r.sport as Sport, line: r.line as string, distanceM: r.distance_m as number, createdAt: r.created_at as number });
export const listStretches = async (): Promise<(Stretch & { bestS: number | null; count: number })[]> =>
  (await all(`SELECT s.*, (SELECT MIN(seconds) FROM stretch_effort e WHERE e.stretch_id = s.id) AS best,
    (SELECT COUNT(*) FROM stretch_effort e WHERE e.stretch_id = s.id) AS n FROM stretch s ORDER BY s.created_at DESC`))
    .map((r) => ({ ...toStretch(r), bestS: r.best as number | null, count: r.n as number }));
export async function getStretch(id: string): Promise<Stretch | null> {
  const [r] = await all('SELECT * FROM stretch WHERE id = ?', [id]);
  return r ? toStretch(r) : null;
}
export async function addStretch(s: Pick<Stretch, 'name' | 'sport' | 'line' | 'distanceM'>): Promise<string> {
  const id = newId();
  await run('INSERT INTO stretch (id, name, sport, line, distance_m, created_at) VALUES (?, ?, ?, ?, ?, ?)', [id, s.name, s.sport, s.line, s.distanceM, Date.now()]);
  bump('stretch');
  return id;
}
export async function deleteStretch(id: string): Promise<void> { await run('DELETE FROM stretch WHERE id = ?', [id]); bump('stretch'); }
/** Fastest first. */
export async function stretchEfforts(stretchId: string): Promise<StretchEffort[]> {
  return (await all('SELECT * FROM stretch_effort WHERE stretch_id = ? ORDER BY seconds, start_t', [stretchId])).map((r) => ({
    stretchId: r.stretch_id as string, activityId: r.activity_id as string, startT: r.start_t as number, seconds: r.seconds as number }));
}
export async function effortsInActivity(activityId: string): Promise<StretchEffort[]> {
  return (await all('SELECT * FROM stretch_effort WHERE activity_id = ? ORDER BY start_t', [activityId])).map((r) => ({
    stretchId: r.stretch_id as string, activityId: r.activity_id as string, startT: r.start_t as number, seconds: r.seconds as number }));
}
/** Replaces what is known for one stretch in one activity. */
export async function setStretchEfforts(stretchId: string, activityId: string, efforts: readonly { startT: number; seconds: number }[]): Promise<void> {
  await inTransaction(async (db) => {
    await db.runAsync('DELETE FROM stretch_effort WHERE stretch_id = ? AND activity_id = ?', [stretchId, activityId]);
    for (const e of efforts) await db.runAsync('INSERT OR IGNORE INTO stretch_effort (stretch_id, activity_id, start_t, seconds) VALUES (?, ?, ?, ?)', [stretchId, activityId, Math.round(e.startT), e.seconds]);
  });
  bump('stretch');
}

export const listGoals = async (): Promise<Goal[]> => (await all('SELECT * FROM goal ORDER BY created_at')).map((r) => ({
  id: r.id as string, sport: r.sport as Sport | null, metric: r.metric as Goal['metric'], period: r.period as Goal['period'], target: r.target as number, createdAt: r.created_at as number }));
export async function saveGoal(g: Omit<Goal, 'id' | 'createdAt'> & { id?: string }): Promise<void> {
  await run(`INSERT INTO goal (id, sport, metric, period, target, created_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (id) DO UPDATE SET sport = excluded.sport, metric = excluded.metric, period = excluded.period, target = excluded.target`,
  [g.id ?? newId(), g.sport, g.metric, g.period, g.target, Date.now()]);
  bump('goal');
}
export async function deleteGoal(id: string): Promise<void> { await run('DELETE FROM goal WHERE id = ?', [id]); bump('goal'); }

export interface SavedZone extends PrivateZone { id: string; name: string }
export const listZones = async (): Promise<SavedZone[]> => (await all('SELECT * FROM zone ORDER BY name')).map((r) => ({
  id: r.id as string, name: r.name as string, lat: r.lat as number, lon: r.lon as number, radiusM: r.radius_m as number }));
export async function addZone(z: Omit<SavedZone, 'id'>): Promise<void> {
  await run('INSERT INTO zone (id, name, lat, lon, radius_m) VALUES (?, ?, ?, ?, ?)', [newId(), z.name, z.lat, z.lon, z.radiusM]);
  bump('zone');
}
export async function deleteZone(id: string): Promise<void> { await run('DELETE FROM zone WHERE id = ?', [id]); bump('zone'); }

export interface Photo { id: string; activityId: string; uri: string }
export const listPhotos = async (activityId: string): Promise<Photo[]> =>
  (await all('SELECT * FROM photo WHERE activity_id = ? ORDER BY created_at', [activityId])).map((r) => ({ id: r.id as string, activityId: r.activity_id as string, uri: r.uri as string }));
export async function addPhoto(activityId: string, uri: string): Promise<void> {
  await run('INSERT INTO photo (id, activity_id, uri, created_at) VALUES (?, ?, ?, ?)', [newId(), activityId, uri, Date.now()]);
  bump('photo');
}
export async function deletePhoto(id: string): Promise<void> { await run('DELETE FROM photo WHERE id = ?', [id]); bump('photo'); }
