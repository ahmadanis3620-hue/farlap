/**
 * Health Connect on Android keeps workouts as exercise sessions. These turn them
 * into the shape core/health.ts uses for Apple Health, and back, so both phones
 * share one way in and one way out. Pure data, so it can be tested without a
 * phone. The Health Connect calls live in src/health/health.android.ts.
 */
import { WORKOUT, type HealthPlace, type HealthWorkout, type HealthWorkoutForSaving } from './health';

/** ExerciseSessionRecord.EXERCISE_TYPE_* numbers, from Android's Health Connect. */
export const EXERCISE = {
  biking: 8, bikingStationary: 9, hiking: 37, iceSkating: 39, paddling: 46, rowing: 53, rowingMachine: 54,
  running: 56, runningTreadmill: 57, skating: 60, skiing: 61, snowboarding: 62,
  swimmingOpenWater: 73, swimmingPool: 74, walking: 79, wheelchair: 82,
} as const;

/** Health Connect kinds, as the Apple Health kinds that core/health.ts knows. */
const TO_APPLE: ReadonlyMap<number, number> = new Map([
  [EXERCISE.running, WORKOUT.running], [EXERCISE.runningTreadmill, WORKOUT.running],
  [EXERCISE.walking, WORKOUT.walking], [EXERCISE.hiking, WORKOUT.hiking],
  [EXERCISE.biking, WORKOUT.cycling], [EXERCISE.bikingStationary, WORKOUT.cycling], [EXERCISE.wheelchair, WORKOUT.handCycling],
  [EXERCISE.swimmingOpenWater, WORKOUT.swimming], [EXERCISE.swimmingPool, WORKOUT.swimming],
  [EXERCISE.rowing, WORKOUT.rowing], [EXERCISE.rowingMachine, WORKOUT.rowing], [EXERCISE.paddling, WORKOUT.paddleSports],
  [EXERCISE.skiing, WORKOUT.downhillSkiing], [EXERCISE.snowboarding, WORKOUT.snowboarding],
  [EXERCISE.skating, WORKOUT.skatingSports], [EXERCISE.iceSkating, WORKOUT.skatingSports],
]);

/** And back, for saving. A swim recorded with a route is in open water. */
const FROM_APPLE: ReadonlyMap<number, number> = new Map([
  [WORKOUT.running, EXERCISE.running], [WORKOUT.walking, EXERCISE.walking], [WORKOUT.hiking, EXERCISE.hiking],
  [WORKOUT.cycling, EXERCISE.biking], [WORKOUT.swimming, EXERCISE.swimmingOpenWater], [WORKOUT.rowing, EXERCISE.rowing],
  [WORKOUT.downhillSkiing, EXERCISE.skiing], [WORKOUT.skatingSports, EXERCISE.skating],
]);

/** Null for sessions Farlap has no sport for, like yoga or strength training. */
export const appleTypeOf = (exerciseType: number): number | null => TO_APPLE.get(exerciseType) ?? null;

/** Every kind of session Farlap reads. */
export const CONNECT_TYPES: readonly number[] = [...TO_APPLE.keys()];

/** The parts of the library's records that Farlap uses. Times are ISO 8601. */
export interface ConnectLocation {
  time: string;
  latitude: number;
  longitude: number;
  altitude?: { inMeters: number };
  horizontalAccuracy?: { inMeters: number };
}

export interface ConnectSession {
  exerciseType: number;
  startTime: string;
  endTime: string;
  /** "CONSENT_REQUIRED" when the person has not allowed Farlap to read this route. */
  exerciseRoute?: { type: string; route: readonly ConnectLocation[] };
  metadata?: { id?: string; dataOrigin?: string };
}

/** True when the session has a route that Farlap may not read yet. */
export const routeNeedsConsent = (s: ConnectSession): boolean => s.exerciseRoute?.type === 'CONSENT_REQUIRED';

/**
 * One session as core/health.ts reads workouts. `route` replaces the session's own
 * when it had to be asked for separately. Distance comes from Health Connect's
 * distance records, because a session does not carry one.
 */
export function fromConnect(s: ConnectSession, extra: {
  distanceM: number | null; heart: readonly { t: number; bpm: number }[]; route?: readonly ConnectLocation[];
}): HealthWorkout | null {
  const type = appleTypeOf(s.exerciseType);
  const start = Date.parse(s.startTime);
  const end = Date.parse(s.endTime);
  if (type == null || !Number.isFinite(start) || !Number.isFinite(end)) return null;
  const route = extra.route ?? (s.exerciseRoute?.type === 'DATA' ? s.exerciseRoute.route : []);
  const places: HealthPlace[] = route.map((p) => ({
    t: Date.parse(p.time), lat: p.latitude, lon: p.longitude, ele: p.altitude?.inMeters ?? null, acc: p.horizontalAccuracy?.inMeters ?? null,
  })).filter((p) => Number.isFinite(p.t));
  return {
    type, start, end,
    distanceM: extra.distanceM,
    // Without a route there is nothing to find the pauses in, so the whole session counts.
    movingS: places.length ? null : (end - start) / 1000,
    routes: places.length ? [places] : [],
    heart: extra.heart,
  };
}

/** RECORDING_METHOD_ACTIVELY_RECORDED: someone pressed start. */
const ACTIVELY_RECORDED = 1;

const iso = (t: number) => new Date(t).toISOString();

/** Device.TYPE_PHONE. */
const PHONE = 2;

/**
 * What Health Connect is given for one activity: a session with its route, and its
 * distance. Each carries the activity's id, so saving it again replaces it; the
 * newest `version` wins.
 */
export function toConnect(w: HealthWorkoutForSaving, version: number) {
  // Health Connect refuses a route with a place outside its session.
  const places = w.places.filter((p) => p.t >= w.start);
  const end = Math.max(w.end, (places.at(-1)?.t ?? 0) + 1000);
  const meta = (kind: string) => ({
    ...(w.id ? { clientRecordId: `farlap-${kind}-${w.id}`, clientRecordVersion: version } : {}),
    recordingMethod: ACTIVELY_RECORDED, device: { type: PHONE },
  });
  const session = {
    recordType: 'ExerciseSession' as const,
    startTime: iso(w.start), endTime: iso(end),
    exerciseType: FROM_APPLE.get(w.type) ?? EXERCISE.running,
    ...(w.title ? { title: w.title } : {}),
    metadata: meta('session'),
    ...(places.length > 1 ? {
      exerciseRoute: {
        route: places.map((p) => ({
          time: iso(p.t), latitude: p.lat, longitude: p.lon,
          horizontalAccuracy: { value: p.acc, unit: 'meters' as const },
          ...(p.eleAcc >= 0 ? { altitude: { value: p.ele, unit: 'meters' as const } } : {}),
        })),
      },
    } : {}),
  };
  if (!(w.distanceM > 0)) return [session];
  const distance = {
    recordType: 'Distance' as const,
    startTime: iso(w.start), endTime: iso(end),
    distance: { value: w.distanceM, unit: 'meters' as const },
    metadata: meta('distance'),
  };
  return [session, distance];
}
