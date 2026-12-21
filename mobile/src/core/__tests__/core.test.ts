import { describe, expect, it } from 'vitest';
import { deriveActivity } from '../activity';
import { judge, newFilterState } from '../filter';
import { formatDistance, formatDuration, formatSpeed, spokenUpdate } from '../format';
import { decodePolyline, distance, distanceToPath, encodePolyline, simplify } from '../geo';
import { hiddenCircle, shareablePieces } from '../privacy';
import { bestEffort, buildTrack, chartSeries, MILE, splits, totalsOf } from '../stats';
import { packTrack, unpackTrack } from '../trackcodec';
import type { TrackPoint } from '../types';
import { at, rng, steady, T0 } from './helpers';

describe('geo', () => {
  it('matches a published distance (London to Paris, about 343.5 km)', () => {
    const d = distance({ lat: 51.5074, lon: -0.1278 }, { lat: 48.8566, lon: 2.3522 });
    expect(d / 1000).toBeGreaterThan(343);
    expect(d / 1000).toBeLessThan(344);
  });
  it("matches Google's documented polyline example", () => {
    const pts = [{ lat: 38.5, lon: -120.2 }, { lat: 40.7, lon: -120.95 }, { lat: 43.252, lon: -126.453 }];
    expect(encodePolyline(pts)).toBe('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
    expect(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@')).toEqual(pts);
  });
  it('measures distance to a line, not only to its corners', () => {
    expect(distanceToPath(at(500, 30), [at(0), at(1000)])).toBeCloseTo(30, 0);
  });
  it('simplifies a straight line to its ends but keeps a corner', () => {
    const line = steady(100, 3);
    expect(simplify(line, 5)).toHaveLength(2);
    expect(simplify([...line, { ...line[100]!, ...at(300, 200) }], 5)).toHaveLength(3);
  });
});

describe('totals', () => {
  it('measures a steady run', () => {
    const t = totalsOf(steady(1000, 3), 'run');
    expect(t.distanceM).toBeCloseTo(3000, -1);
    expect(t.movingS).toBe(1000);
    expect(t.maxSpeed).toBeCloseTo(3, 1);
  });
  it('never shows a top speed below the average, even after a few seconds', () => {
    const a = deriveActivity(steady(10, 3), { sport: 'run', source: 'recorded', now: T0 }).activity;
    expect(a.maxSpeed!).toBeGreaterThanOrEqual(a.distanceM / a.movingS);
    expect(deriveActivity([], { sport: 'run', source: 'recorded', now: T0 }).activity.maxSpeed).toBeNull();
  });
  it('ignores the gap between two legs', () => {
    const pts = [...steady(100, 3), ...steady(100, 3, { fromM: 5000, fromS: 1000, leg: 1 })];
    const t = totalsOf(pts, 'run');
    expect(t.distanceM).toBeCloseTo(600, -1);
    expect(t.movingS).toBe(200);
  });
  it('ignores a GPS leap', () => {
    const pts = steady(100, 3);
    pts.splice(50, 0, { ...pts[50]!, t: pts[49]!.t + 500, ...at(150, 4000) });
    expect(totalsOf(pts, 'run').distanceM).toBeLessThan(310);
  });
  it('counts a real climb but not altitude noise', () => {
    const r = rng(7);
    const flat = totalsOf(steady(3600, 3, { ele: () => 50 + (r() - 0.5) * 4 }), 'run');
    expect(flat.climbM).toBeLessThan(5);
    const hill = totalsOf(steady(1000, 3, { ele: (i) => i * 0.1 }), 'run');
    expect(hill.climbM).toBeGreaterThan(93);
    expect(hill.climbM).toBeLessThanOrEqual(100);
  });
  it('weights heart rate by time', () => {
    const pts = [...steady(100, 3, { hr: 120 }), ...steady(300, 3, { fromM: 303, fromS: 101, hr: 160 })];
    expect(deriveActivity(pts, { sport: 'run', source: 'recorded', now: T0 }).activity.avgHr).toBe(150);
  });
});

describe('splits', () => {
  it('cuts even kilometres and a short last one', () => {
    const s = splits(buildTrack(steady(1000, 3.5), 'run'), 1000, 'run');
    expect(s.map((x) => x.partial)).toEqual([false, false, false, true]);
    for (const x of s.slice(0, 3)) expect(x.movingS).toBeCloseTo(1000 / 3.5, 0);
    expect(s[3]!.distanceM).toBeCloseTo(500, -1);
  });
  it('adds up to the whole activity', () => {
    const pts = steady(2000, 3.1, { ele: (i) => 20 * Math.sin(i / 100) });
    const s = splits(buildTrack(pts, 'run'), MILE, 'run');
    const t = totalsOf(pts, 'run');
    const sum = (f: (x: (typeof s)[number]) => number) => s.reduce((a, x) => a + f(x), 0);
    expect(sum((x) => x.distanceM)).toBeCloseTo(t.distanceM, 3);
    expect(sum((x) => x.movingS)).toBeCloseTo(t.movingS, 3);
    expect(sum((x) => x.climbM)).toBeCloseTo(t.climbM, 3);
  });
  it('handles one hop that crosses several split lines', () => {
    const pts: TrackPoint[] = [{ t: T0, ...at(0), leg: 0 }, { t: T0 + 900_000, ...at(3200), leg: 0 }];
    expect(splits(buildTrack(pts, 'run'), 1000, 'run').map((s) => s.partial)).toEqual([false, false, false, true]);
  });
});

describe('best efforts', () => {
  it('finds the fast part inside a slower run', () => {
    const pts = [
      ...steady(400, 2.5),
      ...steady(250, 4, { fromM: 1002.5, fromS: 401 }),
      ...steady(400, 2.5, { fromM: 2005, fromS: 652 }),
    ];
    const e = bestEffort(buildTrack(pts, 'run'), 1000)!;
    expect(e.seconds).toBeGreaterThan(248);
    expect(e.seconds).toBeLessThan(252);
  });
  it('agrees with a slow, obvious method on uneven tracks', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const r = rng(seed);
      const pts: TrackPoint[] = [];
      let d = 0;
      let t = T0;
      for (let i = 0; i < 250; i++) {
        pts.push({ t, ...at(d), leg: 0 });
        const dt = 1 + Math.floor(r() * 6);
        d += dt * (1.5 + r() * 4);
        t += dt * 1000;
      }
      const track = buildTrack(pts, 'run');
      let slow = Infinity;
      for (let hi = 1; hi < pts.length; hi++) {
        const from = track.dist[hi]! - 400;
        if (from < 0) continue;
        let lo = 0;
        while (track.dist[lo + 1]! <= from) lo++;
        const f = (from - track.dist[lo]!) / (track.dist[lo + 1]! - track.dist[lo]!);
        slow = Math.min(slow, (pts[hi]!.t - (pts[lo]!.t + f * (pts[lo + 1]!.t - pts[lo]!.t))) / 1000);
      }
      expect(bestEffort(track, 400)!.seconds).toBeCloseTo(slow, 6);
    }
  });
  it('does not let a pause create a record', () => {
    const paused = [...steady(100, 4), ...steady(150, 4, { fromM: 400, fromS: 700, leg: 1 })];
    expect(bestEffort(buildTrack(paused, 'run'), 1000)!.seconds).toBeGreaterThan(800);
  });
  it('returns nothing for a distance that was not covered', () => {
    expect(bestEffort(buildTrack(steady(100, 3), 'run'), 1000)).toBeNull();
  });
});

