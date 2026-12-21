import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { steady, T0 } from '../../core/__tests__/helpers';
import { deriveActivity } from '../../core/activity';
import { sessionLoad } from '../../core/load';
import { buildTrack } from '../../core/stats';
import type { Activity, TrackPoint } from '../../core/types';
import { getActivity, getTrack, insertActivity } from '../../db/activities';
import { MIGRATIONS } from '../../db/schema';
import { useSettings } from '../../db/settings';
import { domainOf, niceTicks, runsOf } from '../../ui/charts';
import {
  activitySummaries, applyEdit, biggest, cropTrack, EMPTY_MANUAL, fillMissingLoads, goalProgressText, lapRows, legPieces,
  manualText, parseAmount, parseGoalTarget, readManual, saveEdit, stepIndex, type Summary,
} from '../editing';

// Real SQL against the real schema, with Node's SQLite in place of the phone's.
const box = vi.hoisted(() => ({ db: null as unknown, match: null as unknown }));
vi.mock('../../db/database', () => {
  type Args = SQLInputValue[];
  const sql = () => box.db as DatabaseSync;
  const api = {
    getAllAsync: async (q: string, a: Args = []) => sql().prepare(q).all(...a),
    getFirstAsync: async (q: string, a: Args = []) => sql().prepare(q).get(...a) ?? null,
    runAsync: async (q: string, a: Args = []) => sql().prepare(q).run(...a),
  };
  return {
    getDb: async () => api,
    inTransaction: async (work: (db: typeof api) => Promise<unknown>) => {
      sql().exec('BEGIN');
      try {
        const r = await work(api);
        sql().exec('COMMIT');
        return r;
      } catch (e) {
        sql().exec('ROLLBACK');
        throw e;
      }
    },
  };
});
vi.mock('../stretches', () => ({ matchActivity: (id: string) => (box.match as (id: string) => Promise<void>)(id) }));
vi.mock('react-native', () => ({ View: 'View', Platform: { OS: 'ios' } }));
vi.mock('react-native-svg', () => ({ default: 'Svg' }));
vi.mock('../../ui/kit', () => ({}));
vi.mock('../../ui/theme', () => ({}));

const BODY = { maxHr: 190, restHr: 50 };
const NOW = T0 + 86_400_000;

/** 20 minutes at 3 m/s in two legs, with a five minute pause and heart rate. */
const twoLegs = (): TrackPoint[] => [
  ...steady(600, 3, { hr: 150, ele: (i) => 10 + i * 0.05 }),
  ...steady(600, 3, { hr: 160, leg: 1, fromM: 1800, fromS: 900, ele: () => 40 }),
];
const make = (points: TrackPoint[], over: Partial<Activity> = {}): Activity => ({
  ...deriveActivity(points, { id: 'a1', sport: 'run', source: 'recorded', now: T0, startedAt: T0 - 5000, elapsedS: 1520 }).activity, ...over,
});

