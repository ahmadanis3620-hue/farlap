import type { Activity } from './types';

/**
 * Training load for one activity, on a scale where a hard hour is roughly 100.
 *
 * Uses the best information available, in this order:
 *  1. Heart rate: Banister's TRIMP (1991), scaled so that one hour at 88% of
 *     heart-rate reserve scores 100.
 *  2. Perceived effort: Foster's session-RPE (2001), minutes x effort, scaled so
 *     that one hour at effort 7 scores 100.
 * Returns null when neither is known. Guessing would make the trend look more
 * certain than it is.
 */
export function sessionLoad(
  a: Pick<Activity, 'movingS' | 'avgHr' | 'rpe'>, body: { maxHr: number | null; restHr: number | null },
): number | null {
  const minutes = a.movingS / 60;
  if (!(minutes > 0)) return null;
  const { maxHr, restHr } = body;
  if (a.avgHr && maxHr && restHr && maxHr > restHr) {
    const x = Math.max(0, Math.min(1, (a.avgHr - restHr) / (maxHr - restHr)));
    const trimp = (r: number) => r * 0.64 * Math.exp(1.92 * r);
    return Math.round((minutes * trimp(x) * 100) / (60 * trimp(0.88)));
  }
  if (a.rpe) return Math.round((minutes * a.rpe * 100) / (60 * 7));
  return null;
}

export interface FormDay { day: number; load: number; fitness: number; fatigue: number; form: number }

/**
 * Fitness and fatigue trend, from the Banister impulse-response model: two
 * running averages of daily load with time constants of 42 and 7 days. Form is
 * yesterday's fitness minus yesterday's fatigue. `loads` holds one total per day,
 * oldest first, including rest days as 0.
 */
export function formTrend(loads: readonly { day: number; load: number }[]): FormDay[] {
  const kFit = 1 - Math.exp(-1 / 42);
  const kFat = 1 - Math.exp(-1 / 7);
  let fitness = 0;
  let fatigue = 0;
  return loads.map(({ day, load }) => {
    const form = fitness - fatigue;
    fitness += kFit * (load - fitness);
    fatigue += kFat * (load - fatigue);
    return { day, load, fitness, fatigue, form };
  });
}
