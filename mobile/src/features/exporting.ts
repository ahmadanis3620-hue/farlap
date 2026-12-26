/** Gets activities out of the app again, as files any other app can read. */
import { Directory, File, FileMode, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { deflateSync, strToU8, Zip, ZipPassThrough } from 'fflate';
import { Platform } from 'react-native';
import { BRAND } from '../config/brand';
import { toCsv, toGpx } from '../core/export';
import type { Activity, LatLon } from '../core/types';
import { getActivity, getTrack, listActivities } from '../db/activities';
import { downloadFile } from './download';
import { routeToGpx } from './routes';
import { breathe } from './stretches';

/** The browser version saves files as downloads. It has no share sheet. */
const web = () => Platform.OS === 'web';

/** For example "2026-06-01 Morning run". Only characters that every phone and computer allows in a name. */
export function fileTitle(a: Pick<Activity, 'startedAt' | 'title'>): string {
  const d = new Date(a.startedAt);
  const two = (n: number) => String(n).padStart(2, '0');
  const title = a.title.replace(/[^\p{L}\p{N} _-]+/gu, ' ').replace(/\s+/g, ' ').trim();
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${[...title].slice(0, 40).join('').trim() || a.startedAt}`;
}

/** An empty file to write to. Older exports are removed, because they show where the person has been. */
export async function freshFile(name: string): Promise<File> {
  if (!(await Sharing.isAvailableAsync())) throw new Error('This device cannot share files.');
  const folder = new Directory(Paths.cache, 'export');
  if (folder.exists) folder.delete();
  folder.create({ intermediates: true });
  return new File(folder, name);
}

/**
 * A compressed file for the zip. The library's own class for this holds on to a
 * few hundred kilobytes of buffers per file until the zip is complete.
 */
export class ZipText extends ZipPassThrough {
  constructor(name: string) {
    super(name);
    this.compression = 8;
  }
  protected process(chunk: Uint8Array, final: boolean): void {
    this.ondata(null, deflateSync(chunk), final);
  }
}

const GPX = 'application/gpx+xml';

export async function shareGpx(activityId: string): Promise<void> {
  const activity = await getActivity(activityId);
  if (!activity) throw new Error('This activity no longer exists.');
  const { points } = await getTrack(activityId);
  if (!points.length) throw new Error('This activity has no route, so there is no GPX file to share.');
  const name = `${fileTitle(activity)}.gpx`;
  if (web()) return downloadFile(name, [toGpx(activity, points)], GPX);
  const file = await freshFile(name);
  await file.write(toGpx(activity, points));
  await Sharing.shareAsync(file.uri, { mimeType: GPX, UTI: 'com.topografix.gpx', dialogTitle: 'Share GPX file' });
}

/** Shares a planned route as a GPX file, for watches, bike computers and map apps. */
export async function shareRouteGpx(name: string, points: readonly LatLon[]): Promise<void> {
  // Letters from every language are fine in a file name. These characters are not.
  const safe = name.replace(/[\\/:*?#%"<>|\u0000-\u001F]+/g, ' ').trim().slice(0, 60) || 'route';
  if (web()) return downloadFile(`${safe}.gpx`, [routeToGpx(name, points)], GPX);
  const file = await freshFile(`${safe}.gpx`);
  await file.write(routeToGpx(name, points));
  await Sharing.shareAsync(file.uri, { mimeType: GPX, UTI: 'com.topografix.gpx', dialogTitle: `Share ${name}` });
}

/**
 * Shares one zip with a GPX file for each activity that has a route, and a
 * spreadsheet of all activities. On a phone it is written piece by piece, because
 * years of routes together would not fit in memory. Returns how many activities are in it.
 */
export async function exportEverything(onProgress?: (done: number, total: number) => void): Promise<number> {
  const list = await listActivities();
  if (!list.length) throw new Error('There are no activities to export yet.');
  const name = `${fileTitle({ startedAt: Date.now(), title: `${BRAND.name} export` })}.zip`;
  if (web()) {
    const chunks: Uint8Array[] = [];
    await writeZip(list, (chunk) => chunks.push(chunk), onProgress);
    downloadFile(name, chunks, 'application/zip');
    return list.length;
  }
  const file = await freshFile(name);
  file.create();
  const out = file.open(FileMode.WriteOnly);
  try {
    await writeZip(list, (chunk) => out.writeBytesSync(chunk), onProgress);
  } finally {
    out.close();
  }
  await Sharing.shareAsync(file.uri, { mimeType: 'application/zip', UTI: 'public.zip-archive', dialogTitle: 'Save your activities' });
  return list.length;
}

/** Writes the zip of activities, handing each finished piece to `write`. */
async function writeZip(list: Activity[], write: (chunk: Uint8Array) => void, onProgress?: (done: number, total: number) => void): Promise<void> {
  let problem: Error | null = null;
  const zip = new Zip((err, chunk) => {
    if (err) problem = err;
    else write(chunk);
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
  onProgress?.(list.length, list.length);
}
