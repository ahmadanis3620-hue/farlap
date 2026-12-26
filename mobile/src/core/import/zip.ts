import { strFromU8 } from 'fflate';
import { ImportError, MAX_FILE_BYTES, PROBLEM } from './types';
import { inflate } from './unpack';

/**
 * Reads single files out of a zip without loading the whole zip. A full download
 * from another service can hold gigabytes of photos next to the activities, which
 * would not fit in a phone's memory.
 */
export interface ByteSource { size: number; read(at: number, length: number): Promise<Uint8Array> }

export interface ZipEntry { name: string; at: number; packed: number; method: number; locked: boolean }

const MAX_ZIP_ENTRIES = 20_000;
/** Limit for everything unpacked from one zip together. */
export const MAX_ZIP_TOTAL = 2 * 1024 ** 3;

const TOO_BIG = 'This zip is too big to read. Unzip it first, then pick the activity files inside.';
const END_SIZE = 22;
/** Far more than the list of any real zip needs. */
const MAX_LIST = 64 * 1024 * 1024;
const viewOf = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

export const isZip = (b: Uint8Array): boolean => b[0] === 0x50 && b[1] === 0x4b && b[2] === 3 && b[3] === 4;

async function guarded<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    throw e instanceof ImportError ? e : new ImportError(PROBLEM.damaged);
  }
}

/** GPX, TCX, and FIT files in any folder. Everything else in the zip is ignored. */
const isActivityFile = (path: string): boolean => {
  const name = path.slice(path.lastIndexOf('/') + 1);
  return /\.(gpx|tcx|fit)(\.gz)?$/i.test(name) && !name.startsWith('._');
};

/**
 * The files in a zip. By default only activity files; `keep` picks others, such as
 * everything in a Farlap backup, and `most` is how many may be kept.
 */
export const listZip = (src: ByteSource, keep: (path: string) => boolean = isActivityFile, most = MAX_ZIP_ENTRIES): Promise<ZipEntry[]> => guarded(async () => {
  // The list of files is at the end, after which only a comment may follow.
  const tailAt = Math.max(0, src.size - END_SIZE - 0xffff);
  const tail = viewOf(await src.read(tailAt, src.size - tailAt));
  let end = tail.byteLength - END_SIZE;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new ImportError(PROBLEM.damaged);
  const count = tail.getUint16(end + 10, true);
  const listSize = tail.getUint32(end + 12, true);
  const listAt = tail.getUint32(end + 16, true);
  if (count === 0xffff || listAt === 0xffffffff || listSize > MAX_LIST) throw new ImportError(TOO_BIG);
  if (listAt + listSize > src.size) throw new ImportError(PROBLEM.damaged);

  const bytes = await src.read(listAt, listSize);
  const list = viewOf(bytes);
  const found: ZipEntry[] = [];
  for (let i = 0, at = 0; i < count; i++) {
    if (at + 46 > list.byteLength || list.getUint32(at, true) !== 0x02014b50) throw new ImportError(PROBLEM.damaged);
    const flags = list.getUint16(at + 8, true);
    const nameEnd = at + 46 + list.getUint16(at + 28, true);
    const name = strFromU8(bytes.subarray(at + 46, nameEnd), !(flags & 0x800));
    if (keep(name)) {
      if (found.length === most) throw new ImportError(TOO_BIG);
      found.push({
        name, at: list.getUint32(at + 42, true), packed: list.getUint32(at + 20, true),
        method: list.getUint16(at + 10, true), locked: (flags & 1) !== 0,
      });
    }
    at = nameEnd + list.getUint16(at + 30, true) + list.getUint16(at + 32, true);
  }
  return found;
});

/** Unpacks one file and stops at `limit` bytes, whatever size the zip claims. */
export const readZipEntry = (src: ByteSource, e: ZipEntry, limit = MAX_FILE_BYTES): Promise<Uint8Array> => guarded(async () => {
  if (e.locked) throw new ImportError('This file is protected with a password. Unzip it first.');
  if (e.packed > limit) throw new ImportError(PROBLEM.tooLarge);
  const head = viewOf(await src.read(e.at, 30));
  if (head.byteLength < 30 || head.getUint32(0, true) !== 0x04034b50) throw new ImportError(PROBLEM.damaged);
  const packed = await src.read(e.at + 30 + head.getUint16(26, true) + head.getUint16(28, true), e.packed);
  if (packed.length !== e.packed) throw new ImportError(PROBLEM.damaged);
  if (e.method === 0) return packed;
  if (e.method !== 8) throw new ImportError('This zip was made in an unusual way. Unzip it first, then pick the files inside.');
  return inflate(packed, limit);
});
