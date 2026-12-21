import { describe, expect, it } from 'vitest';
import { at, rng, steady, T0 } from '../../core/__tests__/helpers';
import { encodePolyline, pathLength } from '../../core/geo';
import { buildTrack } from '../../core/stats';
import type { LatLon, TrackPoint } from '../../core/types';
import {
  canClose, canReturn, cutTrack, editDraft, newDraft, routeFromGpx, routeProgress, routeToGpx, startArea, usualSpeeds, type DraftAction,
} from '../routes';

const A = at(0);
const B = at(500);
const C = at(500, 500);
const run = (...actions: DraftAction[]) => actions.reduce(editDraft, newDraft());
const add = (point: LatLon): DraftAction => ({ type: 'add', point });

describe('route editor', () => {
  it('adds points and walks back and forward through the history', () => {
    let d = run(add(A), add(B), add(C));
    expect(d.points).toEqual([A, B, C]);
    d = editDraft(editDraft(d, { type: 'undo' }), { type: 'undo' });
    expect(d.points).toEqual([A]);
    d = editDraft(d, { type: 'redo' });
    expect(d.points).toEqual([A, B]);
    d = editDraft(editDraft(d, { type: 'redo' }), { type: 'redo' });
    expect(d.points).toEqual([A, B, C]);
  });
  it('forgets the undone steps once something new is added', () => {
    const d = run(add(A), add(B), { type: 'undo' }, add(C));
    expect(d.points).toEqual([A, C]);
    expect(editDraft(d, { type: 'redo' })).toBe(d);
  });
  it('closes a loop once', () => {
    const d = run(add(A), add(B), add(C), { type: 'close' });
    expect(d.points).toEqual([A, B, C, A]);
    expect(canClose(d.points)).toBe(false);
    expect(editDraft(d, { type: 'close' })).toBe(d);
    // Two points cannot make a loop.
    expect(canClose([A, B])).toBe(false);
  });
  it('goes out and back the same way without repeating the turning point', () => {
    const d = run(add(A), add(B), add(C), { type: 'outAndBack' });
    expect(d.points).toEqual([A, B, C, B, A]);
    expect(canReturn(d.points)).toBe(false);
  });
  it('can undo a clear and an import', () => {
    expect(run(add(A), add(B), { type: 'clear' }, { type: 'undo' }).points).toEqual([A, B]);
    expect(run(add(A), { type: 'load', points: [B, C] }, { type: 'undo' }).points).toEqual([A]);
  });
  it('does not record steps that change nothing', () => {
    const d = run(add(A));
    for (const a of [add(A), { type: 'close' }, { type: 'outAndBack' }, { type: 'redo' }, add({ lat: NaN, lon: 0 })] as DraftAction[]) {
      expect(editDraft(d, a)).toBe(d);
    }
    expect(editDraft(newDraft(), { type: 'clear' }).past).toHaveLength(0);
  });
  it('returns to the exact starting points, so unsaved changes can be detected', () => {
    const saved = [A, B];
    expect(editDraft(editDraft(newDraft(saved), add(C)), { type: 'undo' }).points).toBe(saved);
  });
  it('brings longitudes from past the date line back into range', () => {
    expect(run(add({ lat: 10, lon: 190 })).points[0]!.lon).toBeCloseTo(-170, 9);
    expect(run(add({ lat: 10, lon: -185 })).points[0]!.lon).toBeCloseTo(175, 9);
  });
});

describe('startArea', () => {
  it('prefers the current place, then the newest activity with a map', () => {
    const paris = { lat: 48.85, lon: 2.35 };
    const inside = (p: LatLon, b: ReturnType<typeof startArea>) => !!b && p.lat > b.minLat && p.lat < b.maxLat && p.lon > b.minLon && p.lon < b.maxLon;
    expect(inside(paris, startArea(paris, [encodePolyline([A, B])]))).toBe(true);
    expect(inside(A, startArea(null, [null, encodePolyline([A, B]), encodePolyline([paris, paris])]))).toBe(true);
    expect(startArea(null, [null])).toBeNull();
  });
});

