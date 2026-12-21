/** Finds stretch times and saves them. The matching itself is in core/match.ts. */
import { boundsOf, decodePolyline, type Bounds } from '../core/geo';
import { findEffortsIn, prepareTrack, sportGroup } from '../core/match';
import type { Activity, LatLon, Sport, TrackPoint } from '../core/types';
import { getActivity, getTrack, listActivities } from '../db/activities';
import { effortsInActivity, getStretch, listStretches, setStretchEfforts, stretchEfforts } from '../db/library';

/** Lets the screen draw and react to touches before more work starts. */
export const breathe = (): Promise<void> => new Promise((done) => { setTimeout(done, 0); });

/** Longest time in milliseconds to work without letting the screen draw. */
const SLICE_MS = 12;

export interface ReadyStretch { id: string; sport: Sport; line: LatLon[] }

export const readyStretches = async (): Promise<ReadyStretch[]> =>
  (await listStretches()).map((s) => ({ id: s.id, sport: s.sport, line: decodePolyline(s.line) }));

/** Saves times, unless the stretch or activity was deleted while the search was running. */
async function save(stretchId: string, activityId: string, efforts: { startT: number; seconds: number }[]): Promise<void> {
  try {
    await setStretchEfforts(stretchId, activityId, efforts);
  } catch (e) {
    if (await getStretch(stretchId) && await getActivity(activityId)) throw e;
  }
}

/** Compares one track with stretches of the same group of sports. `known` lists stretches that have times for it now. */
export async function matchTrack(
  activityId: string, sport: Sport, points: readonly TrackPoint[], stretches: readonly ReadyStretch[], known: ReadonlySet<string>,
): Promise<number> {
  const track = prepareTrack(points, sport);
  let found = 0;
  let since = Date.now();
  for (const s of stretches) {
    const efforts = sportGroup(s.sport) === sportGroup(sport) ? findEffortsIn(s.line, track) : [];
    found += efforts.length;
    // Most stretches have nothing to save, and a write makes every open list load again.
    if (efforts.length || known.has(s.id)) await save(s.id, activityId, efforts);
    if (Date.now() - since > SLICE_MS) {
      await breathe();
      since = Date.now();
    }
  }
  return found;
}

/** Checks one activity against all stretches. Returns how many times it covered one. */
export async function matchActivity(activityId: string): Promise<number> {
  const [activity, stretches] = await Promise.all([getActivity(activityId), readyStretches()]);
  if (!activity || !stretches.length) return 0;
  const [{ points }, before] = await Promise.all([getTrack(activityId), effortsInActivity(activityId)]);
  return matchTrack(activityId, activity.sport, points, stretches, new Set(before.map((e) => e.stretchId)));
}

/** Previews are simplified to 15 m, and a match may be 25 m off. */
const PREVIEW_SLACK_M = 45;

/** False only when the activity cannot have covered the line. Reading its full track is then not needed. */
function mayCover(a: Activity, line: Bounds): boolean {
  if (!a.preview) return false;
  const b = boundsOf(decodePolyline(a.preview));
  if (!b) return false;
  const lat = PREVIEW_SLACK_M / 111_195;
  const lon = lat / Math.max(0.01, Math.cos((line.minLat * Math.PI) / 180));
  return line.minLat >= b.minLat - lat && line.maxLat <= b.maxLat + lat
    && line.minLon >= b.minLon - lon && line.maxLon <= b.maxLon + lon;
}

/** Checks a stretch against all past activities. Returns how many times it was covered. */
export async function matchStretch(stretchId: string, onProgress?: (done: number, total: number) => void): Promise<number> {
  const stretch = await getStretch(stretchId);
  if (!stretch) return 0;
  const line = decodePolyline(stretch.line);
  const area = boundsOf(line);
  if (!area) return 0;
  const known = new Set((await stretchEfforts(stretchId)).map((e) => e.activityId));
  const group = sportGroup(stretch.sport);
  const list = (await listActivities()).filter((a) => known.has(a.id) || (sportGroup(a.sport) === group && mayCover(a, area)));
  let found = 0;
  for (const [i, a] of list.entries()) {
    onProgress?.(i, list.length);
    await breathe();
    const { points } = await getTrack(a.id);
    found += await matchTrack(a.id, a.sport, points, [{ id: stretchId, sport: stretch.sport, line }], known.has(a.id) ? new Set([stretchId]) : new Set());
  }
  onProgress?.(list.length, list.length);
  return found;
}
