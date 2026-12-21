/** The logic behind the People screens. No React in here, so it can be tested. */
import type { CrewMember, CrewRole, Page, PersonCard, QuestCard, QuestResult } from '../backend/api';
import { problemOf } from '../backend/errors';
import type { SafetyLink } from '../backend/safety';
import { formatClimb, formatDistance, formatDuration } from '../core/format';
import { boundsOf, decodePolyline, toLocal } from '../core/geo';
import { addDays, startOfDay, type Metric } from '../core/period';
import type { LatLon, Sport, Units } from '../core/types';
import { goalProgressText, goalTargetText, goalUnitName, parseGoalTarget } from './editing';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
export const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** Day and month. The year is left out when it is the same as in `now`. */
export const shortDay = (t: number, now = 0): string => new Date(t).toLocaleDateString(undefined, {
  day: 'numeric', month: 'short', ...(new Date(t).getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }),
});

export function agoText(t: number, now: number): string {
  const ms = now - t;
  if (ms < MINUTE) return 'Just now';
  if (ms < HOUR) return `${Math.floor(ms / MINUTE)} min ago`;
  if (ms < DAY) return `${Math.floor(ms / HOUR)} h ago`;
  if (ms < 7 * DAY) return `${plural(Math.floor(ms / DAY), 'day')} ago`;
  return shortDay(t, now);
}

/** The letter in the circle next to a name. Takes a whole character, so an emoji does not break in half. */
export const initial = (name: string): string => ([...name.trim()][0] ?? '?').toUpperCase();

// ---------------------------------------------------------------- Lists that load page by page

export interface PagerState<T> {
  /** Undefined until the first answer, and again when the server says that this is gone. */
  items: T[] | undefined;
  more: boolean;
  busy: 'load' | 'more' | null;
  /** Why loading or reloading failed. When there are still items, they are an older copy. */
  error: Error | null;
  /** Why the next page failed. */
  moreError: Error | null;
}
export const START: PagerState<never> = { items: undefined, more: false, busy: 'load', error: null, moreError: null };

/** Pages can overlap when something was added in the meantime, so each item is kept once. */
function join<T>(old: readonly T[], fresh: readonly T[], idOf: (item: T) => string): T[] {
  const seen = new Set(old.map(idOf));
  return [...old, ...fresh.filter((x) => !seen.has(idOf(x)) && seen.add(idOf(x)))];
}

export interface Pager {
  /** Loads again as far as before, while the old items stay on screen. Never throws. */
  reload: () => Promise<void>;
  more: () => Promise<void>;
  stop: () => void;
  /** When the items on screen were loaded. */
  loadedAt: () => number;
}

export function newPager<T>(load: (cursor: string | null) => Promise<Page<T>>, idOf: (item: T) => string, onState: (s: PagerState<T>) => void): Pager {
  let state: PagerState<T> = START;
  let cursor: string | null = null;
  let pages = 0;
  let loadedAt = 0;
  /** Goes up with every request, so a slow old answer cannot replace a newer one. */
  let round = 0;
  const set = (patch: Partial<PagerState<T>>) => { state = { ...state, ...patch }; onState(state); };
  const asError = (e: unknown): Error => (e instanceof Error ? e : new Error(String(e)));

  return {
    async reload() {
      const mine = ++round;
      set({ busy: 'load', ...(state.items ? {} : { error: null }) });
      try {
        let items: T[] = [];
        let next: string | null = null;
        let n = 0;
        do {
          const page: Page<T> = await load(next);
          if (mine !== round) return;
          items = join(items, page.items, idOf);
          next = page.next;
          n++;
        } while (next !== null && n < pages);
        pages = n;
        cursor = next;
        loadedAt = Date.now();
        set({ items, more: next !== null, busy: null, error: null, moreError: null });
      } catch (e) {
        if (mine !== round) return;
        // Without a connection an older copy is still useful. After a block or a deletion it must go.
        const keep = !['unavailable', 'signed_out', 'off'].includes(problemOf(e));
        set({ busy: null, error: asError(e), ...(keep ? {} : { items: undefined, more: false }) });
      }
    },
    async more() {
      if (state.busy || cursor === null) return;
      const mine = ++round;
      set({ busy: 'more', moreError: null });
      try {
        const page = await load(cursor);
        if (mine !== round) return;
        pages++;
        cursor = page.next;
        set({ items: join(state.items ?? [], page.items, idOf), more: page.next !== null, busy: null });
      } catch (e) {
        if (mine === round) set({ busy: null, moreError: asError(e) });
      }
    },
    stop() { round++; },
    loadedAt: () => loadedAt,
  };
}

