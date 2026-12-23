import type { HealthWorkout, HealthWorkoutForSaving } from '../core/health';

/** A workout found in Apple Health or Health Connect. Its route and heart rate are read only when needed, because that is slow. */
export interface HealthWorkoutRef {
  /** An Apple Health kind of workout, see WORKOUT in core/health.ts. Health Connect kinds are turned into these. */
  type: number;
  /** Epoch milliseconds. */
  start: number;
  read(): Promise<HealthWorkout>;
}

/** What the screens say about the health app of this phone. */
export interface HealthWords {
  name: string;
  /** Shown where there is no health app to work with. */
  unavailable: string;
  intro: string;
  saveDetail: string;
  sources: string;
  sourcesDetail: string;
  /** How to let Farlap in after saying no. */
  allow: string;
}

/** An error whose message is already written for the person. */
export class HealthProblem extends Error {}

/** The same on every platform: Apple Health on iPhone, Health Connect on Android, nothing elsewhere. */
export interface HealthApi {
  /** False in browsers and on iPads without the Health app. */
  available(): boolean;
  words: HealthWords;
  /**
   * Shows the permission sheet the first time. Apple never tells an app what the
   * person turned off, so there a refusal only shows up as finding nothing.
   */
  ask(): Promise<void>;
  /** Oldest first. Workouts that Farlap saved itself are left out, so nothing comes back twice. */
  list(since: number | null): Promise<HealthWorkoutRef[]>;
  save(w: HealthWorkoutForSaving): Promise<void>;
}
