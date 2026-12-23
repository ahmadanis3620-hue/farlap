import { splitAtPauses } from '../backend/share';
import { hideParts, type Numbers } from '../core/privacy';
import type { LatLon, Sport } from '../core/types';
import { getActivity, getTrack } from '../db/activities';
import { useSettings } from '../db/settings';
import { coverFor } from '../db/spots';
import { sharedRules } from '../db/sync';

export interface PictureData {
  title: string;
  sport: Sport;
  startedAt: number;
  /** As a shared copy shows them, see hideParts(). */
  numbers: Numbers;
  /** What may be drawn of the route. Empty for an activity without one. */
  pieces: LatLon[][];
}

/**
 * What a picture of an activity may show. A picture is shared like an activity,
 * so it follows the same rules: the start, the end and private places are hidden
 * with the same circles, and the numbers are the ones a shared copy would show.
 * Real numbers next to a line with hidden ends would tell how far the hidden part
 * goes. It never shows more than a copy that is online already.
 */
export async function pictureOf(id: string): Promise<PictureData | null> {
  const activity = await getActivity(id);
  if (!activity) return null;
  const { points } = await getTrack(id);
  const before = await sharedRules(id);
  const { circles } = await coverFor(points, useSettings.getState().trimM, before);
  const { pieces, numbers } = hideParts(points, circles, activity.sport, activity);
  return {
    title: activity.title,
    sport: activity.sport,
    startedAt: activity.startedAt,
    numbers: pieces.length ? numbers : before?.numbers ?? numbers,
    pieces: pieces.flatMap(splitAtPauses),
  };
}
