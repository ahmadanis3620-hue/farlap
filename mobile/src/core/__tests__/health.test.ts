import { describe, expect, it } from 'vitest';
import { distance } from '../geo';
import { fromHealth, healthWorkoutType, PAUSE_MS, READ_TYPES, sportFromHealth, toHealth, WORKOUT, type HealthPlace, type HealthWorkout } from '../health';
import { SPORTS, type TrackPoint } from '../types';
import { steady, T0 } from './helpers';

const places = (pts: TrackPoint[]): HealthPlace[] => pts.map((p) => ({ t: p.t, lat: p.lat, lon: p.lon, ele: p.ele ?? null, acc: 5 }));
const beats = (from: number, to: number, bpm: number, everyMs = 5000) =>
  Array.from({ length: Math.floor((to - from) / everyMs) + 1 }, (_, i) => ({ t: from + i * everyMs, bpm }));

function workout(o: Partial<HealthWorkout> = {}): HealthWorkout {
  return { type: WORKOUT.running, start: T0, end: T0 + 600_000, distanceM: 1800, movingS: 600, routes: [places(steady(600, 3))], heart: beats(T0, T0 + 600_000, 140), ...o };
}

describe('Apple Health sports', () => {
  it('maps every Farlap sport to a workout that comes back as the same kind', () => {
    for (const sport of SPORTS) {
      const back = sportFromHealth(healthWorkoutType(sport));
      expect(back, sport).not.toBeNull();
      expect(healthWorkoutType(back!)).toBe(healthWorkoutType(sport));
    }
    expect(sportFromHealth(WORKOUT.running)).toBe('run');
    expect(sportFromHealth(WORKOUT.snowboarding)).toBe('ski');
  });
  it('leaves out workouts Farlap has no sport for', () => {
    // 50 is yoga, 20 is strength training.
    expect(sportFromHealth(50)).toBeNull();
    expect(READ_TYPES).not.toContain(20);
    expect(fromHealth(workout({ type: 50 }))).toBeNull();
  });
});

describe('a workout from Apple Health', () => {
  it('becomes an activity with its route, heart rate and totals', () => {
    const a = fromHealth(workout())!;
    expect(a).toMatchObject({ sport: 'run', title: null, startedAt: T0, summary: { distanceM: 1800, movingS: 600, elapsedS: 600, avgHr: 140 } });
    expect(a.guessedSport).toBeUndefined();
    expect(a.points).toHaveLength(601);
    expect(a.points.every((p) => p.hr === 140 && p.leg === 0)).toBe(true);
  });
  it('starts a new leg after a pause, so the gap is not counted', () => {
    const first = steady(300, 3);
    const after = steady(300, 3, { fromS: 300 + PAUSE_MS / 1000 + 60, fromM: 2000 });
    const a = fromHealth(workout({ routes: [places([...first, ...after])] }))!;
    expect(new Set(a.points.map((p) => p.leg))).toEqual(new Set([0, 1]));
    expect(a.points[301]!.leg).toBe(1);
    // A short gap is a slow GPS, not a pause.
    const shortGap = steady(300, 3, { fromS: 320, fromM: 960 });
    expect(new Set(fromHealth(workout({ routes: [places([...first, ...shortGap])] }))!.points.map((p) => p.leg))).toEqual(new Set([0]));
  });
  it('gives each route its own leg', () => {
    const a = fromHealth(workout({ routes: [places(steady(100, 3)), places(steady(100, 3, { fromS: 110, fromM: 330 }))] }))!;
    expect(a.points.at(-1)!.leg).toBe(1);
  });
  it('drops places the phone was unsure of, and heart rates far from any place', () => {
    const route = places(steady(100, 3));
    route[10] = { ...route[10]!, acc: -1 };
    route[20] = { ...route[20]!, acc: 500 };
    const a = fromHealth(workout({ routes: [route], heart: [{ t: T0 + 50_000, bpm: 150 }] }))!;
    expect(a.points).toHaveLength(99);
    expect(a.points.find((p) => p.t === T0 + 50_000)!.hr).toBe(150);
    expect(a.points.find((p) => p.t === T0)!.hr).toBeUndefined();
  });
  it('keeps a treadmill run without a route by its totals', () => {
    const a = fromHealth(workout({ routes: [], heart: [] }))!;
    expect(a.points).toEqual([]);
    expect(a.summary).toEqual({ distanceM: 1800, movingS: 600, elapsedS: 600 });
  });
  it('ignores a workout with nothing in it, or that ends before it starts', () => {
    expect(fromHealth(workout({ routes: [], distanceM: null, movingS: null, heart: [] }))).toBeNull();
    expect(fromHealth(workout({ end: T0 }))).toBeNull();
  });
});

describe('an activity sent to Apple Health', () => {
  it('has the sport, times, distance and the route with speed and direction', () => {
    const pts = [...steady(60, 3), ...steady(60, 3, { fromS: 120, fromM: 400, leg: 1 })];
    pts[5] = { ...pts[5]!, ele: 12 };
    const w = toHealth({ sport: 'trail_run', startedAt: T0, elapsedS: 180, distanceM: 360 }, pts);
    expect(w).toMatchObject({ type: WORKOUT.running, start: T0, end: T0 + 180_000, distanceM: 360 });
    expect(w.places).toHaveLength(pts.length);
    expect(w.places[0]).toMatchObject({ speed: -1, course: -1, eleAcc: -1, acc: 4 });
    expect(w.places[1]!.speed).toBeCloseTo(3, 1);
    // Due north.
    expect(w.places[1]!.course).toBeCloseTo(0, 0);
    expect(w.places[5]).toMatchObject({ ele: 12, eleAcc: 10 });
    // The first place after a pause has no speed, because the gap is not movement.
    expect(w.places[61]).toMatchObject({ speed: -1, course: -1 });
    expect(distance(pts[60]!, pts[61]!)).toBeGreaterThan(100);
  });
  it('never ends before its last place, or before it starts', () => {
    expect(toHealth({ sport: 'walk', startedAt: T0, elapsedS: 10, distanceM: 0 }, steady(60, 1)).end).toBe(T0 + 60_000);
    expect(toHealth({ sport: 'walk', startedAt: T0, elapsedS: 0, distanceM: 0 }, []).end).toBe(T0 + 1000);
  });
});
