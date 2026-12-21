import { encodePolyline, simplify } from '../core/geo';
import { shareablePieces, type PrivateZone } from '../core/privacy';
import { SPORT_INFO, type Activity, type TrackPoint } from '../core/types';
import { getActivity, getTrack } from '../db/activities';
import { listZones } from '../db/library';
import { loadSettings, useSettings, type Settings } from '../db/settings';
import { areNotesPrivate, beginSync, markRemoved, markSending, markSent, pendingRemovals, pendingUploads } from '../db/sync';
import { removePosts, sharePost, type Share } from './api';
import { toBackendError, type BackendProblem } from './errors';
import { myId } from './request';
import { finishStops } from './safety';

/** Limits that the server also checks. */
const MAX = { title: 120, notes: 4000, seconds: 2_678_400, metres: 5_000_000, climb: 100_000, pieces: 100, chars: 100_000 };

/** Cuts by whole characters. Half an emoji would make the server refuse the text. */
const clip = (text: string, max: number): string =>
  [...text.replace(/\0|[\ud800-\udfff]/gu, '')].slice(0, max).join('').trim();

const whole = (v: number, max: number): number => (Number.isFinite(v) ? Math.min(max, Math.max(0, Math.round(v))) : 0);

/**
 * Decides exactly what leaves the phone for one activity, or null when it is
 * private. Everything not listed here stays: heart rate, cadence, power, effort,
 * load, gear, photos, altitude, exact times, and every point near a hidden place.
 */
export function buildShare(
  activity: Activity & { /** The person asked to keep the notes on the phone. */ notesPrivate?: boolean },
  points: readonly TrackPoint[], settings: Pick<Settings, 'trimM' | 'secret'>, zones: readonly PrivateZone[],
): Share | null {
  if (activity.privacy === 'private') return null;
  // Without the secret, anyone could work out the centre of a hidden circle.
  if (!settings.secret) throw new Error('Settings are not loaded');
  const movingS = whole(activity.movingS, MAX.seconds);
  return {
    activityId: activity.id,
    sport: activity.sport,
    title: clip(activity.title, MAX.title) || SPORT_INFO[activity.sport].label,
    notes: activity.notesPrivate ? '' : clip(activity.notes, MAX.notes),
    startedAt: Math.round(activity.startedAt / 60_000) * 60_000,
    elapsedS: Math.max(movingS, whole(activity.elapsedS, MAX.seconds)),
    movingS,
    distanceM: whole(activity.distanceM, MAX.metres),
    climbM: whole(activity.climbM, MAX.climb),
    audience: activity.privacy,
    pieces: encodePieces(shareablePieces(points, settings.trimM, zones, settings.secret).flatMap(splitAtPauses)),
  };
}

/** Joining two legs would draw a line that nobody travelled. */
function splitAtPauses(piece: TrackPoint[]): TrackPoint[][] {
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
    return total;
  })().finally(() => { running = null; });
  return running;
}

async function syncOnce(total: SyncResult): Promise<void> {
  const account = await myId();
  await finishStops();
  const { trimM, secret } = useSettings.getState().ready ? useSettings.getState() : await loadSettings();
  const zones = await listZones();
  await beginSync(account, JSON.stringify([trimM, ...zones.map((z) => `${z.lat},${z.lon},${z.radiusM}`).sort()]));

  // Taking things down comes first, because someone is waiting for it to be gone.
  await takeDown(total);
  for (const id of await pendingUploads()) {
    await markSending(id);
    const activity = await getActivity(id);
    if (!activity) continue;
    const share = buildShare({ ...activity, notesPrivate: await areNotesPrivate(id) }, (await getTrack(id)).points, { trimM, secret }, zones);
    if (!share) continue;
    try {
      await sharePost(share);
    } catch (e) {
      const { problem } = toBackendError(e);
      if (problem !== 'invalid') throw e;
      // One odd activity must not hold up the others.
      total.failed++;
      continue;
    }
    await markSent(id, activity.updatedAt);
    total.uploaded++;
  }
  // Some may have been deleted or made private while they were being sent.
  await takeDown(total);
}

async function takeDown(total: SyncResult): Promise<void> {
  const ids = await pendingRemovals();
  if (!ids.length) return;
  await removePosts(ids);
  await markRemoved(ids);
  total.removed += ids.length;
}
