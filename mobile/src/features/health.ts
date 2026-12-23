/** Apple Health and Health Connect: workouts come in like imported files, and new recordings go out. */
import { fromHealth, sportFromHealth, toHealth } from '../core/health';
import { SPORT_INFO } from '../core/types';
import { getActivity, getTrack } from '../db/activities';
import { saveSettings, useSettings } from '../db/settings';
import { health } from '../health/health';
import { HealthProblem } from '../health/types';
import { breathe } from './stretches';
import { emptyResult, makeAdder, NOT_SAVED, type ImportProgress, type ImportResult } from './importing';

export const healthAvailable = (): boolean => health.available();
/** What the screens call the health app of this phone, and how they talk about it. */
export const healthWords = health.words;

/**
 * A workout can be saved a while after it ended, for example when a watch comes
 * back in range. So each time reads again from a day before the last.
 */
const OVERLAP_MS = 24 * 3600_000;

const dayText = (t: number) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
const notRead = () => `Its route could not be read from ${health.words.name}. Try again later.`;

/** Turns the library's errors into words for the person. */
export function healthProblem(e: unknown): string {
  if (e instanceof HealthProblem) return e.message;
  const text = e instanceof Error ? e.message : String(e);
  const { name, allow } = health.words;
  if (/entitlement/i.test(text)) return `This copy of Farlap is not allowed to use ${name}. The version from the App Store is.`;
  if (/not authori[sz]ed|denied|authorization|SecurityException/i.test(text)) return `Farlap is not allowed to do this. ${allow}`;
  return `${name} did not answer. (${text})`;
}

/** Shows the permission sheet, if the person has not seen it yet. */
export async function askHealth(): Promise<void> {
  await health.ask();
}

/**
 * Brings in workouts from the health app, oldest first. Workouts Farlap has no sport
 * for, like yoga, are not counted. What was added before a stop stays.
 */
export async function importFromHealth(onProgress?: (p: ImportProgress) => void, isStopped?: () => boolean): Promise<ImportResult> {
  await health.ask();
  const began = Date.now();
  const since = useSettings.getState().healthReadAt;
  const found = await health.list(since == null ? null : since - OVERLAP_MS);
  const result = emptyResult();
  const add = await makeAdder(result);
  for (const [i, w] of found.entries()) {
    if ((result.stopped ||= isStopped?.() ?? false)) break;
    // `list` only returns kinds Farlap knows, so the fallback is never used.
    const name = `${SPORT_INFO[sportFromHealth(w.type) ?? 'walk'].label}, ${dayText(w.start)}`;
    onProgress?.({ done: i, total: found.length, added: result.added, name });
    await breathe();
    let activity;
    try {
      activity = fromHealth(await w.read());
    } catch {
      result.failed.push({ name, reason: notRead() });
      continue;
    }
    if (!activity) continue;
    await add([activity]).catch(() => { result.failed.push({ name, reason: NOT_SAVED }); });
  }
  onProgress?.({ done: found.length, total: found.length, added: result.added, name: '' });
  // Only a full, clean pass moves the start of the next one on, so nothing is skipped for good.
  if (!result.stopped && !result.failed.length) await saveSettings({ healthReadAt: began });
  return result;
}

/** Saves one activity to the health app, with its route. */
export async function sendToHealth(activityId: string): Promise<void> {
  const a = await getActivity(activityId);
  if (!a) return;
  const { points } = await getTrack(activityId);
  await health.save(toHealth(a, points));
}
