import { describe, expect, it } from 'vitest';
import { fromHealth, toHealth, WORKOUT } from '../health';
import { appleTypeOf, CONNECT_TYPES, EXERCISE, fromConnect, routeNeedsConsent, toConnect, type ConnectSession } from '../healthConnect';
import { steady, T0 } from './helpers';

const iso = (t: number) => new Date(t).toISOString();
/** Ten minutes of running north at 3 m/s, as Health Connect hands it over. */
const session = (o: Partial<ConnectSession> = {}): ConnectSession => ({
  exerciseType: EXERCISE.running, startTime: iso(T0), endTime: iso(T0 + 600_000),
  exerciseRoute: {
    type: 'DATA',
    route: steady(600, 3).map((p) => ({ time: iso(p.t), latitude: p.lat, longitude: p.lon, altitude: { inMeters: 40 }, horizontalAccuracy: { inMeters: 5 } })),
  },
  metadata: { id: 'abc', dataOrigin: 'com.example.watch' },
  ...o,
});

describe('Health Connect sports', () => {
  it('become the kinds Farlap reads from Apple Health, and others are left out', () => {
    expect(appleTypeOf(EXERCISE.running)).toBe(WORKOUT.running);
    expect(appleTypeOf(EXERCISE.runningTreadmill)).toBe(WORKOUT.running);
    expect(appleTypeOf(EXERCISE.biking)).toBe(WORKOUT.cycling);
    expect(appleTypeOf(EXERCISE.swimmingPool)).toBe(WORKOUT.swimming);
    // Yoga.
    expect(appleTypeOf(83)).toBeNull();
    expect(CONNECT_TYPES).toContain(EXERCISE.walking);
  });
});

describe('a session from Health Connect', () => {
  it('comes in with its route, the distance of its app, and heart rate', () => {
    const w = fromConnect(session(), { distanceM: 1800, heart: [{ t: T0 + 60_000, bpm: 150 }] })!;
    expect(w).toMatchObject({ type: WORKOUT.running, start: T0, end: T0 + 600_000, distanceM: 1800, movingS: null });
    expect(w.routes[0]).toHaveLength(601);
    const a = fromHealth(w)!;
    expect(a.sport).toBe('run');
    expect(a.points).toHaveLength(601);
    expect(a.points[60]!.hr).toBe(150);
    expect(a.points[0]!.ele).toBe(40);
  });

  it('comes in without a route that Farlap may not read, and counts all its time', () => {
    const s = session({ exerciseRoute: { type: 'CONSENT_REQUIRED', route: [] } });
    expect(routeNeedsConsent(s)).toBe(true);
    const w = fromConnect(s, { distanceM: 1800, heart: [] })!;
    expect(w).toMatchObject({ routes: [], movingS: 600, distanceM: 1800 });
    expect(fromHealth(w)).toMatchObject({ sport: 'run', points: [], summary: { distanceM: 1800, movingS: 600 } });
    expect(routeNeedsConsent(session())).toBe(false);
  });

  it('is left out when Farlap has no sport for it or its times make no sense', () => {
    expect(fromConnect(session({ exerciseType: 83 }), { distanceM: null, heart: [] })).toBeNull();
    expect(fromConnect(session({ startTime: 'never' }), { distanceM: null, heart: [] })).toBeNull();
  });
});

describe('an activity sent to Health Connect', () => {
  const records = (...a: Parameters<typeof toConnect>) => toConnect(...a) as unknown as Record<string, any>[];
  const pts = steady(180, 2);
  const w = toHealth({ id: 'a1', title: 'Morning ride', sport: 'ride', startedAt: T0, elapsedS: 180, distanceM: 360 }, pts);

  it('is a session with its route, and a distance, both named after the activity', () => {
    const [s, d] = records(w, 7) as [Record<string, any>, Record<string, any>];
    expect(s).toMatchObject({
      recordType: 'ExerciseSession', exerciseType: EXERCISE.biking, title: 'Morning ride', startTime: iso(T0),
      metadata: { clientRecordId: 'farlap-session-a1', clientRecordVersion: 7, recordingMethod: 1 },
    });
    expect(s.exerciseRoute.route).toHaveLength(181);
    expect(s.exerciseRoute.route[0]).toEqual({ time: iso(T0), latitude: pts[0]!.lat, longitude: pts[0]!.lon, horizontalAccuracy: { value: 4, unit: 'meters' } });
    expect(d).toMatchObject({ recordType: 'Distance', distance: { value: 360, unit: 'meters' }, metadata: { clientRecordId: 'farlap-distance-a1' } });
  });

  it('keeps every place inside the session, which Health Connect insists on', () => {
    const late = { ...w, end: T0 + 10_000, places: [{ ...w.places[0]!, t: T0 - 5000 }, ...w.places] };
    const s = records(late, 1)[0]!;
    expect(s.exerciseRoute.route).toHaveLength(181);
    expect(Date.parse(s.endTime)).toBe(pts.at(-1)!.t + 1000);
  });

  it('has no distance when it went nowhere, and no route with fewer than two places', () => {
    const still = toHealth({ sport: 'walk', startedAt: T0, elapsedS: 60, distanceM: 0 }, pts.slice(0, 1));
    const made = records(still, 1);
    expect(made).toHaveLength(1);
    expect(made[0]!.exerciseRoute).toBeUndefined();
    expect(made[0]!.metadata.clientRecordId).toBeUndefined();
  });
});
