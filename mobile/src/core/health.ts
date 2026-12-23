/**
 * Turns Apple Health workouts into Farlap activities and back. Pure data, so it
 * can be tested without a phone. The HealthKit calls live in src/health. Health
 * Connect sessions are turned into this shape first, in healthConnect.ts.
 */
import { distance } from './geo';
import { finishActivity, newRawPoint, TrackBuilder } from './import/build';
import type { ImportedActivity } from './import/types';
import type { Activity, Sport, TrackPoint } from './types';

/** HKWorkoutActivityType numbers, from Apple's HealthKit. */
export const WORKOUT = {
  cycling: 13, hiking: 24, paddleSports: 31, rowing: 35, running: 37, skatingSports: 39,
  swimming: 46, walking: 52, crossCountrySkiing: 60, downhillSkiing: 61, snowboarding: 67, handCycling: 74,
} as const;

const TO_HEALTH: Record<Sport, number> = {
  run: WORKOUT.running, trail_run: WORKOUT.running, walk: WORKOUT.walking, hike: WORKOUT.hiking,
  ride: WORKOUT.cycling, gravel_ride: WORKOUT.cycling, mountain_ride: WORKOUT.cycling, ebike: WORKOUT.cycling,
  swim: WORKOUT.swimming, row: WORKOUT.rowing, ski: WORKOUT.downhillSkiing, skate: WORKOUT.skatingSports,
};

const FROM_HEALTH: ReadonlyMap<number, Sport> = new Map([
  [WORKOUT.running, 'run'], [WORKOUT.walking, 'walk'], [WORKOUT.hiking, 'hike'],
  [WORKOUT.cycling, 'ride'], [WORKOUT.handCycling, 'ride'], [WORKOUT.swimming, 'swim'],
  [WORKOUT.rowing, 'row'], [WORKOUT.paddleSports, 'row'], [WORKOUT.downhillSkiing, 'ski'],
  [WORKOUT.crossCountrySkiing, 'ski'], [WORKOUT.snowboarding, 'ski'], [WORKOUT.skatingSports, 'skate'],
]);

export const healthWorkoutType = (sport: Sport): number => TO_HEALTH[sport];
/** Null for workouts Farlap has no sport for, like yoga or strength training. They are left out. */
export const sportFromHealth = (type: number): Sport | null => FROM_HEALTH.get(type) ?? null;

/** Every kind of workout Farlap reads, so the query can skip the rest. */
export const READ_TYPES: readonly number[] = [...FROM_HEALTH.keys()];

export interface HealthPlace {
  /** Epoch milliseconds. */
  t: number;
  lat: number;
  lon: number;
  ele?: number | null;
  /** Horizontal accuracy in metres. Negative means the position is not valid. */
  acc?: number | null;
}

/** One workout as Apple Health keeps it. Times are epoch milliseconds. */
export interface HealthWorkout {
  type: number;
  start: number;
  end: number;
  distanceM?: number | null;
  /** Time without pauses. */
  movingS?: number | null;
  /** Each route is one piece of the way. Most workouts have one. */
  routes: readonly (readonly HealthPlace[])[];
  heart: readonly { t: number; bpm: number }[];
}

/** A watch stops saving places during a pause. A longer gap than this starts a new leg. */
export const PAUSE_MS = 30_000;
/** A heart rate is used for a place when it was measured this close to it. */
const HEART_NEAR_MS = 15_000;
/** Phones report places this bad when they barely know where they are. */
const WORST_ACC_M = 100;

/** The heart rate measured closest to each time. `times` and `heart` must be in time order. */
function heartAt(times: readonly number[], heart: readonly { t: number; bpm: number }[]): (number | null)[] {
  const out: (number | null)[] = [];
  let i = 0;
  for (const t of times) {
    while (i + 1 < heart.length && heart[i + 1]!.t <= t) i++;
    let best: { t: number; bpm: number } | undefined = heart[i];
    const next = heart[i + 1];
    if (next && (!best || Math.abs(next.t - t) < Math.abs(best.t - t))) best = next;
    out.push(best && Math.abs(best.t - t) <= HEART_NEAR_MS ? best.bpm : null);
  }
  return out;
}

