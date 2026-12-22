import { distance, toLocal } from './geo';
import { totalsOf } from './stats';
import type { LatLon, Sport, TrackPoint } from './types';

/** A place whose surroundings must never be uploaded. */
export interface PrivateZone extends LatLon { radiusM: number }

/**
 * A place where someone started, stopped, or that they marked as private, with
 * the middle of its hidden circle. It never leaves the phone.
 *
 * Whoever sees a few activities can find the middle of a hidden circle, because
 * all lines stop at its edge. So the middle is not the place, but a random point
 * 40 to 100 m away. Three rules keep that from being undone:
 * - One place has one middle for good. Two of them would narrow the place down.
 *   So a start near a known spot uses that spot again, and nothing is worked out
 *   from the position itself, because that jumps at some border.
 * - The middle is the same for every size. If it moved with the size, two sizes
 *   would point at the place.
 * - It comes from secure random numbers, so nothing else can be used to guess it.
 */
export interface Spot extends LatLon { id: string; centre: LatLon }

/** The smallest circle on offer. Every place has to stay inside this one. */
export const SMALLEST_M = 200;
const SHIFT_M = { min: 40, max: 100 };
/** GPS puts the start of the same trip up to this far apart, above all right after it is switched on. */
const NEAR_M = 100;
/** A place is never closer than this to the edge of its circle when it joins a known spot. */
const INSIDE_M = 25;
/** A new spot keeps its place this far inside the smallest circle, see SHIFT_M. */
const ROOM_M = SMALLEST_M - SHIFT_M.max;

const M_PER_DEG = 111_195;
const move = (from: LatLon, metres: number, angle: number): LatLon => ({
  lat: from.lat + (metres * Math.sin(angle)) / M_PER_DEG,
  lon: from.lon + (metres * Math.cos(angle)) / Math.max(1, M_PER_DEG * Math.cos((from.lat * Math.PI) / 180)),
});

/** Whether the circles of a known spot also hide this place well enough. */
export const spotFits = (place: LatLon, s: Spot): boolean =>
  distance(place, s) <= NEAR_M && distance(place, s.centre) <= SMALLEST_M - INSIDE_M;

/**
 * The radius that hides a place with the circle of its spot: the size asked for,
 * or the next size up when the place lies more than ROOM_M from the middle. A
 * place that joined a spot can be up to 175 m from it, and a 200 m circle would
 * then end 25 m from the place. The middle stays where it is, so this tells no more.
 */
export function roomyRadius(place: LatLon, s: Spot, radiusM: number, sizes: readonly number[]): number {
  const need = distance(place, s.centre) + ROOM_M;
  return radiusM >= need ? radiusM : sizes.find((r) => r >= need) ?? need;
}

/** The known spot for a place, or null when it needs a new one. */
export function findSpot(place: LatLon, spots: readonly Spot[]): Spot | null {
  let best: Spot | null = null;
  for (const s of spots) if (spotFits(place, s) && (!best || distance(place, s) < distance(place, best))) best = s;
  return best;
}

/** The middle for a new spot. `random` must be secure and give numbers from 0 to 1. */
export function shiftedCentre(place: LatLon, random: () => number): LatLon {
  const { min, max } = SHIFT_M;
  // Spread evenly over the whole ring, so no part of it is a better guess.
  return move(place, Math.sqrt(min ** 2 + random() * (max ** 2 - min ** 2)), random() * 2 * Math.PI);
}

/** The line starts with the first recorded point outside, so a few metres further out. */
const OUTSIDE_M = 3;
/** How far a line end may be from a circle and still fit it. */
const FIT_M = 9;
/** Line ends closer than this are one way out of a circle, however many activities used it. */
const SAME_WAY_M = 10;
/** The new start is not exactly where the old one was, so look a little beyond the usual shift. */
const LOOK_M = { min: 30, max: 115 };
/** Ways out that one circle needs before it counts as found. Two fit many circles. */
const SURE = 3;
/** Keeps the work small on a phone with very many shared activities. The most used ways out are kept. */
const MOST_WAYS = 60;
/** Circles here that are tried, the ones that fit the most ways out first. */
const MOST_TRIES = 12;