describe('numbers typed by hand', () => {
  it('reads decimal points and commas, and rejects anything else', () => {
    expect(parseAmount('5.2')).toBe(5.2);
    expect(parseAmount(' 5,2 ')).toBe(5.2);
    expect(parseAmount('')).toBe(0);
    for (const bad of ['-3', '5 km', '1.2.3', '1e5', '.', 'x']) expect(parseAmount(bad)).toBeNull();
  });

  it('accepts a normal entry and converts units', () => {
    const { value, errors } = readManual({ hours: '1', minutes: '5', seconds: '', distance: '10', climb: '100' }, T0, 'run', 'imperial', NOW);
    expect(errors).toEqual({});
    expect(value!.movingS).toBe(3900);
    expect(value!.distanceM).toBeCloseTo(16093.44);
    expect(value!.climbM).toBeCloseTo(30.48);
  });

  it('allows an activity without distance, but not without a duration', () => {
    expect(readManual({ ...EMPTY_MANUAL, minutes: '45' }, T0, 'run', 'metric', NOW).value).toMatchObject({ distanceM: 0, movingS: 2700 });
    expect(readManual({ ...EMPTY_MANUAL, distance: '5' }, T0, 'run', 'metric', NOW).errors.duration).toBeTruthy();
  });

  it('rejects a start in the future, and an end in the future', () => {
    const text = { ...EMPTY_MANUAL, minutes: '30' };
    expect(readManual(text, NOW + 3600_000, 'run', 'metric', NOW).errors.date).toMatch(/future/);
    expect(readManual(text, NOW - 600_000, 'run', 'metric', NOW).errors.date).toMatch(/end in the future/);
    expect(readManual(text, NOW - 1800_000, 'run', 'metric', NOW).errors.date).toBeUndefined();
  });

  it('notices a speed that the sport cannot reach', () => {
    const text = { ...EMPTY_MANUAL, minutes: '30', distance: '40' };
    expect(readManual(text, T0, 'run', 'metric', NOW).errors.distance).toBeTruthy();
    expect(readManual(text, T0, 'ride', 'metric', NOW).errors.distance).toBeUndefined();
  });

  it('shows saved numbers in the form again', () => {
    expect(manualText({ movingS: 3725, distanceM: 10000, climbM: 0 }, 'metric')).toEqual({ hours: '1', minutes: '2', seconds: '5', distance: '10', climb: '' });
  });
});

describe('goals', () => {
  it('never rounds up to a goal that is not reached', () => {
    const goal = { metric: 'distance' as const, target: 30_000 };
    expect(goalProgressText(goal, 29_990, 'metric')).toBe('29.9 of 30 km');
    expect(goalProgressText(goal, 30_000, 'metric')).toBe('30 of 30 km');
    expect(goalProgressText({ metric: 'climb', target: 300 }, 299.9, 'metric')).toBe('299 of 300 m');
    expect(goalProgressText({ metric: 'count', target: 4 }, 3, 'metric')).toBe('3 of 4');
  });
  it('reads targets in the shown unit', () => {
    expect(parseGoalTarget('2.5', 'time', 'metric')).toBe(9000);
    expect(parseGoalTarget('2.5', 'count', 'metric')).toBeNull();
    expect(parseGoalTarget('0', 'distance', 'metric')).toBeNull();
  });
});

describe('tracks', () => {
  it('splits a track at pauses', () => {
    expect(legPieces(twoLegs()).map((p) => p.length)).toEqual([601, 601]);
    expect(legPieces([])).toEqual([]);
  });

  it('measures laps from the presses, without counting the pause', () => {
    const track = buildTrack(twoLegs(), 'run');
    const laps = lapRows(track, [T0 + 200_500, T0 + 700_000]);
    expect(laps).toHaveLength(3);
    expect(laps[0]!.distanceM).toBeCloseTo(601.5, 0);
    expect(laps[0]!.movingS).toBeCloseTo(200.5, 1);
    expect(laps[1]!.movingS).toBeCloseTo(399.5, 1);
    expect(laps.reduce((s, l) => s + l.distanceM, 0)).toBeCloseTo(track.dist[track.dist.length - 1]!, 3);
    expect(laps.reduce((s, l) => s + l.movingS, 0)).toBeCloseTo(1200, 3);
  });
  it('has no laps when Lap was not pressed inside the track', () => {
    expect(lapRows(buildTrack(twoLegs(), 'run'), [])).toEqual([]);
    expect(lapRows(buildTrack(twoLegs(), 'run'), [T0 - 1, T0 + 9_999_999])).toEqual([]);
  });

  it('steps along the track by time and stops at the ends', () => {
    const p = steady(100, 3);
    expect(stepIndex(p, 10, 5)).toBe(15);
    expect(stepIndex(p, 10, -5)).toBe(5);
    expect(stepIndex(p, 2, -5)).toBe(0);
    expect(stepIndex(p, 100, 5)).toBe(100);
    // Across the pause it moves at least one point.
    expect(stepIndex(twoLegs(), 600, 5)).toBe(601);
  });

  it('keeps the points at the crop times and drops laps outside', () => {
    const t = cropTrack({ points: steady(100, 3), laps: [T0 + 5000, T0 + 50_000] }, { fromT: T0 + 10_000, toT: T0 + 60_000 });
    expect(t.points).toHaveLength(51);
    expect(t.laps).toEqual([T0 + 50_000]);
    expect(() => cropTrack({ points: steady(100, 3), laps: [] }, { fromT: T0 + 500, toT: T0 + 900 })).toThrow();
  });
});

