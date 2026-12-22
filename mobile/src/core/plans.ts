/**
 * Training plans: weeks of guided workouts towards one goal. Our own progressions,
 * built from common coaching ideas: mostly easy running, one faster session and
 * one longer run a week, and a lighter last week. Pure data.
 */
import { byDistance, byTime, repeat, type Step, type Workout } from './workout';

export type PlanKind = 'start' | '5k' | '10k' | 'half';
export const PLAN_KINDS: readonly PlanKind[] = ['start', '5k', '10k', 'half'];

export interface PlanInfo {
  title: string;
  /** Who it is for, in one sentence. */
  forWho: string;
  goal: string;
  weeks: number;
}

export const PLAN_INFO: Record<PlanKind, PlanInfo> = {
  start: { title: 'Start running', forWho: 'For you if you do not run yet, or not for a long time.', goal: 'Run 30 minutes without stopping', weeks: 8 },
  '5k': { title: 'Faster 5K', forWho: 'For you if you can run for 25 minutes already.', goal: 'Run your best 5 km', weeks: 6 },
  '10k': { title: '10K', forWho: 'For you if you can run 5 km already.', goal: 'Run 10 km', weeks: 8 },
  half: { title: 'Half marathon', forWho: 'For you if you can run 10 km already.', goal: 'Run 21.1 km', weeks: 10 },
};

/** Workouts in a plan week. Days between them are for rest. */
export const PER_WEEK = 3;

export interface PlanWorkout extends Workout {
  /** From 1. */
  week: number;
  /** From 1 to PER_WEEK. */
  n: number;
}

const warm = (min: number, effort: 'walk' | 'easy' = 'easy') => byTime(effort, min * 60, 'warmup');
const cool = (min: number, effort: 'walk' | 'easy' = 'easy') => byTime(effort, min * 60, 'cooldown');
const min = (m: number) => m * 60;

function startPlan(): Step[][][] {
  // Run and walk minutes for each week, repeated to about 25 minutes.
  const blocks: [number, number, number][] = [[8, 1, 2], [7, 1.5, 2], [6, 2, 1.5], [5, 3, 1.5], [4, 5, 1.5], [3, 8, 1.5], [2, 12, 1.5]];
  const weeks = blocks.map(([n, run, walk]) => {
    const day = [warm(5, 'walk'), ...repeat(n, byTime('easy', min(run)), byTime('walk', min(walk))), cool(5, 'walk')];
    return [day, day, day];
  });
  weeks.push([20, 25, 30].map((m) => [warm(5, 'walk'), byTime('easy', min(m)), cool(5, 'walk')]));
  return weeks;
}

/** One faster session, one steady run and one long easy run a week. The last week is lighter and ends with the goal. */
function racePlan(o: {
  reps: number[]; repM: number; recoverS: number; steady: number[]; long: number[]; raceM: number;
}): Step[][][] {
  return o.long.map((longMin, w) => {
    const last = w === o.long.length - 1;
    const fast = [warm(10), ...repeat(o.reps[w]!, byDistance('hard', o.repM), byTime('walk', o.recoverS)), cool(5)];
    const steady = [warm(10), byTime('steady', min(o.steady[w]!)), cool(5)];
    const third = last ? [warm(10), byDistance('hard', o.raceM), cool(5, 'walk')] : [byTime('easy', min(longMin))];
    return [fast, steady, third];
  });
}

const STEPS: Record<PlanKind, () => Step[][][]> = {
  start: startPlan,
  '5k': () => racePlan({ reps: [4, 5, 6, 6, 8, 4], repM: 400, recoverS: 90, steady: [8, 10, 12, 15, 18, 8], long: [25, 28, 30, 33, 35, 0], raceM: 5000 }),
  '10k': () => racePlan({ reps: [3, 4, 4, 5, 5, 6, 6, 3], repM: 800, recoverS: 120, steady: [10, 12, 14, 16, 18, 20, 22, 10], long: [35, 40, 45, 50, 55, 60, 65, 0], raceM: 10_000 }),
  half: () => racePlan({
    reps: [3, 3, 4, 4, 5, 5, 6, 6, 5, 3], repM: 1000, recoverS: 120, steady: [15, 18, 20, 22, 25, 28, 30, 32, 25, 12],
    long: [50, 55, 60, 70, 75, 85, 90, 100, 80, 0], raceM: 21_097.5,
  }),
};

