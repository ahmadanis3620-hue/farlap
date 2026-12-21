/** Runs in London time (see vitest.config.mts), so days with 23 and 25 hours are covered. */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { Page } from '../../backend/api';
import { BackendError } from '../../backend/errors';
import { encodePolyline } from '../../core/geo';
import { addDays, startOfDay } from '../../core/period';
import {
  agoText, decodePieces, followStep, initial, isReserved, memberSteps, newPager, noPostsText, questAim, questDates, questOutcome, questState,
  questValue, readQuest, shortDay, sketch, timeLeft, waitLeft, type PagerState, type QuestForm,
} from '../social';

vi.mock('../../db/database', () => ({ getDb: vi.fn(), inTransaction: vi.fn() }));

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const at = (text: string) => new Date(text).getTime();
const NOW = at('2026-12-21T12:00:00');

// ---------------------------------------------------------------- Paging

interface Item { id: string; n?: number }
/** A list on a pretend server. Requests wait until `answer` is called, when `slow` is on. */
function server(all: Item[], size = 2) {
  const s = {
    all, fail: null as Error | null, calls: [] as (string | null)[], slow: false, waiting: [] as (() => void)[],
    load: async (cursor: string | null): Promise<Page<Item>> => {
      s.calls.push(cursor);
      const from = Number(cursor ?? 0);
      const rows = s.all.slice(from, from + size);
      const more = s.all.length > from + size;
      const error = s.fail;
      if (s.slow) await new Promise<void>((go) => { s.waiting.push(go); });
      if (error) throw error;
      return { items: rows, next: more ? String(from + size) : null };
    },
  };
  return s;
}
function pager(s: ReturnType<typeof server>) {
  const states: PagerState<Item>[] = [];
  const p = newPager(s.load, (x) => x.id, (state) => states.push(state));
  return { ...p, last: () => states[states.length - 1]!, ids: () => states[states.length - 1]!.items?.map((x) => x.id), states };
}
const items = (...ids: string[]): Item[] => ids.map((id) => ({ id }));

describe('lists that load page by page', () => {
  it('loads pages until the end and then stops asking', async () => {
    const s = server(items('a', 'b', 'c', 'd', 'e'));
    const p = pager(s);
    await p.reload();
    expect(p.ids()).toEqual(['a', 'b']);
    expect(p.last()).toMatchObject({ more: true, busy: null, error: null });
    await p.more();
    await p.more();
    expect(p.ids()).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(p.last().more).toBe(false);
    await p.more();
    expect(s.calls).toEqual([null, '2', '4']);
  });

  it('reloads as far as the person had scrolled, and shows the old items meanwhile', async () => {
    const s = server(items('a', 'b', 'c', 'd', 'e', 'f'));
    const p = pager(s);
    await p.reload();
    await p.more();
    s.all = items('new', 'a', 'b', 'c', 'd', 'e', 'f');
    const before = p.states.length;
    await p.reload();
    expect(p.states.slice(before).every((x) => x.items && x.items.length >= 4)).toBe(true);
    expect(p.ids()).toEqual(['new', 'a', 'b', 'c']);
    expect(p.last().more).toBe(true);
  });

  it('shows an item once when pages overlap because something was added', async () => {
    const s = server(items('a', 'b', 'c', 'd'));
    const p = pager(s);
    await p.reload();
    s.all = items('new', 'a', 'b', 'c', 'd');
    await p.more();
    expect(p.ids()).toEqual(['a', 'b', 'c']);
  });

  it('keeps an older copy without a connection, but not after a block or a deletion', async () => {
    const s = server(items('a'));
    const p = pager(s);
    await p.reload();
    s.fail = new BackendError('offline');
    await p.reload();
    expect(p.ids()).toEqual(['a']);
    expect(p.last().error?.message).toMatch(/offline/);
    s.fail = new BackendError('unavailable');
    await p.reload();
    expect(p.last()).toMatchObject({ items: undefined, more: false, busy: null });
    expect(p.last().error).toBeInstanceOf(BackendError);
    s.fail = null;
    await p.reload();
    expect(p.last()).toMatchObject({ items: [{ id: 'a' }], error: null });
  });

  it('keeps the list when only the next page fails, and can try again', async () => {
    const s = server(items('a', 'b', 'c'));
    const p = pager(s);
    await p.reload();
    s.fail = new BackendError('offline');
    await p.more();
    expect(p.ids()).toEqual(['a', 'b']);
    expect(p.last()).toMatchObject({ more: true, busy: null, error: null });
    expect(p.last().moreError?.message).toMatch(/offline/);
    s.fail = null;
    await p.more();
    expect(p.ids()).toEqual(['a', 'b', 'c']);
    expect(p.last().moreError).toBeNull();
  });

  it('ignores a slow old answer, asks once at a time, and stays quiet after stopping', async () => {
    const s = server(items('old'));
    const p = pager(s);
    s.slow = true;
    const first = p.reload();
    s.all = items('new');
    const second = p.reload();
    void p.more();
    expect(s.calls).toHaveLength(2);
    s.waiting[1]!();
    await second;
    s.waiting[0]!();
    await first;
    expect(p.ids()).toEqual(['new']);

    const third = p.reload();
    p.stop();
    const count = p.states.length;
    s.waiting[2]!();
    await third;
    expect(p.states).toHaveLength(count);
  });
});