/** Where lines leave a circle, in metres east and north of the new place, and how many do. */
interface WayOut { x: number; y: number; n: number }
interface Fit { x: number; y: number; ways: WayOut[]; off: number }

function waysOut(ends: readonly { x: number; y: number }[]): WayOut[] {
  const ways: WayOut[] = [];
  for (const e of ends) {
    const w = ways.find((v) => Math.hypot(v.x - e.x, v.y - e.y) < SAME_WAY_M);
    if (!w) { ways.push({ ...e, n: 1 }); continue; }
    w.n++;
    w.x += (e.x - w.x) / w.n;
    w.y += (e.y - w.y) / w.n;
  }
  return ways.sort((a, b) => b.n - a.n || Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y)).slice(0, MOST_WAYS);
}

/**
 * The ways out that a middle fits, with any of the sizes. One circle has one size, but
 * a place with few lines may have been shared with more than one.
 */
function fitAt(x: number, y: number, ways: readonly WayOut[], sizes: readonly number[]): Fit {
  const fits: WayOut[] = [];
  let off = 0;
  for (const w of ways) {
    const d = Math.hypot(w.x - x, w.y - y);
    let miss = Infinity;
    for (const r of sizes) miss = Math.min(miss, Math.abs(d - r - OUTSIDE_M));
    if (miss <= FIT_M) { fits.push(w); off += miss ** 2; }
  }
  return { x, y, ways: fits, off };
}

const better = (a: Fit, b: Fit | null): boolean => !b || a.ways.length > b.ways.length || (a.ways.length === b.ways.length && a.off < b.off);

/** Each middle that two ways out fit with one size: where circles of that size around them cross. */
function eachMiddle(ways: readonly WayOut[], sizes: readonly number[], visit: (x: number, y: number, r: number) => void): void {
  for (let i = 0; i < ways.length; i++) {
    for (let j = i + 1; j < ways.length; j++) {
      const [a, b] = [ways[i]!, ways[j]!];
      const d = Math.hypot(b.x - a.x, b.y - a.y);
      if (d < 1) continue;
      for (const r of sizes) {
        const h2 = (r + OUTSIDE_M) ** 2 - (d / 2) ** 2;
        if (h2 < 0) continue;
        const h = Math.sqrt(h2) / d;
        for (const side of [1, -1]) visit((a.x + b.x) / 2 - side * h * (b.y - a.y), (a.y + b.y) / 2 + side * h * (b.x - a.x), r);
      }
    }
  }
}

/**
 * Every circle that the lines show, the clearest first, each with the one size it
 * had. Each way out belongs to one of them at most. With more than one size, a made-up
 * middle could fit some ways out of one circle and some of another.
 */
function circlesIn(all: readonly WayOut[], sizes: readonly number[]): Fit[] {
  const found: Fit[] = [];
  let ways = all;
  for (;;) {
    let best: Fit | null = null;
    eachMiddle(ways, sizes, (x, y, r) => {
      const fit = fitAt(x, y, ways, [r]);
      if (fit.ways.length >= SURE && better(fit, best)) best = fit;
    });
    if (!best) return found;
    const taken = new Set((best as Fit).ways);
    found.push(best);
    ways = ways.filter((w) => !taken.has(w));
  }
}

/** Each middle that the new start could have, as metres east and north of it. */
function eachMiddleHere(visit: (x: number, y: number) => void): void {
  for (let shift = LOOK_M.min; shift <= LOOK_M.max; shift += 2.5) {
    for (let a = 0; a < 2 * Math.PI; a += Math.PI / 60) visit(shift * Math.cos(a), shift * Math.sin(a));
  }
}

/**
 * How well some circles explain the lines. Any two ways out fit some circle, so
 * only the ones beyond that tell anything.
 */
const explains = (circles: readonly Fit[]) => circles.reduce((n, c) => n + c.ways.length - 2, 0);

/**
 * The circle around the new place, if the lines show one. Each try is a circle here
 * together with the circles that the other ways out show. It wins if that explains
 * the lines better than the circles found without it. A made-up middle here that
 * borrows ways out of a circle close by leaves the rest of that circle unexplained.
 * And a circle farther away that borrows two ways out of this one, since two circles
 * can cross twice, explains fewer of them than the two real ones do.
 */
