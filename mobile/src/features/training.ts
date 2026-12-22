/** Training plans and guided workouts, as the person uses them. */
import { dayStart, findWorkout, type Plan, type PlanKind } from '../core/plans';
import { isDone, type WorkoutState } from '../core/workout';
import { saveSettings, useSettings } from '../db/settings';

/** Sets of training days to choose from, 0 for Sunday. Each leaves a rest day between most runs. */
export const DAY_SETS: readonly number[][] = [[1, 3, 6], [2, 4, 0], [1, 4, 6], [2, 5, 0], [3, 5, 0]];

export async function startPlan(kind: PlanKind, days: number[], now = Date.now()): Promise<void> {
  const plan: Plan = { kind, startedAt: dayStart(now), days, done: [] };
  await saveSettings({ plan });
}

export const endPlan = (): Promise<void> => saveSettings({ plan: null });

export async function setDone(id: string, done: boolean): Promise<void> {
  const plan = useSettings.getState().plan;
  if (!plan) return;
  const rest = plan.done.filter((x) => x !== id);
  await saveSettings({ plan: { ...plan, done: done ? [...rest, id] : rest } });
}

/**
 * After a recording with a plan workout is saved, it counts as done when at least
 * half of its steps were reached. Less than that is a run, but not the workout.
 */
export async function noteWorkout(w: WorkoutState | null | undefined): Promise<void> {
  const plan = useSettings.getState().plan;
  if (!w || !plan || !w.workout.id.startsWith(`${plan.kind}-`)) return;
  if (isDone(w) || w.index >= w.workout.steps.length / 2) await setDone(w.workout.id, true);
}

export { findWorkout };
