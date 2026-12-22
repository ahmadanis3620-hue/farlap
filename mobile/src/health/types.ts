import type { HealthWorkout, HealthWorkoutForSaving } from '../core/health';

/** A workout found in Apple Health. Its route and heart rate are read only when needed, because that is slow. */
export interface HealthWorkoutRef {
  type: number;
  /** Epoch milliseconds. */
  start: number;
  read(): Promise<HealthWorkout>;
}

/** The same on every platform. Only the iPhone has a working one. */
export interface HealthApi {
  /** False on Android, in browsers, and on iPads without the Health app. */
  available(): boolean;
  /**
   * Shows Apple's permission sheet the first time. Apple never tells an app what
   * the person turned off, so a refusal only shows up as finding nothing.
   */
  ask(): Promise<void>;
  /** Oldest first. Workouts that Farlap saved itself are left out, so nothing comes back twice. */
  list(since: number | null): Promise<HealthWorkoutRef[]>;
  save(w: HealthWorkoutForSaving): Promise<void>;
}
