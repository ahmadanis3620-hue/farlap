import * as Speech from 'expo-speech';
import { create } from 'zustand';
import * as safety from '../backend/safety';
import '../config/polyfills';
import { deriveActivity } from '../core/activity';
import { spokenUpdate } from '../core/format';
import { newId } from '../core/id';
import { sessionLoad } from '../core/load';
import { splitLength } from '../core/stats';
import type { Activity, Sport, TrackPoint } from '../core/types';
import { insertActivity } from '../db/activities';
import { clearLive, clearLiveIn, loadLive, saveLive } from '../db/live';
import { loadSettings, useSettings } from '../db/settings';
import * as machine from './session';
import { defineRecordingTask, isSourceRunning, requestLocation, startSource, stopSource, type StartProblem } from './source';

interface RecorderState {
  session: machine.Session | null;
  points: TrackPoint[];
  /** Latest fix, even when it was not stored. Shows signal quality. */
  lastFix: machine.RawFix | null;
  /** True after launch when an unfinished recording was found. */
  recovered: boolean;
  /** Set when saving to the phone failed, for example because storage is full. */
  problem: string | null;
}

export const useRecorder = create<RecorderState>(() => ({
  session: null, points: [], lastFix: null, recovered: false, problem: null,
}));

/** Points accepted but not yet written. Kept so a failed write is retried, not lost. */
let unsaved: TrackPoint[] = [];
let queue: Promise<void> = Promise.resolve();
let restoring: Promise<void> | null = null;

/** Everything that changes the session goes through one queue, in order. */
function enqueue(work: () => Promise<void>): Promise<void> {
  const run = queue.then(work);
  queue = run.catch(() => undefined);
  return run;
}

/** Reads the saved recording once per app start. */
export function restore(): Promise<void> {
  restoring ??= (async () => {
    if (!useSettings.getState().ready) await loadSettings();
    const live = await loadLive();
    if (live && !useRecorder.getState().session) {
      // If GPS is still running, only the screen was closed and nothing needs recovering.
      const recovered = !(await isSourceRunning());
      useRecorder.setState({ session: live.session, points: live.points, recovered });
    }
  })().catch((e) => { restoring = null; throw e; });
  return restoring;
}

async function commit(session: machine.Session, fresh: TrackPoint[]): Promise<void> {
  unsaved.push(...fresh);
  useRecorder.setState((s) => ({ session, points: fresh.length ? [...s.points, ...fresh] : s.points }));
  const batch = unsaved.slice();
  try {
    await saveLive(session, batch);
    unsaved = unsaved.slice(batch.length);
    if (useRecorder.getState().problem) useRecorder.setState({ problem: null });
  } catch (e) {
    useRecorder.setState({ problem: e instanceof Error ? e.message : String(e) });
  }
}

defineRecordingTask((fixes) => enqueue(async () => {
  // After a background restart, memory is empty until the saved session is read.
  await restore();
  let session = useRecorder.getState().session;
  if (!session) {
    // Updates without a recording mean an earlier stop failed. Stop them now.
    await stopSource();
    return;
  }
  // Every fix goes to an open Safety link, so viewers can tell resting from lost contact.
  safety.push(fixes);
  const before = session.totals.distanceM;
  const beforeMoving = session.totals.movingS;
  const fresh: TrackPoint[] = [];
  for (const f of fixes) {
    const r = machine.onFix(session, f);
    session = r.session;
    fresh.push(...r.points);
  }
  useRecorder.setState({ lastFix: fixes[fixes.length - 1] ?? null });
  await commit(session, fresh);
  announce(session, before, beforeMoving);
}));

let lastSplit = { n: 0, movingS: 0 };