describe('applyEdit', () => {
  const points = twoLegs();

  it('leaves the numbers alone when only words change', () => {
    const a = make(points, { load: 42, rpe: 5 });
    const r = applyEdit(a, null, { title: ' Along the canal ', notes: 'Windy' }, BODY, NOW);
    expect(r.activity).toEqual({ ...a, title: 'Along the canal', notes: 'Windy', updatedAt: NOW });
    expect(r.track).toBeNull();
    expect(r.efforts).toBeNull();
  });

  it('works out the load again when the effort changes, and can clear it', () => {
    const a = make([], { source: 'manual', movingS: 3600, rpe: null });
    expect(applyEdit(a, null, { rpe: 7 }, BODY, NOW).activity.load).toBe(100);
    expect(applyEdit({ ...a, rpe: 7, load: 100 }, null, { rpe: null }, BODY, NOW).activity.load).toBeNull();
  });

  it('measures only the part that is left after a crop', () => {
    const a = make(points);
    const r = applyEdit(a, { points, laps: [T0 + 300_000, T0 + 1_400_000] }, { crop: { fromT: T0 + 100_000, toT: T0 + 1_300_000 } }, BODY, NOW);
    expect(r.activity.distanceM).toBeCloseTo(500 * 3 + 400 * 3, 0);
    expect(r.activity.movingS).toBe(900);
    expect(r.activity.startedAt).toBe(T0 + 100_000);
    expect(r.activity.elapsedS).toBe(1200);
    expect(r.activity.preview).not.toBe(a.preview);
    expect(r.activity.load).toBe(sessionLoad(r.activity, BODY));
    expect(r.track!.laps).toEqual([T0 + 300_000]);
    expect(r.efforts!.map((e) => e.key)).toEqual(['400m', '1k', '1mi']);
    expect(r.activity).toMatchObject({ id: a.id, title: a.title, source: 'recorded', createdAt: a.createdAt });
  });

  it('keeps the original start when only the end is cropped', () => {
    const r = applyEdit(make(points), { points, laps: [] }, { crop: { fromT: T0, toT: T0 + 300_000 } }, BODY, NOW);
    expect(r.activity.startedAt).toBe(T0 - 5000);
    expect(r.activity.elapsedS).toBe(305);
  });

  it('does nothing for a crop that keeps everything', () => {
    const r = applyEdit(make(points, { load: 9 }), { points, laps: [] }, { crop: { fromT: T0, toT: T0 + 1_500_000 } }, BODY, NOW);
    expect(r.track).toBeNull();
    expect(r.efforts).toBeNull();
    expect(r.activity.load).toBe(9);
  });

  it('measures again for a new sport and drops running records from a ride', () => {
    const a = make(points);
    const slow = steady(600, 0.7);
    const walked = make(slow, { sport: 'ride' });
    // 0.7 m/s counts as standing still on a bike, but not on a hike.
    expect(applyEdit(walked, { points: slow, laps: [] }, { sport: 'hike' }, BODY, NOW).activity.distanceM).toBeCloseTo(420, 0);
    const ride = applyEdit(a, { points, laps: [] }, { sport: 'ride' }, BODY, NOW);
    expect(ride.efforts).toEqual([]);
    expect(ride.track).toBeNull();
    expect(ride.activity.elapsedS).toBe(a.elapsedS);
  });

  it('keeps totals that the points cannot explain when the sport changes', () => {
    // A treadmill run: the phone lay still, so only the timer knows how long it was.
    const still = Array.from({ length: 31 }, (_, i): TrackPoint => ({ ...steady(1, 0)[0]!, t: T0 + i * 60_000, still: true }));
    const treadmill = make(still, { distanceM: 0, movingS: 1800, elapsedS: 1800 });
    expect(applyEdit(treadmill, { points: still, laps: [] }, { sport: 'walk' }, BODY, NOW).activity).toMatchObject({ distanceM: 0, movingS: 1800, elapsedS: 1800 });
    // An imported file whose watch counted more than its points show.
    const watch = make(points, { source: 'imported', distanceM: 5000, movingS: 1500, climbM: 80 });
    expect(applyEdit(watch, { points, laps: [] }, { sport: 'trail_run' }, BODY, NOW).activity).toMatchObject({ distanceM: 5000, movingS: 1500, climbM: 80 });
  });

  it('shares such totals out over the part that is left after a crop', () => {
    const watch = make(points, { source: 'imported', distanceM: 5000, movingS: 1500 });
    const half = applyEdit(watch, { points, laps: [] }, { crop: { fromT: T0, toT: T0 + 600_000 } }, BODY, NOW).activity;
    expect(half.distanceM).toBeCloseTo(2500, -1);
    expect(half.movingS).toBeCloseTo(750, 0);
  });

  it('keeps an average heart rate from the file when points have none', () => {
    const bare = steady(600, 3);
    const a = make(bare, { avgHr: 144, maxHr: 170 });
    expect(applyEdit(a, { points: bare, laps: [] }, { sport: 'trail_run' }, BODY, NOW).activity).toMatchObject({ avgHr: 144, maxHr: 170 });
    expect(applyEdit(a, { points: bare, laps: [] }, { crop: { fromT: T0, toT: T0 + 60_000 } }, BODY, NOW).activity.avgHr).toBeNull();
  });

  it('gives an empty title the default for the new sport', () => {
    const a = make([], { source: 'manual', movingS: 60, startedAt: T0 });
    expect(applyEdit(a, null, { title: '  ', sport: 'swim' }, BODY, NOW).activity.title).toBe('Morning open-water swim');
  });

  it('changes typed numbers only when there is no route', () => {
    const manual = { startedAt: T0, movingS: 1800, distanceM: 5000, climbM: 20 };
    const typed = make([], { source: 'manual', movingS: 60, rpe: 7, load: 1 });
    expect(applyEdit(typed, null, { manual }, BODY, NOW).activity).toMatchObject({ ...manual, elapsedS: 1800, load: 50 });
    expect(applyEdit(make(points), null, { manual }, BODY, NOW).activity.distanceM).toBeCloseTo(3600, 0);
  });
});

