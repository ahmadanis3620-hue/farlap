import { decodePolyline, encodePolyline, simplify } from '../core/geo';
import { hideParts, type Numbers, type PrivateZone } from '../core/privacy';
import { SPORT_INFO, type Activity, type TrackPoint } from '../core/types';
import { getActivity, getTrack } from '../db/activities';
import { bump } from '../db/changes';
import { loadSettings, useSettings } from '../db/settings';
import { coverFor, keepLineEnds } from '../db/spots';
import { areNotesPrivate, beginSync, keepRules, markReady, markRemoved, markSending, markSent, pendingRemovals, pendingUploads } from '../db/sync';
import { listMyLines, removePosts, sharePost, type Share } from './api';
import { toBackendError, type BackendProblem } from './errors';
import { myId } from './request';
import { finishStops } from './safety';

/** Limits that the server also checks. */
const MAX = { title: 120, notes: 4000, seconds: 2_678_400, metres: 5_000_000, climb: 100_000, pieces: 100, chars: 100_000 };

/** Cuts by whole characters. Half an emoji would make the server refuse the text. */
const clip = (text: string, max: number): string =>
  [...text.replace(/\0|[\ud800-\udfff]/gu, '')].slice(0, max).join('').trim();

/** Others see the start rounded down to this. Every time zone starts its days on a quarter hour, so the day stays the same. */
export const START_STEP_MS = 15 * 60_000;

const whole = (v: number, max: number): number => (Number.isFinite(v) ? Math.min(max, Math.max(0, Math.round(v))) : 0);

/**
 * Decides exactly what leaves the phone for one activity, or null when it is
 * private. Everything not listed here stays: heart rate, cadence, power, effort,
 * load, gear, photos, altitude, exact times, every point near a hidden place, and
 * the exact distance, time, and climb of an activity with a hidden part.
 */
export function buildShare(
  activity: Activity & { /** The person asked to keep the notes on the phone. */ notesPrivate?: boolean },
  points: readonly TrackPoint[], circles: readonly PrivateZone[],
  /** What went online with a line that is hidden completely now. The exact numbers must not follow it. */
  before: Numbers | null = null,
): Share | null {
  if (activity.privacy === 'private') return null;
  const { pieces, numbers } = hideParts(points, circles, activity.sport, activity);
  const n = pieces.length ? numbers : before ?? numbers;
  const movingS = whole(n.movingS, MAX.seconds);
  return {
    activityId: activity.id,
    sport: activity.sport,
    title: clip(activity.title, MAX.title) || SPORT_INFO[activity.sport].label,
    notes: activity.notesPrivate ? '' : clip(activity.notes, MAX.notes),
    // A post appears seconds after the activity ends. With the exact start, anyone
    // watching the feed would know the real total time, and so how long the hidden parts are.
    startedAt: Math.floor(activity.startedAt / START_STEP_MS) * START_STEP_MS,
    elapsedS: Math.max(movingS, whole(n.elapsedS, MAX.seconds)),
    movingS,
    distanceM: whole(n.distanceM, MAX.metres),
    climbM: whole(n.climbM, MAX.climb),
    audience: activity.privacy,
    pieces: encodePieces(pieces.flatMap(splitAtPauses)),
  };
}

/** Joining two legs would draw a line that nobody travelled. */
export function splitAtPauses(piece: TrackPoint[]): TrackPoint[][] {
  const legs: TrackPoint[][] = [];
  for (const p of piece) {
    const leg = legs[legs.length - 1];
    if (leg && leg[leg.length - 1]!.leg === p.leg) leg.push(p);
    else legs.push([p]);
  }
  return legs.filter((l) => l.length > 1);
}

