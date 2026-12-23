import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { at, T0 } from '../../core/__tests__/helpers';
import { byDistance, byTime } from '../../core/workout';
import { MIGRATIONS } from '../../db/schema';
import type { RawFix } from '../session';
import type { StartProblem } from '../source';

// The real recorder, session, filter and storage, on Node's SQLite, with a fake
// phone: a location source that follows the native rules, and a fake app state.
// A new process is a fresh copy of every module over the same database.
const box = vi.hoisted(() => ({ db: null as unknown }));
const phone = vi.hoisted(() => ({
  handler: null as ((fixes: RawFix[]) => Promise<void>) | null,
  /** Registrations survive a restart, like the real ones. */
  registered: false,
  starts: 0, stops: 0, asks: 0,
  /** When set, a request to start GPS gets no answer until release is called. */
  hang: false,
  /** When set, the question whether location is allowed gets no answer. */
  hangAsk: false,
  release: null as (() => void) | null,
  ask: null as StartProblem,
  allowed: null as StartProblem,
  state: 'active',
  listeners: [] as ((s: string) => void)[],
}));

vi.mock('../../db/database', () => {
  type Args = SQLInputValue[];
  const sql = () => box.db as DatabaseSync;
  const api = {
    getAllAsync: async (q: string, a: Args = []) => sql().prepare(q).all(...a),
    getFirstAsync: async (q: string, a: Args = []) => sql().prepare(q).get(...a) ?? null,
    runAsync: async (q: string, a: Args = []) => sql().prepare(q).run(...a),
  };
  return {
    getDb: async () => api,
    inTransaction: async (work: (db: typeof api) => Promise<unknown>) => {
      sql().exec('BEGIN');
      try {
        const r = await work(api);
        sql().exec('COMMIT');
        return r;
      } catch (e) {
        sql().exec('ROLLBACK');
        throw e;
      }
    },
  };
});
vi.mock('../source', () => ({
  defineRecordingTask: (h: (fixes: RawFix[]) => Promise<void>) => { phone.handler = h; },
  requestLocation: async () => { phone.asks++; return phone.ask; },
  locationProblem: async () => {
    if (phone.hangAsk) await new Promise<void>(() => undefined);
    return phone.allowed;
  },
  startSource: async () => {
    phone.starts++;
    if (phone.hang) await new Promise<void>((answer) => { phone.release = answer; });
    phone.registered = true;
  },
  stopSource: async () => { phone.stops++; phone.registered = false; },
  isSourceRunning: async () => phone.registered,
}));
vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  AppState: {
    get currentState() { return phone.state; },
    addEventListener: (_: string, l: (s: string) => void) => { phone.listeners.push(l); return { remove: () => undefined }; },
  },
}));
const said = vi.hoisted(() => [] as string[]);
vi.mock('expo-speech', () => ({ speak: (text: string) => { said.push(text); } }));
vi.mock('../../backend/safety', () => ({ push: () => undefined, stop: async () => true }));
vi.mock('../../config/polyfills', () => ({}));

type Recorder = typeof import('../recorder');

/** A new app process. Timers of the old one die with it. */
async function launch(state = 'active'): Promise<Recorder> {
  // Clearing fake timers also puts the clock back, so keep the time.
  const now = Date.now();
  vi.clearAllTimers();
  vi.setSystemTime(now);
  vi.resetModules();
  phone.listeners = [];
  phone.state = state;
  return import('../recorder');
}

/**
 * One fix a second, moving north, each arriving 300 ms after it was taken.
 * The fix carries GPS time, which is clockAhead ms behind the phone's clock.
 */
async function run(seconds: number, o: { fromM: number; speed: number; clockAhead?: number }): Promise<number> {
  const phone0 = Date.now();
  let m = o.fromM;
  for (let i = 1; i <= seconds; i++) {
    vi.setSystemTime(phone0 + i * 1000);
    m += o.speed;
    await phone.handler!([{ t: phone0 + i * 1000 - 300 - (o.clockAhead ?? 0), ...at(m), acc: 4, ele: 20 }]);
  }
  return m;
}

