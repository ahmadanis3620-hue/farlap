import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BackendError, problemOf, toBackendError } from '../errors';
import { newOutbox, type SafetyPoint } from '../outbox';

const p = (s: number): SafetyPoint => ({ t: s * 1000, lat: 51 + s / 1e5, lon: 0 });
const secs = (batch: SafetyPoint[] | undefined) => batch?.map((x) => x.t / 1000);

beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }); });
afterEach(() => { vi.useRealTimers(); });

describe('outbox', () => {
  it('sends at once, then at most every 15 seconds with the newest position', async () => {
    const sent: SafetyPoint[][] = [];
    const box = newOutbox(15_000, async (b) => { sent.push(b); });
    for (let s = 0; s < 60; s++) {
      box.add([p(s)]);
      await vi.advanceTimersByTimeAsync(1000);
    }
    expect(sent.map(secs)).toEqual([[0], [14], [29], [44], [59]]);
    // The last position still goes out when no new one follows.
    box.add([p(60)]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(secs(sent[5])).toEqual([60]);
    expect(sent).toHaveLength(6);
  });

  it('keeps one position per interval while offline, and sends the newest first afterwards', async () => {
    let online = false;
    const sent: SafetyPoint[][] = [];
    let tries = 0;
    const box = newOutbox(15_000, async (b) => { tries++; if (!online) throw new Error('offline'); sent.push(b); });
    for (let s = 0; s < 3600; s += 5) {
      box.add([p(s)]);
      await vi.advanceTimersByTimeAsync(5000);
    }
    expect(tries).toBeLessThanOrEqual(241);
    online = true;
    await vi.advanceTimersByTimeAsync(15_000);
    expect(sent[0]).toHaveLength(120);
    expect(sent[0]!.at(-1)!.t).toBe(3_595_000);
    await vi.advanceTimersByTimeAsync(60_000);
    const all = sent.flat().map((x) => x.t / 1000);
    expect(new Set(all).size).toBe(all.length);
    expect(Math.min(...all)).toBe(0);
    expect(all.length).toBeGreaterThan(230);
    expect(all.length).toBeLessThan(250);
  });

  it('forgets everything on clear, even an update that is on its way', async () => {
    const sent: SafetyPoint[][] = [];
    let release = () => {};
    const box = newOutbox(15_000, (b) => { sent.push(b); return new Promise<void>((r) => { release = r; }); });
    box.add([p(0)]);
    box.add([p(20)]);
    box.clear();
    release();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent).toHaveLength(1);
    // A new link starts straight away.
    box.add([p(100)]);
    await vi.advanceTimersByTimeAsync(0);
    expect(secs(sent[1])).toEqual([100]);
  });
});

