import { deriveActivity, type DerivedActivity } from '../activity';
import { SPORT_INFO } from '../types';
import { importKey, type ImportedActivity } from './index';

/**
 * A watch measures better than its saved points show: it knows about GPS gaps,
 * treadmills and swimming strokes. So the file's own totals win when they are
 * there and believable. Splits and best times still come from the points.
 */
function trustsFile(a: ImportedActivity, measuredM: number): boolean {
  const s = a.summary;
  if (!s?.distanceM || s.distanceM < measuredM / 2) return false;
  const seconds = s.movingS ?? s.elapsedS;
  return !seconds || s.distanceM / seconds <= SPORT_INFO[a.sport].maxSpeed;
}

/** Turns one activity from a file into a saved one. Always private, so nothing old is shared by accident. */
export function deriveImported(a: ImportedActivity, now: number): DerivedActivity {
  const s = a.summary;
  const d = deriveActivity(a.points, {
    sport: a.sport, title: a.title ?? undefined, source: 'imported', privacy: 'private', now, importKey: importKey(a),
    startedAt: a.startedAt, elapsedS: a.points.length ? undefined : s?.elapsedS ?? s?.movingS,
  });
  const { activity } = d;
  if (!a.points.length || trustsFile(a, activity.distanceM)) {
    activity.distanceM = s?.distanceM ?? 0;
    activity.movingS = s?.movingS ?? (activity.movingS || activity.elapsedS);
    activity.elapsedS = Math.max(activity.elapsedS, s?.elapsedS ?? 0, activity.movingS);
    activity.climbM = s?.climbM ?? activity.climbM;
    if (activity.maxSpeed) activity.maxSpeed = Math.max(activity.maxSpeed, activity.distanceM / activity.movingS);
  }
  activity.avgHr ??= s?.avgHr ? Math.round(s.avgHr) : null;
  return d;
}