/** Null when Farlap has no sport for it, or when there is nothing in it worth keeping. */
export function fromHealth(w: HealthWorkout): ImportedActivity | null {
  const sport = sportFromHealth(w.type);
  if (!sport || !(w.end > w.start)) return null;
  const heart = [...w.heart].filter((h) => h.bpm > 0).sort((a, b) => a.t - b.t);
  const builder = new TrackBuilder();
  for (const route of w.routes) {
    const places = [...route].filter((p) => p.acc == null || (p.acc >= 0 && p.acc <= WORST_ACC_M)).sort((a, b) => a.t - b.t);
    const beats = heartAt(places.map((p) => p.t), heart);
    builder.startLeg();
    places.forEach((p, i) => {
      if (i > 0) builder.startLeg(PAUSE_MS);
      builder.add({ ...newRawPoint(), t: p.t, lat: p.lat, lon: p.lon, ele: p.ele ?? null, hr: beats[i] ?? null });
    });
  }
  const during = heart.filter((h) => h.t >= w.start && h.t <= w.end);
  const avgHr = during.length ? during.reduce((s, h) => s + h.bpm, 0) / during.length : undefined;
  return finishActivity({
    sport, title: null, points: builder.points(), startedAt: w.start,
    summary: { distanceM: w.distanceM ?? undefined, movingS: w.movingS ?? undefined, elapsedS: (w.end - w.start) / 1000, avgHr },
  });
}

export interface HealthPlaceForSaving {
  t: number;
  lat: number;
  lon: number;
  /** Metres. Only meaningful when `eleAcc` is not negative. */
  ele: number;
  /** Negative tells Apple Health the height is not known. */
  eleAcc: number;
  acc: number;
  /** Metres per second, or -1 when not known. */
  speed: number;
  /** Degrees from north, or -1 when not known. */
  course: number;
}

export interface HealthWorkoutForSaving {
  /** The activity's id. Health Connect uses it to replace an activity that is saved again. */
  id?: string;
  title?: string;
  type: number;
  start: number;
  end: number;
  distanceM: number;
  places: HealthPlaceForSaving[];
}

/** Degrees clockwise from north, from a to b. */
function courseFrom(a: TrackPoint, b: TrackPoint): number {
  const rad = Math.PI / 180;
  const y = Math.sin((b.lon - a.lon) * rad) * Math.cos(b.lat * rad);
  const x = Math.cos(a.lat * rad) * Math.sin(b.lat * rad) - Math.sin(a.lat * rad) * Math.cos(b.lat * rad) * Math.cos((b.lon - a.lon) * rad);
  return (Math.atan2(y, x) / rad + 360) % 360;
}

/** What Apple Health is given for one activity. Speed and course are only set within a leg. */
export function toHealth(a: Pick<Activity, 'sport' | 'startedAt' | 'elapsedS' | 'distanceM'> & Partial<Pick<Activity, 'id' | 'title'>>, points: readonly TrackPoint[]): HealthWorkoutForSaving {
  const places = points.map((p, i): HealthPlaceForSaving => {
    const prev = i > 0 && points[i - 1]!.leg === p.leg ? points[i - 1]! : null;
    const dt = prev ? (p.t - prev.t) / 1000 : 0;
    const m = prev ? distance(prev, p) : 0;
    return {
      t: p.t, lat: p.lat, lon: p.lon, ele: p.ele ?? 0, eleAcc: p.ele == null ? -1 : 10,
      acc: p.acc != null && p.acc > 0 ? p.acc : 10,
      speed: prev && dt > 0 ? m / dt : -1,
      course: prev && m > 0 ? courseFrom(prev, p) : -1,
    };
  });
  const end = Math.max(a.startedAt + a.elapsedS * 1000, points.at(-1)?.t ?? 0, a.startedAt + 1000);
  return { id: a.id, title: a.title, type: healthWorkoutType(a.sport), start: a.startedAt, end, distanceM: a.distanceM, places };
}