// ---------------------------------------------------------------- People and Crews

describe('people', () => {
  it('names the button by what a tap does', () => {
    expect(followStep({ myFollow: null, followsMe: null })).toEqual({ step: 'follow', label: 'Follow' });
    expect(followStep({ myFollow: null, followsMe: 'pending' }).label).toBe('Follow');
    expect(followStep({ myFollow: null, followsMe: 'accepted' }).label).toBe('Follow back');
    expect(followStep({ myFollow: 'pending', followsMe: 'accepted' }).step).toBe('cancel');
    expect(followStep({ myFollow: 'accepted', followsMe: null }).step).toBe('unfollow');
  });

  it('says why there is nothing to see', () => {
    const p = { name: 'Sam', isMe: false, isOpen: false, myFollow: null };
    expect(noPostsText(p)).toMatch(/approve/);
    expect(noPostsText({ ...p, isOpen: true })).not.toMatch(/approve/);
    expect(noPostsText({ ...p, myFollow: 'pending' })).toMatch(/Once Sam accepts/);
    expect(noPostsText({ ...p, myFollow: 'accepted' })).toMatch(/not shared anything/);
    expect(noPostsText({ ...p, isMe: true })).toMatch(/^You /);
  });

  it('takes whole characters for the circle', () => {
    expect([initial(' élan'), initial('😀 Sam'), initial('  ')]).toEqual(['É', '😀', '?']);
  });

  it('refuses the same reserved handles as the database', () => {
    const sql = readFileSync('../supabase/migrations/0001_social.sql', 'utf8');
    const names = /handle not in \(([^)]+)\)/.exec(sql)![1]!.match(/[a-z]+/g)!;
    expect(names.length).toBeGreaterThan(3);
    for (const name of names) expect(isReserved(name), name).toBe(true);
    const parts = /handle !~ '\(([^)]+)\)'/.exec(sql)![1]!.split('|');
    for (const part of parts) expect(isReserved(`the_${part}_x`), part).toBe(true);
    for (const fine of ['sam', 'helper', 'supporter', 'far_lap']) expect(isReserved(fine), fine).toBe(false);
  });
});

describe('what each Crew role may do', () => {
  const member = { role: 'member', isMe: false } as const;
  const admin = { role: 'admin', isMe: false } as const;
  it('offers only what the server allows', () => {
    expect(memberSteps('owner', member)).toEqual(['make_admin', 'hand_over', 'remove']);
    expect(memberSteps('owner', admin)).toEqual(['make_member', 'hand_over', 'remove']);
    expect(memberSteps('admin', member)).toEqual(['remove']);
    expect(memberSteps('admin', admin)).toEqual([]);
    for (const role of ['member', null] as const) expect(memberSteps(role, member)).toEqual([]);
    for (const role of ['owner', 'admin', 'member'] as const) expect(memberSteps(role, { role: 'owner', isMe: false })).toEqual([]);
    expect(memberSteps('owner', { role: 'owner', isMe: true })).toEqual([]);
  });
});

// ---------------------------------------------------------------- Quests