function circleHere(ways: readonly WayOut[], found: readonly Fit[], sizes: readonly number[], near: (f: Fit) => boolean): Fit | null {
  const bySet = new Map<string, Fit>();
  const keep = (fit: Fit) => {
    const key = fit.ways.map((w) => ways.indexOf(w)).join(' ');
    const had = bySet.get(key);
    if (!had || fit.off < had.off) bySet.set(key, fit);
  };
  found.filter(near).forEach(keep);
  eachMiddleHere((x, y) => {
    for (const r of sizes) {
      const fit = fitAt(x, y, ways, [r]);
      if (fit.ways.length >= SURE) keep(fit);
    }
  });
  const tries = [...bySet.values()].sort((a, b) => b.ways.length - a.ways.length || a.off - b.off).slice(0, MOST_TRIES);
  let best: Fit | null = null;
  let bestScore = explains(found);
  for (const here of tries) {
    const taken = new Set(here.ways);
    const score = explains([here, ...circlesIn(ways.filter((w) => !taken.has(w)), sizes)]);
    // When it is even, a middle that is already online is no worse than a new one.
    if (score > bestScore || (score === bestScore && (!best || better(here, best)))) [best, bestScore] = [here, score];
  }
  return best;
}

/**
 * On a new phone the spots are gone, but the lines shared from the old one are
 * still online. A second circle around the same home would narrow it down, so
 * this looks for a middle that fits where those lines stop. Null means that none
 * of them stop near this place.
 *
 * Lines from another place close by, say a cafe 400 m away, can fit a made-up
 * middle near this one, above all when far more activities start there. So this
 * first finds every circle the lines show, and only then the one around this place.
 */
export function centreFromLines(place: LatLon, lineEnds: readonly LatLon[], sizes: readonly number[], random: () => number): LatLon | null {
  const ways = waysOut(lineEnds.filter((e) => distance(e, place) < Math.max(...sizes) + 150).map((e) => toLocal(place, e)));
  const at = ({ x, y }: { x: number; y: number }) => move(place, Math.hypot(x, y), Math.atan2(y, x));
  const near = (f: { x: number; y: number }) => Math.hypot(f.x, f.y) >= LOOK_M.min && Math.hypot(f.x, f.y) <= LOOK_M.max;
  const found = circlesIn(ways, sizes);
  const here = circleHere(ways, found, sizes, near);
  if (here) return at(here);

  // Perhaps one or two lines were shared from here. Many middles fit them equally well,
  // so any will do. More than two that no circle explains do not show a middle, so a
  // middle is not chosen by them.
  const farAway = new Set(found.filter((c) => !near(c)).flatMap((c) => c.ways));
  const own = ways.filter((w) => !farAway.has(w));
  let [fits, most] = [[] as LatLon[], 0];
  if (own.length) {
    eachMiddleHere((x, y) => {
      const n = Math.min(2, fitAt(x, y, own, sizes).ways.length);
      if (!n || n < most) return;
      if (n > most) [fits, most] = [[], n];
      fits.push(at({ x, y }));
    });
  }
  if (!fits.length) return null;
  return fits[Math.min(fits.length - 1, Math.floor(random() * fits.length))]!;
}

export interface Numbers { distanceM: number; movingS: number; elapsedS: number; climbM: number }

export interface SharedRoute {
  /** What is left of the line. Joining the pieces would draw a straight line that points at the hidden place. */
  pieces: TrackPoint[][];
  numbers: Numbers;
}

/**
 * Removes the parts of a track that would reveal a private place, and works out
 * the numbers to show with the rest. This runs on the phone, before anything is
 * uploaded.
 *
 * The real total must stay here: total minus visible line is how far the hidden
 * place is from the edge, and a handful of activities then give away the exact
 * house. Time and climb would do the same. So all numbers come from the visible
 * parts, plus an amount for each hidden part that depends only on the circle and
 * the line around it, which everyone can see anyway.
 */
