import { boundsOf, type Bounds } from './geo';
import { SPORT_INFO, type LatLon, type Sport, type TrackPoint } from './types';

/**
 * Finds every time a recorded activity covers a stretch.
 *
 * HOW, AND WHY THIS WAY
 *
 * The shape of the recording is compared with the shape of the stretch. Both are
 * reduced to samples a fixed number of metres apart. A part of the recording
 * counts when its samples can be paired, in order, with all samples of the
 * stretch so that no pair is ever more than the tolerance apart. This is the
 * discrete Fréchet distance (Eiter and Mannila, 1994), the usual measure for
 * "same path, same direction".
 *
 * There is deliberately no start line, no finish line, no test for crossing any
 * line, and no predicted position. That approach is covered by a patent (see
 * docs/CLEAN_ROOM.md). Do not add it, not even as an optimisation. Times are only
 * read from recorded points, or from between two recorded points of one leg.
 */
export interface StretchMatch {
  /** Epoch milliseconds. */
  startT: number;
  /** Clock time, so pausing on the way never makes a faster time. */
  seconds: number;
  /** Indexes of the recorded points nearest to the start and the end. */
  from: number;
  to: number;
}

/** How far a recording may be from the stretch, in metres: both have GPS error, and roads have two sides. */
const TOLERANCE_M = 25;
/** Below this length, GPS error is as large as the stretch itself. */
export const MIN_STRETCH_M = 50;
/** How much of the stretch may be missing at either end, in metres. Otherwise starting late would give a record. */
const MISSING_M = 15;
/** Places whose distance differs by less than this, in metres, count as equally near. */
const NOISE_M = 2;
/** Two recorded points further apart than this say nothing about the path between them. */
const MAX_GAP_M = 500;
/** Loops are often drawn a few metres too long, so laps may share this part of their time. */
const SHARED = 0.05;

const M_PER_DEG = 111_195.0797;
const wrap = (deg: number) => (deg > 180 ? deg - 360 : deg < -180 ? deg + 360 : deg);
const eastPerDeg = (lat: number) => M_PER_DEG * Math.max(0.01, Math.cos((lat * Math.PI) / 180));

export type SportGroup = 'foot' | 'wheels' | 'other';
const WHEELS: readonly Sport[] = ['ride', 'gravel_ride', 'mountain_ride', 'ebike', 'skate'];
/** Times are only compared inside a group. */
export const sportGroup = (s: Sport): SportGroup =>
  SPORT_INFO[s].onFoot ? 'foot' : WHEELS.includes(s) ? 'wheels' : 'other';

interface Samples {
  lat: Float64Array;
  /** Degrees east of the first point, so the date line is no special case. */
  east: Float64Array;
  /** The point at or just before each sample. */
  at: Int32Array;
}

/** A recording made ready for comparing with many stretches. */
export interface PreparedTrack {
  sport: Sport;
  points: readonly TrackPoint[];
  bounds: Bounds | null;
  /** Position in the original list, because GPS leaps were left out. */
  index: readonly number[];
  samples: Map<number, Samples>;
}

function metres(a: LatLon, b: LatLon): number {
  return Math.hypot(wrap(b.lon - a.lon) * eastPerDeg(a.lat), (b.lat - a.lat) * M_PER_DEG);
}

export function prepareTrack(all: readonly TrackPoint[], sport: Sport): PreparedTrack {
  // A single leap to a wrong place and back would otherwise break a good match.
  const { maxSpeed } = SPORT_INFO[sport];
  const leap = (a: TrackPoint | undefined, b: TrackPoint | undefined) =>
    !!a && !!b && a.leg === b.leg && metres(a, b) - 10 > (maxSpeed * (b.t - a.t)) / 1000;
  const index: number[] = [];
  all.forEach((p, i) => {
    const before = all[index[index.length - 1] ?? -1];
    if (!(leap(before, p) && leap(p, all[i + 1]))) index.push(i);
  });
  const points = index.map((i) => all[i]!);
  return { sport, points, index, bounds: boundsOf(points), samples: new Map() };
}

const joined = (a: TrackPoint, b: TrackPoint | undefined): b is TrackPoint => !!b && a.leg === b.leg && metres(a, b) <= MAX_GAP_M;

