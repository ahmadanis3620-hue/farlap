/** Whether a hidden place stays hidden from someone who has everything that was uploaded. */
import { describe, expect, it } from 'vitest';
import { deriveActivity } from '../activity';
import { distance, encodePolyline, pathLength, simplify, toLocal } from '../geo';
import { centreFromLines, findSpot, hideParts, shiftedCentre, SMALLEST_M, type Numbers, type PrivateZone, type Spot } from '../privacy';
import type { LatLon, TrackPoint } from '../types';
import { at, rng, steady, T0 } from './helpers';

const RUN = { sport: 'run', source: 'recorded', now: T0 } as const;
const savedOf = (points: TrackPoint[]): Numbers => deriveActivity(points, RUN).activity;
const cut = (points: TrackPoint[], circles: PrivateZone[], saved = savedOf(points)) => hideParts(points, circles, 'run', saved);
const median = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1]!;
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());

/** Follows corners given as metres north and east, at 3 m/s with a point per second, GPS noise, and a steady climb. */
function walk(corners: readonly (readonly [number, number])[], o: { r?: () => number; fromS?: number; grade?: number } = {}): TrackPoint[] {
  const points: TrackPoint[] = [];
  let [t, gone, n, e] = [o.fromS ?? 0, 0, 0, 0];
  for (let i = 1; i < corners.length; i++) {
    const [[n0, e0], [n1, e1]] = [corners[i - 1]!, corners[i]!];
    const steps = Math.max(1, Math.round(Math.hypot(n1 - n0, e1 - e0) / 3));
    for (let k = 0; k < steps; k++, t++, gone += 3) {
      if (o.r) [n, e] = [0.95 * n + gauss(o.r) * 0.9, 0.95 * e + gauss(o.r) * 0.9];
      points.push({ t: T0 + t * 1000, leg: 0, acc: 4, ele: 100 + gone * (o.grade ?? 0), ...at(n0 + ((n1 - n0) * k) / steps + n, e0 + ((e1 - e0) * k) / steps + e) });
    }
  }
  return points;
}

