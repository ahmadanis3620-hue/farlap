/** Gets activities out of the app again, as files any other app can read. */
import { Directory, File, FileMode, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { deflateSync, strToU8, Zip, ZipPassThrough } from 'fflate';
import { Platform } from 'react-native';
import { BRAND } from '../config/brand';
import { toCsv, toGpx } from '../core/export';
import type { Activity } from '../core/types';
import { getActivity, getTrack, listActivities } from '../db/activities';
import { breathe } from './stretches';

/** For example "2026-06-01 Morning run". Only characters that every phone and computer allows in a name. */
export function fileTitle(a: Pick<Activity, 'startedAt' | 'title'>): string {
  const d = new Date(a.startedAt);
  const two = (n: number) => String(n).padStart(2, '0');
  const title = a.title.replace(/[^\p{L}\p{N} _-]+/gu, ' ').replace(/\s+/g, ' ').trim();
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${[...title].slice(0, 40).join('').trim() || a.startedAt}`;
}

/** An empty file to write to. Older exports are removed, because they show where the person has been. */
async function freshFile(name: string): Promise<File> {
  if (Platform.OS === 'web' || !(await Sharing.isAvailableAsync())) {
    throw new Error('This device cannot share files. Open the app on a phone to do this.');
  }
  const folder = new Directory(Paths.cache, 'export');
  if (folder.exists) folder.delete();
  folder.create({ intermediates: true });
  return new File(folder, name);
}

/**
 * A compressed file for the zip. The library's own class for this holds on to a
 * few hundred kilobytes of buffers per file until the zip is complete.
 */
class ZipText extends ZipPassThrough {
  constructor(name: string) {
    super(name);
    this.compression = 8;
  }
  protected process(chunk: Uint8Array, final: boolean): void {
    this.ondata(null, deflateSync(chunk), final);
  }
}

export async function shareGpx(activityId: string): Promise<void> {
  const activity = await getActivity(activityId);
  if (!activity) throw new Error('This activity no longer exists.');
  const { points } = await getTrack(activityId);
  if (!points.length) throw new Error('This activity has no route, so there is no GPX file to share.');
  const file = await freshFile(`${fileTitle(activity)}.gpx`);
  await file.write(toGpx(activity, points));
  await Sharing.shareAsync(file.uri, { mimeType: 'application/gpx+xml', UTI: 'com.topografix.gpx', dialogTitle: 'Share GPX file' });
}

/**
 * Shares one zip with a GPX file for each activity that has a route, and a
 * spreadsheet of all activities. Written piece by piece, because years of routes
 * together would not fit in memory. Returns how many activities are in it.
 */
export async function exportEverything(onProgress?: (done: number, total: number) => void): Promise<number> {
  const list = await listActivities();
  if (!list.length) throw new Error('There are no activities to export yet.');
  const file = await freshFile(`${fileTitle({ startedAt: Date.now(), title: `${BRAND.name} export` })}.zip`);
  file.create();
  const out = file.open(FileMode.WriteOnly);
  try {
    let problem: Error | null = null;
    const zip = new Zip((err, chunk) => {
      if (err) problem = err;
      else out.writeBytesSync(chunk);
    });
    const put = (name: string, text: string) => {
      const entry = new ZipText(name);
      zip.add(entry);
      entry.push(strToU8(text), true);
      if (problem) throw problem;
    };

    const names = new Map<string, string>();
    const used = new Set<string>();
    for (const [i, a] of list.entries()) {
      onProgress?.(i, list.length);
      await breathe();
      const { points } = await getTrack(a.id);
      if (!points.length) continue;
      const title = fileTitle(a);
      let name = `activities/${title}.gpx`;
      // Some systems treat capital and small letters in names as the same.
      for (let n = 2; used.has(name.toLowerCase()); n++) name = `activities/${title} ${n}.gpx`;
      used.add(name.toLowerCase());
      names.set(a.id, name);
      put(name, toGpx(a, points));
    }
    put('activities.csv', toCsv(list, (a) => names.get(a.id) ?? null));
    zip.end();
    if (problem) throw problem;
  } finally {
    out.close();
  }
  onProgress?.(list.length, list.length);
  await Sharing.shareAsync(file.uri, { mimeType: 'application/zip', UTI: 'public.zip-archive', dialogTitle: 'Save your activities' });
  return list.length;
}
