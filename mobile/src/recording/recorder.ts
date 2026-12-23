import * as Speech from 'expo-speech';
import { AppState, type AppStateStatus } from 'react-native';
import { create } from 'zustand';
import * as safety from '../backend/safety';
import '../config/polyfills';
import { deriveActivity } from '../core/activity';
import { spokenSummary, spokenUpdate } from '../core/format';
import { newId } from '../core/id';
import { sessionLoad } from '../core/load';
import { splitLength } from '../core/stats';
import type { Activity, Privacy, Sport, TrackPoint } from '../core/types';
import { advance, spokenStep, type Paces, type Workout } from '../core/workout';
import { insertActivity } from '../db/activities';
import { databaseWait } from '../db/database';
import { clearLive, clearLiveIn, loadLive, saveLive } from '../db/live';
import { loadSettings, useSettings } from '../db/settings';
import * as machine from './session';
import {
  defineRecordingTask, isSourceRunning, locationProblem, requestLocation, startSource, stopSource, type StartProblem,
} from './source';

export interface RecorderState {
  session: machine.Session | null;
  points: TrackPoint[];
  /** Latest fix, even when it was not stored. Shows signal quality. Its time is on the phone's clock. */
  lastFix: machine.RawFix | null;
  /** When the latest fix arrived, on the phone's clock. Shows whether GPS is working. */
  lastFixAt: number | null;
  /** True when an unfinished recording was found that stopped without the person asking. */
  recovered: boolean;
  /** Set when saving to the phone failed, for example because storage is full. */
  problem: string | null;
  /** Why GPS cannot record a route, when that was found out while recording. */
  location: StartProblem;
}

export const useRecorder = create<RecorderState>(() => ({
  session: null, points: [], lastFix: null, lastFixAt: null, recovered: false, problem: null, location: null,
}));

/** With the app open and no fix arriving for this long, GPS is started again, in ms. */
const QUIET_MS = 20_000;
/** GPS is started again at most this often, in ms. */
const RESTART_EVERY_MS = 30_000;
/** While the app is open, the recording notes that it is alive this often, in ms. */
const BEAT_MS = 30_000;
const TICK_MS = 5000;
/** How long asking the phone to start GPS may hold up the queue, in ms. */
const GPS_WAIT_MS = 10_000;
/** Work that holds the queue longer than this is written to the log, in ms. */
const SLOW_MS = 15_000;

/** Points accepted but not yet written. Kept so a failed write is retried, not lost. */
let unsaved: TrackPoint[] = [];
let queue: Promise<void> = Promise.resolve();
let restoring: Promise<void> | null = null;
/** When GPS was last asked to start, and when the guard last restarted it. */
let sourceAt = 0;
let restartedAt = -Infinity;
let beatAt = 0;

/** The work the queue runs now, and the step it is on. */
let doing: { what: string; step: string; since: number } | null = null;
let toldAt = 0;
const step = (name: string): void => { if (doing) doing.step = name; };

/** Everything that changes the session goes through one queue, in order. */
function enqueue(what: string, work: () => Promise<void>): Promise<void> {
  const run = queue.then(async () => {
    doing = { what, step: 'starting', since: Date.now() };
    try {
      await work();
    } finally {
      doing = null;
    }
  });
  queue = run.catch(() => undefined);
  return run;
}

/** Writes to the log what has held the queue for long, so a stuck Pause can be traced. */
function tellIfSlow(now: number): void {
  if (!doing || now - doing.since < SLOW_MS || now - toldAt < SLOW_MS) return;
  toldAt = now;
  const db = databaseWait(now);
  console.warn(`Recorder: ${doing.what} (${doing.step}) has held the queue for ${Math.round((now - doing.since) / 1000)} s${db ? `; waiting on ${db}` : ''}`);
}

/** What the person asked for goes to the log, with what it waits behind. */
function asked(what: string): void {
  console.info(`Recorder: ${what} asked${doing ? `, after ${doing.what} (${doing.step})` : ''}`);
}

const isActive = (): boolean => AppState.currentState === 'active';
const running = (s: machine.Session | null): s is machine.Session => s != null && !s.interrupted && s.phase !== 'paused';

