/**
 * The recording state machine. Pure logic with no phone APIs, so it can be
 * tested, and so the same code runs in the background task and on screen.
 */
import { judge, newFilterState, noiseOf, type FilterState } from '../core/filter';
import { distance } from '../core/geo';
import { addPoint, newTotals, type Totals } from '../core/stats';
import { SPORT_INFO, type Sport, type TrackPoint } from '../core/types';

export type Phase = 'recording' | 'auto_paused' | 'paused';

export interface Session {
  id: string;
  sport: Sport;
  startedAt: number;
  phase: Phase;
  autoPause: boolean;
  leg: number;
  /** Clock time spent paused, in ms, not counting a pause that is still open. */
  pausedMs: number;
  pauseStartedAt: number | null;
  /** Times at which the person pressed Lap. */
  laps: number[];
  filter: FilterState;
  totals: Totals;
  /** Where the person stopped, used to notice movement during an auto-pause. */
  idleFrom: TrackPoint | null;
  /** Last time they were still close to that place. */
  idleNearT: number | null;
  stillSince: number | null;
}

export type RawFix = Omit<TrackPoint, 'leg'>;

/** Shortest time standing still before auto-pause starts, in seconds. */
const STILL_S = 8;
/** Shortest movement that ends an auto-pause, in metres. */
const RESUME_M = 8;

export function startSession(id: string, sport: Sport, now: number, autoPause: boolean): Session {
  return {
    id, sport, startedAt: now, phase: 'recording', autoPause, leg: 0, pausedMs: 0,
    pauseStartedAt: null, laps: [], filter: newFilterState(), totals: newTotals(),
    idleFrom: null, idleNearT: null, stillSince: null,
  };
}

export interface FixResult {
  session: Session;
  /** Points that belong in the track and must be stored. Usually none or one. */
  points: TrackPoint[];
}

export function onFix(s: Session, fix: RawFix): FixResult {
  if (s.phase === 'paused') return { session: s, points: [] };
  // Phones may hand over a cached fix from before the start.
  if (fix.t < s.startedAt) return { session: s, points: [] };

  if (s.phase === 'auto_paused') {
    const p: TrackPoint = { ...fix, leg: s.leg };
    const probe = judge({ last: s.idleFrom, jumps: 0 }, p, s.sport);
    if (!['keep', 'jitter', 'idle'].includes(probe.verdict)) return { session: s, points: [] };
    if (!s.idleFrom) return { session: { ...s, idleFrom: p, idleNearT: p.t }, points: [] };
    const away = distance(s.idleFrom, p);
    const limit = Math.max(RESUME_M, noiseOf(p.acc) * 1.5);
    if (away < limit) {
      return { session: away < limit / 2 ? { ...s, idleNearT: p.t } : s, points: [] };
    }
    // They set off a few seconds ago. Start the new leg where and when that
    // happened, so the first metres after every stop are not lost.
    const from = s.idleFrom;
    const leftAt = Math.min(s.idleNearT ?? from.t, p.t - 1);
    const first = accept(resume(s, leftAt), { ...from, t: leftAt });
    const second = accept(first.session, fix);
    return { session: second.session, points: [...first.points, ...second.points] };
  }
  return accept(s, fix);
}

function accept(s: Session, fix: RawFix): FixResult {
  const p: TrackPoint = { ...fix, leg: s.leg };
  const { verdict, state } = judge(s.filter, p, s.sport);
  if (verdict === 'idle') p.still = true;
  if (verdict !== 'keep' && verdict !== 'idle') {
    // Jitter means the phone is reporting but the person is not moving.
    const next = verdict === 'jitter' ? noteStill({ ...s, filter: state }, fix) : { ...s, filter: state };
    return { session: next, points: [] };
  }
  const before = s.totals.last;
  const next: Session = { ...s, filter: state, totals: addPoint(s.totals, p, s.sport) };
  const dt = before && before.leg === p.leg ? (p.t - before.t) / 1000 : 0;
  const slow = p.still || before != null && dt > 0 && distance(before, p) / dt < SPORT_INFO[s.sport].stopSpeed;
  return { session: slow ? noteStill(next, fix) : { ...next, stillSince: null }, points: [p] };
}

function noteStill(s: Session, fix: RawFix): Session {
  // Standing still began at the last stored point, not at this fix.
  const since = s.stillSince ?? s.totals.last?.t ?? fix.t;
  // Someone moving at the slowest counted speed needs this long to get clear of
  // the noise. Pausing any sooner would cut off slow walkers and climbers.
  const wait = Math.max(STILL_S, (noiseOf(fix.acc) / SPORT_INFO[s.sport].stopSpeed) * 1.2);
  if (!s.autoPause || (fix.t - since) / 1000 < wait) return { ...s, stillSince: since };
  return {
    ...s, phase: 'auto_paused', pauseStartedAt: since, stillSince: null,
    // The last stored point is where they stopped.
    idleFrom: s.totals.last ?? { ...fix, leg: s.leg }, idleNearT: fix.t, totals: { ...s.totals, speed: 0 },
  };
}

export function pause(s: Session, now: number): Session {
  if (s.phase === 'paused') return s;
  return {
    ...s, phase: 'paused', pauseStartedAt: s.pauseStartedAt ?? now, idleFrom: null, idleNearT: null,
    stillSince: null, totals: { ...s.totals, speed: 0 },
  };
}

/** Ends any pause. Starting a new leg keeps the gap out of distance and moving time. */
export function resume(s: Session, now: number): Session {
  if (s.phase === 'recording') return s;
  return {
    ...s, phase: 'recording', leg: s.leg + 1, stillSince: null, idleFrom: null, idleNearT: null,
    pausedMs: s.pausedMs + Math.max(0, now - (s.pauseStartedAt ?? now)), pauseStartedAt: null,
  };
}

export function lap(s: Session, now: number): Session {
  const last = s.laps[s.laps.length - 1] ?? s.startedAt;
  // Ignore double taps.
  return s.phase === 'recording' && now - last >= 1000 ? { ...s, laps: [...s.laps, now] } : s;
}

/** Seconds on the main timer: clock time without pauses. */
export function activeSeconds(s: Session, now: number): number {
  const open = s.pauseStartedAt != null ? Math.max(0, now - s.pauseStartedAt) : 0;
  return Math.max(0, (now - s.startedAt - s.pausedMs - open) / 1000);
}
