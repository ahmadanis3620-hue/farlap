import { distance } from '../geo';
import type { ImportedActivity } from './types';

/**
 * Fingerprint of an activity: its start to the minute and its length to 100 m.
 * The length comes from the points when there are any, because a GPX file has no
 * other. The same activity saved as GPX and as FIT then gets the same key, unless
 * a value sits right on a rounding edge.
 */
export function importKey(a: Pick<ImportedActivity, 'startedAt' | 'points' | 'summary'>): string {
  let m = 0;
  for (let i = 1; i < a.points.length; i++) {
    if (a.points[i]!.leg === a.points[i - 1]!.leg) m += distance(a.points[i - 1]!, a.points[i]!);
  }
  if (!a.points.length) m = a.summary?.distanceM ?? 0;
  return `${Math.round(a.startedAt / 60_000)}:${Math.round(m / 100)}`;
}