// ---------------------------------------------------------------- Signing in and profiles

/** The server refuses a second code for the same address before this. */
export const RESEND_MS = MINUTE;
export const waitLeft = (sentAt: number, now: number): number => Math.max(0, Math.ceil((sentAt + RESEND_MS - now) / 1000));

/** The same names as in the database, which only answers "not allowed" for them. */
const RESERVED = ['admin', 'administrator', 'help', 'official', 'security', 'staff', 'support', 'system'];
export const isReserved = (handle: string): boolean => /farlap|moderator/.test(handle) || RESERVED.includes(handle);

export type FollowStep = { step: 'follow' | 'cancel' | 'unfollow'; label: string };
export const followStep = (p: Pick<PersonCard, 'myFollow' | 'followsMe'>): FollowStep =>
  p.myFollow === 'accepted' ? { step: 'unfollow', label: 'Unfollow' }
    : p.myFollow === 'pending' ? { step: 'cancel', label: 'Cancel request' }
      : { step: 'follow', label: p.followsMe === 'accepted' ? 'Follow back' : 'Follow' };

/** Why someone's list of activities is empty, and what would change that. */
export function noPostsText(p: Pick<PersonCard, 'name' | 'isMe' | 'isOpen' | 'myFollow'>): string {
  if (p.isMe) return 'You have not shared anything yet. Open an activity in your Journal, choose Edit, and pick who can see it.';
  if (p.myFollow === 'accepted') return `${p.name} has not shared anything yet.`;
  if (p.myFollow === 'pending') return `Once ${p.name} accepts you, what they share with followers appears here.`;
  return p.isOpen ? `Follow ${p.name} to also see what they share with followers.`
    : `Follow ${p.name} to see what they share with followers. They approve each follower first.`;
}

// ---------------------------------------------------------------- Crews

export const ROLE_NAME: Record<CrewRole, string> = { owner: 'Owner', admin: 'Admin', member: 'Member' };

export type MemberStep = 'make_admin' | 'make_member' | 'hand_over' | 'remove';

/** What someone with my role may do to this member. The server decides again. */
export function memberSteps(myRole: CrewRole | null, m: Pick<CrewMember, 'role' | 'isMe'>): MemberStep[] {
  if (m.isMe || m.role === 'owner') return [];
  if (myRole === 'owner') return [m.role === 'admin' ? 'make_member' : 'make_admin', 'hand_over', 'remove'];
  return myRole === 'admin' && m.role === 'member' ? ['remove'] : [];
}

// ---------------------------------------------------------------- Quests

const daysBetween = (a: number, b: number): number => Math.round((startOfDay(b) - startOfDay(a)) / DAY);

export interface QuestState { phase: 'soon' | 'on' | 'over'; text: string }
export function questState(q: Pick<QuestCard, 'startsAt' | 'endsAt'>, now: number): QuestState {
  // It ends at midnight, so the last day is the one before that.
  const lastDay = q.endsAt - 1;
  if (now >= q.endsAt) return { phase: 'over', text: `Ended on ${shortDay(lastDay, now)}` };
  if (now < q.startsAt) {
    const n = daysBetween(now, q.startsAt);
    return { phase: 'soon', text: n < 1 ? 'Starts today' : n === 1 ? 'Starts tomorrow' : `Starts in ${n} days` };
  }
  const n = daysBetween(now, lastDay);
  return { phase: 'on', text: n < 1 ? 'Ends today' : n === 1 ? 'Ends tomorrow' : `${n + 1} days left` };
}

export const questDates = (q: Pick<QuestCard, 'startsAt' | 'endsAt'>, now: number): string =>
  `${shortDay(q.startsAt, now)} to ${shortDay(q.endsAt - 1, now)}`;

/** For example "Cover 100 km". */
export function questAim(q: Pick<QuestCard, 'metric' | 'target'>, units: Units): string {
  const amount = `${goalTargetText(q, units)} ${goalUnitName(q.metric, units)}`.trim();
  if (q.metric === 'count') return `Do ${plural(q.target, 'activity', 'activities')}`;
  return `${{ distance: 'Cover', time: 'Move for', climb: 'Climb' }[q.metric]} ${amount}`;
}

export const questValue = (metric: Metric, value: number, units: Units): string => ({
  distance: () => formatDistance(value, units), time: () => formatDuration(value),
  climb: () => formatClimb(value, units), count: () => plural(value, 'activity', 'activities'),
})[metric]();