/** Lines without times, rounded to 5 decimals (about 1 m) by the encoding itself. */
function encodePieces(pieces: TrackPoint[][]): string[] {
  let kept = pieces.length <= MAX.pieces ? pieces : [...pieces].sort((a, b) => b.length - a.length).slice(0, MAX.pieces);
  // Very long tracks get coarser until they fit. Each round starts from the
  // shorter line of the round before, because the full track is slow to go through.
  for (let tolerance = 5; ; tolerance *= 2) {
    kept = kept.map((p) => simplify(p, tolerance));
    const lines = kept.map(encodePolyline);
    if (lines.reduce((n, l) => n + l.length, 0) <= MAX.chars) return lines;
  }
}

export interface SyncResult {
  uploaded: number;
  removed: number;
  /** Activities that the server refused. They are tried again next time. */
  failed: number;
  /** Why it stopped before trying everything, or null. Not worth showing when it is 'off' or 'signed_out'. */
  stopped: BackendProblem | null;
}

let running: Promise<SyncResult> | null = null;
let again = false;

/**
 * Brings the shared copies up to date: uploads activities that are not private,
 * and removes copies of those that were deleted or made private. Call it after
 * saving, editing, or deleting an activity, after signing in, and when the app
 * opens. It never throws. Calling it twice or being interrupted does no harm.
 */
export function syncNow(): Promise<SyncResult> {
  // A change made during a run may have been missed, so go round once more.
  again = running != null;
  running ??= (async () => {
    const total: SyncResult = { uploaded: 0, removed: 0, failed: 0, stopped: null };
    do {
      again = false;
      total.failed = 0;
      try {
        await syncOnce(total);
      } catch (e) {
        total.stopped = toBackendError(e).problem;
      }
    } while (again && !total.stopped);
    // Open screens show an older copy now.
    if (total.uploaded || total.removed) bump('social');
    return total;
  })().finally(() => { running = null; });
  return running;
}

async function syncOnce(total: SyncResult): Promise<void> {
  const account = await myId();
  await finishStops();
  const { trimM } = useSettings.getState().ready ? useSettings.getState() : await loadSettings();
  const isNew = await beginSync(account, trimM);

  // Taking things down comes first, because someone is waiting for it to be gone.
  await takeDown(account, total);
  if (isNew) {
    // Lines shared from an earlier phone keep the hidden circles of this one where they were.
    await keepLineEnds((await listMyLines()).flat().flatMap((line) => { const p = decodePolyline(line); return p.length ? [p[0]!, p[p.length - 1]!] : []; }));
    await markReady(account);
  }
  for (const id of await pendingUploads(account)) await upload(account, id, total);
  // Some may have been deleted or made private while they were being sent.
  await takeDown(account, total);
}

async function upload(account: string, id: string, total: SyncResult): Promise<void> {
  const before = await markSending(account, id);
  const activity = await getActivity(id);
  if (!activity) return;
  const { points } = await getTrack(id);
  const { circles, rules } = await coverFor(points, useSettings.getState().trimM, before);
  const share = buildShare({ ...activity, notesPrivate: await areNotesPrivate(id) }, points, circles, rules.numbers);
  if (!share) return;
  const { distanceM, movingS, elapsedS, climbM } = share;
  await keepRules(account, id, share.pieces.length ? { ...rules, line: true, numbers: { distanceM, movingS, elapsedS, climbM } } : rules);
  const send = (s: Share) => sharePost(s).then(() => null, (e: unknown) => {
    const { problem } = toBackendError(e);
    // One odd activity must not hold up the others.
    if (problem === 'words' || problem === 'invalid') return problem;
    throw e;
  });
  let problem = await send(share);
  const refused = problem === 'words';
  // Hiding more, or showing it to fewer people, must not fail because of a word in the title.
  if (refused) problem = await send({ ...share, title: SPORT_INFO[activity.sport].label, notes: '' });
  if (problem) { total.failed++; return; }
  await markSent(account, id, refused);
  total.uploaded++;
}

async function takeDown(account: string, total: SyncResult): Promise<void> {
  const ids = await pendingRemovals(account);
  if (!ids.length) return;
  await removePosts(ids);
  await markRemoved(account, ids);
  total.removed += ids.length;
}