describe('biggest', () => {
  it('finds the longest, the biggest climb, and the best week', () => {
    const day = 86_400_000;
    const one = (id: string, startedAt: number, distanceM: number, climbM: number): Summary =>
      ({ id, startedAt, distanceM, climbM, sport: 'run', movingS: 1, load: null, avgHr: null });
    // T0 is a Monday.
    const list = [one('a', T0, 5000, 10), one('b', T0 + 6 * day, 6000, 0), one('c', T0 + 7 * day, 10_000, 5)];
    const b = biggest(list, true);
    expect(b.longest!.id).toBe('c');
    expect(b.climb!.id).toBe('a');
    expect(b.week!.distanceM).toBe(11_000);
    expect(biggest(list, false).week!.distanceM).toBe(16_000);
    expect(biggest([], true)).toEqual({ longest: null, climb: null, week: null });
  });
});

describe('saving an edit', () => {
  const sql = () => box.db as DatabaseSync;
  const count = (table: string) => (sql().prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
  const points = twoLegs();

  beforeEach(async () => {
    const db = new DatabaseSync(':memory:');
    db.exec('PRAGMA foreign_keys = ON;');
    for (const m of MIGRATIONS) db.exec(m);
    box.db = db;
    box.match = vi.fn(async () => undefined);
    useSettings.setState({ maxHr: 190, restHr: 50 });
    const d = deriveActivity(points, { id: 'a1', sport: 'run', source: 'recorded', now: T0 });
    await insertActivity(d.activity, points, d.efforts, [T0 + 60_000]);
    db.exec(`INSERT INTO stretch VALUES ('s1', 'Bridge', 'run', '', 500, 1); INSERT INTO stretch_effort VALUES ('s1', 'a1', ${T0}, 160);
      UPDATE activity SET sync = 'synced';`);
  });

  it('writes the crop, records, and preview, and matches stretches again', async () => {
    const before = await getActivity('a1');
    expect(await saveEdit('a1', { crop: { fromT: T0 + 100_000, toT: T0 + 400_000 } })).toBe(true);
    const a = (await getActivity('a1'))!;
    expect(a.distanceM).toBeCloseTo(900, 0);
    expect(a.preview).not.toBe(before!.preview);
    const t = await getTrack('a1');
    expect(t.points).toHaveLength(301);
    expect(t.laps).toEqual([]);
    expect(sql().prepare('SELECT key FROM effort').all().map((r) => r.key)).toEqual(['400m']);
    expect(count('stretch_effort')).toBe(0);
    expect(box.match).toHaveBeenCalledWith('a1');
    expect(sql().prepare('SELECT sync FROM activity').get()!.sync).toBe('dirty');
  });

  it('keeps records and stretch times when only the title changes', async () => {
    await saveEdit('a1', { title: 'New name', rpe: 6 });
    expect((await getActivity('a1'))).toMatchObject({ title: 'New name', rpe: 6 });
    expect(count('stretch_effort')).toBe(1);
    expect(count('effort')).toBeGreaterThan(1);
    expect(box.match).not.toHaveBeenCalled();
  });

  it('changes nothing when one write fails', async () => {
    const before = await getActivity('a1');
    sql().exec("CREATE TRIGGER stop BEFORE DELETE ON stretch_effort BEGIN SELECT RAISE(ABORT, 'disk full'); END;");
    await expect(saveEdit('a1', { sport: 'walk' })).rejects.toThrow('disk full');
    expect(await getActivity('a1')).toEqual(before);
    expect((await getTrack('a1')).points).toHaveLength(points.length);
    expect(count('stretch_effort')).toBe(1);
  });

  it('says so when only the stretch matching failed', async () => {
    box.match = vi.fn(async () => { throw new Error('no'); });
    expect(await saveEdit('a1', { sport: 'walk' })).toBe(false);
    expect((await getActivity('a1'))!.sport).toBe('walk');
  });

  it('fills in loads only where heart rate allows it', async () => {
    const plain = deriveActivity([], { id: 'a2', sport: 'swim', source: 'manual', now: T0 }).activity;
    await insertActivity({ ...plain, movingS: 600 }, [], []);
    await fillMissingLoads();
    const load = new Map((await activitySummaries()).map((s) => [s.id, s.load]));
    expect(load.get('a1')).toBeGreaterThan(10);
    expect(load.get('a2')).toBeNull();
  });
});

describe('chart scales', () => {
  it('uses round steps, and clock steps for time', () => {
    expect(niceTicks(0, 100)).toEqual([0, 50, 100]);
    expect(niceTicks(0, 7.3)).toEqual([0, 2, 4, 6]);
    expect(niceTicks(270, 390, 4, true)).toEqual([270, 300, 330, 360, 390]);
  });
  it('widens a flat line instead of exaggerating it', () => {
    expect(domainOf([12, 13, 12], { minSpan: 30 })).toEqual([0, 30]);
    expect(domainOf([null, null])).toBeNull();
    expect(domainOf([-5, -6], { zero: true })![1]).toBeCloseTo(0);
  });
  it('is not stretched by a few extreme values', () => {
    const pace = [...Array.from({ length: 98 }, (_, i) => 300 + (i % 20)), 3000, 60];
    const [lo, hi] = domainOf(pace, { trim: true, time: true, minSpan: 60 })!;
    expect(lo).toBeGreaterThan(200);
    expect(hi).toBeLessThan(400);
  });
  it('breaks the line at missing values', () => {
    const p = [1, 2, null, 4, null, null, 7].map((y, x) => ({ x, y }));
    expect(runsOf(p).map((r) => r.map((q) => q.x))).toEqual([[0, 1], [3], [6]]);
  });
});
