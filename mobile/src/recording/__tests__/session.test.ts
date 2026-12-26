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
  it('leaves pauses out of the live lap time, like the main timer', () => {
    let s = m.startSession('x', 'run', T0, false);
    expect(m.lapSeconds(s, T0 + 5_000)).toBeNull();
    s = m.lap(s, T0 + 60_000);
    expect(m.lapSeconds(s, T0 + 90_000)).toBe(30);
    // Paused for two minutes: the lap time stands still, then goes on.
    s = m.pause(s, T0 + 90_000);
    expect(m.lapSeconds(s, T0 + 150_000)).toBe(30);
    s = m.resume(s, T0 + 210_000);
    expect(m.lapSeconds(s, T0 + 220_000)).toBe(40);
    expect(m.lapSeconds(s, T0 + 220_000)).toBe(m.activeSeconds(s, T0 + 220_000) - 60);
    // A second lap starts from zero.
    s = m.lap(s, T0 + 230_000);
    expect(m.lapSeconds(s, T0 + 235_000)).toBe(5);
  });
  it('leaves an auto-pause out of the live lap time', () => {
    const r = rng(9);
    const wobble = () => (r() - 0.5) * 3;
    const a = play(m.startSession('x', 'run', T0, true), 60, (i) => at(i * 3), 0);
    const lapped = m.lap(a.s, T0 + 59_000);
    const b = play(lapped, 120, () => at(177 + wobble(), wobble()), 60);
    expect(b.s.phase).toBe('auto_paused');
    // Two minutes standing still add almost nothing to the lap.
    expect(m.lapSeconds(b.s, T0 + 180_000)).toBeLessThan(30);
    expect(m.lapSeconds(b.s, T0 + 180_000)).toBeCloseTo(m.activeSeconds(b.s, T0 + 180_000) - m.activeSeconds(lapped, T0 + 59_000), 6);
  });
  it('falls back to clock time for a lap pressed in an older version', () => {
    const s = { ...m.startSession('x', 'run', T0, false), laps: [T0 + 60_000] };
    expect(m.lapSeconds(s, T0 + 75_000)).toBe(15);
  });
});

describe('reopening a saved session', () => {
  const ran = (autoPause = true) => play(m.startSession('x', 'run', T0, autoPause), 120, (i) => at(i * 3), 0).s;
  const lastT = T0 + 119_000;

  it('closes a long gap at the last moment seen and waits for the person', () => {
    const s = m.reopen(ran(), lastT + 3 * 3600_000, { looking: true, sourceRunning: true });
    expect(s.interrupted).toBe(true);
    expect(s.phase).toBe('paused');
    expect(s.pauseStartedAt).toBe(lastT);
    expect(m.endOf(s, lastT + 3 * 3600_000)).toBe(lastT);
    expect(m.onFix(s, { t: lastT + 3 * 3600_000, ...at(20_000), acc: 5 }).points).toEqual([]);
    const back = m.resume(s, lastT + 3 * 3600_000);
    expect(back.interrupted).toBe(false);
    expect(back.leg).toBe(1);
    expect(m.activeSeconds(back, lastT + 3 * 3600_000)).toBeCloseTo(119, 0);
  });
  it('waits for the person when GPS is not running, however short the gap', () => {
    expect(m.reopen(ran(), lastT + 2000, { looking: true, sourceRunning: false }).interrupted).toBe(true);
  });
  it('carries on in a new leg after a short gap', () => {
    const s = m.reopen(ran(), lastT + 30_000, { looking: true, sourceRunning: true });
    expect(s.interrupted).toBeFalsy();
    expect(s.phase).toBe('recording');
    expect(s.leg).toBe(1);
    const next = play(s, 20, (i) => at(1000 + i * 3), 150);
    expect(next.s.totals.distanceM - s.totals.distanceM).toBeCloseTo(57, 0);
  });
  it('allows a longer gap in the background, where nobody can answer', () => {
    const gap = lastT + 10 * 60_000;
    expect(m.reopen(ran(), gap, { looking: true, sourceRunning: true }).interrupted).toBe(true);
    expect(m.reopen(ran(), gap, { looking: false, sourceRunning: true }).interrupted).toBeFalsy();
    expect(m.reopen(ran(), lastT + 31 * 60_000, { looking: false, sourceRunning: true }).interrupted).toBe(true);
  });
  it('leaves a pause by hand as it was', () => {
    const p = m.pause(ran(), lastT + 1000);
    expect(m.reopen(p, lastT + 3600_000, { looking: true, sourceRunning: false })).toBe(p);
  });
  it('treats an auto-pause the same way, and never joins the old stop to the new place', () => {
    const r = rng(2);
    const stopped = play(ran(), 90, () => at(357 + (r() - 0.5) * 2, (r() - 0.5) * 2), 120).s;
    expect(stopped.phase).toBe('auto_paused');
    expect(m.reopen(stopped, T0 + 3600_000, { looking: true, sourceRunning: true }).pauseStartedAt).toBe(stopped.pauseStartedAt);
    const s = m.reopen(stopped, T0 + 240_000, { looking: true, sourceRunning: true });
    expect(s.phase).toBe('auto_paused');
    // They walked 500 m during the gap, then 60 s more.
    const after = play(s, 60, (i) => at(857 + i * 3), 240).s;
    expect(after.phase).toBe('recording');
    expect(after.totals.distanceM - stopped.totals.distanceM).toBeGreaterThan(160);
    expect(after.totals.distanceM - stopped.totals.distanceM).toBeLessThan(180);
  });
  it('loads a session saved by the older version', () => {
    const old = { ...ran(), filter: { last: null, jumps: 0 }, idleFrom: null, idleNearT: null, stillSince: null } as m.Session;
    delete (old as Partial<m.Session>).seenAt;
    const s = play(old, 60, (i) => at(360 + i * 3), 120).s;
    expect(s.totals.distanceM).toBeGreaterThan(old.totals.distanceM + 170);
    const paused = { ...old, phase: 'auto_paused' as const, pauseStartedAt: lastT };
    expect(play(paused, 60, (i) => at(360 + i * 3), 125).s.phase).toBe('recording');
  });
});

