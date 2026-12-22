import { describe, expect, it, vi } from 'vitest';
import { create } from 'zustand';
import { at, rng, T0 } from '../../core/__tests__/helpers';
import type { TrackPoint } from '../../core/types';
import { linesToGeoJSON } from '../../ui/map-types';
import { legsOf, TRAIL_STEP, trailOf, type Trail } from '../trail';

const app = vi.hoisted(() => ({ state: 'active', listeners: [] as ((s: string) => void)[] }));
vi.mock('react-native', () => ({
  AppState: {
    get currentState() { return app.state; },
    addEventListener: (_: string, l: (s: string) => void) => { app.listeners.push(l); return { remove: () => undefined }; },
  },
}));
vi.mock('../recorder', () => ({
  useRecorder: create(() => ({ session: null, points: [] as TrackPoint[], lastFix: null, lastFixAt: null, recovered: false, problem: null, location: null })),
}));

/** A ride at 8 m/s with one stored point a second, the most the recorder stores. */
function ride(n: number, pause = true): TrackPoint[] {
  const r = rng(4);
  return Array.from({ length: n }, (_, i) => ({ t: T0 + i * 1000, ...at(i * 8 + r(), r()), acc: 4, leg: pause && i >= n / 2 ? 1 : 0 }));
}

const text = (pieces: TrackPoint[][]) => JSON.stringify(linesToGeoJSON([{ id: 'track', pieces, color: '#000', width: 5 }], '#000')).length;

describe('the route on the recording screen', () => {
  it('splits into an old part that rarely changes and a short new part', () => {
    const points = ride(1000);
    let t: Trail | null = null;
    let heads = 0;
    for (let n = 1; n <= points.length; n++) {
      const next = trailOf(points.slice(0, n), t);
      if (next.head !== t?.head) heads++;
      expect(next.tail.flat().length).toBeLessThanOrEqual(TRAIL_STEP + 1);
      // Together they hold every point, and meet at one shared point.
      expect(next.head.flat().length + next.tail.flat().length).toBe(n + 1);
      t = next;
    }
    expect(heads).toBe(10);
    // A pause still leaves a gap.
    expect(legsOf(points)).toHaveLength(2);
  });

  it('sends far less to the map over four hours', () => {
    // Text sent to the map over a 4 hour ride, if the screen draws every point.
    const n = 4 * 3600;
    const points = ride(n, false);
    // Before: the whole route with every point. Each point adds its own text, so the
    // total is summed from those sizes instead of building every text.
    const size = [0];
    for (const p of points) size.push(size[size.length - 1]! + JSON.stringify([p.lon, p.lat]).length + 1);
    const wrap = text([points.slice(0, 2)]) - size[2]!;
    for (const i of [2, 3, 50, 777]) expect(text([points.slice(0, i)])).toBe(wrap + size[i]!);
    let before = text([points.slice(0, 1)]);
    for (let i = 2; i <= n; i++) before += wrap + size[i]!;

    let after = 0;
    let t: Trail | null = null;
    for (let i = 1; i <= n; i++) {
      const next = trailOf(points.slice(0, i), t);
      if (next.head !== t?.head) after += text(next.head);
      after += text(next.tail);
      t = next;
    }
    const mb = (b: number) => Math.round(b / 1e6);
    // About 4300 MB before and 75 MB after, about 5 kB a second. In the background it is nothing, see below.
    expect(mb(before)).toBeGreaterThan(4000);
    expect(mb(after)).toBeLessThan(100);
    expect(before / after).toBeGreaterThan(40);
  });

  it('does not change at all while the app is in the background', async () => {
    const { useRecorder } = await import('../recorder');
    const { useShown } = await import('../shown');
    const points = ride(2000);
    let changes = 0;
    useShown.subscribe(() => changes++);
    useRecorder.setState({ points: points.slice(0, 10) });
    expect(useShown.getState().last).toBe(points[9]);
    expect(changes).toBe(1);

    app.state = 'background';
    for (const l of app.listeners) l('background');
    changes = 0;
    for (let i = 11; i <= points.length; i++) useRecorder.setState({ points: points.slice(0, i) });
    // Two hours of fixes in a pocket: nothing for the screen to draw or Android to keep.
    expect(changes).toBe(0);
    expect(useShown.getState().open).toBe(false);

    app.state = 'active';
    for (const l of app.listeners) l('active');
    expect(changes).toBe(1);
    const shown = useShown.getState();
    expect(shown.last).toBe(points[points.length - 1]);
    expect(shown.trail.head.flat().length + shown.trail.tail.flat().length).toBe(points.length + 1);
  });
});
