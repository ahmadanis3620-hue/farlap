/**
 * The recording state machine. Pure logic with no phone APIs, so it can be
 * tested, and so the same code runs in the background task and on screen.
 */
import { judge, newFilterState, type FilterState, type Judgement } from '../core/filter';
import { addPoint, newTotals, type Totals } from '../core/stats';
import type { Sport, TrackPoint } from '../core/types';
import { startWorkout, type Paces, type Workout, type WorkoutState } from '../core/workout';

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
  /** The main timer's seconds at each Lap press, so the live lap time leaves out pauses. Missing in older sessions. */
  lapsActiveS?: number[];
  /** Also holds where the person stands during an auto-pause. */
  filter: FilterState;
  totals: Totals;
  /** Kept only so sessions saved by older versions still load. */
  idleFrom?: TrackPoint | null;
  idleNearT?: number | null;
  stillSince?: number | null;
  /** The last moment, on the phone's clock, the recording was known to be running. */
  seenAt?: number;
  /** The recording stopped without the person asking. Fixes are ignored until they continue or finish. */
  interrupted?: boolean;
  /** How far the phone's clock is ahead of the GPS clock, in ms, and the recent delays it was taken from. */
  clock?: { offset: number; delays: number[] };
  /** The guided workout being followed, if any. */
  workout?: WorkoutState | null;
}

export type RawFix = Omit<TrackPoint, 'leg'>;

/** Clocks that differ by less than this are taken to agree, in ms. Fixes always arrive a little late. */
const CLOCK_SLACK_MS = 3000;
/** After a restart while someone looks at the screen, a longer gap than this asks them what to do, in seconds. */
export const OPEN_GAP_S = 60;
/** After a restart in the background, a longer gap than this stops the recording, in seconds. */
export const BACKGROUND_GAP_S = 30 * 60;

export function startSession(id: string, sport: Sport, now: number, autoPause: boolean, workout?: Workout | null, paces?: Paces | null): Session {
  return {
    id, sport, startedAt: now, phase: 'recording', autoPause, leg: 0, pausedMs: 0,
    pauseStartedAt: null, laps: [], filter: newFilterState(), totals: newTotals(), seenAt: now,
    ...(workout ? { workout: startWorkout(workout, paces) } : {}),
  };
}

export interface FixResult {
  session: Session;
  /** Points that belong in the track and must be stored. Usually none or one. */
  points: TrackPoint[];
}

/**
 * Takes a batch of fixes as it arrives from the phone at time now.
 *
 * Fixes carry the GPS clock and everything else uses the phone's clock, which can
 * be minutes or hours off. The newest fix of each batch arrived a moment after it
 * was taken, so the gap between the two clocks is the smallest recent delay, and
 * it is added to every fix. A single late batch does not move it. Until two
 * batches agree on a large gap, fixes are held back, because one stale cached fix
 * looks just like a wrong clock.
 */
export function onFixes(s: Session, fixes: readonly RawFix[], now: number): FixResult {
  if (!fixes.length || s.interrupted) return { session: s, points: [] };
  const newest = Math.max(...fixes.map((f) => f.t));
  if (!Number.isFinite(newest)) return { session: s, points: [] };
  // Delivery can only add delay, so the smallest recent delay is the clock difference.
  // The middle one would take a busy phone's lag for a wrong clock.
  // A minute of batches: a busy phone can lag for many seconds in a row, a wrong clock is wrong every time.
  const delays = [...(s.clock?.delays ?? []), now - newest].slice(-60);
  const smallest = Math.min(...delays);
  const before = s.clock?.offset ?? 0;
  // Small changes are lag, not the clock. Following them would drop or stretch seconds of route.
  const offset = Math.abs(smallest - before) <= CLOCK_SLACK_MS ? before
    : Math.abs(smallest) > CLOCK_SLACK_MS ? Math.round(smallest) : 0;
  let session: Session = { ...s, clock: { offset, delays }, seenAt: now };
  if (offset !== 0 && delays.length < 2) return { session, points: [] };
  const points: TrackPoint[] = [];
  for (const f of fixes) {
    const r = onFix(session, offset ? { ...f, t: f.t + offset } : f);
    session = r.session;
    points.push(...r.points);
  }
  return { session, points };
}

export function onFix(s: Session, fix: RawFix): FixResult {
  if (s.phase === 'paused' || s.interrupted) return { session: s, points: [] };
  // Phones may hand over a cached fix from before the start.
  if (fix.t < s.startedAt) return { session: s, points: [] };
  const p: TrackPoint = { ...fix, leg: s.leg };
  if (s.phase === 'auto_paused') {
    // After a restart, or in a session from an older version, the stop has no place yet: it is here.
    const filter = s.filter.rest ? s.filter : { ...s.filter, rest: { lat: p.lat, lon: p.lon, since: p.t, nearT: p.t, go: 0 } };
    const j = judge(filter, p, s.sport);
    // Nothing is stored until they set off. The filter keeps watching the place.
    if (!j.setOff) return { session: { ...s, filter: { ...j.state, last: s.filter.last } }, points: [] };
    return start(resume(s, j.setOff.t), j, fix);
  }
  const j = judge(s.filter, p, s.sport);
  if (j.verdict !== 'keep' && j.verdict !== 'idle') {
    const next = { ...s, filter: j.state };
    return { session: j.stopped ? stop(next, j.stopped.since) : next, points: [] };
  }
  if (j.setOff) return start(s, j, fix);
  const q: TrackPoint = { ...(j.point ?? p), leg: s.leg };
  if (j.state.rest) q.still = true;
  const next: Session = { ...s, filter: j.state, totals: addPoint(s.totals, q, s.sport) };
  return { session: j.stopped ? stop(next, j.stopped.since) : next, points: [q] };
}