describe('the numbers that go with a line', () => {
  const circle = { ...at(60, 40), radiusM: 200 };

  it('are the same whatever happened inside the hidden circle', () => {
    // Everyone sees the same line, from 260 m north to 2 km and back. The home and the way inside differ.
    const seen = walk([[300, 40], [2000, 40], [2000, 400], [300, 200]], { fromS: 5000, grade: 0.05 });
    const uploads = [
      walk([[0, 0], [300, 40]]), walk([[120, 90], [300, 40]]), walk([[0, 0], [100, -60], [-50, 60], [90, 60], [300, 40]], { grade: 0.1 }),
    ].map((before) => {
      const start = before.map((p) => ({ ...p, t: p.t + (5000 - before.length) * 1000 }));
      const home = start.filter((p) => distance(p, circle) < circle.radiusM);
      const back = [...home].reverse().map((p, i) => ({ ...p, t: seen[seen.length - 1]!.t + (i + 1) * 1000 }));
      const all = [...home, ...seen, ...back];
      return { real: savedOf(all).distanceM, shared: cut(all, [circle]) };
    });
    expect(Math.max(...uploads.map((u) => u.real)) - Math.min(...uploads.map((u) => u.real))).toBeGreaterThan(200);
    for (const u of uploads) expect(u.shared).toEqual(uploads[0]!.shared);
  });

  it('are the same whatever happened in a gap', () => {
    const place = { ...at(1500), radiusM: 200 };
    const [before, after] = [walk([[0, 0], [1299, 0]]), walk([[1701, 0], [3000, 0]], { fromS: 2000 })];
    const shared = [[[1305, 0], [1695, 0]], [[1305, 0], [1500, 150], [1400, -100], [1695, 0]], [[1305, 0], [1500, 0], [1500, 1], [1695, 0]]]
      .map((way) => cut([...before, ...walk(way as [number, number][], { fromS: 450 }), ...after], [place]));
    expect(shared[0]!.pieces).toHaveLength(2);
    expect(shared[1]).toEqual(shared[0]);
    expect(shared[2]).toEqual(shared[0]);
  });

  it('do not lead to the home, however many activities are shared', () => {
    // The reviewer's attack, in its strongest form: the attacker already knows the middle of the circle,
    // the speed, and the slope. The missing metres are then the way from the home to the edge, twice.
    const HOMES = 100;
    const misses: Record<string, number[]> = {};
    for (let h = 0; h < HOMES; h++) {
      const r = rng(700 + h);
      const zone = { ...shiftedCentre(at(0), r), radiusM: 200 };
      const c = toLocal(at(0), zone);
      const seen = Array.from({ length: 12 }, () => {
        const [a, b, far] = [r() * 2 * Math.PI, r() * 2 * Math.PI, 500 + r() * 400];
        const points = walk([[0, 0], [far * Math.cos(a), far * Math.sin(a)], [far * Math.cos(b), far * Math.sin(b)], [0, 0]], { r, grade: 0.1 });
        const saved = savedOf(points);
        const { pieces, numbers } = cut(points, [zone], saved);
        const line = pieces.reduce((n, p) => n + pathLength(p), 0);
        const [first, last] = [toLocal(at(0), pieces[0]![0]!), toLocal(at(0), pieces.at(-1)!.at(-1)!)];
        const metres = (n: Numbers) => ({ distance: n.distanceM, time: n.movingS * 3, elapsed: n.elapsedS * 3, climb: n.climbM * 10 });
        return { line, first, last, exact: metres(saved), shared: metres(numbers) };
      });
      const attack = (metresOf: (s: (typeof seen)[number]) => number): number => {
        let best = { cost: Infinity, miss: 0 };
        for (let x = c.x - 100; x <= c.x + 100; x += 8) {
          for (let y = c.y - 100; y <= c.y + 100; y += 8) {
            const off = Math.hypot(x - c.x, y - c.y);
            if (off < 38 || off > 102) continue;
            // A constant and a share of the line are free, so a systematic difference does not protect anything.
            const rows = seen.map((s) => ({ v: s.line, z: metresOf(s) - s.line - Math.hypot(x - s.first.x, y - s.first.y) - Math.hypot(x - s.last.x, y - s.last.y) }));
            const [mv, mz] = [rows.reduce((n, q) => n + q.v, 0) / rows.length, rows.reduce((n, q) => n + q.z, 0) / rows.length];
            const slope = rows.reduce((n, q) => n + (q.v - mv) * (q.z - mz), 0) / rows.reduce((n, q) => n + (q.v - mv) ** 2, 0);
            const cost = rows.reduce((n, q) => n + (q.z - mz - slope * (q.v - mv)) ** 2, 0);
            if (cost < best.cost) best = { cost, miss: Math.hypot(x, y) };
          }
        }
        return best.miss;
      };
      (misses.circle ??= []).push(Math.hypot(c.x, c.y));
      for (const kind of ['distance', 'time', 'elapsed', 'climb'] as const) {
        (misses[`exact ${kind}`] ??= []).push(attack((s) => s.exact[kind]));
        (misses[kind] ??= []).push(attack((s) => s.shared[kind]));
      }
    }
    const near = (kind: string) => misses[kind]!.filter((m) => m <= 25).length / HOMES;
    // With the exact numbers it works, or this test would prove nothing.
    for (const kind of ['distance', 'time', 'elapsed', 'climb']) expect(near(`exact ${kind}`), `exact ${kind}`).toBeGreaterThan(0.5);
    // With what we upload it does no better than pointing at the middle of the circle. The two are
    // equal over many homes. With 100, chance moves the median by about 4 m. A blind guess at 40 to 100 m
    // from that middle is within 25 m of the home in 7 of 100, and by chance in up to 15.
    for (const kind of ['distance', 'time', 'elapsed', 'climb']) {
      expect(median(misses[kind]!), kind).toBeGreaterThanOrEqual(0.85 * median(misses.circle!));
      expect(near(kind), kind).toBeLessThanOrEqual(0.15);
    }
  }, 60_000);

  it('are close to the real ones, and keep the pace', () => {
    const points = walk([[0, 0], [0, 2500], [1000, 2500], [1000, 0], [0, 0]], { r: rng(3), grade: 0.02 });
    const real = savedOf(points);
    const { numbers } = cut(points, [{ ...at(50, 50), radiusM: 200 }]);
    expect(Math.abs(numbers.distanceM - real.distanceM)).toBeLessThan(200);
    expect(numbers.distanceM).not.toBe(real.distanceM);
    expect(numbers.movingS / numbers.distanceM).toBeCloseTo(real.movingS / real.distanceM, 2);
    expect(numbers.elapsedS).toBeGreaterThanOrEqual(numbers.movingS);
    expect(Math.abs(numbers.climbM - real.climbM)).toBeLessThan(10);
    // Straight through a private place: nearly exact.
    const through = cut(steady(1000, 3), [{ ...at(1500), radiusM: 200 }]);
    expect(Math.abs(through.numbers.distanceM - 3000)).toBeLessThan(15);
  });

  it('follow a total that was corrected by a watch, without giving away the hidden part', () => {
    const points = steady(1000, 3);
    const zone = { ...at(0, 60), radiusM: 200 };
    const plain = cut(points, [zone]);
    const watch = cut(points, [zone], { ...savedOf(points), distanceM: 3300, climbM: 40 });
    expect(watch.numbers.distanceM / plain.numbers.distanceM).toBeCloseTo(1.1, 2);
  });

  it('are exact when nothing is hidden, and when only a round trip is hidden completely', () => {
    const saved = { distanceM: 1234.5, movingS: 600, elapsedS: 700, climbM: 12 };
    expect(cut(steady(400, 3), [], saved).numbers).toEqual(saved);
    expect(cut([], [{ ...at(0), radiusM: 200 }], saved)).toEqual({ pieces: [], numbers: saved });
    const lap = walk([[0, 0], [50, 0], [50, 50], [0, 50], [0, 0]]);
    expect(cut(lap, [{ ...at(0, 60), radiusM: 200 }], saved)).toEqual({ pieces: [], numbers: saved });
    // From one hidden place to another, the length would say how far apart they are.
    const between = cut(steady(100, 3), [{ ...at(-60), radiusM: 200 }, { ...at(320), radiusM: 200 }], { ...saved, distanceM: 300 });
    expect(between.pieces).toEqual([]);
    expect(between.numbers.distanceM).toBeCloseTo(380, 0);
  });
});

