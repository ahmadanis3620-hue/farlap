import { Gunzip, Inflate } from 'fflate';
import { ImportError, MAX_FILE_BYTES, PROBLEM } from './types';

/** Small, because one packed byte can unpack to a thousand. */
const CHUNK = 16 * 1024;

/**
 * Unpacks a little at a time and stops at the limit. The size written in the file
 * is not used, because it can be wrong or made up.
 */
function unpack(Stream: typeof Gunzip | typeof Inflate, packed: Uint8Array, limit: number): Uint8Array {
  const parts: Uint8Array[] = [];
  let size = 0;
  const stream = new Stream((part) => {
    size += part.length;
    if (size > limit) throw new ImportError(PROBLEM.tooLarge);
    parts.push(part);
  });
  for (let at = 0; at < packed.length; at += CHUNK) {
    stream.push(packed.subarray(at, at + CHUNK), at + CHUNK >= packed.length);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

export const gunzip = (packed: Uint8Array, limit = MAX_FILE_BYTES): Uint8Array => unpack(Gunzip, packed, limit);
export const inflate = (packed: Uint8Array, limit = MAX_FILE_BYTES): Uint8Array => unpack(Inflate, packed, limit);
