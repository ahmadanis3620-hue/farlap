/**
 * Guided workouts: a list of steps, such as "run 3 minutes, walk 90 seconds",
 * that the app follows during a recording and announces out loud. Pure data.
 */
import type { Sport, Units } from './types';

/** How hard a step is, in words anyone can judge without a watch. */
export type Effort = 'walk' | 'easy' | 'steady' | 'hard';

export interface Step {
  effort: Effort;
  /** Exactly one of these two is set. */
  seconds?: number;
  metres?: number;
  /** Warm-up and cool-down are said as such. */
  part?: 'warmup' | 'cooldown';
}

export interface Workout {
  /** Stable, so a plan can tell which workout an activity was. */
  id: string;
  title: string;
  steps: Step[];
}

/** Every guided workout is a run: its steps are walks and runs at different efforts. */
export const WORKOUT_SPORTS: readonly Sport[] = ['run', 'trail_run'];

/**
 * The sport to record a guided workout as. A run or trail run stays as it is;
 * anything else, such as the walk or ride recorded last time, becomes a run, so
 * the workout counts in running records and gets its target paces.
 */
export const sportForWorkout = (last: Sport): Sport => (WORKOUT_SPORTS.includes(last) ? last : 'run');

export const EFFORT_INFO: Record<Effort, { label: string; hint: string }> = {
  walk: { label: 'Walk', hint: 'Brisk, but easy to keep up' },
  easy: { label: 'Easy run', hint: 'You can talk in full sentences' },
  steady: { label: 'Steady run', hint: 'Comfortably hard. A few words at a time' },
  hard: { label: 'Fast run', hint: 'Hard, but you could keep it up a little longer' },
};

export const byTime = (effort: Effort, seconds: number, part?: Step['part']): Step => ({ effort, seconds, ...(part ? { part } : {}) });
export const byDistance = (effort: Effort, metres: number, part?: Step['part']): Step => ({ effort, metres, ...(part ? { part } : {}) });
export const repeat = (n: number, ...steps: Step[]): Step[] => Array.from({ length: n }, () => steps).flat();

/** Seconds per kilometre to aim for, by effort. Walking has none. */
export type Paces = Partial<Record<Effort, number>>;

/**
 * Paces from a recent 5 km time, with common coaching ratios: easy runs well
 * slower than 5 km pace, steady runs a little slower, fast repeats a little faster.
 * Null when the time is not believable for a run.
 */
export function pacesFrom5k(seconds: number): Paces | null {
  const perKm = seconds / 5;
  if (!(perKm >= 150 && perKm <= 600)) return null;
  return { easy: perKm * 1.3, steady: perKm * 1.08, hard: perKm * 0.97 };
}