function titleOf(kind: PlanKind, week: number, n: number, steps: Step[], weeks: number): string {
  if (kind === 'start') return week === weeks ? `Run ${steps[1]!.seconds! / 60} minutes` : `Week ${week}, run ${n}`;
  if (week === weeks && n === PER_WEEK) return `Race day: ${PLAN_INFO[kind].goal.replace(/^Run (your best )?/, '')}`;
  return n === 1 ? 'Fast repeats' : n === 2 ? 'Steady run' : 'Long easy run';
}

/** Every workout of a plan, week by week. */
export function planWorkouts(kind: PlanKind): PlanWorkout[] {
  const weeks = STEPS[kind]();
  return weeks.flatMap((days, w) => days.map((steps, d) => ({
    id: `${kind}-${w + 1}-${d + 1}`, week: w + 1, n: d + 1, steps, title: titleOf(kind, w + 1, d + 1, steps, weeks.length),
  })));
}

/** A plan the person follows. Saved in the settings. */
export interface Plan {
  kind: PlanKind;
  /** Local midnight of the first day, epoch ms. */
  startedAt: number;
  /** Days of the week to train on, 0 for Sunday. */
  days: number[];
  /** Ids of finished workouts. */
  done: string[];
}

const DAY_MS = 24 * 3600_000;

/** Local midnight of the day `t` falls on. */
export function dayStart(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/**
 * The suggested day for each workout: the training days from the start, in order.
 * They only suggest. The next workout is always the first one not done, so a
 * missed day never leaves a gap.
 */
export function schedule(plan: Plan): { workout: PlanWorkout; day: number }[] {
  const all = planWorkouts(plan.kind);
  const days = new Set(plan.days.length ? plan.days : [1, 3, 6]);
  const out: { workout: PlanWorkout; day: number }[] = [];
  // Stepping by the calendar, not by 24 hours, so a change of clocks does not shift a day.
  const d = new Date(dayStart(plan.startedAt));
  for (let i = 0; out.length < all.length && i < 400; i++) {
    if (days.has(d.getDay())) out.push({ workout: all[out.length]!, day: d.getTime() });
    d.setDate(d.getDate() + 1);
  }
  return out;
}

export function nextWorkout(plan: Plan): PlanWorkout | null {
  const done = new Set(plan.done);
  return planWorkouts(plan.kind).find((w) => !done.has(w.id)) ?? null;
}

export function findPlanWorkout(id: string): PlanWorkout | null {
  const kind = PLAN_KINDS.find((k) => id.startsWith(`${k}-`));
  return kind ? planWorkouts(kind).find((w) => w.id === id) ?? null : null;
}

/** Days until the suggested day of a workout: 0 today, negative when it is overdue. */
export const daysUntil = (day: number, now: number): number => Math.round((dayStart(day) - dayStart(now)) / DAY_MS);

/** Single workouts to do any time, outside a plan. */
export const LIBRARY: readonly Workout[] = [
  { id: 'lib-runwalk', title: 'Run and walk', steps: [warm(5, 'walk'), ...repeat(10, byTime('easy', 60), byTime('walk', 60)), cool(5, 'walk')] },
  { id: 'lib-easy30', title: 'Easy 30 minutes', steps: [byTime('easy', min(30))] },
  { id: 'lib-400s', title: '400 m repeats', steps: [warm(10), ...repeat(6, byDistance('hard', 400), byTime('walk', 90)), cool(5)] },
  { id: 'lib-1k', title: '1 km repeats', steps: [warm(10), ...repeat(4, byDistance('hard', 1000), byTime('walk', 120)), cool(5)] },
  { id: 'lib-steady20', title: 'Steady 20 minutes', steps: [warm(10), byTime('steady', min(20)), cool(5)] },
  { id: 'lib-pyramid', title: 'Pyramid', steps: [warm(10), ...[1, 2, 3, 2, 1].flatMap((m) => [byTime('hard', min(m)), byTime('walk', min(m) / 2 + 30)]), cool(5)] },
  { id: 'lib-long60', title: 'Long easy hour', steps: [byTime('easy', min(60))] },
];

export function findWorkout(id: string): Workout | null {
  return LIBRARY.find((w) => w.id === id) ?? findPlanWorkout(id);
}