describe('filter', () => {
  it.each(['run', 'walk', 'hike', 'ride'] as const)('adds almost no distance while standing still (%s)', (sport) => {
    const r = rng(3);
    let s = newFilterState();
    const kept: TrackPoint[] = [];
    for (let i = 0; i < 1800; i++) {
      const p: TrackPoint = { t: T0 + i * 1000, ...at((r() - 0.5) * 6, (r() - 0.5) * 6), acc: 8, leg: 0 };
      const v = judge(s, p, sport);
      s = v.state;
      if (v.verdict === 'keep' || v.verdict === 'idle') kept.push({ ...p, still: v.verdict === 'idle' });
    }
    expect(totalsOf(kept, sport).distanceM).toBeLessThan(60);
  });
  it('drops bad fixes', () => {
    const s = judge(newFilterState(), { t: T0, ...at(0), acc: 5, leg: 0 }, 'run').state;
    expect(judge(s, { t: T0 + 1000, ...at(3), acc: 80, leg: 0 }, 'run').verdict).toBe('inaccurate');
    expect(judge(s, { t: T0 - 1000, ...at(3), acc: 5, leg: 0 }, 'run').verdict).toBe('stale');
    expect(judge(s, { t: T0 + 1000, ...at(500), acc: 5, leg: 0 }, 'run').verdict).toBe('jump');
    expect(judge(s, { t: T0 + 1000, lat: NaN, lon: 0, leg: 0 }, 'run').verdict).toBe('invalid');
  });
  it('accepts a new place after repeated jumps', () => {
    let s = judge(newFilterState(), { t: T0, ...at(0), acc: 5, leg: 0 }, 'run').state;
    const seen: string[] = [];
    for (let i = 1; i <= 6; i++) {
      const v = judge(s, { t: T0 + i * 1000, ...at(5000 + i * 6), acc: 5, leg: 0 }, 'run');
      s = v.state;
      seen.push(v.verdict);
    }
    expect(seen).toEqual(['jump', 'jump', 'jump', 'jump', 'keep', 'keep']);
  });
});