export function hideParts(points: readonly TrackPoint[], circles: readonly PrivateZone[], sport: Sport, saved: Numbers): SharedRoute {
  const circleAt = (p: LatLon): PrivateZone | null => circles.reduce<PrivateZone | null>(
    (big, c) => (c.radiusM > (big?.radiusM ?? 0) && distance(c, p) < c.radiusM ? c : big), null);
  const last = points.length - 1;
  /** First and last index of each visible part. One point alone is not a line. */
  const parts: [number, number][] = [];
  let hidden = false;
  let from = -1;
  points.forEach((p, i) => {
    const visible = !circles.some((c) => distance(c, p) < c.radiusM);
    if (visible && from < 0) from = i;
    if (!visible) hidden = true;
    const end = visible ? i : i - 1;
    if (from >= 0 && (!visible || i === last)) {
      if (end > from) parts.push([from, end]);
      from = -1;
    }
  });
  const pieces = parts.map(([a, b]) => points.slice(a, b + 1));
  if (!hidden) return { pieces, numbers: saved };

  const pace = saved.distanceM > 0 ? saved.movingS / saved.distanceM : 0;
  if (!parts.length) {
    const [a, b] = [points[0]!, points[last]!];
    // A round trip says nothing about where it was. Between two places, the real length would.
    if (distance(a, b) <= NEAR_M) return { pieces, numbers: saved };
    const [ca, cb] = [circleAt(a) ?? { ...a, radiusM: 0 }, circleAt(b) ?? { ...b, radiusM: 0 }];
    const distanceM = Math.max(distance(ca, cb), ca.radiusM, cb.radiusM);
    const movingS = pace ? distanceM * pace : saved.movingS;
    return { pieces, numbers: { distanceM, movingS, elapsedS: movingS + Math.max(0, saved.elapsedS - saved.movingS), climbM: 0 } };
  }

  const seen = { d: 0, moving: 0, elapsed: 0, climb: 0 };
  for (const piece of pieces) {
    const t = totalsOf(piece, sport);
    seen.d += t.distanceM;
    seen.moving += t.movingS;
    seen.climb += t.climbM;
    seen.elapsed += (piece[piece.length - 1]!.t - piece[0]!.t) / 1000;
  }
  let extra = 0;
  const [first, end] = [parts[0]![0], parts[parts.length - 1]![1]];
  if (first > 0) extra += circleAt(points[first - 1]!)!.radiusM;
  if (end < last) extra += circleAt(points[end + 1]!)!.radiusM;
  for (let i = 1; i < parts.length; i++) {
    const [out, back] = [parts[i - 1]![1], parts[i]![0]];
    extra += Math.max(distance(points[out]!, points[back]!), straightAcross(pieces[i - 1]!, circleAt(points[out + 1]!)!));
  }

  const distanceM = seen.d + extra;
  const more = seen.d > 0 && seen.moving > 0 ? distanceM / seen.d : 0;
  const movingS = more ? seen.moving * more : pace ? distanceM * pace : saved.movingS;
  // Some totals come from a watch or a treadmill and not from the points. Then the same share of them counts.
  const all = totalsOf(points, sport);
  const own = (mine: number, measured: number) => (measured > 0 && Math.abs(mine - measured) > Math.max(5, measured * 0.01) ? mine / measured : 1);
  const time = movingS * own(saved.movingS, all.movingS);
  return {
    pieces,
    numbers: {
      distanceM: distanceM * own(saved.distanceM, all.distanceM), movingS: time, elapsedS: time + Math.max(0, seen.elapsed - seen.moving),
      climbM: seen.climb * (more || 1) * own(saved.climbM, all.climbM),
    },
  };
}

/** How long a straight line through the circle is when it goes on in the direction in which the visible part ends. */
function straightAcross(piece: readonly TrackPoint[], c: PrivateZone): number {
  const edge = piece[piece.length - 1]!;
  let before = piece.length - 2;
  // A few metres apart, or the direction would be mostly GPS noise.
  while (before > 0 && distance(piece[before]!, edge) < 20) before--;
  const a = toLocal(edge, piece[before]!);
  const b = toLocal(edge, c);
  const size = Math.hypot(a.x, a.y) * Math.hypot(b.x, b.y);
  return size > 0 ? Math.max(0, -(a.x * b.x + a.y * b.y) / size) * 2 * c.radiusM : 0;
}