const wait = (s: number) => vi.setSystemTime(Date.now() + s * 1000);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(T0);
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  for (const m of MIGRATIONS) db.exec(m);
  box.db = db;
  Object.assign(phone, { handler: null, registered: false, starts: 0, stops: 0, asks: 0, hang: false, hangAsk: false, release: null, ask: null, allowed: null });
  said.length = 0;
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('a guided workout', () => {
  const workout = {
    id: 'lib-test', title: 'Test',
    steps: [byTime('walk', 60, 'warmup'), byDistance('hard', 200), byTime('walk', 30, 'cooldown')],
  };
  it('follows the steps as the GPS moves, says each one, and survives a restart', async () => {
    let r = await launch();
    await r.start('run', workout);
    expect(said).toEqual(['Warm up: walk for 1 minute.']);
    let m = await run(70, { fromM: 0, speed: 1.5 });
    let w = r.useRecorder.getState().session!.workout!;
    expect(w.index).toBe(1);
    // Moving time only starts once the filter trusts the GPS, so the step ends a little after 60 s.
    expect(w.fromS).toBeGreaterThan(55);
    expect(said.at(-1)).toBe('Run fast for 200 metres.');

    // The phone closes the app in the middle of the fast part.
    m = await run(20, { fromM: m, speed: 3.5 });
    r = await launch();
    await r.restore();
    expect(r.useRecorder.getState().session!.workout!.index).toBe(1);
    await run(60, { fromM: m, speed: 3.5 });
    w = r.useRecorder.getState().session!.workout!;
    expect(w.index).toBe(2);
    expect(said.at(-1)).toBe('Cool down: walk for 30 seconds.');
    await run(40, { fromM: m + 210, speed: 1.5 });
    expect(said.at(-1)).toMatch(/^Workout done/);
    expect(said.filter((t) => t.startsWith('Workout done'))).toHaveLength(1);
  });
});

describe('spoken updates', () => {
  it('come every km, every half km, or every 5 minutes, as chosen', async () => {
    const r = await launch();
    const { saveSettings } = await import('../../db/settings');
    await r.start('run');
    await run(700, { fromM: 0, speed: 3 });
    // About 2.1 km in 700 seconds: two updates by distance.
    expect(said.filter((t) => / kilometres?\. Time/.test(t))).toHaveLength(2);
    await r.finish({ privacy: 'private' });

    said.length = 0;
    await saveSettings({ voiceEvery: 'half' });
    await r.start('run');
    await run(700, { fromM: 0, speed: 3 });
    expect(said.filter((t) => t.includes('Average pace'))).toHaveLength(4);
    await r.finish({ privacy: 'private' });

    said.length = 0;
    await saveSettings({ voiceEvery: 'min5' });
    await r.start('run');
    await run(700, { fromM: 0, speed: 3 });
    expect(said).toHaveLength(2);
    expect(said[0]).toMatch(/Time, 5 minutes\./);

    said.length = 0;
    await saveSettings({ voice: false });
    await run(400, { fromM: 2100, speed: 3 });
    expect(said).toEqual([]);
  });
});

