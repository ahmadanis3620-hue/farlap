import { distance, isValidLatLon } from './geo';
import { SPORT_INFO, type LatLon, type Sport, type TrackPoint } from './types';

/** Fixes with a worse accuracy than this are ignored, in metres. */
export const MAX_ACCURACY_M = 35;

/** After this many rejected jumps in a row, trust the new place (tunnel, ferry, GPS cold start). */
const JUMPS_BEFORE_TRUST = 5;

/** While standing still, one fix is still kept this often so heart rate and time have samples. */
const KEEPALIVE_S = 60;

/** The filter looks back over this many seconds of fixes. */
const WINDOW_S = 60;

/**
 * Standing still: over the last STOP_WINDOW_S seconds the place moved less than
 * STOP_NOISE times the noise (plus STOP_SHAKE times the shake), for STOP_FIXES fixes in a row.
 * Each end of that window is an average over STOP_EDGE_S seconds.
 */
const STOP_WINDOW_S = 20;
const STOP_EDGE_S = 4;
const STOP_NOISE = 0.4;
const STOP_SHAKE = 2;
const STOP_FIXES = 8;

/**
 * Setting off again: GO_FIXES fixes in a row that are more than GO_NOISE times the noise
 * from the stop and still moving away, or more than CREEP_NOISE times the noise away.
 */
const GO_NOISE = 1.8;
const GO_MOVING = 0.8;
const CREEP_NOISE = 3;
const GO_FIXES = 4;

/** Shortest step that joins the track, in metres. */
const STEP_MIN_M = 3;
/** Fixes that jump about need steps this many times their shake. */
const STEP_SHAKE = 8;
/**
 * GPS drift moves the reported place by about noise / DRIFT_S metres a second. Steps for
 * slow movement grow with how large that drift is next to the speed, up to DRIFT_CAP times the noise.
 */
const DRIFT_S = 40;
const DRIFT_FREE = 0.1;
const DRIFT_GAIN = 4;
const DRIFT_CAP = 1;

/** Fixes are averaged when their shake is above this, over at most AVERAGE_MAX fixes and AVERAGE_M metres. */
const AVERAGE_SHAKE = 0.6;
const AVERAGE_MAX = 8;
const AVERAGE_M = 8;

/** A fix this many times the noise from where the last few seconds lead is a leap, plus LEAP_SLACK × seconds². */
const LEAP_NOISE = 2.5;
const LEAP_SLACK = 3;

/**
 * Movement smaller than this many metres cannot be told apart from GPS wander.
 * The phone's own accuracy estimate is the best guide to how large that is.
 */
export const noiseOf = (acc: number | null | undefined): number => Math.min(15, Math.max(3, acc ?? 5));

/** 'idle' points are stored too, but marked as standing still. */
export type Verdict = 'keep' | 'idle' | 'inaccurate' | 'stale' | 'jump' | 'jitter' | 'invalid';

/** A raw fix as the filter remembers it. */
export interface Sample extends LatLon { t: number; acc: number }

/** Where someone stands still. */
export interface Rest extends LatLon {
  /** When they got there: the time of the last point stored before the stop. */
  since: number;
  /** The last time a fix was still close to this place. */
  nearT: number;
  /** How many fixes in a row looked like setting off. */
  go: number;
}

/**
 * Sessions saved by older versions only have last and jumps, so every other
 * field is optional and read with a default.
 */
export interface FilterState {
  last: TrackPoint | null;
  jumps: number;
  /** The fixes of the last WINDOW_S seconds. */
  recent?: Sample[];
  rest?: Rest | null;
  /** How many fixes in a row looked like standing still. */
  quiet?: number;
}

export const newFilterState = (): FilterState => ({ last: null, jumps: 0, recent: [], rest: null, quiet: 0 });

export interface Judgement {
  verdict: Verdict;
  state: FilterState;
  /** What to store when the verdict is keep or idle. Its place may be an average of the last few fixes. */
  point?: TrackPoint;
  /** Set on the fix that showed the person has stopped. */
  stopped?: Rest;
  /** Set on the fix that showed they set off again: where from, when, and the way they took since. */
  setOff?: { from: LatLon; t: number; way: TrackPoint[] };
}

const M_PER_DEG = 111_195;
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

function mean(a: readonly Sample[], from: number, to: number): Sample {
  let t = 0, lat = 0, lon = 0, acc = 0;
  for (let i = from; i < to; i++) {
    const q = a[i]!;
    t += q.t; lat += q.lat; lon += q.lon; acc += q.acc;
  }
  const n = to - from;
  return { t: t / n, lat: lat / n, lon: lon / n, acc: acc / n };
}