describe('GPX', () => {
  it('writes a file that reads back the same, whatever the name holds', () => {
    const name = `Tom & "Jo's" <loop>\u0007 élan 山`;
    const back = routeFromGpx(routeToGpx(name, [A, B, C]));
    expect(back.name).toBe(`Tom & "Jo's" <loop> élan 山`);
    expect(back.points).toHaveLength(3);
    back.points.forEach((p, i) => {
      expect(p.lat).toBeCloseTo([A, B, C][i]!.lat, 5);
      expect(p.lon).toBeCloseTo([A, B, C][i]!.lon, 5);
    });
  });
  const pt = (tag: string, p: LatLon, inner = '') => `<${tag} lat="${p.lat}" lon="${p.lon}">${inner}</${tag}>`;
  it('reads a track without times, across segments and with a namespace prefix', () => {
    const gpx = `\uFEFF<?xml version="1.0"?><g:gpx xmlns:g="http://www.topografix.com/GPX/1/1"><g:metadata><g:name>Plan</g:name></g:metadata>
      <g:trk><g:trkseg>${pt('g:trkpt', A, '<g:ele>4</g:ele>')}${pt('g:trkpt', B)}</g:trkseg><g:trkseg/><g:trkseg>${pt('g:trkpt', C)}</g:trkseg></g:trk></g:gpx>`;
    expect(routeFromGpx(gpx)).toEqual({ name: 'Plan', points: [A, B, C] });
  });
  it('picks the most detailed line and ignores broken points', () => {
    const gpx = `<gpx><rte><name>Short</name>${pt('rtept', A)}${pt('rtept', B)}</rte>
      <trk><name>Long</name><trkseg>${pt('trkpt', A)}${pt('trkpt', B)}<trkpt lat="x" lon="1"/><trkpt lat="95" lon="1"/>${pt('trkpt', C)}</trkseg></trk></gpx>`;
    expect(routeFromGpx(gpx)).toEqual({ name: 'Long', points: [A, B, C] });
  });
  it('explains files it cannot use', () => {
    expect(() => routeFromGpx('hello')).toThrow('not a GPX file');
    expect(() => routeFromGpx('<TrainingCenterDatabase/>')).toThrow('not a GPX file');
    expect(() => routeFromGpx('<gpx><trk></gpx>')).toThrow('damaged');
    expect(() => routeFromGpx('<gpx/>')).toThrow('no route');
    expect(() => routeFromGpx(`<gpx><rte>${pt('rtept', A)}${pt('rtept', A)}</rte></gpx>`)).toThrow('no route');
  });
});

describe('usualSpeeds', () => {
  it('averages only the newest activities of each sport', () => {
    const list = [
      { sport: 'run', distanceM: 3000, movingS: 1000 }, { sport: 'ride', distanceM: 8000, movingS: 1000 },
      { sport: 'run', distanceM: 0, movingS: 600 }, { sport: 'run', distanceM: 1000, movingS: 1000 }, { sport: 'run', distanceM: 9000, movingS: 1000 },
    ] as const;
    const s = usualSpeeds(list, 2);
    expect(s.get('run')).toBe(2);
    expect(s.get('ride')).toBe(8);
    expect(s.has('walk')).toBe(false);
  });
});

/** Follows a list of positions the way the recorder does, feeding each answer into the next. */
function follow(line: LatLon[], positions: LatLon[]) {
  let done: number | undefined;
  return positions.map((p) => { const r = routeProgress(line, p, done); done = r.doneM; return r; });
}