function announce(s: machine.Session, beforeM: number, beforeMovingS: number): void {
  const { voice, units } = useSettings.getState();
  const len = splitLength(units);
  const n = Math.floor(s.totals.distanceM / len);
  if (n <= Math.floor(beforeM / len) || n < 1) return;
  // Estimate the moment the line was crossed between the two updates.
  const stepM = s.totals.distanceM - beforeM;
  const f = stepM > 0 ? (n * len - beforeM) / stepM : 1;
  const at = beforeMovingS + f * (s.totals.movingS - beforeMovingS);
  // Only the split right after the previous one has a known start time.
  const splitS = lastSplit.n === n - 1 ? at - lastSplit.movingS : at / n;
  lastSplit = { n, movingS: at };
  if (voice) Speech.speak(spokenUpdate(n * len, at, splitS, s.sport, units), { language: 'en' });
}

export async function start(sport: Sport): Promise<StartProblem> {
  const problem = await requestLocation();
  if (problem) return problem;
  await restore();
  await enqueue(async () => {
    if (useRecorder.getState().session) return;
    lastSplit = { n: 0, movingS: 0 };
    unsaved = [];
    useRecorder.setState({ points: [], recovered: false, problem: null });
    await commit(machine.startSession(newId(), sport, Date.now(), useSettings.getState().autoPause), []);
    try {
      await startSource();
    } catch (e) {
      await clearLive();
      useRecorder.setState({ session: null, points: [] });
      throw e;
    }
  });
  return null;
}

const change = (f: (s: machine.Session) => machine.Session) => enqueue(async () => {
  const s = useRecorder.getState().session;
  if (s) await commit(f(s), []);
});

export const pause = (): Promise<void> => change((s) => machine.pause(s, Date.now()));
export const lap = (): Promise<void> => change((s) => machine.lap(s, Date.now()));

/** Also used to continue a recovered recording, so it makes sure GPS is running. */
export async function resume(): Promise<StartProblem> {
  if (!(await isSourceRunning())) {
    const problem = await requestLocation();
    if (problem) return problem;
    await startSource();
  }
  // Continuing after the app was killed starts a new leg, so the gap is not counted.
  await change((s) => machine.resume(s.phase === 'recording' && useRecorder.getState().recovered
    ? machine.pause(s, s.totals.last?.t ?? Date.now()) : s, Date.now()));
  useRecorder.setState({ recovered: false });
  return null;
}

/** Saves the recording as an activity and returns it, or null if nothing was recorded. */
export async function finish(details: { title?: string; notes?: string; rpe?: number | null; gearId?: string | null }): Promise<Activity | null> {
  let saved: Activity | null = null;
  await enqueue(async () => {
    const { session, points } = useRecorder.getState();
    if (!session) return;
    const s = useSettings.getState();
    const endedAt = session.pauseStartedAt ?? Date.now();
    const { activity, efforts } = deriveActivity(points, {
      id: session.id, sport: session.sport, source: 'recorded', now: Date.now(), startedAt: session.startedAt,
      elapsedS: Math.max(0, (endedAt - session.startedAt) / 1000), title: details.title, notes: details.notes,
      privacy: s.defaultPrivacy, gearId: details.gearId,
    });
    // Without GPS (a treadmill, or no signal) the timer is all there is, so keep it.
    if (activity.distanceM === 0) activity.movingS = machine.activeSeconds(session, endedAt);
    activity.rpe = details.rpe ?? null;
    activity.load = sessionLoad(activity, s);
    // Saving and clearing happen in one transaction, so a crash cannot lose or repeat it.
    await insertActivity(activity, points, efforts, session.laps, clearLiveIn);
    saved = activity;
    await stopSource();
    unsaved = [];
    useRecorder.setState({ session: null, points: [], lastFix: null, recovered: false, problem: null });
    void safety.stop().catch(() => undefined);
  });
  return saved;
}

export const discard = (): Promise<void> => enqueue(async () => {
  await stopSource();
  await clearLive();
  unsaved = [];
  useRecorder.setState({ session: null, points: [], lastFix: null, recovered: false, problem: null });
  void safety.stop().catch(() => undefined);
});