/**
 * What a question to the phone answers, or `none` once GPS_WAIT_MS has passed.
 * Pause and Finish wait behind GPS questions in the queue, and a phone that never
 * answers would hold them up for good.
 */
async function answerOf<T, N>(question: Promise<T>, none: N): Promise<T | N> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    question,
    new Promise<N>((done) => { timer = setTimeout(() => done(none), GPS_WAIT_MS); }),
  ]).finally(() => clearTimeout(timer));
}

const NO_ANSWER = Symbol('no answer');

/**
 * Asks the phone to start GPS. A recording without GPS keeps its timer, and
 * checkSource asks again later. If the answer comes after the recording ended,
 * GPS is stopped again.
 */
async function begin(): Promise<void> {
  sourceAt = Date.now();
  step('starting GPS');
  const asking = startSource();
  if ((await answerOf(asking, NO_ANSWER)) === NO_ANSWER) {
    console.warn('Recorder: the phone did not answer when GPS was started');
    void asking.then(async () => { if (!useRecorder.getState().session) await stopSource(); }).catch(() => undefined);
  }
}

/** Starts GPS again if it is allowed, and notes on screen if it is not. */
async function restart(): Promise<void> {
  step('checking location access');
  const problem = await answerOf(locationProblem(), NO_ANSWER);
  if (problem === NO_ANSWER) {
    console.warn('Recorder: the phone did not answer about location access');
    return;
  }
  useRecorder.setState({ location: problem });
  if (problem) return;
  await begin().catch(() => undefined);
}

/**
 * Reads the saved recording once per app start. Memory is empty then, so a
 * session found in the database always belongs to an earlier process, whether or
 * not GPS still looks registered. session.reopen decides what happens to the gap.
 */
export function restore(): Promise<void> {
  restoring ??= (async () => {
    if (!useSettings.getState().ready) await loadSettings();
    const live = await loadLive();
    if (!live || useRecorder.getState().session) return;
    // iPhone reports 'inactive' while an app it was asked to open is still starting.
    const looking = AppState.currentState === 'active' || AppState.currentState === 'inactive';
    const session = machine.reopen(live.session, Date.now(), { looking, sourceRunning: await isSourceRunning() });
    useRecorder.setState({ session, points: live.points, recovered: session.interrupted === true });
    await commit(session, []);
    // An interrupted recording waits for the person, so GPS and its notification stop until then.
    if (session.interrupted) await stopSource().catch(() => undefined);
    else if (looking && running(session)) await restart();
    watch();
  })().catch((e) => { restoring = null; throw e; });
  return restoring;
}

async function commit(session: machine.Session, fresh: TrackPoint[]): Promise<void> {
  session = { ...session, seenAt: Math.max(session.seenAt ?? 0, Date.now()) };
  unsaved.push(...fresh);
  useRecorder.setState((s) => ({ session, points: fresh.length ? [...s.points, ...fresh] : s.points }));
  const batch = unsaved.slice();
  step('saving');
  try {
    await saveLive(session, batch);
    unsaved = unsaved.slice(batch.length);
    if (useRecorder.getState().problem) useRecorder.setState({ problem: null });
  } catch (e) {
    useRecorder.setState({ problem: e instanceof Error ? e.message : String(e) });
  }
}

/** Handles one batch of fixes from the phone. Exported for tests. */
export function receive(fixes: machine.RawFix[], arrived = Date.now()): Promise<void> {
  return enqueue('new fixes', async () => {
    // After a background restart, memory is empty until the saved session is read.
    step('reading the saved recording');
    await restore();
    const session = useRecorder.getState().session;
    if (!session) {
      // Updates without a recording mean an earlier stop failed. Stop them now.
      step('stopping GPS');
      await stopSource();
      return;
    }
    // Nothing is added to an interrupted recording until the person chooses.
    if (session.interrupted) return;
    // Every fix goes to an open Safety link, so viewers can tell resting from lost contact.
    safety.push(fixes);
    const before = session.totals.distanceM;
    const beforeMoving = session.totals.movingS;
    const r = machine.onFixes(session, fixes, arrived);
    const last = fixes[fixes.length - 1];
    const offset = r.session.clock?.offset ?? 0;
    useRecorder.setState({ lastFix: last ? { ...last, t: last.t + offset } : null, lastFixAt: arrived });
    const next = followWorkout(r.session);
    await commit(next, r.points);
    announce(next, before, beforeMoving);
  });
}

