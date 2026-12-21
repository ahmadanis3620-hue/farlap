import { describe, expect, it } from 'vitest';
import { findEfforts, findEffortsIn, prepareTrack, sportGroup } from '../match';
import type { LatLon, TrackPoint } from '../types';
import { at, rng, T0 } from './helpers';

type Path = (m: number) => [north: number, east: number];
interface Ride { speed: number; every?: number; noise?: number; seed?: number; fromS?: number; leg?: number }

/** Follows a path given in metres, from one distance to another (backwards too). */
function follow(path: Path, fromM: number, toM: number, o: Ride): TrackPoint[] {
  const r = rng(o.seed ?? 1);
  // Two uniform values make one roughly normal error.
  const err = () => (o.noise ?? 0) * (r() + r() + r() + r() - 2) * 1.73;
  const total = Math.abs(toM - fromM);
  const every = o.every ?? 1;
  const out: TrackPoint[] = [];
  for (let s = 0; ; s += every) {
    const m = Math.min(total, s * o.speed);
    const [n, e] = path(fromM + Math.sign(toM - fromM) * m);
    out.push({ t: T0 + ((o.fromS ?? 0) + (m === total ? total / o.speed : s)) * 1000, ...at(n + err(), e + err()), leg: o.leg ?? 0 });
    if (m === total) return out;
  }
}
const line = (path: Path, fromM: number, toM: number, step = 10): LatLon[] => {
  const n = Math.ceil((toM - fromM) / step);
  return Array.from({ length: n + 1 }, (_, i) => at(...path(fromM + ((toM - fromM) * i) / n)));
};
const wait = (at0: TrackPoint, seconds: number, noise = 0, seed = 9): TrackPoint[] => {
  const r = rng(seed);
  return Array.from({ length: seconds }, (_, i) => ({
    ...at0, t: at0.t + (i + 1) * 1000,
    lat: at0.lat + ((r() - 0.5) * 2 * noise) / 111_195, lon: at0.lon + ((r() - 0.5) * 2 * noise) / 69_000,
  }));
};
const later = (pts: TrackPoint[], after: TrackPoint[], gapS = 1, leg?: number): TrackPoint[] => {
  const shift = after[after.length - 1]!.t + gapS * 1000 - pts[0]!.t;
  return [...after, ...pts.map((p) => ({ ...p, t: p.t + shift, leg: leg ?? p.leg }))];
};

const north: Path = (m) => [m, 0];
const winding: Path = (m) => [m, 60 * Math.sin(m / 90)];
const circle = (around: number): Path => {
  const r = around / (2 * Math.PI);
  return (m) => [r * Math.sin(m / r), r - r * Math.cos(m / r)];
};
/** Two bends that come back close to where they started. */
const hairpin: Path = (m) => (m < 300 ? [m, 0] : m < 360 ? [300, m - 300] : [660 - m, 60]);