/** "5 minutes 30 seconds per kilometre" or per mile. */
export function sayPace(secPerKm: number, units: Units): string {
  const s = Math.round(units === 'metric' ? secPerKm : secPerKm * 1.609344);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m} ${m === 1 ? 'minute' : 'minutes'}${r ? ` ${r} ${r === 1 ? 'second' : 'seconds'}` : ''} per ${units === 'metric' ? 'kilometre' : 'mile'}`;
}

/** Where a recording is in its workout. Saved with the recording, so it survives a restart. */
export interface WorkoutState {
  workout: Workout;
  /** Paces to aim for, when a recent 5 km time was known at the start. */
  paces?: Paces;
  /** The step now. Equal to the number of steps once all are done. */
  index: number;
  /** Moving time and distance when this step began. */
  fromS: number;
  fromM: number;
}

export const startWorkout = (workout: Workout, paces?: Paces | null): WorkoutState => ({ workout, index: 0, fromS: 0, fromM: 0, ...(paces ? { paces } : {}) });

export const isDone = (w: WorkoutState): boolean => w.index >= w.workout.steps.length;

/** What is left of the step now, in its own measure. */
export function leftInStep(w: WorkoutState, movingS: number, distanceM: number): { seconds?: number; metres?: number } {
  const step = w.workout.steps[w.index];
  if (!step) return {};
  return step.seconds != null ? { seconds: Math.max(0, step.seconds - (movingS - w.fromS)) } : { metres: Math.max(0, (step.metres ?? 0) - (distanceM - w.fromM)) };
}

/**
 * Moves on past every step that is finished. A step ends at the moment its time or
 * distance is reached, so the next one starts there and not at the next update.
 * Returns the steps that began, so each can be announced.
 */
export function advance(w: WorkoutState, movingS: number, distanceM: number): { state: WorkoutState; began: number[] } {
  let s = w;
  const began: number[] = [];
  for (;;) {
    const step = s.workout.steps[s.index];
    if (!step) break;
    let endS: number;
    let endM: number;
    if (step.seconds != null) {
      endS = s.fromS + step.seconds;
      if (movingS < endS) break;
      // Distance at the moment the time ran out, from the average speed since the step began.
      const f = movingS > s.fromS ? (endS - s.fromS) / (movingS - s.fromS) : 1;
      endM = s.fromM + f * (distanceM - s.fromM);
    } else {
      endM = s.fromM + (step.metres ?? 0);
      if (distanceM < endM) break;
      const f = distanceM > s.fromM ? (endM - s.fromM) / (distanceM - s.fromM) : 1;
      endS = s.fromS + f * (movingS - s.fromS);
    }
    s = { ...s, index: s.index + 1, fromS: endS, fromM: endM };
    began.push(s.index);
  }
  return { state: s, began };
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** "90 seconds", "3 minutes", "1 minute 30 seconds", for speech and for the screen. */
export function sayTime(seconds: number): string {
  const t = Math.round(seconds);
  const m = Math.floor(t / 60);
  const s = t % 60;
  if (!m) return plural(s, 'second');
  if (m < 2 && s) return plural(t, 'second');
  return s ? `${plural(m, 'minute')} ${plural(s, 'second')}` : plural(m, 'minute');
}

/** "400 metres", "1.5 kilometres", or the same in miles. */
export function sayDistance(metres: number, units: Units): string {
  if (units === 'imperial') {
    const mi = metres / 1609.344;
    if (mi < 0.5) return plural(Math.round(metres / 0.9144 / 10) * 10, 'yard');
    const v = Math.round(mi * 100) / 100;
    return `${v} ${v === 1 ? 'mile' : 'miles'}`;
  }
  if (metres < 1000) return plural(Math.round(metres), 'metre');
  const km = Math.round(metres / 10) / 100;
  return `${km} ${km === 1 ? 'kilometre' : 'kilometres'}`;
}

/** "Warm up: walk for 5 minutes." */
export function stepText(step: Step, units: Units): string {
  const what = step.effort === 'walk' ? 'Walk' : step.effort === 'easy' ? 'Run easy' : step.effort === 'steady' ? 'Run steady' : 'Run fast';
  const howLong = step.seconds != null ? `for ${sayTime(step.seconds)}` : `for ${sayDistance(step.metres ?? 0, units)}`;
  const part = step.part === 'warmup' ? 'Warm up: ' : step.part === 'cooldown' ? 'Cool down: ' : '';
  return `${part}${part ? what.toLowerCase() : what} ${howLong}.`;
}

/** Said when a step begins. The last fast step and the end are said as such. */
export function spokenStep(w: WorkoutState, units: Units): string {
  const steps = w.workout.steps;
  if (isDone(w)) return 'Workout done. Well done! Keep going as long as you like, or finish when you are ready.';
  const step = steps[w.index]!;
  const workSteps = steps.map((s, i) => ({ s, i })).filter(({ s }) => s.effort !== 'walk' && !s.part);
  const last = workSteps.length > 1 && workSteps.at(-1)!.i === w.index ? 'Last one. ' : '';
  const pace = w.paces?.[step.effort];
  return `${last}${stepText(step, units)}${pace ? ` Aim for ${sayPace(pace, units)}.` : ''}`;
}

/** Total planned time, counting distance steps at the given speeds (m/s) for each effort. */
export function plannedSeconds(steps: readonly Step[], speed: Record<Effort, number> = DEFAULT_SPEED): number {
  return steps.reduce((sum, s) => sum + (s.seconds ?? (s.metres ?? 0) / speed[s.effort]), 0);
}

/** A beginner's speeds, only used to estimate how long a workout takes. */
export const DEFAULT_SPEED: Record<Effort, number> = { walk: 1.5, easy: 2.6, steady: 3.0, hard: 3.5 };

const SHORT: Record<Effort, string> = { walk: 'walk', easy: 'run', steady: 'steady', hard: 'fast' };

/** Short summary for lists, like "Run 1 min, walk 2 min, 8 times". */
export function workoutSummary(steps: readonly Step[], units: Units): string {
  const main = steps.filter((s) => !s.part);
  const short = (s: Step) => {
    const v = s.seconds != null ? (s.seconds % 60 ? `${Math.floor(s.seconds / 60)}:${String(s.seconds % 60).padStart(2, '0')} min` : `${s.seconds / 60} min`) : sayDistance(s.metres ?? 0, units).replace(/kilometres?/, 'km').replace(/metres?/, 'm').replace(/miles?/, 'mi');
    return `${SHORT[s.effort]} ${v}`;
  };
  // Find the shortest block that repeats to make up the main part.
  for (let size = 1; size <= main.length / 2; size++) {
    if (main.length % size) continue;
    const same = main.every((s, i) => JSON.stringify(s) === JSON.stringify(main[i % size]));
    if (same) {
      const text = main.slice(0, size).map(short).join(', ');
      return `${text[0]!.toUpperCase()}${text.slice(1)}, ${main.length / size} times`;
    }
  }
  const text = main.map(short).join(', ');
  return text ? `${text[0]!.toUpperCase()}${text.slice(1)}` : '';
}