describe('quests', () => {
  const week = { startsAt: at('2026-12-21T00:00:00'), endsAt: at('2026-12-28T00:00:00') };

  it('says where a Quest is in time', () => {
    const text = (now: string) => { const s = questState(week, at(now)); return `${s.phase}: ${s.text}`; };
    expect(text('2026-12-18T23:00:00')).toBe('soon: Starts in 3 days');
    expect(text('2026-12-20T23:59:00')).toBe('soon: Starts tomorrow');
    expect(text('2026-12-21T00:00:00')).toBe('on: 7 days left');
    expect(text('2026-12-26T09:00:00')).toBe('on: Ends tomorrow');
    expect(text('2026-12-27T23:59:59')).toBe('on: Ends today');
    expect(text('2026-12-28T00:00:00')).toBe(`over: Ended on ${shortDay(at('2026-12-27T12:00:00'), NOW)}`);
    // Made in another time zone, so it starts later today.
    expect(questState({ ...week, startsAt: at('2026-12-21T09:00:00') }, at('2026-12-21T08:00:00')).text).toBe('Starts today');
  });

  it('shows the last day that counts, not the moment it ends', () => {
    expect(questDates(week, NOW)).toBe(`${shortDay(week.startsAt, NOW)} to ${shortDay(at('2026-12-27T12:00:00'), NOW)}`);
    expect(shortDay(at('2027-01-05T12:00:00'), NOW)).toMatch(/2027/);
    expect(shortDay(NOW, NOW)).not.toMatch(/2026/);
  });

  it('describes the aim and results in the units of the person', () => {
    expect(questAim({ metric: 'distance', target: 100_000 }, 'metric')).toBe('Cover 100 km');
    expect(questAim({ metric: 'distance', target: 160_934.4 }, 'imperial')).toBe('Cover 100 mi');
    expect(questAim({ metric: 'time', target: 36_000 }, 'metric')).toBe('Move for 10 h');
    expect(questAim({ metric: 'climb', target: 1000 }, 'metric')).toBe('Climb 1000 m');
    expect([1, 12].map((target) => questAim({ metric: 'count', target }, 'metric'))).toEqual(['Do 1 activity', 'Do 12 activities']);
    expect(questValue('distance', 42_195, 'metric')).toBe('42.20 km');
    expect(questValue('time', 3725, 'metric')).toBe('1:02:05');
    expect(questValue('count', 1, 'metric')).toBe('1 activity');
  });

  it('never reads as reached before it is', () => {
    const q = { metric: 'distance', target: 100_000 } as const;
    expect(questOutcome(q, 'on', { value: 99_999, place: 2 }, 'metric')).toBe('99.9 of 100 km');
    expect(questOutcome(q, 'on', { value: 100_000, place: 2 }, 'metric')).toMatch(/^You reached/);
    expect(questOutcome(q, 'over', { value: 99_999, place: 2 }, 'metric')).toBe('You got to 99.9 of 100 km and finished in place 2.');
    expect(questOutcome(q, 'over', { value: 120_000, place: 1 }, 'metric')).toMatch(/place 1/);
  });

  const form = (over: Partial<QuestForm> = {}): QuestForm => ({ title: ' Winter ', metric: 'distance', sport: null, amount: '100', first: NOW, last: addDays(NOW, 6), ...over });
  const read = (over: Partial<QuestForm>, now = NOW) => readQuest(form(over), 'metric', now);

  it('turns days into whole days, with the last day included', () => {
    const { value, errors } = read({});
    expect(errors).toEqual({});
    expect(value).toEqual({ title: 'Winter', metric: 'distance', sport: null, target: 100_000, startsAt: at('2026-12-21T00:00:00'), endsAt: at('2026-12-28T00:00:00') });
    expect(read({ last: NOW }).value).toMatchObject({ endsAt: at('2026-12-22T00:00:00') });
  });

  it('explains every mistake', () => {
    expect(read({ title: ' ab ' }).errors.title).toBeTruthy();
    // Two emoji are two characters for the server, although JavaScript counts four.
    expect(read({ title: '😀😀' }).errors.title).toBeTruthy();
    for (const amount of ['', '0', 'far', '-5']) expect(read({ amount }).errors.amount, amount).toBeTruthy();
    expect(read({ amount: '99999999' }).errors.amount).toMatch(/too much/);
    expect(read({ metric: 'count', amount: '2.5' }).errors.amount).toMatch(/whole/);
    expect(read({ first: addDays(NOW, 3), last: NOW }).errors.dates).toMatch(/before the first/);
    expect(read({ first: addDays(NOW, -9), last: addDays(NOW, -1) }).errors.dates).toMatch(/passed/);
    expect(read({ first: addDays(NOW, -31) }).errors.dates).toMatch(/30 days ago/);
    expect(read({ first: addDays(NOW, 400), last: addDays(NOW, 410) }).errors.dates).toMatch(/a year from now/);
    expect(read({ last: addDays(NOW, 366) }).errors.dates).toMatch(/a year at most/);
    expect(read({ title: '', amount: '' }).value).toBeNull();
  });

  it('only lets through what the database accepts, on any day of the year', () => {
    let accepted = 0;
    for (let d = 0; d < 366; d++) {
      for (const hour of [0, 13, 23]) {
        const now = addDays(NOW, d) + hour * HOUR + 59 * MIN;
        for (const [first, last] of [[0, 0], [1, 1], [-30, 0], [-29, 0], [0, 365], [364, 364], [364, 729]] as const) {
          const { value } = read({ first: addDays(now, first), last: addDays(now, last) }, now);
          if (!value) continue;
          accepted++;
          const long = value.endsAt - value.startsAt;
          expect(long >= DAY && long <= 9000 * HOUR).toBe(true);
          expect(value.endsAt > now && value.startsAt >= now - 31 * DAY && value.startsAt <= now + 366 * DAY).toBe(true);
        }
      }
    }
    expect(accepted).toBeGreaterThan(5000);
    // The clocks go forward on this day, so it has 23 hours.
    const short = at('2027-03-28T10:00:00');
    expect(addDays(short, 1) - startOfDay(short)).toBe(23 * HOUR);
    expect(read({ first: short, last: short }, short).value).not.toBeNull();
  });
});

