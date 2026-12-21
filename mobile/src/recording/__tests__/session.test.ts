import { describe, expect, it } from 'vitest';
import { at, rng, T0 } from '../../core/__tests__/helpers';
import { totalsOf } from '../../core/stats';
import type { TrackPoint } from '../../core/types';
import * as m from '../session';

function play(s: m.Session, seconds: number, pos: (i: number) => { lat: number; lon: number }, fromS: number) {
  const points: TrackPoint[] = [];
  for (let i = 0; i < seconds; i++) {
    const r = m.onFix(s, { t: T0 + (fromS + i) * 1000, ...pos(i), acc: 5 });
    s = r.session;
    points.push(...r.points);
  }
  return { s, points };
}

describe('recording session', () => {
  it('auto-pauses at a stop and resumes on movement', () => {
    const r = rng(5);
    const wobble = () => (r() - 0.5) * 3;
    const a = play(m.startSession('x', 'run', T0, true), 100, (i) => at(i * 3), 0);
    expect(a.s.phase).toBe('recording');
    const b = play(a.s, 120, () => at(297 + wobble(), wobble()), 100);
    expect(b.s.phase).toBe('auto_paused');
    const c = play(b.s, 100, (i) => at(297 + i * 3), 220);
    expect(c.s.phase).toBe('recording');
    expect(c.s.leg).toBe(1);
    // Two minutes of standing still must not count as active time.
    expect(m.activeSeconds(c.s, T0 + 320_000)).toBeGreaterThan(185);
    expect(m.activeSeconds(c.s, T0 + 320_000)).toBeLessThan(220);
    expect(c.s.totals.distanceM).toBeGreaterThan(580);
    expect(c.s.totals.distanceM).toBeLessThan(605);
  });
  it.each([['walk', 0.8, 12], ['hike', 0.45, 10], ['run', 1.6, 14], ['ride', 2.5, 15]] as const)(
    'does not auto-pause a slow but moving %s', (sport, speed, acc) => {
      let s = m.startSession('x', sport, T0, true);
      for (let i = 0; i < 600; i++) {
        s = m.onFix(s, { t: T0 + i * 1000, ...at(i * speed), acc }).session;
        expect(s.phase).toBe('recording');
      }
      expect(s.totals.distanceM).toBeGreaterThan(599 * speed * 0.97);
      expect(s.totals.distanceM).toBeLessThan(599 * speed * 1.01);
    });
  it('loses almost no distance over many short stops', () => {
    let s = m.startSession('x', 'run', T0, true);
    let t = 0;
    let d = 0;
    for (let stop = 0; stop < 20; stop++) {
      for (let i = 0; i < 60; i++) s = m.onFix(s, { t: T0 + 1000 * t++, ...at((d += 3)), acc: 6 }).session;
      for (let i = 0; i < 30; i++) s = m.onFix(s, { t: T0 + 1000 * t++, ...at(d), acc: 6 }).session;
    }
    expect(s.leg).toBeGreaterThanOrEqual(19);
    expect(s.totals.distanceM).toBeGreaterThan(d * 0.97);
    expect(s.totals.distanceM).toBeLessThan(d * 1.01);
  });
  it('keeps going at a stop when auto-pause is off', () => {
    const a = play(m.startSession('x', 'run', T0, false), 60, () => at(0), 0);
    expect(a.s.phase).toBe('recording');
  });
  it('stores nothing while paused by hand, and skips the gap', () => {
    const a = play(m.startSession('x', 'ride', T0, true), 60, (i) => at(i * 8), 0);
    const paused = m.pause(a.s, T0 + 60_000);
    const b = play(paused, 60, (i) => at(480 + i * 8), 60);
    expect(b.points).toEqual([]);
    const c = play(m.resume(b.s, T0 + 120_000), 60, (i) => at(960 + i * 8), 120);
    expect(c.s.totals.distanceM).toBeCloseTo(59 * 8 * 2, -1);
    expect(m.activeSeconds(c.s, T0 + 180_000)).toBeCloseTo(120, 0);
  });
  it('ignores a cached fix from before the start', () => {
    const r = m.onFix(m.startSession('x', 'run', T0, true), { t: T0 - 5000, ...at(0), acc: 5 });
    expect(r.points).toEqual([]);
  });
  it('shows the same totals live as after saving', () => {
    const r = rng(11);
    const a = play(m.startSession('x', 'run', T0, true), 900, (i) => at(i * 3 + r() * 4, r() * 4), 0);
    const saved = totalsOf(a.points, 'run');
    expect(saved.distanceM).toBeCloseTo(a.s.totals.distanceM, 6);
    expect(saved.movingS).toBeCloseTo(a.s.totals.movingS, 6);
  });
  it('survives being saved and loaded as text', () => {
    const a = play(m.startSession('x', 'run', T0, true), 50, (i) => at(i * 3), 0);
    const back = JSON.parse(JSON.stringify(a.s)) as m.Session;
    expect(play(back, 50, (i) => at(150 + i * 3), 50).s).toEqual(play(a.s, 50, (i) => at(150 + i * 3), 50).s);
  });
  it('ignores a double tap on Lap', () => {
    let s = m.startSession('x', 'run', T0, true);
    s = m.lap(m.lap(s, T0 + 10_000), T0 + 10_200);
    expect(s.laps).toEqual([T0 + 10_000]);
  });
});
