/** Apple Health on iPhone. Android uses health.android.ts, browsers and tests health.ts. */
import {
  currentAppSource, isHealthDataAvailable, queryQuantitySamples, queryWorkoutSamples, requestAuthorization, saveWorkoutSample,
  WorkoutRouteTypeIdentifier, WorkoutTypeIdentifier, type WorkoutActivityType, type WorkoutProxyTyped,
} from '@kingstinct/react-native-healthkit';
import { READ_TYPES, type HealthWorkout } from '../core/health';
import type { HealthApi } from './types';

const HEART = 'HKQuantityTypeIdentifierHeartRate';
const READS = new Set(READ_TYPES);

async function read(w: WorkoutProxyTyped): Promise<HealthWorkout> {
  const [routes, heart] = await Promise.all([
    w.getWorkoutRoutes(),
    // By time rather than by workout, because only some apps link their heart rate to the workout.
    queryQuantitySamples(HEART, { limit: 0, ascending: true, unit: 'count/min', filter: { date: { startDate: w.startDate, endDate: w.endDate } } }),
  ]);
  return {
    type: w.workoutActivityType,
    start: w.startDate.getTime(),
    end: w.endDate.getTime(),
    // Both come in metres and seconds, whatever units the person picked in Health.
    distanceM: w.totalDistance?.quantity ?? null,
    movingS: w.duration.quantity,
    routes: routes.map((r) => r.locations.map((p) => ({
      t: p.date.getTime(), lat: p.latitude, lon: p.longitude, acc: p.horizontalAccuracy,
      ele: p.verticalAccuracy >= 0 ? p.altitude : null,
    }))),
    heart: heart.map((h) => ({ t: h.startDate.getTime(), bpm: h.quantity })),
  };
}

export const health: HealthApi = {
  available: () => {
    try { return isHealthDataAvailable(); } catch { return false; }
  },
  words: {
    name: 'Apple Health',
    unavailable: 'Apple Health is not on this device. You can import files from your watch instead.',
    intro: 'Farlap can work with the Health app on this iPhone. Apple asks you first, and you choose what Farlap may read and save.',
    saveDetail: 'Activities you record in Farlap go to Apple Health too, with their route. They then count in the Health and Fitness apps.',
    sources: 'Workouts from your Apple Watch and other apps',
    sourcesDetail: 'Runs, walks, hikes, rides, swims, rows, ski and skate workouts, with their route and heart rate. Ones you already have are skipped.',
    allow: 'In the Health app, tap your picture, then Apps, then Farlap, and turn on Workouts and Workout Routes.',
  },
  ask: async () => {
    await requestAuthorization({
      toShare: [WorkoutTypeIdentifier, WorkoutRouteTypeIdentifier],
      toRead: [WorkoutTypeIdentifier, WorkoutRouteTypeIdentifier, HEART],
    });
  },
  list: async (since) => {
    const own = currentAppSource().bundleIdentifier;
    const found = await queryWorkoutSamples({
      limit: 0, ascending: true, filter: since == null ? undefined : { date: { startDate: new Date(since) } },
    });
    return found
      .filter((w) => READS.has(w.workoutActivityType) && w.sourceRevision?.source.bundleIdentifier !== own)
      .map((w) => ({ type: w.workoutActivityType, start: w.startDate.getTime(), read: () => read(w) }));
  },
  save: async (w) => {
    const workout = await saveWorkoutSample(w.type as WorkoutActivityType, [], new Date(w.start), new Date(w.end), w.distanceM > 0 ? { distance: w.distanceM } : undefined);
    if (w.places.length < 2) return;
    await workout.saveWorkoutRoute(w.places.map((p) => ({
      date: new Date(p.t), latitude: p.lat, longitude: p.lon, altitude: p.ele, verticalAccuracy: p.eleAcc,
      horizontalAccuracy: p.acc, speed: p.speed, course: p.course,
    })));
  },
};