/**
 * One sample each time the path has got `step` metres further from the last
 * sample. Adding up the hops between points instead would make a noisy recording
 * look much longer than it was, and standing still would look like travelling.
 */
function walk<P extends LatLon>(points: readonly P[], step: number, linked: (a: P, b: P) => boolean): Samples {
  const lat: number[] = [];
  const east: number[] = [];
  const at: number[] = [];
  const put = (y: number, x: number, i: number) => { lat.push(y); east.push(x); at.push(i); };
  const eastOf = (p: P) => wrap(p.lon - points[0]!.lon);
  /** The end of a piece can lie up to one step past its last sample. */
  const putEnd = (i: number) => {
    const p = points[i];
    if (p && (lat[lat.length - 1] !== p.lat || east[east.length - 1] !== eastOf(p))) put(p.lat, eastOf(p), i);
  };
  points.forEach((q, i) => {
    const p = points[i - 1];
    if (!p || !linked(p, q)) {
      putEnd(i - 1);
      put(q.lat, eastOf(q), i);
      return;
    }
    const ky = M_PER_DEG;
    const kx = eastPerDeg(p.lat);
    const from = eastOf(p);
    const dx = (eastOf(q) - from) * kx;
    const dy = (q.lat - p.lat) * ky;
    const len2 = dx * dx + dy * dy;
    while (len2 > 0) {
      // The last sample, seen from p.
      const sx = (east[east.length - 1]! - from) * kx;
      const sy = (lat[lat.length - 1]! - p.lat) * ky;
      if (Math.hypot(dx - sx, dy - sy) < step) break;
      // Where on the way from p to q the distance to it is exactly one step.
      const b = dx * sx + dy * sy;
      const root = b * b - len2 * (sx * sx + sy * sy - step * step);
      const f = Math.max(0, Math.min(1, (b + Math.sqrt(Math.max(0, root))) / len2));
      put(p.lat + (f * dy) / ky, from + (f * dx) / kx, i - 1);
      if (f === 1) break;
    }
  });
  putEnd(points.length - 1);
  return { lat: Float64Array.from(lat), east: Float64Array.from(east), at: Int32Array.from(at) };
}

function sample(track: PreparedTrack, step: number): Samples {
  const made = track.samples.get(step) ?? walk(track.points, step, joined);
  track.samples.set(step, made);
  return made;
}

/** Metres between samples. Only a few values, so one sampled recording serves many stretches. */
const stepFor = (length: number) => (length < 90 ? 5 : length < 150 ? 8 : length < 500 ? 12 : 15);

/** Metres east and north of the first point of a stretch. */
interface Frame { origin: LatLon; kx: number }
interface Spot { x: number; y: number }
const toFrame = ({ origin, kx }: Frame, p: LatLon): Spot =>
  ({ x: wrap(p.lon - origin.lon) * kx, y: (p.lat - origin.lat) * M_PER_DEG });

/** The nearest place to p on the way from a to b, and how far along that lies (0 to 1). */
function nearest(p: Spot, a: Spot, b: Spot): Spot & { d: number; f: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const f = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
  const x = a.x + f * dx;
  const y = a.y + f * dy;
  return { x, y, f, d: Math.hypot(x - p.x, y - p.y) };
}

/** The stretch as samples, with how far along it each one lies. */
interface Shape { spots: Spot[]; along: number[]; length: number }

function shapeOf(line: readonly LatLon[], { origin, kx }: Frame, step: number): Shape {
  const { lat, east } = walk(line, step, () => true);
  const spots = Array.from(lat, (y, i) => ({ x: east[i]! * kx, y: (y - origin.lat) * M_PER_DEG }));
  const along = [0];
  for (let i = 1; i < spots.length; i++) {
    along.push(along[i - 1]! + Math.hypot(spots[i]!.x - spots[i - 1]!.x, spots[i]!.y - spots[i - 1]!.y));
  }
  return { spots, along, length: along[along.length - 1]! };
}

/** Track samples, first to last, around one end of the stretch. */
interface Range { first: number; last: number }

