import { encodePolyline, simplify } from './geo';
import { newId } from './id';
import { avgHr, bestEffort, buildTrack, EFFORT_DISTANCES, totalsOf } from './stats';
import { defaultTitle } from './format';
import { SPORT_INFO, type Activity, type ActivitySource, type Privacy, type Sport, type TrackPoint } from './types';

export interface EffortRow { key: string; seconds: number; startT: number }

export interface DerivedActivity { activity: Activity; efforts: EffortRow[] }

/** Builds a complete activity from its points. Recording, importing, and cropping all use this. */
export function deriveActivity(
  points: readonly TrackPoint[],
  o: {
    sport: Sport; source: ActivitySource; now: number; id?: string; title?: string; notes?: string;
    privacy?: Privacy; startedAt?: number; elapsedS?: number; importKey?: string | null; gearId?: string | null;
  },
): DerivedActivity {
  const t = totalsOf(points, o.sport);
  const startedAt = o.startedAt ?? points[0]?.t ?? o.now;
  const lastT = points[points.length - 1]?.t ?? startedAt;
  const activity: Activity = {
    id: o.id ?? newId(),
    sport: o.sport,
    title: o.title?.trim() || defaultTitle(o.sport, startedAt),
    notes: o.notes ?? '',
    startedAt,
    elapsedS: o.elapsedS ?? Math.max(0, (lastT - startedAt) / 1000),
    movingS: t.movingS,
    distanceM: t.distanceM,
    climbM: t.climbM,
    avgHr: avgHr(t),
    maxHr: t.maxHr,
    // The smoothed top speed starts from zero, so on a very short activity it can end up below the average.
    maxSpeed: t.maxSpeed ? Math.max(t.maxSpeed, t.distanceM / t.movingS) : null,
    rpe: null,
    load: null,
    gearId: o.gearId ?? null,
    source: o.source,
    privacy: o.privacy ?? 'private',
    preview: points.length > 1 ? encodePolyline(simplify(points, 15)) : null,
    importKey: o.importKey ?? null,
    createdAt: o.now,
    updatedAt: o.now,
  };
  return { activity, efforts: effortsOf(points, o.sport) };
}

export function effortsOf(points: readonly TrackPoint[], sport: Sport): EffortRow[] {
  if (!SPORT_INFO[sport].onFoot || points.length < 2) return [];
  const track = buildTrack(points, sport);
  return EFFORT_DISTANCES.flatMap(({ key, m }) => {
    const e = bestEffort(track, m);
    return e ? [{ key, seconds: e.seconds, startT: e.startT }] : [];
  });
}