describe('safety link without a connection', () => {
  it('ends on the phone at once and on the server later, also after a restart', async () => {
    const store = new Map<string, string>();
    const server = { online: true, links: new Set<string>(), pushed: 0, account: 'ana' as string | null };
    vi.doMock('expo-sqlite/kv-store', () => ({ default: { getItem: async (k: string) => store.get(k) ?? null, setItem: async (k: string, v: string) => { store.set(k, v); } } }));
    vi.doMock('../client', () => ({ supabase: {} }));
    vi.doMock('../request', () => ({
      myId: async () => { if (!server.account) throw new BackendError('signed_out'); return server.account; },
      request: async (ask: (db: unknown) => unknown) => {
        if (!server.online) throw new BackendError('offline');
        return ask({ rpc: (fn: string, a: { p_link?: string; p_hours?: number }) => {
          if (fn === 'safety_start') {
            server.links = new Set([`link${server.links.size}`]);
            return [{ id: [...server.links][0], token: 'abc', expires_at: new Date(Date.now() + a.p_hours! * 3_600_000).toISOString() }];
          }
          if (fn === 'safety_push') { server.pushed++; return server.links.has(a.p_link!); }
          return server.links.delete(a.p_link!);
        } });
      },
    }));
    const load = async () => { vi.resetModules(); return import('../safety'); };

    let phone = await load();
    const link = await phone.start('run', 99);
    expect(link.expiresAt - Date.now()).toBe(24 * 3_600_000);
    // The app restarts in the middle: the link is still known, and positions keep going.
    phone = await load();
    phone.push([p(1)]);
    await vi.advanceTimersByTimeAsync(10);
    expect(phone.useSafetyLink.getState().link).toEqual(link);
    expect(server.pushed).toBe(1);

    server.online = false;
    phone.push([p(30)]);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(phone.useSafetyLink.getState().problem).toMatch(/offline/);
    expect(await phone.stop()).toBe(false);
    expect(phone.useSafetyLink.getState()).toEqual({ link: null, problem: null });
    expect(server.links.size).toBe(1);
    server.online = true;
    phone.push([p(60)]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(server.pushed).toBe(1);
    phone = await load();
    expect(await phone.finishStops()).toBe(true);
    expect(server.links.size).toBe(0);

    // The server says it is over, for example because another phone took over.
    await phone.start('run');
    server.links.clear();
    phone.push([p(90)]);
    await vi.advanceTimersByTimeAsync(10);
    expect(phone.useSafetyLink.getState().link).toBeNull();

    // Signed out while offline. Only the account that started the link can end it, so another one leaves it on the list.
    const left = await phone.start('run', 6);
    server.online = false;
    expect(await phone.stop()).toBe(false);
    expect(await phone.visibleUntil()).toBe(left.expiresAt);
    server.online = true;
    server.account = 'ben';
    phone = await load();
    await phone.finishStops();
    expect([server.links.size, await phone.visibleUntil()]).toEqual([1, left.expiresAt]);
    server.account = 'ana';
    expect(await phone.finishStops()).toBe(true);
    expect([server.links.size, await phone.visibleUntil()]).toEqual([0, null]);

    // It expires while nobody is looking.
    await phone.start('run', 1);
    vi.setSystemTime(Date.now() + 3_700_000);
    phone = await load();
    await phone.restore();
    expect(phone.useSafetyLink.getState().link).toBeNull();
    vi.doUnmock('expo-sqlite/kv-store'); vi.doUnmock('../client'); vi.doUnmock('../request');
  });
});

describe('error messages', () => {
  it('recognise what went wrong', () => {
    const cases: [unknown, number | undefined, string][] = [
      [{ message: 'TypeError: Network request failed', code: '' }, 0, 'offline'],
      [{ message: 'AbortError: signal is aborted', code: '' }, 0, 'offline'],
      [new TypeError('fetch failed'), undefined, 'offline'],
      [{ name: 'AuthRetryableFetchError', message: '{}', status: 503 }, undefined, 'offline'],
      [{ code: 'PGRST303', message: 'JWT expired' }, 401, 'signed_out'],
      [{ code: '42501', message: 'permission denied for table post' }, 401, 'signed_out'],
      [{ code: '42501', message: 'new row violates row-level security policy' }, 403, 'unavailable'],
      [{ code: 'PT429', message: 'rate_limited' }, 429, 'rate_limited'],
      [{ code: 'over_email_send_rate_limit', message: 'x', status: 429 }, undefined, 'rate_limited'],
      [{ code: 'otp_expired', message: 'Token has expired or is invalid', status: 403 }, undefined, 'wrong_code'],
      [{ code: 'email_address_invalid', message: 'x', status: 400 }, undefined, 'bad_email'],
      [{ code: '23505', message: 'duplicate key value violates unique constraint "profile_handle_key"' }, 409, 'handle_taken'],
      [{ code: 'PT400', message: 'words' }, 400, 'words'],
      [{ code: 'PT400', message: 'invalid' }, 400, 'invalid'],
      [{ code: '23514', message: 'violates check constraint' }, 400, 'invalid'],
      [{ code: '22P02', message: 'invalid input syntax for type uuid' }, 400, 'invalid'],
      [{ code: 'XX000', message: 'connection pool exhausted: secret detail' }, 500, 'unknown'],
      [undefined, undefined, 'unknown'],
    ];
    for (const [error, status, want] of cases) expect(problemOf(error, status), JSON.stringify(error)).toBe(want);
  });

  it('never repeat the raw error', () => {
    const raw = { code: 'XX000', message: 'relation "private.rate_bucket" is broken' };
    const e = toBackendError(raw, 500);
    expect(e.message).toBe('Something went wrong on our side. Try again in a few minutes.');
    expect(e.cause).toBe(raw);
    expect(toBackendError(e)).toBe(e);
  });
});