describe('routeProgress', () => {
  it('measures distance done, left, and off the route', () => {
    const r = routeProgress([A, B], at(200, 30));
    expect(r.doneM).toBeCloseTo(200, 0);
    expect(r.leftM).toBeCloseTo(300, 0);
    expect(r.offRouteM).toBeCloseTo(30, 0);
  });
  it('does not lag behind on a route made of many short steps', () => {
    const line = Array.from({ length: 101 }, (_, i) => at(i * 5));
    follow(line, Array.from({ length: 51 }, (_, i) => at(i * 10))).forEach((r, i) => expect(r.doneM).toBeCloseTo(i * 10, 0));
  });
  it('knows the start of a loop from its end', () => {
    const loop = [A, B, C, at(0, 500), A];
    const all = pathLength(loop);
    expect(routeProgress(loop, at(3)).doneM).toBeLessThan(5);
    expect(routeProgress(loop, at(0, 4), 1960).leftM).toBeCloseTo(4, 0);
    const lap = [at(0), at(250), at(500), at(500, 250), at(500, 500), at(250, 500), at(0, 500), at(0, 250), at(0, 10), at(0)];
    const seen = follow(loop, lap);
    seen.forEach((r, i) => { if (i) expect(r.doneM).toBeGreaterThan(seen[i - 1]!.doneM); });
    expect(seen.at(-1)!.doneM).toBeCloseTo(all, 0);
  });
  it('counts the way back on an out-and-back route, with GPS noise', () => {
    const line = [at(0), at(1000), at(0)];
    const next = rng(7);
    const noise = () => (next() - 0.5) * 12;
    const truth = Array.from({ length: 401 }, (_, i) => i * 5);
    const got = follow(line, truth.map((s) => at((s <= 1000 ? s : 2000 - s) + noise(), noise())));
    got.forEach((r, i) => expect(Math.abs(r.doneM - truth[i]!)).toBeLessThan(30));
  });
  it('takes the earliest pass when nothing is known yet', () => {
    expect(routeProgress([at(0), at(1000), at(0)], at(400)).doneM).toBeCloseTo(400, 0);
  });
  it('goes straight on where a route crosses itself', () => {
    // North, then east, then back west through the first leg.
    const line = [at(0), at(600), at(600, 300), at(300, 300), at(300, -300)];
    expect(routeProgress(line, at(300), 290).doneM).toBeCloseTo(300, 0);
    expect(routeProgress(line, at(300), 1480).doneM).toBeCloseTo(1500, 0);
  });
  it('catches up after a gap or a short cut', () => {
    const line = [at(0), at(1000), at(1000, 200), at(0, 200)];
    expect(routeProgress(line, at(500, 200), 300).doneM).toBeCloseTo(1700, 0);
  });
  it('copes with empty and single-point lines', () => {
    expect(routeProgress([], A)).toEqual({ offRouteM: Infinity, doneM: 0, leftM: 0 });
    expect(routeProgress([A], B).offRouteM).toBeCloseTo(500, 0);
  });
});

describe('cutTrack', () => {
  it('cuts exactly between points', () => {
    const track = buildTrack(steady(300, 3), 'run');
    const { line, gap } = cutTrack(track, 100, 400);
    expect(pathLength(line)).toBeCloseTo(300, 0);
    expect(line[0]!.lat).toBeCloseTo(at(100).lat, 6);
    expect(gap).toBe(false);
  });
  it('keeps the whole track when asked for all of it', () => {
    const points = steady(100, 3);
    const track = buildTrack(points, 'run');
    const { line } = cutTrack(track, 0, track.dist.at(-1)!);
    expect(line).toHaveLength(points.length);
    expect(line.at(-1)!.lat).toBeCloseTo(points.at(-1)!.lat, 9);
  });
  it('notices when the person moved while paused, but not at a traffic light', () => {
    const second = (fromM: number): TrackPoint[] => steady(100, 3, { fromM, fromS: 500, leg: 1 });
    const cut = (fromM: number) => cutTrack(buildTrack([...steady(100, 3), ...second(fromM)], 'run'), 100, 500);
    expect(cut(305).gap).toBe(false);
    expect(cut(2000).gap).toBe(true);
    // A part that ends before the gap is fine.
    expect(cutTrack(buildTrack([...steady(100, 3), ...second(2000)], 'run'), 0, 300).gap).toBe(false);
  });
  it('leaves out time spent standing at the start', () => {
    const still: TrackPoint[] = Array.from({ length: 20 }, (_, i) => ({ t: T0 - (20 - i) * 1000, ...at(0), leg: 0, still: true }));
    const { line } = cutTrack(buildTrack([...still, ...steady(100, 3)], 'run'), 0, 300);
    expect(line).toHaveLength(101);
  });
});