function firstAfter(a: readonly Sample[], t: number): number {
  let i = 0;
  while (i < a.length && a[i]!.t < t) i++;
  return i;
}

/** How far the place moved over the last w seconds, each end averaged over edge seconds. */
function moved(a: readonly Sample[], w: number, edge: number): { d: number; dt: number } | null {
  if (a.length < 4) return null;
  const end = a[a.length - 1]!.t;
  const i0 = firstAfter(a, end - w * 1000);
  if ((end - a[i0]!.t) / 1000 < w * 0.6 || a.length - i0 < 4) return null;
  const i1 = Math.max(i0 + 1, firstAfter(a, a[i0]!.t + edge * 1000));
  const i2 = Math.min(a.length - 1, Math.max(i1, firstAfter(a, end - edge * 1000)));
  const from = mean(a, i0, i1);
  const to = mean(a, i2, a.length);
  const dt = (to.t - from.t) / 1000;
  return dt > 0 ? { d: distance(from, to), dt } : null;
}

/**
 * How much the fixes jump about from one second to the next, in metres. Smooth
 * movement and slow drift add almost nothing, so this measures only the fast noise.
 */
function shakeOf(a: readonly Sample[]): number {
  const b = a.slice(-20);
  let prev: { x: number; y: number } | null = null;
  let sum = 0;
  let n = 0;
  for (let i = 1; i + 1 < b.length; i++) {
    const p = b[i - 1]!, q = b[i]!, r = b[i + 1]!;
    const f = (q.t - p.t) / (r.t - p.t);
    const c = Math.cos((q.lat * Math.PI) / 180);
    const x = (q.lon - p.lon - f * (r.lon - p.lon)) * M_PER_DEG * c;
    const y = (q.lat - p.lat - f * (r.lat - p.lat)) * M_PER_DEG;
    if (prev) {
      sum += Math.min(400, (x - prev.x) ** 2 + (y - prev.y) ** 2);
      n++;
    }
    prev = { x, y };
  }
  return n > 0 ? Math.sqrt(sum / n / 10) : 0;
}

/** Where the last few seconds of fixes say the person is at time t, going on at the same speed. */
function predict(a: readonly Sample[], t: number): LatLon | null {
  if (a.length < 3) return null;
  const q = a[a.length - 1]!;
  const p = a[Math.min(firstAfter(a, q.t - 5000), a.length - 2)]!;
  const f = (t - q.t) / (q.t - p.t);
  return { lat: q.lat + (q.lat - p.lat) * f, lon: q.lon + (q.lon - p.lon) * f };
}

/** Shortest step that joins the track at speed v, for fixes averaged k at a time. */
function stepFor(v: number, noise: number, shake: number, k: number): number {
  // Next to slow movement, drift adds a lot, so slow movement is measured in longer steps.
  const r = noise / DRIFT_S / Math.max(v, 0.05);
  const drift = noise * clamp((r - DRIFT_FREE) * DRIFT_GAIN, 0, DRIFT_CAP);
  return Math.max(STEP_MIN_M, (STEP_SHAKE * shake) / Math.sqrt(k), drift);
}

/**
 * Decides whether a new GPS fix joins the track.
 *
 * Phones report positions that wander while standing still, drift slowly under
 * trees and between buildings, and sometimes leap hundreds of metres. All of that
 * inflates distance. So the filter drops fixes that are inaccurate, out of order or
 * leaps, averages fixes that jump about, joins the track only in steps that are
 * larger than the wander, and notices when someone stands still: from then on
 * nothing is added until they clearly move away from that place.
 */
