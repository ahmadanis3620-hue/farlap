import type { Sport, TrackPoint } from '../types';

/** Totals written by the watch or app. The only numbers there are for indoor activities. */
export interface ImportSummary {
  distanceM?: number;
  movingS?: number;
  elapsedS?: number;
  climbM?: number;
  avgHr?: number;
}

export interface ImportedActivity {
  sport: Sport;
  /** True when the file did not say what sport it was, so it was guessed from the speed. */
  guessedSport?: boolean;
  title: string | null;
  /** Epoch milliseconds. */
  startedAt: number;
  points: TrackPoint[];
  summary?: ImportSummary;
}

/** A file that cannot be used. The message is written for the person who picked it. */
export class ImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImportError';
  }
}

/** Largest activity file, before and after unpacking. */
export const MAX_FILE_BYTES = 60 * 1024 * 1024;
/** A week at one point per second. More than this would not fit in a phone's memory. */
export const MAX_POINTS = 600_000;

export const PROBLEM = {
  damaged: 'This file is damaged or incomplete. Try exporting it again.',
  unknown: 'This is not a GPX, TCX or FIT file.',
  empty: 'There is no activity in this file.',
  noTimes: 'This file has a route but no times, so it cannot be added as an activity.',
  tooLarge: 'This file is too large. The limit is 60 MB.',
  tooLong: 'This activity has too many points to open on a phone.',
} as const;

/** Whatever goes wrong inside a parser, callers only ever see an ImportError. */
export function reading<T>(read: () => T): T {
  try {
    return read();
  } catch (e) {
    if (e instanceof ImportError) throw e;
    throw new ImportError(PROBLEM.damaged);
  }
}
