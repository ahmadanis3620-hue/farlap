/**
 * The logic behind the activity screens: changing, cropping, and typing in
 * activities, and the totals they show. Pure functions come first. The database
 * part at the end is thin.
 */
import { deriveActivity, type EffortRow } from '../core/activity';
import { sessionLoad } from '../core/load';
import { startOfPeriod, type Goal } from '../core/period';
import { KM, MILE, splitLength, totalsOf, type Track } from '../core/stats';
import { packTrack } from '../core/trackcodec';
import { SPORT_INFO, type Activity, type Privacy, type Sport, type TrackPoint, type Units } from '../core/types';
import { getActivity, getTrack } from '../db/activities';
import { bump } from '../db/changes';
import { getDb, inTransaction } from '../db/database';
import { useSettings } from '../db/settings';
import { matchActivity } from './stretches';

const FOOT = 0.3048;

// ---------- Numbers typed by hand ----------

/** Reads a positive number. Accepts a decimal comma. Empty text is 0, anything unclear is null. */
export function parseAmount(text: string): number | null {
  const s = text.trim().replace(',', '.');
  if (!s) return 0;
  return /^(\d+\.?\d*|\.\d+)$/.test(s) ? Number(s) : null;
}

export interface ManualText { hours: string; minutes: string; seconds: string; distance: string; climb: string }
export interface ManualNumbers { startedAt: number; movingS: number; distanceM: number; climbM: number }
export type ManualErrors = Partial<Record<'date' | 'duration' | 'distance' | 'climb', string>>;

export const EMPTY_MANUAL: ManualText = { hours: '', minutes: '', seconds: '', distance: '', climb: '' };

/** Text for the form, from numbers that were saved before. */
export function manualText(a: Pick<Activity, 'movingS' | 'distanceM' | 'climbM'>, units: Units): ManualText {
  const s = Math.round(a.movingS);
  const some = (n: number) => (n ? String(n) : '');
  return {
    hours: some(Math.floor(s / 3600)), minutes: some(Math.floor((s % 3600) / 60)), seconds: some(s % 60),
    distance: some(Number((a.distanceM / splitLength(units)).toFixed(2))),
    climb: some(Math.round(units === 'metric' ? a.climbM : a.climbM / FOOT)),
  };
}

export function readManual(
  text: ManualText, startedAt: number, sport: Sport, units: Units, now: number,
): { value: ManualNumbers | null; errors: ManualErrors } {
  const errors: ManualErrors = {};
  const [h, m, s] = [text.hours, text.minutes, text.seconds].map(parseAmount) as [number | null, number | null, number | null];
  const movingS = h === null || m === null || s === null ? null : h * 3600 + m * 60 + s;
  if (movingS === null) errors.duration = 'Use numbers only.';
  else if (movingS < 1) errors.duration = 'Enter how long it took.';
  else if (movingS > 7 * 86400) errors.duration = 'That is longer than a week. Check the hours.';

  // A little slack, because the clock moves on while the form is open.
  if (startedAt > now + 60_000) errors.date = 'This is in the future. Pick a time that has passed.';
  else if (movingS && !errors.duration && startedAt + movingS * 1000 > now + 60_000) {
    errors.date = 'It would end in the future. Check the start time and duration.';
  }

  const distance = parseAmount(text.distance);
  const distanceM = distance === null ? null : distance * splitLength(units);
  if (distanceM === null) errors.distance = 'Use a number, like 5.2.';
  else if (movingS && !errors.duration && distanceM / movingS > SPORT_INFO[sport].maxSpeed) {
    errors.distance = 'That is too fast for this sport. Check the distance and duration.';
  }

  const climb = parseAmount(text.climb);
  const climbM = climb === null ? null : climb * (units === 'metric' ? 1 : FOOT);
  if (climbM === null) errors.climb = 'Use a number, like 120.';
  else if (climbM > 30_000) errors.climb = 'That is higher than any mountain. Check the number.';

  const ok = Object.keys(errors).length === 0;
  return { errors, value: ok ? { startedAt, movingS: movingS!, distanceM: distanceM!, climbM: climbM! } : null };
}

// ---------- Goals ----------

/** Size of one shown unit of a goal: 1 km, 1 hour, 1 m, or 1 activity. */
const goalUnit = (metric: Goal['metric'], units: Units): { size: number; name: string } => ({
  distance: units === 'metric' ? { size: KM, name: 'km' } : { size: MILE, name: 'mi' },
  time: { size: 3600, name: 'h' },
  climb: units === 'metric' ? { size: 1, name: 'm' } : { size: FOOT, name: 'ft' },
  count: { size: 1, name: '' },
})[metric];