defineRecordingTask((fixes) => receive(fixes, Date.now()));

let lastSplit = { n: 0, movingS: 0 };

/** Moves the guided workout on, and says each step that begins. */
function followWorkout(s: machine.Session): machine.Session {
  if (!s.workout) return s;
  const { state, began } = advance(s.workout, s.totals.movingS, s.totals.distanceM);
  if (!began.length) return s;
  const { stepVoice, units } = useSettings.getState();
  if (stepVoice) Speech.speak(spokenStep(state, units), { language: 'en' });
  return { ...s, workout: state };
}

function announce(s: machine.Session, beforeM: number, beforeMovingS: number): void {
  const { voice, units, voiceEvery } = useSettings.getState();
  if (voiceEvery !== 'split') {
    if (!voice) return;
    const t = s.totals;
    if (voiceEvery === 'half') {
      const half = splitLength(units) / 2;
      if (Math.floor(t.distanceM / half) > Math.floor(beforeM / half) && t.distanceM >= half) Speech.speak(spokenSummary(t.distanceM, t.movingS, s.sport, units), { language: 'en' });
    } else {
      const every = voiceEvery === 'min5' ? 300 : 600;
      if (Math.floor(t.movingS / every) > Math.floor(beforeMovingS / every) && t.movingS >= every) Speech.speak(spokenSummary(t.distanceM, t.movingS, s.sport, units), { language: 'en' });
    }
    return;
  }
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

/**
 * Phones sometimes stop sending fixes without saying so. While the app is open and
 * a recording runs, no fix for QUIET_MS starts GPS again, at most every RESTART_EVERY_MS.
 * It never touches the session. Timers do not run with the screen off on Android,
 * so this only helps while someone looks, and once more when the app is opened.
 */
export async function checkSource(now = Date.now()): Promise<void> {
  if (!isActive()) return;
  const { session, recovered, lastFixAt } = useRecorder.getState();
  if (recovered || !running(session)) return;
  if (now - Math.max(lastFixAt ?? 0, sourceAt) < QUIET_MS || now - restartedAt < RESTART_EVERY_MS) return;
  restartedAt = now;
  console.info(`Recorder: no fix for ${Math.round((now - Math.max(lastFixAt ?? 0, sourceAt)) / 1000)} s, so GPS starts again`);
  await enqueue('GPS restart', async () => {
    const s = useRecorder.getState().session;
    if (useRecorder.getState().recovered || !running(s)) return;
    await restart();
  });
}

/** Notes that the recording is alive, so a later restart knows how long the gap was. */
function beat(now = Date.now()): Promise<void> {
  beatAt = now;
  return enqueue('heartbeat', async () => {
    const s = useRecorder.getState().session;
    if (s && !s.interrupted) await commit(s, []);
  });
}

async function tick(): Promise<void> {
  const now = Date.now();
  tellIfSlow(now);
  if (now - beatAt >= BEAT_MS) await beat(now).catch(() => undefined);
  await checkSource(now).catch(() => undefined);
}

let timer: ReturnType<typeof setInterval> | null = null;

/** The timer runs only while the app is open and there is a recording. */
function watch(): void {
  const want = isActive() && useRecorder.getState().session != null;
  if (want && !timer) timer = setInterval(() => void tick(), TICK_MS);
  if (!want && timer) {
    clearInterval(timer);
    timer = null;
  }
}

/** Updates the screen's note about location access. */
export async function checkLocation(): Promise<void> {
  if (!running(useRecorder.getState().session)) return;
  useRecorder.setState({ location: await locationProblem() });
}

function onAppState(state: AppStateStatus): void {
  watch();
  if (!useRecorder.getState().session) return;
  // An app that is not active gets no taps, so this explains a Pause that does nothing.
  console.info(`Recorder: the app is ${state}`);
  if (state === 'active') {
    void checkLocation().catch(() => undefined);
    void checkSource().catch(() => undefined);
  } else {
    void beat().catch(() => undefined);
  }
}

AppState.addEventListener('change', onAppState);
useRecorder.subscribe((s, prev) => { if ((s.session == null) !== (prev.session == null)) watch(); });

export async function start(sport: Sport, workout?: Workout | null, paces?: Paces | null): Promise<StartProblem> {
  const problem = await requestLocation();
  if (problem) return problem;
  await restore();
  asked('start');
  await enqueue('start', async () => {
    if (useRecorder.getState().session) return;
    lastSplit = { n: 0, movingS: 0 };
    unsaved = [];
    useRecorder.setState({ points: [], lastFix: null, lastFixAt: null, recovered: false, problem: null, location: null });
    const session = machine.startSession(newId(), sport, Date.now(), useSettings.getState().autoPause, workout, paces);
    await commit(session, []);
    if (session.workout && useSettings.getState().stepVoice) Speech.speak(spokenStep(session.workout, useSettings.getState().units), { language: 'en' });
    try {
      await begin();
    } catch (e) {
      await clearLive();
      useRecorder.setState({ session: null, points: [] });
      throw e;
    }
  });
  return null;
}

const change = (what: string, f: (s: machine.Session) => machine.Session) => {
  asked(what);
  return enqueue(what, async () => {
    const s = useRecorder.getState().session;
    if (s) await commit(f(s), []);
  });
};

export const pause = (): Promise<void> => change('pause', (s) => machine.pause(s, Date.now()));
export const lap = (): Promise<void> => change('lap', (s) => machine.lap(s, Date.now()));

/**
 * Also continues an interrupted recording. It always asks for location and starts
 * GPS: after a restart the old registration may exist without permission or updates,
 * and registering again only refreshes it.
 */
export async function resume(): Promise<StartProblem> {
  const problem = await requestLocation();
  useRecorder.setState({ location: problem });
  if (problem) return problem;
  await enqueue('GPS start on resume', async () => {
    // If GPS does not start, the timer still runs and checkSource tries again.
    if (useRecorder.getState().session) await begin().catch(() => undefined);
  });
  // An interrupted recording was closed at the last moment it was seen, so the gap is a pause in a new leg.
  await change('resume', (s) => machine.resume(s, Date.now()));
  useRecorder.setState({ recovered: false });
  return null;
}

/**
 * Saves the recording as an activity and returns it, or null if nothing was recorded.
 * It is saved with the given privacy. To share it, save it as private and open it up
 * afterwards, so nothing is uploaded before the other choices are stored.
 */
export async function finish(details: {
  title?: string; notes?: string; rpe?: number | null; gearId?: string | null; privacy: Privacy;
}): Promise<Activity | null> {
  let saved: Activity | null = null;
  asked('finish');
  await enqueue('finish', async () => {
    const { session, points } = useRecorder.getState();
    if (!session) return;
    const s = useSettings.getState();
    const endedAt = machine.endOf(session, Date.now());
    const { activity, efforts } = deriveActivity(points, {
      id: session.id, sport: session.sport, source: 'recorded', now: Date.now(), startedAt: session.startedAt,
      elapsedS: Math.max(0, (endedAt - session.startedAt) / 1000), title: details.title, notes: details.notes,
      privacy: details.privacy, gearId: details.gearId,
    });
    // Without GPS (a treadmill, or no signal) the timer is all there is, so keep it.
    if (activity.distanceM === 0) activity.movingS = machine.activeSeconds(session, endedAt);
    activity.rpe = details.rpe ?? null;
    activity.load = sessionLoad(activity, s);
    // Saving and clearing happen in one transaction, so a crash cannot lose or repeat it.
    step('saving the activity');
    await insertActivity(activity, points, efforts, session.laps, clearLiveIn);
    saved = activity;
    step('stopping GPS');
    await stopSource();
    unsaved = [];
    useRecorder.setState({ session: null, points: [], lastFix: null, lastFixAt: null, recovered: false, problem: null, location: null });
    void safety.stop().catch(() => undefined);
  });
  return saved;
}

export const discard = (): Promise<void> => enqueue('discard', async () => {
  step('stopping GPS');
  await stopSource();
  await clearLive();
  unsaved = [];
  useRecorder.setState({ session: null, points: [], lastFix: null, lastFixAt: null, recovered: false, problem: null, location: null });
  void safety.stop().catch(() => undefined);
});