describe('one pass', () => {
  it('times the covered part, not the whole activity', () => {
    const [e, ...rest] = findEfforts(line(north, 500, 1500), follow(north, 0, 3000, { speed: 4 }), 'run');
    expect(rest).toEqual([]);
    expect(e!.seconds).toBeCloseTo(250, 0);
    expect((e!.startT - T0) / 1000).toBeCloseTo(125, 0);
    expect(e!.from).toBe(125);
    expect(e!.to).toBe(375);
  });
  it('reads times between two points when they are far apart', () => {
    const pts = follow(north, 0, 3000, { speed: 7.3, every: 10 });
    const e = findEfforts(line(north, 512, 1777), pts, 'ride')[0]!;
    expect(e.seconds).toBeCloseTo((1777 - 512) / 7.3, 1);
    expect(e.startT).toBeGreaterThan(pts[e.from]!.t - 10_000);
    expect(e.startT).toBeLessThan(pts[e.from]!.t + 10_000);
  });
  it('follows bends, with points up to 10 seconds apart', () => {
    for (const every of [1, 3, 10]) {
      const e = findEfforts(line(winding, 400, 2400), follow(winding, 0, 3000, { speed: 5, every }), 'run');
      expect(e).toHaveLength(1);
      expect(e[0]!.seconds).toBeCloseTo(400, -1);
    }
  });
  it.each(['north', 'winding', 'hairpin'] as const)('finds it through GPS noise of about 5 m (%s)', (name) => {
    const [path, a, b] = { north: [north, 200, 1200], winding: [winding, 300, 1500], hairpin: [hairpin, 50, 600] }[name] as [Path, number, number];
    const want = (b - a) / 3.5;
    for (let seed = 1; seed <= 25; seed++) {
      const pts = follow(path, 0, name === 'hairpin' ? 660 : 2000, { speed: 3.5, noise: 5, seed });
      const e = findEfforts(line(path, a, b), pts, 'run');
      expect(e, `seed ${seed}`).toHaveLength(1);
      expect(Math.abs(e[0]!.seconds - want), `seed ${seed}`).toBeLessThan(8);
    }
  });
  it('finds a stretch that was cut from a noisy recording, in that recording and in others', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const own = follow(winding, 0, 2000, { speed: 1.4, noise: 4, seed });
      const cut = own.slice(300, 1101);
      const [mine, ...rest] = findEfforts(cut, own, 'walk');
      expect(rest).toEqual([]);
      // At walking pace, 4 m of random error at both ends is worth many seconds.
      expect(Math.abs(mine!.seconds - 800), `own ${seed}`).toBeLessThan(20);
      const other = findEfforts(cut, follow(winding, 0, 2000, { speed: 1.6, noise: 3, seed: seed + 100 }), 'walk');
      expect(other, `other ${seed}`).toHaveLength(1);
      expect(Math.abs(other[0]!.seconds - 700), `other ${seed}`).toBeLessThan(20);
    }
  });
  it('ignores one GPS leap on the way', () => {
    const pts = follow(north, 0, 1500, { speed: 4 });
    pts[200] = { ...pts[200]!, ...at(800, 900) };
    expect(findEfforts(line(north, 300, 1300), pts, 'run')).toHaveLength(1);
  });
  it.each([60, 100, 140, 200])('works on a short stretch of %i m', (m) => {
    const e = findEfforts(line(north, 100, 100 + m), follow(north, 0, 500, { speed: 5, noise: 2 }), 'run');
    expect(e).toHaveLength(1);
    expect(Math.abs(e[0]!.seconds - m / 5)).toBeLessThan(2);
  });
  it('works across the date line and near the pole', () => {
    for (const lat of [-17, 84]) {
      const k = 111_195 * Math.cos((lat * Math.PI) / 180);
      const east = (m: number) => { const lon = 179.995 + m / k; return { lat, lon: lon > 180 ? lon - 360 : lon }; };
      const pts = Array.from({ length: 501 }, (_, i) => ({ t: T0 + i * 1000, ...east(i * 4), leg: 0 }));
      const e = findEfforts([east(300), east(900), east(1500)], pts, 'run');
      expect(e).toHaveLength(1);
      expect(e[0]!.seconds).toBeCloseTo(300, 0);
    }
  });
});