export const goalUnitName = (metric: Goal['metric'], units: Units): string => goalUnit(metric, units).name;

/** At most one decimal, and none when it is not needed. */
const short = (n: number): string => String(Number(n.toFixed(n >= 100 ? 0 : 1)));

export const goalTargetText = (goal: Pick<Goal, 'metric' | 'target'>, units: Units): string =>
  short(goal.target / goalUnit(goal.metric, units).size);

/** Null when the text is not a usable target. */
export function parseGoalTarget(text: string, metric: Goal['metric'], units: Units): number | null {
  const n = parseAmount(text);
  if (!n || (metric === 'count' && !Number.isInteger(n))) return null;
  return n * goalUnit(metric, units).size;
}

/** For example "12.4 of 30 km". */
export function goalProgressText(goal: Pick<Goal, 'metric' | 'target'>, value: number, units: Units): string {
  const { size, name } = goalUnit(goal.metric, units);
  const n = value / size;
  // Rounded down, so it never reads as done before it is.
  const shown = value >= goal.target ? n : n >= 100 ? Math.floor(n) : Math.floor(n * 10 + 1e-9) / 10;
  return `${short(shown)} of ${goalTargetText(goal, units)}${name ? ` ${name}` : ''}`;
}

export function goalTitle(goal: Pick<Goal, 'metric' | 'period' | 'sport'>): string {
  const what = { distance: 'distance', time: 'time', climb: 'climb', count: 'activities' }[goal.metric];
  const when = { week: 'Weekly', month: 'Monthly', year: 'Yearly' }[goal.period];
  return `${when} ${what}${goal.sport ? `, ${SPORT_INFO[goal.sport].label.toLowerCase()}` : ''}`;
}

// ---------- Tracks ----------

/** One piece per leg, so a map never draws a line across a pause. */
export function legPieces(points: readonly TrackPoint[]): TrackPoint[][] {
  const out: TrackPoint[][] = [];
  points.forEach((p, i) => {
    if (i === 0 || points[i - 1]!.leg !== p.leg) out.push([]);
    out[out.length - 1]!.push(p);
  });
  return out;
}

export interface Lap { index: number; distanceM: number; movingS: number }

/** Distance and moving time between lap presses. Empty when Lap was never pressed. */
export function lapRows(track: Track, laps: readonly number[]): Lap[] {
  const { points, dist, moving } = track;
  const n = points.length;
  if (n < 2) return [];
  const marks = laps.filter((t) => t > points[0]!.t && t < points[n - 1]!.t).sort((a, b) => a - b);
  if (!marks.length) return [];
  const out: Lap[] = [];
  let fromD = 0;
  let fromS = 0;
  const close = (d: number, s: number) => {
    out.push({ index: out.length + 1, distanceM: d - fromD, movingS: s - fromS });
    fromD = d;
    fromS = s;
  };
  let i = 1;
  for (const t of marks) {
    while (points[i]!.t < t) i++;
    const a = points[i - 1]!;
    const f = points[i]!.t > a.t ? (t - a.t) / (points[i]!.t - a.t) : 1;
    close(dist[i - 1]! + f * (dist[i]! - dist[i - 1]!), moving[i - 1]! + f * (moving[i]! - moving[i - 1]!));
  }
  close(dist[n - 1]!, moving[n - 1]!);
  return out;
}

/** Moves along a track by about this many seconds, and at least one point. */
export function stepIndex(points: readonly TrackPoint[], from: number, seconds: number): number {
  const dir = seconds < 0 ? -1 : 1;
  let i = from;
  do i += dir; while (points[i] && Math.abs(points[i]!.t - points[from]!.t) < Math.abs(seconds) * 1000);
  return Math.max(0, Math.min(points.length - 1, i));
}

// ---------- Editing ----------

/** Times in epoch milliseconds. Points at exactly these times are kept. */
export interface Crop { fromT: number; toT: number }

export interface SavedTrack { points: TrackPoint[]; laps: number[] }

export function cropTrack(track: SavedTrack, crop: Crop): SavedTrack {
  const points = track.points.filter((p) => p.t >= crop.fromT && p.t <= crop.toT);
  if (points.length < 2) throw new Error('Keep a longer part of the activity.');
  return { points, laps: track.laps.filter((t) => t > crop.fromT && t < crop.toT) };
}

export interface ActivityEdit {
  title?: string;
  notes?: string;
  rpe?: number | null;
  gearId?: string | null;
  privacy?: Privacy;
  sport?: Sport;
  crop?: Crop;
  /** Only for activities without a track. */
  manual?: ManualNumbers;
}

