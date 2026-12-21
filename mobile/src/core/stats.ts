import { distance } from './geo';
import { SPORT_INFO, type Sport, type TrackPoint, type Units } from './types';

/** Climb is only counted once it exceeds this many metres, so altitude noise does not add up. */
const CLIMB_STEP_M = 3;
/** Altitude is smoothed over roughly this many metres of travel. */
const CLIMB_SMOOTH_M = 30;

export const KM = 1000;
export const MILE = 1609.344;
export const splitLength = (u: Units): number => (u === 'metric' ? KM : MILE);

/**
 * Running totals for a track. The recorder adds one point at a time and saved
 * activities fold over all points, so live and final numbers always agree.
 */
export interface Totals {
  last: TrackPoint | null;
  startT: number | null;
  distanceM: number;
  movingS: number;
  climbM: number;
  descentM: number;
  maxSpeed: number;
  hrSeconds: number;
  hrArea: number;
  maxHr: number | null;
  /** Speed smoothed over the last few seconds, for the live display. */
  speed: number;
  eleSmooth: number | null;
  eleRef: number | null;
}

export const newTotals = (): Totals => ({
  last: null, startT: null, distanceM: 0, movingS: 0, climbM: 0, descentM: 0, maxSpeed: 0,
  hrSeconds: 0, hrArea: 0, maxHr: null, speed: 0, eleSmooth: null, eleRef: null,
});

export interface Hop { d: number; dt: number; moving: boolean }

/** What the step between two points contributes. Pauses and GPS leaps contribute nothing. */
export function hop(a: TrackPoint, b: TrackPoint, sport: Sport): Hop {
  const none: Hop = { d: 0, dt: 0, moving: false };
  if (a.leg !== b.leg) return none;
  const dt = (b.t - a.t) / 1000;
  if (!(dt > 0)) return none;
  const d = distance(a, b);
  const slack = (a.acc ?? 5) + (b.acc ?? 5);
  if ((d - slack) / dt > SPORT_INFO[sport].maxSpeed) return { d: 0, dt, moving: false };
  const moving = !b.still && d / dt >= SPORT_INFO[sport].stopSpeed;
  return { d: moving ? d : 0, dt, moving };
}

export function addPoint(s: Totals, p: TrackPoint, sport: Sport): Totals {
  const n: Totals = { ...s, last: p, startT: s.startT ?? p.t };
  if (p.hr != null && p.hr > 0) n.maxHr = Math.max(s.maxHr ?? 0, p.hr);

  const h = s.last ? hop(s.last, p, sport) : { d: 0, dt: 0, moving: false };
  n.distanceM += h.d;
  if (h.moving) n.movingS += h.dt;
  if (s.last?.hr && p.hr && h.dt > 0 && h.dt <= 60) {
    n.hrSeconds += h.dt;
    n.hrArea += ((s.last.hr + p.hr) / 2) * h.dt;
  }
  if (h.dt > 0) {
    const w = 1 - Math.exp(-h.dt / 6);
    n.speed = s.speed + w * (h.d / h.dt - s.speed);
    // A top speed taken from one hop would be mostly GPS noise, so use the smoothed value.
    n.maxSpeed = Math.max(s.maxSpeed, n.speed);
  } else if (s.last && s.last.leg !== p.leg) {
    n.speed = 0;
  }

  if (p.ele != null && Number.isFinite(p.ele)) {
    if (s.eleSmooth == null || s.eleRef == null || s.last?.leg !== p.leg) {
      // A new leg restarts the reference: climbing during a pause does not count.
      n.eleSmooth = p.ele;
      n.eleRef = p.ele;
    } else {
      const e = s.eleSmooth + (1 - Math.exp(-h.d / CLIMB_SMOOTH_M)) * (p.ele - s.eleSmooth);
      n.eleSmooth = e;
      if (e - s.eleRef >= CLIMB_STEP_M) { n.climbM += e - s.eleRef; n.eleRef = e; }
      else if (s.eleRef - e >= CLIMB_STEP_M) { n.descentM += s.eleRef - e; n.eleRef = e; }
    }
  }
  return n;
}

export const avgHr = (s: Totals): number | null =>
  s.hrSeconds > 0 ? Math.round(s.hrArea / s.hrSeconds) : null;

export function totalsOf(points: readonly TrackPoint[], sport: Sport): Totals {
  let s = newTotals();
  for (const p of points) s = addPoint(s, p, sport);
  return s;
}

/** Cumulative distance and moving time at every point. Used by charts, splits, and records. */
export interface Track {
  points: readonly TrackPoint[];
  /** Metres from the start. */
  dist: number[];
  /** Moving seconds from the start. */
  moving: number[];
}

export function buildTrack(points: readonly TrackPoint[], sport: Sport): Track {
  const dist: number[] = [];
  const moving: number[] = [];
  let d = 0;
  let m = 0;
  points.forEach((p, i) => {
    if (i > 0) {
      const h = hop(points[i - 1]!, p, sport);
      d += h.d;
      if (h.moving) m += h.dt;
    }
    dist.push(d);
    moving.push(m);
  });
  return { points, dist, moving };
}

