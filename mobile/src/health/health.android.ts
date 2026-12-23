/**
 * Health Connect on Android. iPhones use health.ios.ts, browsers and tests health.ts.
 * Nothing runs in the background: Farlap only reads or saves while it is in use.
 */
import {
  aggregateRecord, getGrantedPermissions, getSdkStatus, initialize, insertRecords, readRecords, requestPermission,
  SdkAvailabilityStatus, type Permission, type ReadHealthDataHistoryPermission, type RecordResult, type RecordType,
  type WriteExerciseRoutePermission,
} from 'react-native-health-connect';
import { BRAND } from '../config/brand';
import { appleTypeOf, fromConnect, toConnect, type ConnectSession } from '../core/healthConnect';
import { HealthProblem, type HealthApi, type HealthWords } from './types';

const words: HealthWords = {
  name: 'Health Connect',
  unavailable: 'Health Connect is not on this phone. You can import files from your watch instead.',
  intro: 'Farlap can work with Health Connect on this phone. Android asks you first, and you choose what Farlap may read and save.',
  saveDetail: 'Activities you record in Farlap go to Health Connect too, with their route. Other fitness apps you allow can then see them.',
  sources: 'Workouts from your watch and other apps',
  sourcesDetail: 'Runs, walks, hikes, rides, swims, rows, ski and skate workouts, with their distance and heart rate. Health Connect asks about each route from another app on its own, so those routes stay there for now. Ones you already have are skipped.',
  allow: 'Open Health Connect, then App permissions, then Farlap, and allow exercise, distance and heart rate.',
};

const READ: Permission[] = [
  { accessType: 'read', recordType: 'ExerciseSession' },
  { accessType: 'read', recordType: 'Distance' },
  { accessType: 'read', recordType: 'HeartRate' },
];
const WRITE: (Permission | WriteExerciseRoutePermission)[] = [
  { accessType: 'write', recordType: 'ExerciseSession' },
  { accessType: 'write', recordType: 'Distance' },
  { accessType: 'write', recordType: 'ExerciseRoute' },
];
/** Without this, Health Connect only hands over the last 30 days before Farlap was first allowed in. */
const HISTORY: ReadHealthDataHistoryPermission = { accessType: 'read', recordType: 'ReadHealthDataHistory' };

type TimeRangeFilter = Parameters<typeof readRecords>[1]['timeRangeFilter'];

let started = false;

/** Health Connect is part of Android 14 and later. Before that it is an app from Google Play. */
async function start(): Promise<void> {
  if (started) return;
  const status = await getSdkStatus();
  if (status === SdkAvailabilityStatus.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED) {
    throw new HealthProblem('Health Connect needs an update. Update it in Google Play, then try again.');
  }
  if (status !== SdkAvailabilityStatus.SDK_AVAILABLE) {
    throw new HealthProblem('Health Connect is not on this phone yet. Install it from Google Play, then try again.');
  }
  if (!(await initialize())) throw new HealthProblem('Health Connect did not start. Try again in a moment.');
  started = true;
}

/** Stops with words for the person when Farlap is not allowed to do this. */
async function mustHave(needed: readonly (Permission | WriteExerciseRoutePermission)[], doing: string): Promise<void> {
  const granted = await getGrantedPermissions();
  const has = (p: Permission | WriteExerciseRoutePermission) => granted.some((g) => g.accessType === p.accessType && g.recordType === p.recordType);
  // The route is extra: a session without it is still worth having.
  if (!needed.filter((p) => p.recordType !== 'ExerciseRoute').every(has)) throw new HealthProblem(`Farlap is not allowed to ${doing}. ${words.allow}`);
}

/** Every record in the time range, page by page. */
async function readAll<T extends RecordType>(type: T, timeRangeFilter: TimeRangeFilter): Promise<RecordResult<T>[]> {
  const out: RecordResult<T>[] = [];
  let pageToken: string | undefined;
  do {
    const page = await readRecords(type, { timeRangeFilter, ascendingOrder: true, pageSize: 1000, pageToken });
    out.push(...page.records);
    pageToken = page.pageToken || undefined;
  } while (pageToken);
  return out;
}

async function read(s: ConnectSession) {
  const during: TimeRangeFilter = { operator: 'between', startTime: s.startTime, endTime: s.endTime };
  const origin = s.metadata?.dataOrigin;
  const [beats, distanceM] = await Promise.all([
    readAll('HeartRate', during),
    // The distance of the app that made the session. Another app's steps for the same hour would count twice.
    aggregateRecord({ recordType: 'Distance', timeRangeFilter: during, dataOriginFilter: origin ? [origin] : undefined })
      .then((r) => r.DISTANCE?.inMeters ?? null, () => null),
  ]);
  const heart = beats.flatMap((r) => r.samples.map((h) => ({ t: Date.parse(h.time), bpm: h.beatsPerMinute })));
  const w = fromConnect(s, { distanceM: distanceM || null, heart });
  if (!w) throw new Error('Farlap has no sport for this workout.');
  return w;
}

export const health: HealthApi = {
  available: () => true,
  words,
  ask: async () => {
    await start();
    await requestPermission([...READ, ...WRITE, HISTORY]);
  },
  list: async (since) => {
    await start();
    await mustHave(READ.slice(0, 1), 'read your workouts');
    const sessions = await readAll('ExerciseSession', { operator: 'after', startTime: new Date(since ?? 0).toISOString() });
    return sessions
      .filter((s) => appleTypeOf(s.exerciseType) != null && s.metadata?.dataOrigin !== BRAND.appId)
      .map((s) => ({ type: appleTypeOf(s.exerciseType)!, start: Date.parse(s.startTime), read: () => read(s) }))
      .sort((a, b) => a.start - b.start);
  },
  save: async (w) => {
    await start();
    await mustHave(WRITE, 'save to Health Connect');
    await insertRecords(toConnect(w, Date.now()));
  },
};