/** Every way to pair the track, in order, with the whole stretch. The ends are still rough here. */
function pairUp(samples: Samples, trackEast: number, { origin, kx }: Frame, { spots }: Shape, tolerance: number): { start: Range; end: Range }[] {
  const { lat: sampleLat, east: sampleEast } = samples;
  const n = sampleLat.length;
  const rows = spots.length;
  // The stretch in the same degrees as the track samples.
  const lat = spots.map((p) => origin.lat + p.y / M_PER_DEG);
  const east = spots.map((p) => trackEast + p.x / kx);
  /** Squared distance in metres between track sample j and stretch sample i. */
  const gap2 = (i: number, j: number) => {
    const dx = (sampleEast[j]! - east[i]!) * kx;
    const dy = (sampleLat[j]! - lat[i]!) * M_PER_DEG;
    return dx * dx + dy * dy;
  };
  const near2 = tolerance ** 2;
  // A visit to a place ends when the person is clearly away from it, not when
  // noise puts one sample just outside.
  const away = tolerance * 1.6;
  const away2 = away ** 2;

  // Each row holds the track samples that can be paired with one stretch sample
  // while every pair before it was in tolerance too. `from` is the latest visit to
  // the start that leads there, counted from 1. The first row is the start itself.
  let cols = new Int32Array(n);
  let from = new Int32Array(n);
  let count = 0;
  const visits: Range[] = [];
  let visiting = false;
  const south = lat[0]! - away / M_PER_DEG;
  const north = lat[0]! + away / M_PER_DEG;
  for (let j = 0; j < n; j++) {
    const y = sampleLat[j]!;
    const d2 = y < south || y > north ? Infinity : gap2(0, j);
    if (d2 > away2) { visiting = false; continue; }
    if (d2 > near2) continue;
    if (!visiting) { visits.push({ first: j, last: j }); visiting = true; }
    visits[visits.length - 1]!.last = j;
    cols[count] = j;
    from[count++] = visits.length;
  }

  // The other rows. Only samples next to one from the row before are looked at, so
  // the work grows with the metres actually covered, not with the whole recording.
  let nextCols = new Int32Array(count && n);
  let nextFrom = new Int32Array(count && n);
  for (let i = 1; i < rows && count; i++) {
    const y = lat[i]!;
    const x = east[i]!;
    let made = 0;
    let k = 0;
    let beside = 0;
    for (let j = cols[0]!; j < n; j++) {
      let best = beside;
      if (k < count && cols[k] === j - 1) {
        if (from[k]! > best) best = from[k]!;
        k++;
      }
      if (k < count && cols[k] === j && from[k]! > best) best = from[k]!;
      if (best === 0) {
        if (k === count) break;
        // Nothing leads here. Go on to the next place the row before reached.
        j = cols[k]! - 1;
        continue;
      }
      const dx = (sampleEast[j]! - x) * kx;
      const dy = (sampleLat[j]! - y) * M_PER_DEG;
      if (dx * dx + dy * dy <= near2) {
        nextCols[made] = j;
        nextFrom[made++] = best;
        beside = best;
      } else beside = 0;
    }
    [cols, nextCols] = [nextCols, cols];
    [from, nextFrom] = [nextFrom, from];
    count = made;
  }

  // What is left are the samples near the end that complete the stretch. Group them into visits too.
  const pairs: { start: Range; end: Range }[] = [];
  for (let c = 0; c < count; c++) {
    const last = pairs[pairs.length - 1];
    let stayed = !!last && from[c] === from[c - 1];
    for (let j = (cols[c - 1] ?? 0) + 1; stayed && j < cols[c]!; j++) stayed = gap2(rows - 1, j) <= away2;
    if (stayed) last!.end.last = cols[c]!;
    else pairs.push({ start: visits[from[c]! - 1]!, end: { first: cols[c]!, last: cols[c]! } });
  }
  return pairs;
}

/**
 * The recorded place nearest to a spot, among points a to b. If the person waited
 * there, this picks the moment they left (dir -1) or first arrived (dir 1), so
 * waiting before or after a stretch is not part of the time.
 */
