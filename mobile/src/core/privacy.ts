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

/**
 * On a new phone the spots are gone, but the lines shared from the old one are
 * still online. A second circle around the same home would narrow it down, so
 * this looks for a middle that fits where those lines stop. Null means that none
 * of them stop near this place.
 */
export function centreFromLines(place: LatLon, lineEnds: readonly LatLon[], sizes: readonly number[], random: () => number): LatLon | null {
  const near = lineEnds.filter((e) => distance(e, place) < Math.max(...sizes) + 150).map((e) => toLocal(place, e));
  let found: { centre: LatLon; off: number }[] = [];
  let most = 0;
  // The new start is not exactly where the old one was, so look a little beyond the usual shift.
  for (let shift = 30; near.length && shift <= 115; shift += 2.5) {
    for (let a = 0; a < 2 * Math.PI; a += Math.PI / 60) {
      let hits = 0;
      let off = 0;
      for (const e of near) {
        const d = Math.hypot(e.x - shift * Math.cos(a), e.y - shift * Math.sin(a));
        // The line starts with the first recorded point outside, so a few metres further out.
        const miss = Math.min(...sizes.map((r) => Math.abs(d - r - 3)));
        if (miss <= 9) { hits++; off += miss ** 2; }
      }
      if (hits > most) { most = hits; found = []; }
      if (hits && hits === most) found.push({ centre: move(place, shift, a), off });
    }
  }
  if (!found.length) return null;
  // With one or two ends, many middles fit equally well. Then any of them will do.
  if (most < 3) return found[Math.min(found.length - 1, Math.floor(random() * found.length))]!.centre;
  return found.reduce((a, b) => (b.off < a.off ? b : a)).centre;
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