export interface Edited {
  activity: Activity;
  /** Set when points were removed. */
  track: SavedTrack | null;
  /** Set when the route has to be measured again. Old records and stretch times are then wrong. */
  efforts: EffortRow[] | null;
}

type Body = { maxHr: number | null; restHr: number | null };

const needsTrack = (a: Activity, e: ActivityEdit): boolean => !!e.crop || (!!e.sport && e.sport !== a.sport);

/**
 * Some totals did not come from the points: a treadmill run has only the timer,
 * and an imported file brings its watch's numbers. Measuring the points again
 * would wipe those, so they are kept, or shared out over the part that is left.
 * Returns null when the points explain the saved totals.
 */
function ownTotals(a: Activity, all: readonly TrackPoint[], left: readonly TrackPoint[]): Pick<Activity, 'distanceM' | 'movingS' | 'climbM'> | null {
  const whole = totalsOf(all, a.sport);
  const differs = (saved: number, measured: number) => Math.abs(saved - measured) > Math.max(5, measured * 0.01);
  if (!differs(a.distanceM, whole.distanceM) && !differs(a.movingS, whole.movingS)) return null;
  const part = totalsOf(left, a.sport);
  const time = (p: readonly TrackPoint[]) => p[p.length - 1]!.t - p[0]!.t;
  const byTime = time(all) > 0 ? time(left) / time(all) : 1;
  const share = (saved: number, some: number, total: number) => saved * (total > 0 ? some / total : byTime);
  return {
    distanceM: share(a.distanceM, part.distanceM, whole.distanceM),
    movingS: share(a.movingS, part.movingS, whole.movingS),
    climbM: share(a.climbM, part.climbM, whole.climbM),
  };
}

/**
 * Works out an activity after an edit. Changing the sport matters as much as
 * cropping: each sport has its own limits for GPS jumps and standing still.
 */
export function applyEdit(a: Activity, saved: SavedTrack | null, e: ActivityEdit, body: Body, now: number): Edited {
  const next: Activity = {
    ...a, sport: e.sport ?? a.sport, notes: e.notes ?? a.notes, updatedAt: now,
    rpe: e.rpe === undefined ? a.rpe : e.rpe,
    gearId: e.gearId === undefined ? a.gearId : e.gearId,
    privacy: e.privacy ?? a.privacy,
  };
  const cut = saved && e.crop ? cropTrack(saved, e.crop) : null;
  const track = cut && cut.points.length < saved!.points.length ? cut : null;
  const points = track?.points ?? saved?.points ?? [];
  const remeasure = points.length > 1 && (!!track || next.sport !== a.sport);
  let efforts: EffortRow[] | null = null;

  if (remeasure) {
    const all = saved!.points;
    // Keep the original start or end when that side was not cropped. It can lie
    // outside the points, because GPS often starts late.
    const startedAt = points[0]!.t > all[0]!.t ? points[0]!.t : a.startedAt;
    const last = points[points.length - 1]!.t;
    const endedAt = last < all[all.length - 1]!.t ? last : a.startedAt + a.elapsedS * 1000;
    const d = deriveActivity(points, {
      sport: next.sport, source: a.source, now, startedAt, elapsedS: Math.max(0, (endedAt - startedAt) / 1000),
    });
    const { elapsedS, maxSpeed, preview } = d.activity;
    const { distanceM, movingS, climbM } = ownTotals(a, all, points) ?? d.activity;
    Object.assign(next, {
      startedAt, elapsedS: Math.max(elapsedS, movingS), movingS, distanceM, climbM, preview,
      maxSpeed: maxSpeed && Math.max(maxSpeed, distanceM / movingS),
    });
    // Some imported files give heart rate only as an average for the whole activity.
    next.avgHr = d.activity.avgHr ?? (track ? null : a.avgHr);
    next.maxHr = d.activity.maxHr ?? (track ? null : a.maxHr);
    efforts = d.efforts;
  } else if (e.manual && a.preview === null) {
    const { startedAt, movingS, distanceM, climbM } = e.manual;
    Object.assign(next, { startedAt, movingS, distanceM, climbM, elapsedS: movingS });
  }

  // An empty title gets the default one, which can depend on a new sport or start time.
  next.title = e.title === undefined ? a.title
    : e.title.trim() || deriveActivity([], { sport: next.sport, source: a.source, now, startedAt: next.startedAt }).activity.title;

  // Otherwise fixing a typo would change an old load after new heart-rate settings.
  const loadChanged = remeasure || !!e.manual || next.rpe !== a.rpe || a.load == null;
  if (loadChanged) next.load = sessionLoad(next, body);
  return { activity: next, track, efforts };
}

// ---------- Totals shared by several screens ----------