function closest(track: PreparedTrack, frame: Frame, spot: Spot, a: number, b: number, dir: 1 | -1): Spot & { t: number; i: number } {
  const place = (i: number) => {
    const p = track.points[i]!;
    const next = track.points[i + 1];
    const q = joined(p, next) ? next : p;
    const at = nearest(spot, toFrame(frame, p), toFrame(frame, q));
    return { x: at.x, y: at.y, d: at.d, t: p.t + at.f * (q.t - p.t), i: at.f > 0.5 ? i + 1 : i };
  };
  let best = Infinity;
  for (let i = a; i <= b; i++) best = Math.min(best, place(i).d);
  let i = dir > 0 ? a : b;
  while (place(i).d > best + NOISE_M) i += dir;
  let found = place(i);
  for (i += dir; i >= a && i <= b; i += dir) {
    const p = place(i);
    if (p.d >= found.d) break;
    found = p;
  }
  return found;
}

/** Metres along the stretch at the place nearest to a spot, looking only between two of its samples. */
function alongAt({ spots, along }: Shape, spot: Spot, first: number, last: number): number {
  let best = Infinity;
  let metresIn = 0;
  for (let i = first; i < last; i++) {
    const { d, f } = nearest(spot, spots[i]!, spots[i + 1]!);
    if (d < best) { best = d; metresIn = along[i]! + f * (along[i + 1]! - along[i]!); }
  }
  return metresIn;
}

export function findEffortsIn(line: readonly LatLon[], track: PreparedTrack): StretchMatch[] {
  const origin = line[0];
  const area = track.bounds;
  if (!origin || !area || line.length < 2) return [];
  const frame: Frame = { origin, kx: eastPerDeg(origin.lat) };

  // Most stretches are nowhere near most activities.
  const slack = TOLERANCE_M / M_PER_DEG;
  const slackEast = TOLERANCE_M / frame.kx;
  const wide = area.maxLon - area.minLon > 180;
  const outside = (p: LatLon) => p.lat < area.minLat - slack || p.lat > area.maxLat + slack
    || (!wide && (wrap(p.lon - area.minLon) < -slackEast || wrap(p.lon - area.maxLon) > slackEast));
  if (outside(origin) || outside(line[line.length - 1]!)) return [];

  // The step depends on the length, and only samples give a length that noise in the line does not inflate.
  const step = stepFor(shapeOf(line, frame, 12).length);
  const shape = shapeOf(line, frame, step);
  const { spots, length } = shape;
  if (length < MIN_STRETCH_M) return [];
  // Smaller for short stretches, so the wrong direction or standing in the middle never fits.
  const tolerance = Math.max(TOLERANCE_M * 0.6, Math.min(TOLERANCE_M, length / 5));
  const samples = sample(track, step);
  const half = spots.length >> 1;

  const found = pairUp(samples, wrap(origin.lon - track.points[0]!.lon), frame, shape, tolerance).flatMap<StretchMatch>(({ start, end }) => {
    const s = closest(track, frame, spots[0]!, samples.at[start.first]!, samples.at[start.last]!, -1);
    const e = closest(track, frame, spots[spots.length - 1]!, samples.at[end.first]!, samples.at[end.last]!, 1);
    const seconds = (e.t - s.t) / 1000;
    if (!(seconds > 0) || length / seconds > SPORT_INFO[track.sport].maxSpeed) return [];
    // Similar length: next to nothing of the stretch may be missing at either end.
    const missing = Math.max(alongAt(shape, s, 0, half), length - alongAt(shape, e, half, spots.length - 1));
    return missing > MISSING_M ? [] : [{ startT: s.t, seconds, from: track.index[s.i]!, to: track.index[e.i]! }];
  });

  // Someone who turned back near the start has two possible starts for one finish. The shorter one is right.
  const kept: StretchMatch[] = [];
  for (const m of found.sort((a, b) => a.seconds - b.seconds)) {
    const end = m.startT + m.seconds * 1000;
    const shared = (k: StretchMatch) => Math.min(end, k.startT + k.seconds * 1000) - Math.max(m.startT, k.startT);
    if (kept.every((k) => shared(k) <= SHARED * 1000 * k.seconds)) kept.push(m);
  }
  return kept.sort((a, b) => a.startT - b.startT);
}

export const findEfforts = (stretchLine: readonly LatLon[], points: readonly TrackPoint[], sport: Sport): StretchMatch[] =>
  findEffortsIn(stretchLine, prepareTrack(points, sport));