/** They set off from a stop: the way from where they stood counts. */
function start(s: Session, j: Judgement, fix: RawFix): FixResult {
  const off = j.setOff!;
  const from: TrackPoint = { ...fix, ...off.from, t: off.t, leg: s.leg, still: true };
  const p: TrackPoint = { ...(j.point ?? fix), leg: s.leg };
  if (p.t <= from.t) p.t = from.t + 1;
  const way = off.way.filter((q) => q.t > from.t && q.t < p.t).map((q) => ({ ...q, leg: s.leg }));
  const points = [from, ...way, p];
  let totals = s.totals;
  for (const q of points) totals = addPoint(totals, q, s.sport);
  return { session: { ...s, filter: { ...j.state, last: p }, totals }, points };
}

function stop(s: Session, since: number): Session {
  if (!s.autoPause || s.phase !== 'recording') return s;
  return { ...s, phase: 'auto_paused', pauseStartedAt: since, totals: { ...s.totals, speed: 0 } };
}

export function pause(s: Session, now: number): Session {
  if (s.phase === 'paused') return s;
  return { ...s, phase: 'paused', pauseStartedAt: s.pauseStartedAt ?? now, totals: { ...s.totals, speed: 0 } };
}

/** Ends any pause. Starting a new leg keeps the gap out of distance and moving time. */
export function resume(s: Session, now: number): Session {
  if (s.phase === 'recording') return s.interrupted ? { ...s, interrupted: false } : s;
  return {
    ...s, phase: 'recording', leg: s.leg + 1, interrupted: false, filter: { ...s.filter, rest: null, recent: [], quiet: 0 },
    pausedMs: s.pausedMs + Math.max(0, now - (s.pauseStartedAt ?? now)), pauseStartedAt: null,
  };
}

export function lap(s: Session, now: number): Session {
  const last = s.laps[s.laps.length - 1] ?? s.startedAt;
  // Ignore double taps.
  if (s.phase !== 'recording' || now - last < 1000) return s;
  return { ...s, laps: [...s.laps, now], lapsActiveS: [...(s.lapsActiveS ?? []), activeSeconds(s, now)] };
}

/**
 * Seconds in the current lap, without pauses or auto-pauses, like the main timer.
 * Null before the first Lap press. A session saved by an older version, which did
 * not note the timer at each press, falls back to clock time.
 */
export function lapSeconds(s: Session, now: number): number | null {
  const at = s.laps[s.laps.length - 1];
  if (at == null) return null;
  const from = s.lapsActiveS?.length === s.laps.length ? s.lapsActiveS[s.lapsActiveS.length - 1] : undefined;
  return from == null ? Math.max(0, (now - at) / 1000) : Math.max(0, activeSeconds(s, now) - from);
}

/** Seconds on the main timer: clock time without pauses. */
export function activeSeconds(s: Session, now: number): number {
  const open = s.pauseStartedAt != null ? Math.max(0, now - s.pauseStartedAt) : 0;
  return Math.max(0, (now - s.startedAt - s.pausedMs - open) / 1000);
}

/** When the recording ends if it is finished now. A paused or interrupted one ended when it stopped. */
export const endOf = (s: Session, now: number): number => s.pauseStartedAt ?? now;

/** The last moment the recording is known to have been running. */
export function lastSeen(s: Session): number {
  const recent = s.filter.recent ?? [];
  return Math.max(
    s.startedAt, s.seenAt ?? 0, s.totals.last?.t ?? 0, s.filter.last?.t ?? 0, recent[recent.length - 1]?.t ?? 0,
    s.idleNearT ?? 0, s.laps[s.laps.length - 1] ?? 0,
  );
}

/**
 * A saved session found by a new app process, at time now.
 *
 * Whatever happened in between was not recorded, so nothing is ever drawn across
 * the gap or counted as moving. If the recording is no longer running, or the
 * gap is long, it is closed at the last moment it was seen and the person decides
 * whether to continue: after OPEN_GAP_S when they opened the app themselves, after
 * BACKGROUND_GAP_S when the phone restarted it in the background to deliver
 * locations, since nobody is looking then and a short gap is just lost signal.
 * A shorter gap carries on in a new leg without asking. An auto-pause waits for
 * them to set off from wherever the first new fix finds them.
 */
export function reopen(s: Session, now: number, o: { looking: boolean; sourceRunning: boolean }): Session {
  if (s.phase === 'paused' || s.interrupted) return s;
  const seen = lastSeen(s);
  const limit = o.looking ? OPEN_GAP_S : BACKGROUND_GAP_S;
  if (!o.sourceRunning || now - seen > limit * 1000) return { ...pause(s, seen), interrupted: true };
  const filter: FilterState = { ...s.filter, recent: [], rest: null, quiet: 0, jumps: 0 };
  if (s.phase === 'auto_paused') return { ...s, filter, seenAt: now };
  return { ...s, leg: s.leg + 1, filter, seenAt: now };
}
