import { describe, expect, it } from 'vitest';
import { addDays, dailyLoads, goalProgress, nextPeriod, startOfDay, startOfPeriod, sumOf, weekStreak, type Goal } from '../period';
import type { Activity, Sport } from '../types';

/** Local time in Europe/London, which the test runner is set to. */
const local = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const HOUR = 3600_000;

/** In 2026 the clocks go forward on Sunday 29 March and back on Sunday 25 October. */
const FORWARD = local(2026, 3, 29);
const BACK = local(2026, 10, 25);

const activity = (startedAt: number, o: Partial<Pick<Activity, 'sport' | 'distanceM' | 'movingS' | 'climbM'>> = {}) =>
  ({ startedAt, sport: 'run' as Sport, distanceM: 5000, movingS: 1500, climbM: 40, ...o });
const goal = (o: Partial<Goal>): Goal => ({ id: 'g', sport: null, metric: 'distance', period: 'week', target: 20_000, createdAt: 0, ...o });

it('runs in a time zone with clock changes, or these tests prove nothing', () => {
  expect(addDays(FORWARD, 1) - FORWARD).toBe(23 * HOUR);
  expect(addDays(BACK, 1) - BACK).toBe(25 * HOUR);
});

describe('days', () => {
  it('start at local midnight, also when the clocks change', () => {
    expect(startOfDay(local(2026, 6, 15, 23, 59))).toBe(local(2026, 6, 15));
    expect(startOfDay(local(2026, 3, 29, 14))).toBe(FORWARD);
    expect(startOfDay(BACK + 24.5 * HOUR)).toBe(BACK);
    // Just after midnight in summer is still the day before in UTC.
    expect(startOfDay(local(2026, 7, 1, 0, 30))).toBe(local(2026, 7, 1));
  });
  it('are added by the calendar, not by 24 hours', () => {
    expect(addDays(local(2026, 3, 28), 2)).toBe(local(2026, 3, 30));
    expect(addDays(local(2026, 10, 26), -1)).toBe(BACK);
    expect(addDays(local(2026, 12, 31), 1)).toBe(local(2027, 1, 1));
    expect(addDays(local(2028, 2, 28), 1)).toBe(local(2028, 2, 29));
  });
});

describe('periods', () => {
  it('start the week on the day the person chose', () => {
    const wednesday = local(2026, 6, 17, 12);
    expect(startOfPeriod(wednesday, 'week', true)).toBe(local(2026, 6, 15));
    expect(startOfPeriod(wednesday, 'week', false)).toBe(local(2026, 6, 14));
  });
  it('put a Sunday at the end or the start of its week', () => {
    const sunday = local(2026, 6, 21, 18);
    expect(startOfPeriod(sunday, 'week', true)).toBe(local(2026, 6, 15));
    expect(startOfPeriod(sunday, 'week', false)).toBe(local(2026, 6, 21));
    const monday = local(2026, 6, 22);
    expect(startOfPeriod(monday, 'week', true)).toBe(monday);
    expect(startOfPeriod(monday - 1, 'week', true)).toBe(local(2026, 6, 15));
  });
  it('are not thrown off by a week with a clock change', () => {
    for (const change of [FORWARD, BACK]) {
      const monday = addDays(change, -6);
      expect(startOfPeriod(change + 20 * HOUR, 'week', true)).toBe(monday);
      expect(nextPeriod(monday, 'week')).toBe(addDays(change, 1));
      expect(new Date(nextPeriod(monday, 'week')).getHours()).toBe(0);
    }
  });
  it('cover whole months and years', () => {
    expect(startOfPeriod(local(2026, 2, 28, 23), 'month', true)).toBe(local(2026, 2, 1));
    expect(nextPeriod(local(2026, 12, 1), 'month')).toBe(local(2027, 1, 1));
    expect(startOfPeriod(local(2026, 7, 9), 'year', true)).toBe(local(2026, 1, 1));
    expect(nextPeriod(local(2026, 1, 1), 'year')).toBe(local(2027, 1, 1));
  });
  it('reach into the year before when a week does', () => {
    expect(startOfPeriod(local(2027, 1, 1), 'week', true)).toBe(local(2026, 12, 28));
  });
});

