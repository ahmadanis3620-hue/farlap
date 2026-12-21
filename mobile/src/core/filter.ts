import { distance, isValidLatLon } from './geo';
import { SPORT_INFO, type Sport, type TrackPoint } from './types';

/** Fixes with a worse accuracy than this are ignored, in metres. */
export const MAX_ACCURACY_M = 35;

/** After this many rejected jumps in a row, trust the new place (tunnel, ferry, GPS cold start). */
const JUMPS_BEFORE_TRUST = 5;

/** While standing still, one fix is still kept this often so heart rate and time have samples. */
const KEEPALIVE_S = 60;

/**
 * Movement smaller than this many metres cannot be told apart from GPS wander.
 * The phone's own accuracy estimate is the best guide to how large that is.
 */
export const noiseOf = (acc: number | null | undefined): number => Math.min(15, Math.max(3, acc ?? 5));

/** 'idle' points are stored too, but marked as standing still. */
export type Verdict = 'keep' | 'idle' | 'inaccurate' | 'stale' | 'jump' | 'jitter' | 'invalid';

export interface FilterState {
  last: TrackPoint | null;
  jumps: number;
}

export const newFilterState = (): FilterState => ({ last: null, jumps: 0 });

/**
 * Decides whether a new GPS fix joins the track.
 *
 * Phones report positions that wander while standing still and sometimes leap
 * hundreds of metres. Both inflate distance, so the filter drops fixes that are
 * inaccurate, out of order, impossibly fast, or within the noise of the last one.
 */
export function judge(state: FilterState, p: TrackPoint, sport: Sport): { verdict: Verdict; state: FilterState } {
  if (!isValidLatLon(p) || !Number.isFinite(p.t)) return { verdict: 'invalid', state };
  if (p.acc != null && p.acc > MAX_ACCURACY_M) return { verdict: 'inaccurate', state };

  const last = state.last;
  if (!last) return { verdict: 'keep', state: { last: p, jumps: 0 } };
  // Order is checked before the leg, because a fix delivered late is stale in any leg.
  if (p.t <= last.t) return { verdict: 'stale', state };
  if (last.leg !== p.leg) return { verdict: 'keep', state: { last: p, jumps: 0 } };

  const d = distance(last, p);
  const dt = (p.t - last.t) / 1000;
  if (d / dt > SPORT_INFO[sport].maxSpeed) {
    // Allow for the combined error of both fixes before calling it a jump.
    const slack = (last.acc ?? 5) + (p.acc ?? 5);
    if ((d - slack) / dt > SPORT_INFO[sport].maxSpeed) {
      const jumps = state.jumps + 1;
      if (jumps < JUMPS_BEFORE_TRUST) return { verdict: 'jump', state: { last, jumps } };
      return { verdict: 'keep', state: { last: p, jumps: 0 } };
    }
  }

  // The last stored point stays the reference, so slow movement still adds up
  // until it is larger than the noise. Nobody's distance is lost.
  if (d < noiseOf(p.acc)) {
    return dt < KEEPALIVE_S
      ? { verdict: 'jitter', state: { last, jumps: 0 } }
      : { verdict: 'idle', state: { last: p, jumps: 0 } };
  }
  return { verdict: 'keep', state: { last: p, jumps: 0 } };
}