describe('the pieces that are left', () => {
  const run = steady(1000, 3);
  it('leave out both ends and every private place', () => {
    const circles = [{ ...at(0, 70), radiusM: 200 }, { ...at(3000, 70), radiusM: 200 }, { ...at(1500, 70), radiusM: 200 }];
    const { pieces } = cut(run, circles);
    expect(pieces).toHaveLength(2);
    for (const p of pieces.flat()) for (const c of circles) expect(distance(p, c)).toBeGreaterThanOrEqual(c.radiusM);
  });
  it('are none when the whole activity is near home', () => {
    expect(cut(steady(20, 3), [{ ...at(0, 70), radiusM: 200 }]).pieces).toEqual([]);
  });
});

describe('hidden circles', () => {
  const random = rng(11);
  const near = (p: LatLon, metres: number): LatLon => {
    const k = 111_195;
    return { lat: p.lat + (gauss(random) * metres) / k, lon: p.lon + (gauss(random) * metres) / (k * Math.cos((p.lat * Math.PI) / 180)) };
  };
  /** What the phone does for each start. */
  const take = (place: LatLon, spots: Spot[]): Spot => {
    const known = findSpot(place, spots);
    if (known) return known;
    const spot = { ...place, id: String(spots.length), centre: shiftedCentre(place, random) };
    spots.push(spot);
    return spot;
  };

  it('have their middle 40 to 100 m away from the place, in every direction', () => {
    const off = Array.from({ length: 2000 }, (_, i) => {
      const home = { lat: -60 + i * 0.06, lon: -179 + i * 0.17 };
      const l = toLocal(home, shiftedCentre(home, random));
      return { d: Math.hypot(l.x, l.y), quarter: (l.x > 0 ? 1 : 0) + (l.y > 0 ? 2 : 0) };
    });
    expect(Math.min(...off.map((o) => o.d))).toBeGreaterThan(39);
    expect(Math.max(...off.map((o) => o.d))).toBeLessThan(101);
    for (const q of [0, 1, 2, 3]) expect(off.filter((o) => o.quarter === q).length).toBeGreaterThan(400);
  });

  it('stay the same for 20 starts from one home, also on the border of a grid cell', () => {
    for (let i = 0; i < 500; i++) {
      // The old rule rounded to 1/500 of a degree. These homes sit on such a border, or on a corner of four.
      const home = { lat: (22_500 + i + 0.5) / 500, lon: (500 + i * 3 + (i % 2 ? 0.5 : 0.1)) / 500 };
      const spots: Spot[] = [];
      for (let k = 0; k < 20; k++) take(near(home, 6), spots);
      expect(spots, `home ${i}`).toHaveLength(1);
    }
  });

  it('hold every place, also with many homes close to each other', () => {
    const spots: Spot[] = [];
    const homes = Array.from({ length: 400 }, () => at(random() * 1500, random() * 1500));
    for (const home of homes) expect(distance(home, take(home, spots).centre)).toBeLessThan(SMALLEST_M - 20);
    // Neighbours share circles, and asking again changes nothing.
    expect(spots.length).toBeLessThan(200);
    const before = spots.length;
    for (const home of homes) take(home, spots);
    expect(spots).toHaveLength(before);
  });

  it('are found again on a new phone from the lines that are online', () => {
    const misses: number[] = [];
    for (let h = 0; h < 30; h++) {
      const r = rng(300 + h);
      const home = at(h * 5000);
      const old = shiftedCentre(home, r);
      const ends = Array.from({ length: 10 }, (_, i) => {
        const a = r() * 2 * Math.PI;
        const track = walk([[h * 5000, 0], [h * 5000 + 1200 * Math.cos(a), 1200 * Math.sin(a)]], { r });
        const [line] = cut(track, [{ ...old, radiusM: i % 2 ? 200 : 400 }]).pieces;
        return simplify(line!, 5)[0]!;
      });
      const start = near(home, 6);
      const centre = centreFromLines(start, ends, [200, 400, 800], r)!;
      expect(distance(start, centre)).toBeLessThan(120);
      misses.push(distance(centre, old));
    }
    expect(median(misses)).toBeLessThan(5);
    expect(Math.max(...misses)).toBeLessThan(20);
  });

  it('are found again near home when many more lines stop around a place close by', () => {
    const misses: number[] = [];
    /** Where a line from metres north and east, going out in a direction, starts after the hidden part. */
    const endOf = (n: number, e: number, a: number, circle: PrivateZone, r: () => number) => {
      const track = walk([[n, e], [n + 1500 * Math.cos(a), e + 1500 * Math.sin(a)]], { r });
      return simplify(cut(track, [circle]).pieces[0]!, 5)[0]!;
    };
    // 24 homes go through every mix of the two home sizes and three café sizes four times.
    for (let h = 0; h < 24; h++) {
      const r = rng(700 + h);
      const north = h * 5000;
      const home = at(north);
      const old = { ...shiftedCentre(home, r), radiusM: h % 2 ? 200 : 400 };
      // Four runs from home, and forty from a café 300 to 500 m away, by four streets.
      const ends = Array.from({ length: 4 }, (_, i) => endOf(north, 0, (i + r()) * Math.PI / 2, old, r));
      const [far, toward] = [300 + r() * 200, r() * 2 * Math.PI];
      const [n, e] = [north + far * Math.cos(toward), far * Math.sin(toward)];
      const cafe = { ...shiftedCentre(at(n, e), r), radiusM: [200, 400, 800][h % 3]! };
      const streets = Array.from({ length: 4 }, (_, i) => (i + r()) * Math.PI / 2);
      for (let k = 0; k < 40; k++) ends.push(endOf(n, e, streets[k % 4]!, cafe, r));
      const start = near(home, 6);
      const centre = centreFromLines(start, ends, [200, 400, 800], r)!;
      expect(distance(start, centre)).toBeLessThan(120);
      misses.push(distance(centre, old));
    }
    expect(median(misses)).toBeLessThan(5);
    expect(Math.max(...misses)).toBeLessThan(20);
  }, 30_000);

  it('fit a single old line too, and are new where no line stops', () => {
    const end = at(50, 253);
    const centre = centreFromLines(at(0), [end], [200, 400, 800], rng(2))!;
    expect(Math.min(...[200, 400, 800].map((r) => Math.abs(distance(centre, end) - r - 3)))).toBeLessThan(10);
    expect(distance(at(0), centre)).toBeLessThan(120);
    expect(centreFromLines(at(0), [], [200, 400, 800], rng(2))).toBeNull();
    expect(centreFromLines(at(0), [at(9000)], [200, 400, 800], rng(2))).toBeNull();
  });

  it('encode to a line without the hidden part', () => {
    const { pieces } = cut(steady(1000, 3), [{ ...at(0, 70), radiusM: 200 }]);
    expect(encodePolyline(simplify(pieces[0]!, 5)).length).toBeLessThan(30);
  });
});