describe('what does not count', () => {
  const stretch = line(north, 500, 1500);
  it('the wrong direction', () => {
    expect(findEfforts(stretch, follow(north, 3000, 0, { speed: 4 }), 'run')).toEqual([]);
    for (const m of [60, 100, 200]) {
      expect(findEfforts(line(north, 100, 100 + m), follow(north, 500, 0, { speed: 4, noise: 4 }), 'run')).toEqual([]);
    }
  });
  it('a loop run the other way round', () => {
    for (const around of [160, 400, 2000]) {
      const loop = circle(around);
      expect(findEfforts(line(loop, 0, around), follow(loop, around * 3, 0, { speed: 4 }), 'run')).toEqual([]);
    }
  });
  it('only a part of it', () => {
    expect(findEfforts(stretch, follow(north, 0, 1400, { speed: 4 }), 'run')).toEqual([]);
    expect(findEfforts(stretch, follow(north, 540, 3000, { speed: 4 }), 'run')).toEqual([]);
    expect(findEfforts(stretch, follow(north, 700, 1200, { speed: 4 }), 'run')).toEqual([]);
  });
  it('a parallel road 60 m away', () => {
    expect(findEfforts(stretch, follow((m) => [m, 60], 0, 3000, { speed: 4 }), 'run')).toEqual([]);
  });
  it('the same ends with a detour between them', () => {
    const detour: Path = (m) => [m, m > 900 && m < 1100 ? 100 - Math.abs(m - 1000) : 0];
    expect(findEfforts(stretch, follow(detour, 0, 2000, { speed: 4 }), 'run')).toEqual([]);
  });
  it('a shortcut across a bend', () => {
    const cut = [...follow(hairpin, 0, 100, { speed: 4 })];
    const back = follow(hairpin, 560, 660, { speed: 4 });
    expect(findEfforts(line(hairpin, 50, 620), later(back, cut, 15), 'run')).toEqual([]);
  });
  it('standing still in the middle', () => {
    const p: TrackPoint = { t: T0, ...at(130), leg: 0 };
    for (const m of [50, 60, 100]) expect(findEfforts(line(north, 130 - m / 2, 130 + m / 2), wait(p, 1800, 8), 'run')).toEqual([]);
  });
  it('a part with no recording, even when it would fit', () => {
    const pts = later(follow(north, 1200, 2000, { speed: 4 }), follow(north, 0, 800, { speed: 4 }), 100, 1);
    expect(findEfforts(stretch, pts, 'run')).toEqual([]);
    // The same hole inside one leg, wide enough that the path between is unknown.
    const hole = later(follow(north, 1300, 2000, { speed: 12 }), follow(north, 0, 700, { speed: 12 }), 50);
    expect(findEfforts(stretch, hole, 'ride')).toEqual([]);
  });
  it('a stretch too short or empty, or an activity without points', () => {
    const pts = follow(north, 0, 500, { speed: 4 });
    expect(findEfforts([], pts, 'run')).toEqual([]);
    expect(findEfforts([at(0)], pts, 'run')).toEqual([]);
    expect(findEfforts([at(5), at(5)], pts, 'run')).toEqual([]);
    expect(findEfforts(line(north, 0, 30), pts, 'run')).toEqual([]);
    expect(findEfforts(stretch, [], 'run')).toEqual([]);
    expect(findEfforts(stretch, pts.slice(0, 1), 'run')).toEqual([]);
  });
});

describe('several passes', () => {
  const noOverlap = (e: { startT: number; seconds: number }[]) =>
    e.slice(1).every((x, i) => x.startT >= e[i]!.startT + e[i]!.seconds * 1000 - 1);

  it.each([[400, 0], [400, 4], [1500, 5]])('counts each lap of a %i m loop (noise %i m)', (around, noise) => {
    const loop = circle(around);
    const e = findEfforts(line(loop, 0, around), follow(loop, 0, around * 6, { speed: 4, noise }), 'run');
    expect(e).toHaveLength(6);
    expect(noOverlap(e)).toBe(true);
    for (const x of e) expect(Math.abs(x.seconds - around / 4)).toBeLessThan(8);
  });
  it('counts each lap when the loop was drawn a little too long or too short', () => {
    const loop = circle(800);
    const pts = follow(loop, 0, 4850, { speed: 4 });
    expect(findEfforts(line(loop, 100, 912), pts, 'run')).toHaveLength(5);
    expect(findEfforts(line(loop, 100, 888), pts, 'run')).toHaveLength(5);
  });
  it('counts one side of a running track once per lap', () => {
    const loop = circle(400);
    const e = findEfforts(line(loop, 150, 250), follow(loop, 0, 4000, { speed: 5, noise: 2 }), 'run');
    expect(e).toHaveLength(10);
    for (const x of e) expect(Math.abs(x.seconds - 20)).toBeLessThan(3);
  });
  it('counts only the outward half of an out-and-back', () => {
    const pts = later(follow(north, 2000, 0, { speed: 4 }), follow(north, 0, 2000, { speed: 5 }));
    const e = findEfforts(line(north, 500, 1500), pts, 'run');
    expect(e).toHaveLength(1);
    expect(e[0]!.seconds).toBeCloseTo(200, 0);
  });
  it('times hill repeats from when the person sets off, not from when they arrive to rest', () => {
    let pts = follow(north, 0, 600, { speed: 4 });
    for (let i = 0; i < 4; i++) {
      pts = later(follow(north, 600, 0, { speed: 3 }), pts);
      pts = [...pts, ...wait(pts[pts.length - 1]!, 90, 3, i)];
      pts = later(follow(north, 0, 600, { speed: 4 }), pts);
    }
    const e = findEfforts(line(north, 0, 600), pts, 'run');
    expect(e).toHaveLength(5);
    expect(noOverlap(e)).toBe(true);
    for (const x of e) expect(Math.abs(x.seconds - 150)).toBeLessThan(5);
  });
  it('uses the second start of someone who turned back', () => {
    const out = follow(north, 0, 545, { speed: 4 });
    const back = later(follow(north, 545, 480, { speed: 4 }), out);
    const pts = later(follow(north, 480, 2000, { speed: 4 }), back);
    const e = findEfforts(line(north, 500, 1500), pts, 'run');
    expect(e).toHaveLength(1);
    expect(e[0]!.seconds).toBeCloseTo(250, 0);
  });
});

