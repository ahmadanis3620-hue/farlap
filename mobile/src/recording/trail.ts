import type { TrackPoint } from '../core/types';

/** The older part of the route on screen is sent to the map again once per this many points. */
export const TRAIL_STEP = 100;

/** Splits points into one line per leg, so pauses are not drawn. */
export function legsOf(points: readonly TrackPoint[]): TrackPoint[][] {
  const out: TrackPoint[][] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last && last[0]!.leg === p.leg) last.push(p);
    else out.push([p]);
  }
  return out;
}

/**
 * The route on screen in two parts. `head` keeps the same array until another
 * TRAIL_STEP points have been stored, so the map receives it again only then.
 * `tail` is the newest stretch, at most TRAIL_STEP + 1 points, and changes with every
 * point. Sending the whole route for every point would send about n² / 2 points
 * over a recording of n points.
 */
export interface Trail {
  cut: number;
  head: TrackPoint[][];
  tail: TrackPoint[][];
  /** The points the head was made from, to notice a new recording. */
  first: TrackPoint | undefined;
  atCut: TrackPoint | undefined;
}

export function trailOf(points: readonly TrackPoint[], prev: Trail | null): Trail {
  const cut = Math.max(0, Math.floor((points.length - 1) / TRAIL_STEP) * TRAIL_STEP);
  const first = points[0];
  const atCut = points[cut];
  const same = prev != null && prev.cut === cut && prev.first === first && prev.atCut === atCut;
  // The tail starts at the head's last point, so the two meet without a gap.
  return { cut, first, atCut, head: same ? prev.head : legsOf(points.slice(0, cut + 1)), tail: legsOf(points.slice(cut)) };
}