describe('reopening after the app was closed', () => {
  it('asks what to do after a long gap, ignores fixes until then, and ends at the last moment seen', async () => {
    let r = await launch();
    await r.start('run');
    await run(300, { fromM: 0, speed: 3 });
    const before = r.useRecorder.getState().session!;
    const lastSeen = Date.now();
    expect(before.totals.distanceM).toBeGreaterThan(880);

    // Killed, and opened again at home three hours later, 20 km away.
    wait(3 * 3600);
    r = await launch();
    await r.restore();
    const s = r.useRecorder.getState();
    expect(s.recovered).toBe(true);
    expect(s.session!.phase).toBe('paused');
    expect(s.session!.pauseStartedAt).toBe(lastSeen);
    expect(phone.registered).toBe(false);

    await run(60, { fromM: 20_000, speed: 3 });
    expect(r.useRecorder.getState().session!.totals.distanceM).toBe(before.totals.distanceM);
    expect(r.useRecorder.getState().points).toHaveLength(s.points.length);

    const a = (await r.finish({ privacy: 'private' }))!;
    expect(a.elapsedS).toBeCloseTo((lastSeen - T0) / 1000, 0);
    expect(a.distanceM).toBeCloseTo(before.totals.distanceM, 3);
    expect(a.movingS).toBeLessThan(301);
  });

  it('continues an interrupted recording in a new leg, so the gap is not drawn or counted', async () => {
    let r = await launch();
    await r.start('run');
    const m = await run(120, { fromM: 0, speed: 3 });
    const d = r.useRecorder.getState().session!.totals.distanceM;
    wait(600);
    r = await launch();
    await r.restore();
    expect(r.useRecorder.getState().recovered).toBe(true);
    phone.asks = 0;
    phone.starts = 0;
    expect(await r.resume()).toBeNull();
    expect(phone.asks).toBe(1);
    expect(phone.starts).toBe(1);
    await run(120, { fromM: m + 1800, speed: 3 });
    const s = r.useRecorder.getState().session!;
    expect(s.leg).toBe(1);
    expect(s.phase).toBe('recording');
    expect(s.totals.distanceM - d).toBeGreaterThan(330);
    expect(s.totals.distanceM - d).toBeLessThan(362);
  });

  it('carries on without a tap after a short gap, in a new leg', async () => {
    let r = await launch();
    await r.start('run');
    const m = await run(60, { fromM: 0, speed: 3 });
    const d = r.useRecorder.getState().session!.totals.distanceM;
    // kill -9, wait 4 s, open again.
    wait(4);
    phone.starts = 0;
    r = await launch();
    await r.restore();
    const s = r.useRecorder.getState();
    expect(s.recovered).toBe(false);
    expect(s.session!.phase).toBe('recording');
    expect(s.session!.leg).toBe(1);
    // GPS is started again, because a killed process may have lost it.
    expect(phone.starts).toBe(1);
    await run(30, { fromM: m + 12, speed: 3 });
    const after = r.useRecorder.getState().session!.totals.distanceM;
    expect(after - d).toBeGreaterThan(80);
    expect(after - d).toBeLessThan(90);
  });

  it('keeps recording after a few minutes in the background, without a line across the gap', async () => {
    let r = await launch();
    await r.start('ride');
    const m = await run(120, { fromM: 0, speed: 8 });
    const d = r.useRecorder.getState().session!.totals.distanceM;
    // Android closed the app in a pocket and started it again 3 minutes later to deliver fixes.
    wait(180);
    r = await launch('background');
    await run(60, { fromM: m + 1440, speed: 8 });
    const s = r.useRecorder.getState();
    expect(s.recovered).toBe(false);
    expect(s.session!.leg).toBe(1);
    expect(s.session!.totals.distanceM - d).toBeGreaterThan(440);
    expect(s.session!.totals.distanceM - d).toBeLessThan(480);
    const firstNew = s.points.findIndex((p) => p.leg === 1);
    expect(s.points[firstNew - 1]!.leg).toBe(0);
  });

  it('stops after a long gap in the background, and waits for the person', async () => {
    let r = await launch();
    await r.start('ride');
    const m = await run(60, { fromM: 0, speed: 8 });
    wait(2 * 3600);
    r = await launch('background');
    await run(30, { fromM: m + 50_000, speed: 8 });
    const s = r.useRecorder.getState();
    expect(s.recovered).toBe(true);
    expect(s.session!.leg).toBe(0);
    expect(phone.registered).toBe(false);
  });

  it('treats a reload in a browser as an interruption, because the page stopped GPS', async () => {
    let r = await launch();
    await r.start('walk');
    await run(12, { fromM: 0, speed: 1.4 });
    phone.registered = false;
    wait(1);
    r = await launch();
    await r.restore();
    expect(r.useRecorder.getState().recovered).toBe(true);
  });

  it('keeps an auto-pause after a short gap, and sets off from where the new fixes are', async () => {
    let r = await launch();
    await r.start('run');
    const m = await run(60, { fromM: 0, speed: 3 });
    await run(60, { fromM: m, speed: 0 });
    expect(r.useRecorder.getState().session!.phase).toBe('auto_paused');
    const d = r.useRecorder.getState().session!.totals.distanceM;
    wait(20);
    r = await launch();
    await r.restore();
    expect(r.useRecorder.getState().session!.phase).toBe('auto_paused');
    // They moved 60 m during the gap. That part is not known, so it must not count.
    await run(90, { fromM: m + 60, speed: 3 });
    const s = r.useRecorder.getState().session!;
    expect(s.phase).toBe('recording');
    expect(s.totals.distanceM - d).toBeGreaterThan(250);
    expect(s.totals.distanceM - d).toBeLessThan(272);
  });

  it('shows the permission message after a restart when location was taken away', async () => {
    let r = await launch();
    await r.start('run');
    await run(30, { fromM: 0, speed: 3 });
    phone.allowed = 'permission';
    wait(5);
    r = await launch();
    await r.restore();
    expect(r.useRecorder.getState().location).toBe('permission');
    phone.ask = 'permission';
    await r.pause();
    expect(await r.resume()).toBe('permission');
    expect(r.useRecorder.getState().location).toBe('permission');
    phone.ask = null;
    phone.allowed = null;
    phone.starts = 0;
    expect(await r.resume()).toBeNull();
    expect(phone.starts).toBe(1);
    expect(r.useRecorder.getState().location).toBeNull();
  });
});