describe('phone and GPS clocks', () => {
  const batches = (s: m.Session, n: number, aheadMs: number) => {
    const points: TrackPoint[] = [];
    for (let i = 1; i <= n; i++) {
      const r = m.onFixes(s, [{ t: T0 + i * 1000 - 300 - aheadMs, ...at(i * 3), acc: 5 }], T0 + i * 1000);
      s = r.session;
      points.push(...r.points);
    }
    return { s, points };
  };
  it.each([0, 20_000, 600_000, 3600_000, -600_000])('records the whole run when the phone clock is %i ms ahead', (ahead) => {
    const { s, points } = batches(m.startSession('x', 'run', T0, true), 1800, ahead);
    expect(s.totals.distanceM).toBeGreaterThan(1799 * 3 - 10);
    // Every point is on the phone's clock, like the start, pauses and laps.
    expect(Math.abs(points[points.length - 1]!.t - (T0 + 1800_000))).toBeLessThan(1000);
  });
  it('is not fooled by one late batch or one old cached fix', () => {
    let s = m.startSession('x', 'run', T0, true);
    s = m.onFixes(s, [{ t: T0 - 600_000, ...at(-900), acc: 5 }], T0 + 500).session;
    const r = batches(s, 60, 0);
    expect(r.s.clock!.offset).toBe(0);
    expect(r.points[0]!.t).toBeGreaterThan(T0);
    const late = m.onFixes(r.s, [{ t: T0 + 61_000, ...at(183), acc: 5 }], T0 + 120_000);
    expect(late.session.clock!.offset).toBe(0);
    expect(late.points.length).toBeLessThanOrEqual(1);
  });
  it('does not take late delivery for a wrong clock', () => {
    // A busy phone hands fixes over 0.3 to 8 s late, and the lag keeps changing.
    let seed = 7;
    const lag = () => 300 + ((seed = (seed * 16807) % 2147483647) % 7700);
    let s = m.startSession('x', 'run', T0, true);
    const points: TrackPoint[] = [];
    for (let i = 1; i <= 1800; i++) {
      const r = m.onFixes(s, [{ t: T0 + i * 1000, ...at(i * 3), acc: 5 }], T0 + i * 1000 + lag());
      s = r.session;
      points.push(...r.points);
    }
    expect(s.clock!.offset).toBe(0);
    expect(s.totals.distanceM).toBeGreaterThan(1799 * 3 - 10);
    const gaps = points.slice(1).map((p, i) => p.t - points[i]!.t);
    expect(Math.max(...gaps)).toBeLessThanOrEqual(1000);
  });
});