describe('pauses', () => {
  it('count as clock time', () => {
    const pts = later(follow(north, 1000, 2000, { speed: 4 }), follow(north, 0, 1000, { speed: 4 }), 60, 1);
    const e = findEfforts(line(north, 500, 1500), pts, 'run');
    expect(e).toHaveLength(1);
    expect(e[0]!.seconds).toBeCloseTo(250 + 60, 0);
  });
  it('do not break a match when the person restarts a few metres on', () => {
    const pts = later(follow(north, 1020, 2000, { speed: 4 }), follow(north, 0, 1000, { speed: 4 }), 60, 1);
    expect(findEfforts(line(north, 500, 1500), pts, 'run')).toHaveLength(1);
  });
  it('never put a time inside the pause itself', () => {
    // The stretch ends where the recording stopped, and the next leg starts there too.
    const pts = later(follow(north, 1000, 2000, { speed: 4 }), follow(north, 0, 1000, { speed: 4 }), 600, 1);
    const e = findEfforts(line(north, 400, 1000), pts, 'run');
    expect(e).toHaveLength(1);
    expect(e[0]!.seconds).toBeCloseTo(150, 0);
    const next = findEfforts(line(north, 1000, 1600), pts, 'run');
    expect(next).toHaveLength(1);
    expect(next[0]!.seconds).toBeCloseTo(150, 0);
  });
  it('waiting with noise on the way does not hide the pass', () => {
    const out = follow(north, 0, 1000, { speed: 4 });
    const pts = later(follow(north, 1000, 2000, { speed: 4 }), [...out, ...wait(out[out.length - 1]!, 300, 7)]);
    const e = findEfforts(line(north, 500, 1500), pts, 'run');
    expect(e).toHaveLength(1);
    expect(e[0]!.seconds).toBeCloseTo(551, 0);
  });
});

describe('many stretches', () => {
  it('checks an 8 hour track against 200 stretches quickly', () => {
    // Laps of a 9 km loop, so every stretch on it is covered again and again.
    const loop = circle(9000);
    const pts = follow(loop, 0, 8 * 3600 * 8, { speed: 8, noise: 3 });
    expect(pts.length).toBeGreaterThan(28_000);
    const stretches = Array.from({ length: 200 }, (_, i) =>
      i % 2 ? line(loop, i * 40, i * 40 + 300 + i * 20) : line((m) => [m + 40_000 * (i % 7), i * 900], 0, 1200));
    const started = performance.now();
    const track = prepareTrack(pts, 'ride');
    const counts = stretches.map((s) => findEffortsIn(s, track).length);
    const ms = performance.now() - started;
    for (let i = 1; i < 200; i += 2) expect(counts[i]).toBeGreaterThanOrEqual(24);
    expect(ms).toBeLessThan(3000);
  });
  it('stays quick when someone stands on the start for hours', () => {
    const p: TrackPoint = { t: T0, ...at(0), leg: 0 };
    const pts = later(follow(north, 0, 2000, { speed: 4 }), wait(p, 6 * 3600, 20));
    const started = performance.now();
    const e = findEfforts(line(north, 0, 1000), pts, 'run');
    expect(performance.now() - started).toBeLessThan(500);
    expect(e).toHaveLength(1);
    expect(e[0]!.seconds).toBeLessThan(270);
  });
});

it('puts sports whose times can be compared in one group', () => {
  expect(['run', 'trail_run', 'walk', 'hike'].map((s) => sportGroup(s as 'run'))).toEqual(['foot', 'foot', 'foot', 'foot']);
  expect(['ride', 'ebike', 'skate'].map((s) => sportGroup(s as 'ride'))).toEqual(['wheels', 'wheels', 'wheels']);
  expect(['swim', 'row', 'ski'].map((s) => sportGroup(s as 'swim'))).toEqual(['other', 'other', 'other']);
});