/** The light part of an activity. Loading this for thousands of activities is fast. */
export type Summary = Pick<Activity, 'id' | 'sport' | 'startedAt' | 'distanceM' | 'movingS' | 'climbM' | 'load' | 'avgHr'>;

export interface Biggest { longest: Summary | null; climb: Summary | null; week: { start: number; distanceM: number } | null }

export function biggest(list: readonly Summary[], mondayFirst: boolean): Biggest {
  const top = (pick: (s: Summary) => number) =>
    list.reduce<Summary | null>((best, s) => (pick(s) > (best ? pick(best) : 0) ? s : best), null);
  const weeks = new Map<number, number>();
  for (const s of list) {
    const w = startOfPeriod(s.startedAt, 'week', mondayFirst);
    weeks.set(w, (weeks.get(w) ?? 0) + s.distanceM);
  }
  let week: Biggest['week'] = null;
  for (const [start, distanceM] of weeks) if (distanceM > (week?.distanceM ?? 0)) week = { start, distanceM };
  return { longest: top((s) => s.distanceM), climb: top((s) => s.climbM), week };
}

// ---------- Database ----------

/** Every activity, newest first, without titles, notes, or route drawings. */
export async function activitySummaries(): Promise<Summary[]> {
  const db = await getDb();
  return db.getAllAsync<Summary>(
    `SELECT id, sport, started_at AS startedAt, distance_m AS distanceM, moving_s AS movingS, climb_m AS climbM,
       load, avg_hr AS avgHr FROM activity ORDER BY started_at DESC`,
  );
}

/**
 * Saves an edit. Totals, best efforts, load, and preview change together or not
 * at all, and stretch times that no longer fit are removed with them. New
 * stretch times are worked out right after, because that uses its own
 * transactions. Returns false when only that last step failed.
 */
export async function saveEdit(id: string, edit: ActivityEdit): Promise<boolean> {
  const { maxHr, restHr } = useSettings.getState();
  const remeasured = await inTransaction(async (db) => {
    const before = await getActivity(id);
    if (!before) throw new Error('This activity no longer exists.');
    const saved = needsTrack(before, edit) ? await getTrack(id) : null;
    const { activity: a, track, efforts } = applyEdit(before, saved, edit, { maxHr, restHr }, Date.now());
    await db.runAsync(
      `UPDATE activity SET sport = ?, title = ?, notes = ?, started_at = ?, elapsed_s = ?, moving_s = ?, distance_m = ?,
         climb_m = ?, avg_hr = ?, max_hr = ?, max_speed = ?, rpe = ?, load = ?, gear_id = ?, privacy = ?, preview = ?,
         updated_at = ?, sync = CASE sync WHEN 'synced' THEN 'dirty' ELSE sync END WHERE id = ?`,
      [a.sport, a.title, a.notes, a.startedAt, a.elapsedS, a.movingS, a.distanceM, a.climbM, a.avgHr, a.maxHr,
        a.maxSpeed, a.rpe, a.load, a.gearId, a.privacy, a.preview, a.updatedAt, id],
    );
    if (track) {
      await db.runAsync('UPDATE track SET data = ?, laps = ? WHERE activity_id = ?', [packTrack(track.points), JSON.stringify(track.laps), id]);
    }
    if (efforts) {
      await db.runAsync('DELETE FROM effort WHERE activity_id = ?', [id]);
      for (const e of efforts) {
        await db.runAsync('INSERT INTO effort (activity_id, key, seconds, start_t) VALUES (?, ?, ?, ?)', [id, e.key, e.seconds, Math.round(e.startT)]);
      }
      await db.runAsync('DELETE FROM stretch_effort WHERE activity_id = ?', [id]);
    }
    return efforts !== null;
  });
  bump('activity');
  if (!remeasured) return true;
  bump('stretch');
  return matchActivity(id).then(() => true, () => false);
}

/** True when the activity has heart rate that can now be turned into a load. */
export const canWorkOutLoad = (s: Summary, body: Body): boolean =>
  s.load == null && sessionLoad({ ...s, rpe: null }, body) != null;

/** Fills in loads for older activities after the person set their heart-rate limits. */
export async function fillMissingLoads(): Promise<void> {
  const { maxHr, restHr } = useSettings.getState();
  await inTransaction(async (db) => {
    for (const s of await activitySummaries()) {
      if (canWorkOutLoad(s, { maxHr, restHr })) {
        await db.runAsync('UPDATE activity SET load = ? WHERE id = ?', [sessionLoad({ ...s, rpe: null }, { maxHr, restHr }), s.id]);
      }
    }
  });
  bump('activity');
}