export interface Split {
  index: number;
  distanceM: number;
  movingS: number;
  climbM: number;
  avgHr: number | null;
  /** The last split is usually shorter than the rest. */
  partial: boolean;
}

export function splits(track: Track, lengthM: number, sport: Sport): Split[] {
  const { points, dist, moving } = track;
  if (points.length < 2) return [];
  const out: Split[] = [];
  let startD = 0;
  let startM = 0;
  let part = newTotals();
  part = addPoint(part, points[0]!, sport);
  // Climb carries over between splits, so measure it as a difference.
  let climbBefore = 0;

  for (let i = 1; i < points.length; i++) {
    const prevD = dist[i - 1]!;
    const stepD = dist[i]! - prevD;
    const stepM = moving[i]! - moving[i - 1]!;
    part = addPoint(part, points[i]!, sport);
    // One long hop can cross several split lines.
    while (dist[i]! - startD >= lengthM) {
      const f = stepD > 0 ? (startD + lengthM - prevD) / stepD : 1;
      const atM = moving[i - 1]! + f * stepM;
      out.push({
        index: out.length + 1, distanceM: lengthM, movingS: atM - startM,
        climbM: part.climbM - climbBefore, avgHr: avgHr(part), partial: false,
      });
      climbBefore = part.climbM;
      part = { ...part, hrArea: 0, hrSeconds: 0 };
      startD += lengthM;
      startM = atM;
    }
  }
  const restD = dist[dist.length - 1]! - startD;
  if (restD > 10) {
    out.push({
      index: out.length + 1, distanceM: restD, movingS: moving[moving.length - 1]! - startM,
      climbM: part.climbM - climbBefore, avgHr: avgHr(part), partial: true,
    });
  }
  return out;
}

export interface Effort { distanceM: number; seconds: number; startT: number }

/** Distances for best efforts, in metres. */
export const EFFORT_DISTANCES: readonly { key: string; label: string; m: number }[] = [
  { key: '400m', label: '400 m', m: 400 },
  { key: '1k', label: '1 km', m: 1000 },
  { key: '1mi', label: '1 mile', m: MILE },
  { key: '5k', label: '5 km', m: 5000 },
  { key: '10k', label: '10 km', m: 10000 },
  { key: 'half', label: 'Half marathon', m: 21097.5 },
  { key: 'full', label: 'Marathon', m: 42195 },
];

/**
 * Fastest time over a distance anywhere in the track. Uses clock time, so
 * pausing in the middle cannot produce a faster record.
 */
export function bestEffort(track: Track, targetM: number): Effort | null {
  const { points, dist } = track;
  const n = points.length;
  if (n < 2 || dist[n - 1]! < targetM) return null;
  let best: Effort | null = null;
  let lo = 0;
  for (let hi = 1; hi < n; hi++) {
    while (lo + 1 < hi && dist[hi]! - dist[lo + 1]! >= targetM) lo++;
    if (dist[hi]! - dist[lo]! < targetM) continue;
    // The exact start lies between lo and lo + 1.
    const span = dist[lo + 1]! - dist[lo]!;
    const f = span > 0 ? Math.min(1, (dist[hi]! - targetM - dist[lo]!) / span) : 0;
    const startT = points[lo]!.t + f * (points[lo + 1]!.t - points[lo]!.t);
    const seconds = (points[hi]!.t - startT) / 1000;
    if (seconds > 0 && (!best || seconds < best.seconds)) best = { distanceM: targetM, seconds, startT };
  }
  return best;
}

export interface ChartPoint { d: number; t: number; ele: number | null; speed: number; hr: number | null }

/** Evenly spaced samples for charts, at most `count` of them. */
export function chartSeries(track: Track, count = 200): ChartPoint[] {
  const { points, dist } = track;
  const total = dist[dist.length - 1] ?? 0;
  if (points.length < 2 || total <= 0) return [];
  const step = total / count;
  const out: ChartPoint[] = [];
  let from = 0;
  for (let k = 1; k <= count; k++) {
    let to = from;
    while (to < points.length - 1 && dist[to]! < step * k) to++;
    if (to === from) continue;
    const slice = points.slice(from, to + 1);
    const mean = (pick: (p: TrackPoint) => number | null | undefined) => {
      const v = slice.map(pick).filter((x): x is number => x != null && Number.isFinite(x));
      return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
    };
    const ds = dist[to]! - dist[from]!;
    const ms = track.moving[to]! - track.moving[from]!;
    out.push({
      d: dist[to]!, t: points[to]!.t, ele: mean((p) => p.ele),
      speed: ms > 0 ? ds / ms : 0, hr: mean((p) => p.hr),
    });
    from = to;
  }
  return out;
}
