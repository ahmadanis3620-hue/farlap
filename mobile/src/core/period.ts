import type { Activity, Sport } from './types';

/** Calendar maths in the phone's own time zone. */
export type Period = 'week' | 'month' | 'year';
export type Metric = 'distance' | 'time' | 'climb' | 'count';

export interface Goal { id: string; sport: Sport | null; metric: Metric; period: Period; target: number; createdAt: number }

export function startOfDay(t: number): number {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** Adds calendar days, so days with a clock change still count as one day. */
export function addDays(t: number, n: number): number {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime();
}

export function startOfPeriod(t: number, period: Period, mondayFirst: boolean): number {
  const d = new Date(t);
  if (period === 'year') return new Date(d.getFullYear(), 0, 1).getTime();
  if (period === 'month') return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  const back = mondayFirst ? (d.getDay() + 6) % 7 : d.getDay();
  return addDays(t, -back);
}

export function nextPeriod(start: number, period: Period): number {
  const d = new Date(start);
  if (period === 'year') return new Date(d.getFullYear() + 1, 0, 1).getTime();
  if (period === 'month') return new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
  return addDays(start, 7);
}

type Counted = Pick<Activity, 'sport' | 'startedAt' | 'distanceM' | 'movingS' | 'climbM'>;

export interface Sum { distance: number; time: number; climb: number; count: number }

export function sumOf(list: readonly Counted[]): Sum {
  return list.reduce<Sum>((s, a) => ({
    distance: s.distance + a.distanceM, time: s.time + a.movingS, climb: s.climb + a.climbM, count: s.count + 1,
  }), { distance: 0, time: 0, climb: 0, count: 0 });
}

/** Progress in the period that contains `now`. `value` and `target` share a unit: metres, seconds, or a count. */
export function goalProgress(goal: Goal, list: readonly Counted[], now: number, mondayFirst: boolean): { value: number; ratio: number } {
  const from = startOfPeriod(now, goal.period, mondayFirst);
  const to = nextPeriod(from, goal.period);
  const value = sumOf(list.filter((a) => a.startedAt >= from && a.startedAt < to && (!goal.sport || a.sport === goal.sport)))[goal.metric];
  return { value, ratio: goal.target > 0 ? Math.min(1, value / goal.target) : 0 };
}

/**
 * Weeks in a row with at least one activity. An empty current week does not
 * break the streak, because it is not over yet.
 */
export function weekStreak(startTimes: readonly number[], now: number, mondayFirst: boolean): number {
  const weeks = new Set(startTimes.map((t) => startOfPeriod(t, 'week', mondayFirst)));
  let w = startOfPeriod(now, 'week', mondayFirst);
  if (!weeks.has(w)) w = addDays(w, -7);
  let n = 0;
  while (weeks.has(w)) { n++; w = addDays(w, -7); }
  return n;
}

/** One entry per day from the first load to today, with 0 on rest days. For formTrend(). */
export function dailyLoads(list: readonly Pick<Activity, 'startedAt' | 'load'>[], now: number): { day: number; load: number }[] {
  const byDay = new Map<number, number>();
  for (const a of list) if (a.load != null) {
    const d = startOfDay(a.startedAt);
    byDay.set(d, (byDay.get(d) ?? 0) + a.load);
  }
  if (!byDay.size) return [];
  const out: { day: number; load: number }[] = [];
  const today = startOfDay(now);
  for (let d = Math.min(...byDay.keys()); d <= today; d = addDays(d, 1)) out.push({ day: d, load: byDay.get(d) ?? 0 });
  return out;
}
