/** Brings activity files into the app: from a watch, another app, or a zip with many of them. */
import { File, FileMode, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import type { DerivedActivity } from '../core/activity';
import {
  ImportError, isZip, listZip, MAX_FILE_BYTES, MAX_ZIP_TOTAL, PROBLEM, readActivityFile, readZipEntry,
  type ByteSource, type ImportedActivity,
} from '../core/import';
import { deriveImported } from '../core/import/derive';
import { sessionLoad } from '../core/load';
import { importKeyExists, insertActivity, listActivities } from '../db/activities';
import { useSettings } from '../db/settings';
import { breathe, matchTrack, readyStretches } from './stretches';

/** `name` is what the person sees. Picked files are often copied under a random name. */
export interface PickedFile { uri: string; name?: string }

export interface ImportProgress {
  /** Files read so far, and files known about. The total grows when a zip is opened. */
  done: number;
  total: number;
  added: number;
  name: string;
}
export interface ImportResult {
  added: number;
  duplicates: number;
  /** How many of the added activities got a guessed sport. */
  guessed: number;
  failed: { name: string; reason: string }[];
  /** True when the person stopped it before everything was read. */
  stopped: boolean;
}

export const NOT_SAVED = 'It could not be saved. Make sure the phone has free space, then try again.';
const NOT_OPENED = 'It could not be opened. Save it to this phone first, then pick it again.';

const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1) || path;

function nameOf(f: PickedFile): string {
  if (f.name) return f.name;
  const last = baseName(f.uri.split(/[?#]/)[0]!);
  try { return decodeURIComponent(last); } catch { return last; }
}

/** Reads a picked file a piece at a time, so a large one never has to fit in memory. */
export async function openSource(uri: string): Promise<ByteSource & { close(): void }> {
  if (Platform.OS === 'web') {
    const blob = await (await fetch(uri)).blob();
    return {
      size: blob.size, close: () => undefined,
      read: async (at, length) => new Uint8Array(await blob.slice(at, at + length).arrayBuffer()),
    };
  }
  const file = new File(uri);
  const handle = file.open(FileMode.ReadOnly);
  return {
    size: handle.size ?? file.size, close: () => handle.close(),
    read: (at, length) => {
      handle.offset = at;
      return handle.readBytes(length);
    },
  };
}

function derive(a: ImportedActivity, now: number): DerivedActivity {
  const d = deriveImported(a, now);
  const { maxHr, restHr } = useSettings.getState();
  d.activity.load = sessionLoad(d.activity, { maxHr, restHr });
  return d;
}

/**
 * True when this activity is already here. Besides the import key, this compares
 * with activities that began at almost the same moment. That catches ones recorded
 * in this app, and the same activity from two services that round differently.
 */
async function isDuplicate({ activity: a }: DerivedActivity): Promise<boolean> {
  if (await importKeyExists(a.importKey!)) return true;
  const close = await listActivities({ from: a.startedAt - 90_000, to: a.startedAt + 90_000 });
  return close.some((b) => b.source !== 'manual' && Math.abs(b.distanceM - a.distanceM) <= Math.max(150, a.distanceM * 0.03));
}

/**
 * Imports files one after another. One bad file never stops the rest. Everything
 * is added as private, so old activities are never shared by accident.
 * `isStopped` is asked between files, and what was added until then stays.
 */
export const emptyResult = (): ImportResult => ({ added: 0, duplicates: 0, guessed: 0, failed: [], stopped: false });

/**
 * Saves activities that were read already, and counts them in `result`.
 * Ones that are here already are skipped, and all are added as private.
 */
export async function makeAdder(result: ImportResult): Promise<(activities: readonly ImportedActivity[]) => Promise<void>> {
  const stretches = await readyStretches();
  return async (activities) => {
    for (const a of activities) {
      const d = derive(a, Date.now());
      if (await isDuplicate(d)) { result.duplicates++; continue; }
      await insertActivity(d.activity, a.points, d.efforts);
      result.added++;
      if (a.guessedSport) result.guessed++;
      // The activity is safe by now, so trouble with stretch times is no reason to call the import failed.
      await matchTrack(d.activity.id, a.sport, a.points, stretches, new Set()).catch(() => 0);
    }
  };
}

export async function importFiles(
  files: readonly (string | PickedFile)[], onProgress?: (p: ImportProgress) => void, isStopped?: () => boolean,
): Promise<ImportResult> {
  const result = emptyResult();
  const addAll = await makeAdder(result);
  let done = 0;
  let total = files.length;
  const stop = () => (result.stopped ||= isStopped?.() ?? false);

  const step = async (name: string, load: () => Promise<Uint8Array>) => {
    onProgress?.({ done, total, added: result.added, name });
    await breathe();
    let activities: ImportedActivity[];
    try {
      activities = readActivityFile(name, await load());
    } catch (e) {
      result.failed.push({ name, reason: e instanceof ImportError ? e.message : NOT_OPENED });
      return;
    } finally {
      done++;
    }
    await addAll(activities).catch(() => { result.failed.push({ name, reason: NOT_SAVED }); });
  };
  const readZip = async (src: ByteSource) => {
    const entries = await listZip(src);
    if (!entries.length) throw new ImportError('There are no GPX, TCX or FIT files in this zip.');
    total += entries.length - 1;
    let unpacked = 0;
    for (const entry of entries) {
      if (stop()) return;
      if (unpacked > MAX_ZIP_TOTAL) throw new ImportError('This zip holds too much to read in one go. Unzip it first, then pick some of the files.');
      await step(baseName(entry.name), async () => {
        const bytes = await readZipEntry(src, entry);
        unpacked += bytes.length;
        return bytes;
      });
    }
  };

  for (const f of files) {
    if (stop()) break;
    const file = typeof f === 'string' ? { uri: f } : f;
    const name = nameOf(file);
    let src: Awaited<ReturnType<typeof openSource>> | null = null;
    try {
      src = await openSource(file.uri);
      const opened = src;
      if (isZip(await opened.read(0, 4))) await readZip(opened);
      else await step(name, () => {
        if (opened.size > MAX_FILE_BYTES) throw new ImportError(PROBLEM.tooLarge);
        return opened.read(0, opened.size);
      });
    } catch (e) {
      done++;
      result.failed.push({ name, reason: e instanceof ImportError ? e.message : NOT_OPENED });
    } finally {
      src?.close();
    }
  }
  onProgress?.({ done, total, added: result.added, name: '' });
  return result;
}

/** Deletes the copies the file picker made for the app. The person's own files are not touched. */
export function discardCopies(files: readonly PickedFile[]): void {
  if (Platform.OS === 'web') return;
  for (const { uri } of files) {
    if (!uri.startsWith(Paths.cache.uri)) continue;
    try { new File(uri).delete(); } catch { /* The system clears this folder by itself too. */ }
  }
}
