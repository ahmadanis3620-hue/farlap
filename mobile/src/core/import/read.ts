import { strFromU8 } from 'fflate';
import { isFit, parseFit } from './fit';
import { parseGpx } from './gpx';
import { parseTcx } from './tcx';
import { ImportError, MAX_FILE_BYTES, PROBLEM, reading, type ImportedActivity } from './types';
import { gunzip } from './unpack';

const isGzip = (b: Uint8Array) => b[0] === 0x1f && b[1] === 0x8b;

/** Old exports can be in Latin-1, which breaks accents in titles when read as UTF-8. */
const toText = (bytes: Uint8Array, start: string): string =>
  strFromU8(bytes, /^[^>]*encoding\s*=\s*["'](iso-8859-1|windows-1252|latin-?1)/i.test(start));

/**
 * Reads any supported activity file. The content decides what it is, because
 * names get lost or changed when files are shared. The name only helps to explain
 * what is wrong with a file that cannot be recognised.
 */
export const readActivityFile = (name: string, bytes: Uint8Array): ImportedActivity[] => reading(() => {
  if (bytes.length > MAX_FILE_BYTES) throw new ImportError(PROBLEM.tooLarge);
  if (bytes.length === 0) throw new ImportError('This file is empty.');
  if (isGzip(bytes)) {
    const inside = gunzip(bytes);
    if (isGzip(inside)) throw new ImportError(PROBLEM.unknown);
    return readActivityFile(name.replace(/\.gz$/i, ''), inside);
  }
  if (isFit(bytes)) return parseFit(bytes);

  // Only the start is searched, so a large file of another kind is turned away quickly.
  const start = strFromU8(bytes.subarray(0, 8192), true);
  if (/<(\w{1,20}:)?gpx[\s>]/i.test(start)) return parseGpx(toText(bytes, start));
  if (/<(\w{1,20}:)?TrainingCenterDatabase[\s>]/i.test(start)) return parseTcx(toText(bytes, start));
  throw new ImportError(/\.(gpx|tcx|fit)$/i.test(name) ? PROBLEM.damaged : PROBLEM.unknown);
});