describe('GPS that stops without saying so', () => {
  it('is started again while the app is open, at most every 30 seconds, without touching the session', async () => {
    const r = await launch();
    await r.start('run');
    await run(10, { fromM: 0, speed: 3 });
    const before = r.useRecorder.getState();
    phone.starts = 0;
    await vi.advanceTimersByTimeAsync(15_000);
    expect(phone.starts).toBe(0);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(phone.starts).toBe(1);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(phone.starts).toBe(1);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(phone.starts).toBe(2);
    const after = r.useRecorder.getState();
    expect(after.session!.id).toBe(before.session!.id);
    expect(after.points).toBe(before.points);
    expect(after.session!.phase).toBe('recording');
  });
  it('never holds up Pause or Finish when the phone does not answer', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const r = await launch();
    await r.start('run');
    await run(10, { fromM: 0, speed: 3 });
    phone.starts = 0;
    // The phone does not answer whether location is allowed.
    phone.hangAsk = true;
    await vi.advanceTimersByTimeAsync(25_000);
    expect(phone.starts).toBe(0);
    let lapped = false;
    void r.lap().then(() => { lapped = true; });
    await vi.advanceTimersByTimeAsync(15_000);
    expect(lapped).toBe(true);
    // Next time it does, but it does not answer the request to start GPS.
    phone.hangAsk = false;
    phone.hang = true;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(phone.starts).toBe(1);
    let paused = false;
    void r.pause().then(() => { paused = true; });
    await vi.advanceTimersByTimeAsync(15_000);
    expect(paused).toBe(true);
    expect(r.useRecorder.getState().session!.phase).toBe('paused');
    let saved = false;
    void r.finish({ privacy: 'private' }).then(() => { saved = true; });
    await vi.advanceTimersByTimeAsync(1000);
    expect(saved).toBe(true);
    expect(r.useRecorder.getState().session).toBeNull();
    // The answer comes after all: GPS must not stay on with nothing to record.
    phone.release!();
    await vi.advanceTimersByTimeAsync(0);
    expect(phone.registered).toBe(false);
    // The log says what happened, so a stuck Pause on a real phone can be traced.
    const said = (spy: typeof warn) => spy.mock.calls.map((c) => String(c[0])).join('\n');
    expect(said(warn)).toMatch(/did not answer about location access/);
    expect(said(warn)).toMatch(/did not answer when GPS was started/);
    expect(said(info)).toMatch(/Recorder: pause asked/);
    expect(said(info)).toMatch(/Recorder: finish asked/);
    warn.mockRestore();
    info.mockRestore();
  });
  it('is left alone while paused, in the background, or while fixes arrive', async () => {
    const r = await launch();
    await r.start('run');
    phone.starts = 0;
    await run(40, { fromM: 0, speed: 3 });
    expect(phone.starts).toBe(0);
    await r.pause();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(phone.starts).toBe(0);
    phone.state = 'background';
    for (const l of phone.listeners) l('background');
    await r.checkSource(Date.now() + 60_000);
    expect(phone.starts).toBe(0);
  });
  it('checks once when the app is opened again', async () => {
    const r = await launch();
    await r.start('run');
    await run(5, { fromM: 0, speed: 3 });
    phone.state = 'background';
    for (const l of phone.listeners) l('background');
    wait(120);
    phone.starts = 0;
    phone.state = 'active';
    for (const l of phone.listeners) l('active');
    await vi.advanceTimersByTimeAsync(0);
    expect(phone.starts).toBe(1);
  });
});

describe('clocks and saving', () => {
  it('records the whole route when the phone clock is ten minutes fast', async () => {
    const r = await launch();
    vi.setSystemTime(T0 + 600_000);
    await r.start('run');
    const m = await run(1800, { fromM: 0, speed: 3, clockAhead: 600_000 });
    const s = r.useRecorder.getState();
    expect(s.session!.totals.distanceM).toBeGreaterThan(m - 15);
    expect(Date.now() - s.lastFixAt!).toBeLessThan(1000);
    expect(Math.abs(Date.now() - s.lastFix!.t)).toBeLessThan(1000);
    expect(s.points[0]!.t).toBeGreaterThanOrEqual(s.session!.startedAt);
  });
  it('keeps the time of a recording without GPS up to the last moment it was seen', async () => {
    let r = await launch();
    await r.start('run');
    // A treadmill: no fixes, the app open for ten minutes.
    await vi.advanceTimersByTimeAsync(600_000);
    wait(2 * 3600);
    r = await launch();
    await r.restore();
    expect(r.useRecorder.getState().recovered).toBe(true);
    const a = (await r.finish({ privacy: 'private' }))!;
    expect(a.elapsedS).toBeGreaterThan(570);
    expect(a.elapsedS).toBeLessThan(605);
    expect(a.movingS).toBeCloseTo(a.elapsedS, 0);
  });
  it('saves with the privacy it is given, not the default', async () => {
    const r = await launch();
    await r.start('run');
    await run(20, { fromM: 0, speed: 3 });
    const { useSettings } = await import('../../db/settings');
    useSettings.setState({ defaultPrivacy: 'public' });
    await r.pause();
    const a = (await r.finish({ privacy: 'private' }))!;
    const { getActivity } = await import('../../db/activities');
    expect((await getActivity(a.id))!.privacy).toBe('private');
  });
});