describe('totals and goals', () => {
  const now = local(2026, 6, 17, 12);
  const list = [
    activity(local(2026, 6, 14, 23, 59), { distanceM: 9999 }), activity(local(2026, 6, 15), { distanceM: 5000 }),
    activity(local(2026, 6, 17, 7), { distanceM: 8000, sport: 'ride' }), activity(local(2026, 6, 21, 23, 59), { distanceM: 2000 }),
    activity(local(2026, 6, 22), { distanceM: 7777 }),
  ];
  it('adds up a list', () => {
    expect(sumOf(list.slice(1, 3))).toEqual({ distance: 13_000, time: 3000, climb: 80, count: 2 });
    expect(sumOf([])).toEqual({ distance: 0, time: 0, climb: 0, count: 0 });
  });
  it('counts only this week, and only the chosen sport', () => {
    expect(goalProgress(goal({}), list, now, true)).toEqual({ value: 15_000, ratio: 0.75 });
    expect(goalProgress(goal({ sport: 'ride' }), list, now, true).value).toBe(8000);
    expect(goalProgress(goal({ metric: 'count', target: 3 }), list, now, true)).toEqual({ value: 3, ratio: 1 });
    // From Sunday, the late run on the 14th is in and the one on the 21st is out.
    expect(goalProgress(goal({}), list, now, false).value).toBe(22_999);
  });
  it('never fills past the end, and copes with a target of 0', () => {
    expect(goalProgress(goal({ target: 1000 }), list, now, true)).toEqual({ value: 15_000, ratio: 1 });
    expect(goalProgress(goal({ target: 0 }), list, now, true).ratio).toBe(0);
  });
  it('counts the hour that happens twice, and the evening after it, once each', () => {
    const night = [activity(BACK + 1 * HOUR), activity(BACK + 2 * HOUR), activity(BACK + 24.9 * HOUR), activity(BACK + 25 * HOUR)];
    expect(goalProgress(goal({ metric: 'count' }), night, BACK + 5 * HOUR, true).value).toBe(3);
  });
});

describe('streaks', () => {
  const now = local(2026, 6, 17, 12);
  const week = (n: number, day = 2) => addDays(local(2026, 6, 15), -7 * n + day) + 8 * HOUR;

  it('count weeks in a row, however many activities each has', () => {
    expect(weekStreak([week(0), week(1), week(1, 5), week(2), week(4)], now, true)).toBe(3);
  });
  it('survive a week that has only just begun, but not one that was missed', () => {
    expect(weekStreak([week(1), week(2)], now, true)).toBe(2);
    expect(weekStreak([week(2), week(3)], now, true)).toBe(0);
    expect(weekStreak([], now, true)).toBe(0);
  });
  it('last through both clock changes', () => {
    // Late on the last day of the week, where an hour's mistake would land in the next one.
    const before = (first: number) => Array.from({ length: 59 }, (_, n) => new Date(addDays(first, -7 * (n + 1))).setHours(23, 30));
    const sundays = before(local(2026, 6, 21));
    expect(weekStreak(sundays, now, true)).toBe(59);
    expect(weekStreak([...sundays, now], now, true)).toBe(60);
    expect(weekStreak(before(local(2026, 6, 20)), now, false)).toBe(59);
  });
  it('depend on the day the week starts', () => {
    // A Sunday and the Monday after it: two weeks from Monday, one week from Sunday.
    const pair = [local(2026, 6, 14, 9), local(2026, 6, 15, 9)];
    expect(weekStreak(pair, now, true)).toBe(2);
    expect(weekStreak(pair, now, false)).toBe(1);
  });
});

describe('daily loads', () => {
  it('has one entry per day, with rest days as 0', () => {
    const list = [
      { startedAt: local(2026, 6, 10, 7), load: 50 }, { startedAt: local(2026, 6, 10, 19), load: 30 },
      { startedAt: local(2026, 6, 12, 7), load: 70 }, { startedAt: local(2026, 6, 13, 7), load: null },
    ];
    expect(dailyLoads(list, local(2026, 6, 14, 12))).toEqual([
      { day: local(2026, 6, 10), load: 80 }, { day: local(2026, 6, 11), load: 0 }, { day: local(2026, 6, 12), load: 70 },
      { day: local(2026, 6, 13), load: 0 }, { day: local(2026, 6, 14), load: 0 },
    ]);
  });
  it('neither skips nor repeats a day when the clocks change', () => {
    for (const change of [FORWARD, BACK]) {
      const days = dailyLoads([{ startedAt: addDays(change, -3) + HOUR, load: 10 }], addDays(change, 3) + HOUR).map((d) => new Date(d.day).getDate());
      expect(days).toHaveLength(7);
      expect(new Set(days).size).toBe(7);
    }
  });
  it('is empty when nothing has a load', () => {
    expect(dailyLoads([{ startedAt: local(2026, 6, 1), load: null }], local(2026, 6, 2))).toEqual([]);
  });
});