export function judge(state: FilterState, p: TrackPoint, sport: Sport): Judgement {
  const none = (verdict: Verdict, st = state): Judgement => ({ verdict, state: st });
  if (!isValidLatLon(p) || !Number.isFinite(p.t)) return none('invalid');
  if (p.acc != null && p.acc > MAX_ACCURACY_M) return none('inaccurate');

  const last = state.last;
  const before = state.recent?.[state.recent.length - 1];
  // Order is checked before the leg, because a fix delivered late is stale in any leg.
  if (p.t <= Math.max(last?.t ?? -Infinity, before?.t ?? -Infinity)) return none('stale');

  const sample: Sample = { t: p.t, lat: p.lat, lon: p.lon, acc: p.acc ?? 5 };
  const fresh = (state.recent ?? []).filter((q) => q.t > p.t - WINDOW_S * 1000);
  const noise0 = noiseOf(fresh.length ? fresh.reduce((sum, q) => sum + q.acc, 0) / fresh.length : sample.acc);

  // A leap: far from where the last few seconds lead, or faster than the sport allows.
  if (before && p.t - before.t < 10_000) {
    const dt = (p.t - before.t) / 1000;
    const guess = predict(fresh, p.t);
    const off = guess ? distance(guess, p) : 0;
    // Allow for the combined error of both fixes before calling it too fast.
    const fast = (distance(before, p) - before.acc - sample.acc) / dt > SPORT_INFO[sport].maxSpeed;
    if (fast || off > LEAP_NOISE * noise0 + LEAP_SLACK * dt * dt) {
      const jumps = state.jumps + 1;
      if (jumps < JUMPS_BEFORE_TRUST) return none('jump', { ...state, jumps });
      // The phone kept insisting. Go on from here without counting the leap.
      return { verdict: 'keep', state: { last: p, jumps: 0, recent: [sample], rest: state.rest ?? null, quiet: 0 }, point: p };
    }
  }
  const recent = [...fresh, sample];
  const noise = noiseOf(recent.reduce((sum, q) => sum + q.acc, 0) / recent.length);
  const shake = shakeOf(recent);

  let rest = state.rest ?? null;
  let quiet = 0;
  let stopped: Rest | undefined;
  let setOff: Judgement['setOff'];
  if (rest) {
    const now = mean(recent, Math.max(0, recent.length - 3), recent.length);
    const away = distance(rest, now);
    const w = moved(recent, 10, 3);
    const going = (away > GO_NOISE * noise && w != null && w.d > GO_MOVING * noise) || away > CREEP_NOISE * noise;
    if (going && rest.go + 1 >= GO_FIXES) {
      const t = Math.min(rest.nearT, p.t - 1);
      // Bring back the way they took since they left, so a slow start on a bend is not cut short.
      const step = stepFor(away / Math.max(1, (p.t - t) / 1000), noise, shake, 1);
      const way: TrackPoint[] = [];
      let ref: LatLon = rest;
      for (let i = firstAfter(recent, t + 1); i < recent.length - 1; i++) {
        const q = recent[i]!;
        if (distance(ref, q) >= step && distance(q, now) >= step) {
          way.push({ ...p, lat: q.lat, lon: q.lon, t: q.t, acc: q.acc });
          ref = q;
        }
      }
      setOff = { from: { lat: rest.lat, lon: rest.lon }, t, way };
      rest = null;
    } else {
      rest = { ...rest, go: going ? rest.go + 1 : 0, nearT: away < (GO_NOISE * noise) / 2 ? p.t : rest.nearT };
    }
  } else {
    const w = moved(recent, STOP_WINDOW_S, STOP_EDGE_S);
    quiet = w && w.d < STOP_NOISE * noise + STOP_SHAKE * shake ? (state.quiet ?? 0) + 1 : 0;
    if (quiet >= STOP_FIXES) {
      quiet = 0;
      // They stopped at the last stored point, not here: the fixes since are wander.
      const at = last ?? p;
      rest = { lat: at.lat, lon: at.lon, since: at.t, nearT: p.t, go: 0 };
      stopped = rest;
    }
  }

  const base = { jumps: 0, recent, rest, quiet };
  const w10 = moved(recent, 10, 3);
  const v = w10 ? w10.d / w10.dt : 1.5;
  // Fixes that jump about are averaged, over a short way only, so bends keep their shape.
  const perFix = recent.length > 1 ? (p.t - recent[0]!.t) / 1000 / (recent.length - 1) : 1;
  const byShake = Math.round((shake / AVERAGE_SHAKE) ** 2);
  const byWay = 1 + Math.floor(AVERAGE_M / Math.max(0.1, v * perFix));
  const k = clamp(Math.min(byShake, byWay), 1, Math.min(AVERAGE_MAX, recent.length));
  let point = p;
  if (k > 1) {
    const m = mean(recent, recent.length - k, recent.length);
    point = { ...p, lat: m.lat, lon: m.lon, t: Math.max(Math.round(m.t), (last?.t ?? -Infinity) + 1) };
  }
  if (!last || last.leg !== p.leg) return { verdict: 'keep', state: { ...base, last: point }, point, stopped, setOff };

  if (rest) {
    if ((p.t - last.t) / 1000 < KEEPALIVE_S) return { verdict: 'jitter', state: { ...base, last }, stopped };
    return { verdict: 'idle', state: { ...base, last: point }, point, stopped };
  }
  if (distance(last, point) < stepFor(v, noise, shake, k)) return { verdict: 'jitter', state: { ...base, last }, setOff };
  return { verdict: 'keep', state: { ...base, last: point }, point, setOff };
}
