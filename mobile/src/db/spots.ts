/**
 * Which circles are hidden on shared activities. The phone remembers a middle
 * for every place, and for every shared activity what was hidden on it.
 */
import { distance } from '../core/geo';
import { newId } from '../core/id';
import { centreFromLines, findSpot, roomyRadius, shiftedCentre, SMALLEST_M, spotFits, type Numbers, type PrivateZone, type Spot } from '../core/privacy';
import type { LatLon } from '../core/types';
import { getDb, inTransaction } from './database';

type Db = Awaited<ReturnType<typeof getDb>>;

/** The sizes on offer, for the start and end and for private places. */
export const SIZES_M = [SMALLEST_M, 400, 800] as const;

/** Radius for a size from the settings. Zero means off. A smaller circle might not hold the place. */
export const circleM = (size: number): number => (size > 0 ? Math.max(SMALLEST_M, size) : 0);

/** The circle that a private place of this size gets with this spot. For the map too, so it shows what is hidden. */
export const zoneRadius = (place: LatLon, spot: Spot, size: number): number => roomyRadius(place, spot, circleM(size), SIZES_M);

/** What was hidden when an activity was shared. Kept in shared_copy.rules. */
export interface Rules {
  /** The spots at the start and end of the activity. */
  ends: string[];
  /** Radius by spot. It only grows by itself. showMore() in sync.ts lets it shrink. */
  hidden: Record<string, number>;
  /** Part of the line has been online. */
  line: boolean;
  /** The numbers that went with that line. */
  numbers: Numbers | null;
}
export const readRules = (text: string | null | undefined): Rules | null => (text ? (JSON.parse(text) as Rules) : null);

/** From 0 to 1. Fails rather than fall back to numbers that could be guessed. */
function secureRandom(): number {
  const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint32Array) => Uint32Array } }).crypto;
  if (!c?.getRandomValues) throw new Error('This phone has no secure random numbers');
  return c.getRandomValues(new Uint32Array(1))[0]! / 2 ** 32;
}

const listSpots = async (db: Db): Promise<Spot[]> =>
  (await db.getAllAsync<{ id: string; lat: number; lon: number; centre_lat: number; centre_lon: number }>('SELECT * FROM hidden_spot'))
    .map((r) => ({ id: r.id, lat: r.lat, lon: r.lon, centre: { lat: r.centre_lat, lon: r.centre_lon } }));

async function newSpot(db: Db, { lat, lon }: LatLon): Promise<Spot> {
  const ends = await db.getAllAsync<LatLon>('SELECT lat, lon FROM line_end');
  return { id: newId(), lat, lon, centre: centreFromLines({ lat, lon }, ends, SIZES_M, secureRandom) ?? shiftedCentre({ lat, lon }, secureRandom) };
}

const saveSpot = (db: Db, s: Spot) =>
  db.runAsync('INSERT OR IGNORE INTO hidden_spot (id, lat, lon, centre_lat, centre_lon) VALUES (?, ?, ?, ?, ?)', [s.id, s.lat, s.lon, s.centre.lat, s.centre.lon]);

/** Finds the spot of a place, or makes one. Adds a new one to `spots`. */
async function takeSpot(db: Db, place: LatLon, spots: Spot[]): Promise<Spot> {
  const known = findSpot(place, spots);
  if (known) return known;
  const spot = await newSpot(db, place);
  await saveSpot(db, spot);
  spots.push(spot);
  return spot;
}

interface ZoneRow { id: string; lat: number; lon: number; radius_m: number; spot_id: string | null }

/** Private places with their spots. Each place keeps its spot, also when a nearer one turns up later. */
async function zonesIn(db: Db, spots: Spot[]): Promise<{ id: string; spot: Spot; radiusM: number }[]> {
  const out = [];
  for (const z of await db.getAllAsync<ZoneRow>('SELECT id, lat, lon, radius_m, spot_id FROM zone')) {
    let spot = spots.find((s) => s.id === z.spot_id);
    if (!spot) {
      spot = await takeSpot(db, z, spots);
      await db.runAsync('UPDATE zone SET spot_id = ? WHERE id = ?', [spot.id, z.id]);
    }
    out.push({ id: z.id, spot, radiusM: zoneRadius(z, spot, z.radius_m) });
  }
  return out;
}

/** The hidden circle of every private place, by the id of the place. For the map. */
export const zoneCircles = (): Promise<Map<string, PrivateZone>> => inTransaction(async (db) =>
  new Map((await zonesIn(db, await listSpots(db))).map((z) => [z.id, { ...z.spot.centre, radiusM: z.radiusM }])));

/** The spot that a new private place would get. Nothing is saved yet. */
export async function previewSpot(place: LatLon): Promise<Spot> {
  const db = await getDb();
  return findSpot(place, await listSpots(db)) ?? newSpot(db, place);
}

/** Call before saving the private place, so that it gets the circle that was shown on the map. */
export const keepSpot = (s: Spot): Promise<unknown> => inTransaction((db) => saveSpot(db, s));

/** Remembers where the lines stop that are already online, for centreFromLines(). */
export async function keepLineEnds(ends: readonly LatLon[]): Promise<void> {
  await inTransaction(async (db) => {
    for (const e of ends) await db.runAsync('INSERT INTO line_end (lat, lon) VALUES (?, ?)', [e.lat, e.lon]);
  });
}

/**
 * The circles to hide on one activity: what the settings ask for now, together
 * with everything that was hidden on its shared copy before. So a copy can only
 * show less than it did, never more.
 */
export async function coverFor(points: readonly LatLon[], trimM: number, before: Rules | null): Promise<{ circles: PrivateZone[]; rules: Rules }> {
  return inTransaction(async (db) => {
    const spots = await listSpots(db);
    const hidden: Record<string, number> = { ...before?.hidden };
    const hide = (s: Spot, radiusM: number) => { hidden[s.id] = Math.max(hidden[s.id] ?? 0, radiusM); };
    for (const z of await zonesIn(db, spots)) hide(z.spot, z.radiusM);
    let ends = before?.ends ?? [];
    const tips = points.length ? [points[0]!, points[points.length - 1]!] : [];
    if (trimM > 0 && tips.length) {
      const old = spots.filter((s) => ends.includes(s.id));
      ends = [];
      for (const p of tips) {
        const spot = old.find((s) => spotFits(p, s)) ?? await takeSpot(db, p, spots);
        ends.push(spot.id);
        hide(spot, circleM(trimM));
      }
    }
    /** What the start and end need, because they can lie far from the middle of their spot. Not kept in the rules: it is the same each time. */
    const room: Record<string, number> = {};
    ends.forEach((id, i) => {
      const spot = spots.find((s) => s.id === id);
      if (spot && tips[i] && hidden[id]) room[id] = Math.max(room[id] ?? 0, roomyRadius(tips[i], spot, hidden[id], SIZES_M));
    });
    const circles: PrivateZone[] = [];
    const used: Rules['hidden'] = {};
    for (const s of spots) {
      const radiusM = hidden[s.id];
      if (!radiusM) continue;
      const shown = Math.max(radiusM, room[s.id] ?? 0);
      // A place far from the route changes nothing here, so deleting it later must not count as showing more.
      if (!points.some((p) => distance(p, s.centre) < shown)) continue;
      circles.push({ ...s.centre, radiusM: shown });
      used[s.id] = radiusM;
    }
    return { circles, rules: { ends, hidden: used, line: before?.line ?? false, numbers: before?.numbers ?? null } };
  });
}
