/**
 * The Safety link: a private web page that shows where someone is during an
 * activity. Unlike shared activities, it shows exact positions, including near
 * home, because that is its purpose. Say so before start().
 */
import Storage from 'expo-sqlite/kv-store';
import { create } from 'zustand';
import { BRAND } from '../config/brand';
import type { LatLon, Sport } from '../core/types';
import { supabase } from './client';
import { toBackendError } from './errors';
import { myId, request } from './request';
import { newOutbox, PUSH_EVERY_MS, type SafetyPoint } from './outbox';

export const MAX_HOURS = 24;

export interface SafetyLink {
  id: string;
  /** Send this to someone you trust. Anyone who has it can watch until the link ends. */
  url: string;
  sport: Sport;
  expiresAt: number;
}
interface SafetyState {
  link: SafetyLink | null;
  /** Why positions are not getting through right now. They are kept and sent later. */
  problem: string | null;
}
export const useSafetyLink = create<SafetyState>(() => ({ link: null, problem: null }));

/**
 * What survives a restart. `ending` holds links that the server has not been told
 * to end yet. `by` is the account that started the link, because no other can end it.
 */
interface Saved { link: SafetyLink | null; by?: string; ending: { id: string; by?: string; expiresAt: number }[] }
const KEY = 'farlap.safety';
let saved: Saved = { link: null, ending: [] };
let loading: Promise<void> | null = null;

async function save(next: Saved): Promise<void> {
  saved = next;
  await Storage.setItem(KEY, JSON.stringify(next));
}

const outbox = newOutbox(PUSH_EVERY_MS, async (points) => {
  const { link } = saved;
  if (!link) return;
  try {
    const active = await request<boolean>((db) => db.rpc('safety_push', { p_link: link.id, p_points: points }));
    if (saved.link?.id !== link.id) return;
    if (active) useSafetyLink.setState({ problem: null });
    // It expired, or another phone started a new one.
    else await end(false);
  } catch (e) {
    useSafetyLink.setState({ problem: toBackendError(e).message });
    throw e;
  }
});

/** Reads the saved link once. The other functions call it, so screens only need it to show the link after a restart. */
export function restore(): Promise<void> {
  loading ??= (async () => {
    const text = await Storage.getItem(KEY);
    if (text) saved = JSON.parse(text) as Saved;
    if (saved.link && saved.link.expiresAt <= Date.now()) await save({ ...saved, link: null });
    useSafetyLink.setState({ link: saved.link });
  })().catch((e) => { loading = null; throw e; });
  return loading;
}

/** Creates a link that ends by itself. One link exists at a time, so an older one stops working. */
export async function start(sport: Sport, hours = 6): Promise<SafetyLink> {
  await restore();
  const by = await myId();
  const [row] = await request<{ id: string; token: string; expires_at: string }[]>((db) => db.rpc('safety_start', { p_sport: sport, p_hours: Math.min(hours, MAX_HOURS) }));
  const link: SafetyLink = {
    id: row!.id, sport, expiresAt: Date.parse(row!.expires_at),
    // After "#", so browsers never send the secret to the web server.
    url: `${BRAND.siteUrl}/live.html#${row!.token}`,
  };
  outbox.clear();
  // The server ended all older links of this account itself.
  await save({ link, by, ending: saved.ending.filter((s) => s.by !== by) });
  useSafetyLink.setState({ link, problem: null });
  return link;
}

/**
 * Hands over positions. Call it with every fix, even when the person stands
 * still, so that viewers can tell "resting" from "lost contact". It sends at
 * most one update per 15 seconds and never throws, because a problem here must
 * not disturb the recording. Does nothing without an active link.
 */
export function push(points: readonly (LatLon & { t: number })[]): void {
  if (!supabase) return;
  restore().then(async () => {
    if (!saved.link) return;
    if (saved.link.expiresAt <= Date.now()) { await end(false); return; }
    outbox.add(points.map(({ t, lat, lon }): SafetyPoint => ({ t, lat, lon })));
  }).catch(() => undefined);
}

/**
 * Ends the link. False means the phone is offline: no new positions are sent,
 * but the page keeps showing the last ones until syncNow() gets through or the
 * link expires. Tell the person.
 */
export async function stop(): Promise<boolean> {
  await restore();
  await end(true);
  return finishStops();
}

async function end(tellServer: boolean): Promise<void> {
  const { link, by, ending } = saved;
  outbox.clear();
  useSafetyLink.setState({ link: null, problem: null });
  if (link) await save({ link: null, ending: tellServer ? [...ending, { id: link.id, by, expiresAt: link.expiresAt }] : ending });
}

/** Tells the server about links that ended while offline. Returns false if some of this account are left. */
export async function finishStops(): Promise<boolean> {
  await restore();
  const me = await myId().catch(() => null);
  for (const s of saved.ending) {
    if (s.expiresAt > Date.now()) {
      if (me && s.by && s.by !== me) continue;
      try {
        await request((db) => db.rpc('safety_stop', { p_link: s.id }));
      } catch {
        return false;
      }
    }
    await save({ ...saved, ending: saved.ending.filter((x) => x.id !== s.id) });
  }
  return true;
}

/** Until when a page can still show old positions, because the server was not reached. Null when there is none. */
export async function visibleUntil(): Promise<number | null> {
  await restore();
  const last = Math.max(0, ...saved.ending.map((s) => s.expiresAt));
  return last > Date.now() ? last : null;
}

/**
 * Whether a link of visibleUntil() was started by an account that is not signed in
 * now. Going online does not end that one, only signing in with that account again.
 */
export async function leftByOther(): Promise<boolean> {
  await restore();
  const me = await myId().catch(() => null);
  return saved.ending.some((s) => s.expiresAt > Date.now() && s.by != null && s.by !== me);
}

/** After the account is deleted the server has nothing of it left to end. */
export async function forget(account: string): Promise<void> {
  await restore();
  await end(false);
  await save({ link: null, ending: saved.ending.filter((s) => s.by && s.by !== account) });
}