describe('privacy', () => {
  const run = steady(1000, 3);
  it('hides both ends', () => {
    const pieces = shareablePieces(run, 200, [], 's');
    expect(pieces).toHaveLength(1);
    // The home stays at least half a radius inside the hidden circle.
    expect(distance(run[0]!, pieces[0]![0]!)).toBeGreaterThan(95);
    expect(distance(run[1000]!, pieces[0]!.at(-1)!)).toBeGreaterThan(95);
  });
  it('always keeps the place inside the circle, off its centre', () => {
    for (let i = 0; i < 300; i++) {
      const home = { lat: -60 + i * 0.4, lon: -179 + i * 1.1 };
      const d = distance(home, hiddenCircle(home, 200, `secret-${i}`));
      expect(d).toBeGreaterThan(38);
      expect(d).toBeLessThan(102);
    }
  });
  it('uses the same circle for the same place every time', () => {
    expect(hiddenCircle(at(0), 200, 'x')).toEqual(hiddenCircle(at(0), 200, 'x'));
    expect(hiddenCircle(at(0), 200, 'x')).not.toEqual(hiddenCircle(at(0), 200, 'y'));
  });
  it('splits the track where it passes a private zone', () => {
    const pieces = shareablePieces(run, 0, [{ ...at(1500), radiusM: 200 }], 's');
    expect(pieces).toHaveLength(2);
    for (const p of pieces.flat()) expect(distance(p, at(1500))).toBeGreaterThan(95);
  });
  it('shares nothing when the whole activity is near home', () => {
    expect(shareablePieces(steady(20, 3), 200, [], 's')).toEqual([]);
  });
});

describe('storage and text', () => {
  it('unpacks what it packed', () => {
    const pts = steady(500, 3, { hr: 140, ele: (i) => 10 + i / 7 });
    pts[3]!.hr = null;
    pts[9]!.still = true;
    const back = unpackTrack(packTrack(pts));
    expect(back).toHaveLength(501);
    back.forEach((p, i) => {
      expect(p.t).toBe(pts[i]!.t);
      expect(distance(p, pts[i]!)).toBeLessThan(0.2);
      expect(p.hr).toBe(pts[i]!.hr);
      expect(!!p.still).toBe(i === 9);
      expect(p.ele!).toBeCloseTo(pts[i]!.ele!, 0);
    });
  });
  it('packs an hour into well under 100 KB', () => {
    const r = rng(9);
    const pts = steady(3600, 3).map((p) => ({ ...p, ele: 40 + r() * 5, hr: 140 + Math.round(r() * 20), lon: p.lon + r() * 1e-5 }));
    expect(packTrack(pts).length).toBeLessThan(60_000);
  });
  it('formats values', () => {
    expect(formatDuration(3725)).toBe('1:02:05');
    expect(formatDuration(59.6)).toBe('1:00');
    expect(formatDistance(5000, 'metric')).toBe('5.00 km');
    expect(formatSpeed(1000 / 300, 'run', 'metric')).toBe('5:00 /km');
    expect(formatSpeed(10, 'ride', 'metric')).toBe('36.0 km/h');
    expect(formatSpeed(0, 'run', 'metric')).toBe('– /km');
    expect(spokenUpdate(1000, 330, 330, 'run', 'metric')).toBe('1 kilometre. Time, 5 minutes 30 seconds. Last kilometre, 5 minutes 30 seconds.');
    expect(spokenUpdate(10000, 1200, 120, 'ride', 'metric')).toContain('30.0 kilometres per hour');
  });
  it('makes chart samples that cover the whole distance', () => {
    const c = chartSeries(buildTrack(steady(1000, 3), 'run'), 50);
    expect(c.length).toBe(50);
    expect(c.at(-1)!.d).toBeCloseTo(3000, -1);
  });
});