// ---------------------------------------------------------------- Time and routes

describe('time in words', () => {
  it('says how long ago something was', () => {
    const ago = (ms: number) => agoText(NOW - ms, NOW);
    // A clock that is a little behind must not give a negative time.
    expect([ago(-5000), ago(59_000), ago(5 * MIN), ago(3 * HOUR), ago(DAY), ago(6 * DAY)]).toEqual(['Just now', 'Just now', '5 min ago', '3 h ago', '1 day ago', '6 days ago']);
    expect(ago(20 * DAY)).toBe(shortDay(NOW - 20 * DAY, NOW));
  });

  it('counts down for a Safety link and for a new code', () => {
    const left = (ms: number) => timeLeft({ expiresAt: NOW + ms }, NOW);
    expect([left(4 * HOUR), left(3 * HOUR + 20 * MIN), left(59 * MIN), left(4 * HOUR + 9000), left(1), left(0), left(-MIN)]).toEqual(['4 h', '3 h 20 min', '59 min', '4 h', '1 min', null, null]);
    expect([waitLeft(NOW, NOW), waitLeft(NOW, NOW + 59_001), waitLeft(NOW, NOW + MIN)]).toEqual([60, 1, 0]);
  });
});

describe('drawing a shared route', () => {
  const line = (n: number, lat = 51, step = 0.001) => encodePolyline(Array.from({ length: n }, (_, i) => ({ lat: lat + i * step, lon: i * step })));

  it('keeps pieces apart and skips a damaged one', () => {
    const pieces = [line(3), '\u0001broken', line(2, 51.1), line(1)];
    expect(decodePieces(pieces).map((p) => p.length)).toEqual([3, 2]);
    const d = sketch(pieces, 300, 150);
    expect(d.match(/M/g)).toHaveLength(2);
    expect(sketch([], 300, 150)).toBe('');
  });

  it('stays inside the box and leaves out steps too small to see', () => {
    const d = sketch([line(5000, 51, 0.0001)], 300, 150, 12);
    const numbers = d.split(/[ML ]/).filter(Boolean).map(Number);
    const xs = numbers.filter((_, i) => i % 2 === 0);
    const ys = numbers.filter((_, i) => i % 2 === 1);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(11.9);
    expect(Math.max(...xs)).toBeLessThanOrEqual(288.1);
    expect(Math.min(...ys)).toBeCloseTo(12, 0);
    expect(Math.max(...ys)).toBeCloseTo(138, 0);
    expect(xs.length).toBeLessThan(300);
  });
});
