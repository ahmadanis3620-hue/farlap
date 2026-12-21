import { isValidLatLon } from '../geo';
import type { Sport, TrackPoint } from '../types';
import { guessSport, medianSpeed } from './sport';
import { ImportError, MAX_POINTS, PROBLEM, type ImportedActivity, type ImportSummary } from './types';

/** What a parser read for one point. Null means the file did not have it. */
export interface RawPoint {
  t: number | null; lat: number | null; lon: number | null;
  ele: number | null; hr: number | null; cad: number | null; pwr: number | null;
}
export const newRawPoint = (): RawPoint => ({ t: null, lat: null, lon: null, ele: null, hr: null, cad: null, pwr: null });

/** Devices without a clock write 1970 or 1980. Anything outside these years is not a real time. */
const FIRST_T = Date.UTC(1985, 0, 1);
const LAST_T = Date.UTC(2100, 0, 1);
export const isRealTime = (t: number | null): t is number => t !== null && t > FIRST_T && t < LAST_T;

const inRange = (v: number | null, min: number, max: number): v is number => v !== null && v >= min && v <= max;

/** Collects points for one activity and puts them in a state the rest of the app can rely on. */
export class TrackBuilder {
  /** Points that had a position, whether or not they had a time. */
  placed = 0;
  private legs: TrackPoint[][] = [];
  private count = 0;
  /** Set while the next point may start a new leg. */
  private joinWithinMs: number | null = null;

  get firstT(): number | null { return this.legs[0]?.[0]?.t ?? null; }
  get lastT(): number | null { return this.legs.at(-1)?.at(-1)?.t ?? null; }

  /** The next point starts a new leg, unless it follows within `joinWithinMs`. */
  startLeg(joinWithinMs = -1): void { this.joinWithinMs = joinWithinMs; }

  add(p: RawPoint): void {
    const { t, lat, lon } = p;
    // Exactly 0, 0 is what devices write before they know where they are.
    if (lat === null || lon === null || !isValidLatLon({ lat, lon }) || (lat === 0 && lon === 0)) return;
    this.placed++;
    if (!isRealTime(t)) return;
    this.countUp(1);
    const wait = this.lastT === null ? Infinity : t - this.lastT;
    if (!this.legs.length || (this.joinWithinMs !== null && !(wait >= 0 && wait <= this.joinWithinMs))) this.legs.push([]);
    this.joinWithinMs = null;
    const point: TrackPoint = { t: Math.round(t), lat, lon, leg: 0 };
    if (inRange(p.ele, -500, 20_000)) point.ele = p.ele;
    if (inRange(p.hr, 20, 250)) point.hr = Math.round(p.hr);
    if (inRange(p.cad, 0, 254)) point.cad = Math.round(p.cad);
    if (inRange(p.pwr, 0, 5000)) point.pwr = Math.round(p.pwr);
    this.legs[this.legs.length - 1]!.push(point);
  }

  append(other: TrackBuilder): void {
    this.countUp(other.count);
    for (const leg of other.legs) this.legs.push(leg);
  }

  private countUp(n: number): void {
    this.count += n;
    if (this.count > MAX_POINTS) throw new ImportError(PROBLEM.tooLong);
  }

  /** In time order, with no time used twice, and legs numbered from 0. */
  points(): TrackPoint[] {
    const legs = [...this.legs];
    for (const leg of legs) if (leg.some((p, i) => i > 0 && p.t < leg[i - 1]!.t)) leg.sort((a, b) => a.t - b.t);
    legs.sort((a, b) => a[0]!.t - b[0]!.t);
    const out: TrackPoint[] = [];
    let n = -1;
    for (const leg of legs) {
      let fresh = true;
      for (const p of leg) {
        if (out.length && p.t <= out[out.length - 1]!.t) continue;
        if (fresh) { n++; fresh = false; }
        p.leg = n;
        out.push(p);
      }
    }
    return out;
  }
}

/** Null when there is nothing in it worth keeping. */
export function finishActivity(o: {
  sport: Sport | null; title: string | null; points: TrackPoint[]; startedAt?: number | null; summary?: ImportSummary;
}): ImportedActivity | null {
  const summary: ImportSummary = {};
  for (const [key, max] of [['distanceM', 1e7], ['movingS', 1e7], ['elapsedS', 1e7], ['climbM', 1e5], ['avgHr', 250]] as const) {
    const v = o.summary?.[key];
    if (v != null && v > 0 && v <= max) summary[key] = v;
  }
  const points = o.points.length > 1 ? o.points : [];
  const startedAt = points[0]?.t ?? o.startedAt ?? null;
  if (!isRealTime(startedAt)) return null;
  if (!points.length && !summary.distanceM && !summary.movingS) return null;

  const out: ImportedActivity = { sport: o.sport ?? 'walk', title: o.title, startedAt, points };
  if (!o.sport) {
    const time = summary.movingS ?? summary.elapsedS;
    out.sport = guessSport(points.length ? medianSpeed(points) : time ? (summary.distanceM ?? 0) / time : 0);
    out.guessedSport = true;
  }
  if (Object.keys(summary).length) out.summary = summary;
  return out;
}