/** One line about how the person did. */
export function questOutcome(q: Pick<QuestCard, 'metric' | 'target'>, phase: QuestState['phase'], mine: Pick<QuestResult, 'value' | 'place'>, units: Units): string {
  const reached = mine.value >= q.target;
  const progress = goalProgressText(q, mine.value, units);
  if (phase === 'over') return reached ? `You reached the target and finished in place ${mine.place}.` : `You got to ${progress} and finished in place ${mine.place}.`;
  return reached ? `You reached the target: ${progress}.` : progress;
}

export interface QuestForm {
  title: string; metric: Metric; sport: Sport | null; amount: string;
  /** Any moment on the first day. */ first: number;
  /** Any moment on the last day, which still counts. */ last: number;
}
export type QuestErrors = Partial<Record<'title' | 'amount' | 'dates', string>>;
export interface QuestValues { title: string; metric: Metric; sport: Sport | null; target: number; startsAt: number; endsAt: number }

/** Checks everything that the server would refuse with only "something is not allowed". */
export function readQuest(f: QuestForm, units: Units, now: number): { value: QuestValues | null; errors: QuestErrors } {
  const errors: QuestErrors = {};
  const title = f.title.trim();
  if ([...title].length < 3) errors.title = 'Use at least 3 characters.';

  const target = parseGoalTarget(f.amount, f.metric, units);
  if (target === null) errors.amount = f.metric === 'count' ? 'Enter a whole number above zero.' : 'Enter a number above zero.';
  else if (target > 1e9) errors.amount = 'That is too much. Enter a smaller number.';

  const startsAt = startOfDay(f.first);
  // The day the clocks go forward has only 23 hours, but a Quest needs at least 24.
  const endsAt = Math.max(addDays(f.last, 1), startsAt + DAY);
  if (startOfDay(f.last) < startsAt) errors.dates = 'The last day must not be before the first day.';
  else if (endsAt <= now) errors.dates = 'The last day has passed. Pick a later one.';
  else if (startsAt < now - 31 * DAY + MINUTE) errors.dates = 'It can start at most 30 days ago.';
  else if (startsAt > now + 365 * DAY) errors.dates = 'It can start at most a year from now.';
  else if (daysBetween(f.first, f.last) >= 366) errors.dates = 'It can last a year at most.';

  const ok = Object.keys(errors).length === 0;
  return { errors, value: ok ? { title, metric: f.metric, sport: f.sport, target: target!, startsAt, endsAt } : null };
}

// ---------------------------------------------------------------- Safety link

export const SAFETY_HOURS = [1, 2, 4, 6, 12, 24] as const;

/** For example "3 h 20 min". Never shows zero while the link still works. */
export function timeLeft(link: Pick<SafetyLink, 'expiresAt'>, now: number): string | null {
  if (link.expiresAt <= now) return null;
  const min = Math.max(1, Math.floor((link.expiresAt - now) / MINUTE));
  const h = Math.floor(min / 60);
  return [h ? `${h} h` : '', min % 60 ? `${min % 60} min` : ''].filter(Boolean).join(' ');
}

// ---------------------------------------------------------------- Shared routes

/** One damaged piece must not take down a whole list. */
export const decodePieces = (pieces: readonly string[]): LatLon[][] => pieces.flatMap((p) => {
  try {
    const line = decodePolyline(p);
    return line.length > 1 ? [line] : [];
  } catch { return []; }
});

/** A drawing of the pieces as an SVG path that fits the box. Gaps stay gaps. */
export function sketch(pieces: readonly string[], width: number, height: number, pad = 12): string {
  const lines = decodePieces(pieces);
  const b = boundsOf(lines.flat());
  if (!b) return '';
  const middle = { lat: (b.minLat + b.maxLat) / 2, lon: (b.minLon + b.maxLon) / 2 };
  const corner = toLocal(middle, { lat: b.maxLat, lon: b.maxLon });
  const k = Math.min((width / 2 - pad) / Math.max(1, corner.x), (height / 2 - pad) / Math.max(1, corner.y));
  return lines.map((line) => {
    let d = '';
    let px = NaN;
    let py = NaN;
    line.forEach((p, i) => {
      const at = toLocal(middle, p);
      const x = width / 2 + at.x * k;
      const y = height / 2 - at.y * k;
      // Steps smaller than a pixel cannot be seen and would only make drawing slow.
      if (i > 0 && i < line.length - 1 && Math.hypot(x - px, y - py) < 1) return;
      d += `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`;
      px = x;
      py = y;
    });
    return d;
  }).join('');
}
