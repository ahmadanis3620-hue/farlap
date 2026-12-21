import type { Sport } from '../types';
import { finishActivity, isRealTime, newRawPoint, TrackBuilder, type RawPoint } from './build';
import { ImportError, MAX_POINTS, PROBLEM, reading, type ImportedActivity, type ImportSummary } from './types';

/**
 * Reads FIT files, following the public FIT protocol description. A file is a
 * header, a list of messages, and a checksum. A "definition" message describes the
 * layout of the "data" messages that follow it under the same small local number.
 */

/** Seconds between 1970 and the FIT epoch, 31 December 1989. */
const EPOCH_S = 631_065_600;
/** Smaller values count from when the device was switched on, so they are not a date. */
const MIN_TIMESTAMP = 0x10000000;
const DEGREES = 180 / 2 ** 31;

const MSG = { fileId: 0, sport: 12, session: 18, record: 20, event: 21 } as const;
const TIMESTAMP = 253;
const FILE_TYPE_ACTIVITY = 4;
const SPORT_TRANSITION = 3;
const MAX_SESSIONS = 100;
const EVENT_TIMER = 0;
const TIMER_START = 0;
/** stop, stop all, stop and disable, stop and disable all */
const TIMER_STOPS: readonly (number | null)[] = [1, 4, 8, 9];

const CRC_TABLE = [
  0x0000, 0xcc01, 0xd801, 0x1400, 0xf001, 0x3c00, 0x2800, 0xe401,
  0xa001, 0x6c00, 0x7800, 0xb401, 0x5000, 0x9c01, 0x8801, 0x4400,
];

function crc16(bytes: Uint8Array, from: number, to: number): number {
  let crc = 0;
  for (let i = from; i < to; i++) {
    const b = bytes[i]!;
    crc = (crc >> 4) ^ CRC_TABLE[crc & 15]! ^ CRC_TABLE[b & 15]!;
    crc = (crc >> 4) ^ CRC_TABLE[crc & 15]! ^ CRC_TABLE[b >> 4]!;
  }
  return crc;
}

/** Sizes in bytes of the number types, by the low five bits of the base type. */
const SIZE: Record<number, number> = { 0: 1, 1: 1, 2: 1, 3: 2, 4: 2, 5: 4, 6: 4, 8: 4, 9: 8, 10: 1, 11: 2, 12: 4, 13: 1 };

/** Every type has one value that means "not measured". For the "z" types it is 0. */
function readNumber(v: DataView, at: number, type: number, little: boolean): number | null {
  const unless = (n: number, invalid: number) => (n === invalid ? null : n);
  switch (type & 0x1f) {
    case 0: case 2: case 13: return unless(v.getUint8(at), 0xff);
    case 1: return unless(v.getInt8(at), 0x7f);
    case 3: return unless(v.getInt16(at, little), 0x7fff);
    case 4: return unless(v.getUint16(at, little), 0xffff);
    case 5: return unless(v.getInt32(at, little), 0x7fffffff);
    case 6: return unless(v.getUint32(at, little), 0xffffffff);
    case 8: { const n = v.getFloat32(at, little); return Number.isFinite(n) ? n : null; }
    case 9: { const n = v.getFloat64(at, little); return Number.isFinite(n) ? n : null; }
    case 10: return unless(v.getUint8(at), 0);
    case 11: return unless(v.getUint16(at, little), 0);
    case 12: return unless(v.getUint32(at, little), 0);
    // Text and 64-bit numbers. None of the fields used here has these types.
    default: return null;
  }
}

interface Layout {
  global: number;
  little: boolean;
  /** Length of one data message, including developer fields. */
  size: number;
  fields: { num: number; at: number; type: number }[];
}

interface Session {
  startedAt: number | null; sport: number | null; subSport: number | null; summary: ImportSummary;
}
interface FitFile {
  type: number | null;
  sport: { sport: number | null; subSport: number | null } | null;
  sessions: Session[];
  points: RawPoint[];
  /** Metres shown by the device at the last record. */
  distanceM: number | null;
  /** Moments (ms) after which a new leg starts. */
  breaks: number[];
}

const toMs = (timestamp: number | null): number | null =>
  timestamp === null || timestamp < MIN_TIMESTAMP ? null : (timestamp + EPOCH_S) * 1000;

function readMessages(view: DataView, from: number, end: number): FitFile {
  const out: FitFile = { type: null, sport: null, sessions: [], points: [], distanceM: null, breaks: [] };
  const layouts: (Layout | undefined)[] = [];
  let timestamp: number | null = null;
  let stoppedAt: number | null = null;
  let at = from;
  const need = (n: number) => { if (at + n > end) throw new ImportError(PROBLEM.damaged); };

  while (at < end) {
    const header = view.getUint8(at++);
    const compressed = (header & 0x80) !== 0;
    const local = compressed ? (header >> 5) & 3 : header & 15;

    if (!compressed && header & 0x40) {
      need(5);
      const little = view.getUint8(at + 1) === 0;
      const layout: Layout = { global: view.getUint16(at + 2, little), little, size: 0, fields: [] };
      const count = view.getUint8(at + 4);
      at += 5;
      need(count * 3);
      for (let i = 0; i < count; i++, at += 3) {
        const size = view.getUint8(at + 1);
        const type = view.getUint8(at + 2);
        // A field shorter than its type cannot hold a value. A longer one is a list, and the first item is used.
        if (size >= (SIZE[type & 0x1f] ?? Infinity)) layout.fields.push({ num: view.getUint8(at), at: layout.size, type });
        layout.size += size;
      }
      // Developer fields come after the normal ones. Only their length matters here.
      if (header & 0x20) {
        need(1);
        const extra = view.getUint8(at++);
        need(extra * 3);
        for (let i = 0; i < extra; i++, at += 3) layout.size += view.getUint8(at + 1);
      }
      layouts[local] = layout;
      continue;
    }

    const layout = layouts[local];
    if (!layout) throw new ImportError(PROBLEM.damaged);
    need(layout.size);
    const start = at;
    at += layout.size;
    const get = (num: number): number | null => {
      const f = layout.fields.find((x) => x.num === num);
      return f ? readNumber(view, start + f.at, f.type, layout.little) : null;
    };

    const own = get(TIMESTAMP);
    if (own !== null) timestamp = own;
    else if (compressed && timestamp !== null) {
      // The header holds the last five bits of the time. They wrap every 32 seconds.
      timestamp += ((header & 0x1f) - (timestamp & 0x1f)) & 0x1f;
    }
    const t = toMs(timestamp);

    switch (layout.global) {
      case MSG.fileId: out.type = get(0); break;
      case MSG.sport: out.sport = { sport: get(0), subSport: get(1) }; break;
      case MSG.record: {
        const p = newRawPoint();
        const lat = get(0);
        const lon = get(1);
        const height = get(78) ?? get(2);
        p.t = t;
        p.lat = lat === null ? null : lat * DEGREES;
        p.lon = lon === null ? null : lon * DEGREES;
        p.ele = height === null ? null : height / 5 - 500;
        p.hr = get(3);
        p.cad = get(4);
        p.pwr = get(7);
        out.distanceM = hundredth(get(5)) ?? out.distanceM;
        // Records without a place still matter indoors, for the time and heart rate.
        out.points.push(p);
        if (out.points.length > MAX_POINTS) throw new ImportError(PROBLEM.tooLong);
        break;
      }
      case MSG.event: {
        if (get(0) !== EVENT_TIMER || t === null) break;
        const kind = get(1);
        if (TIMER_STOPS.includes(kind)) {
          stoppedAt = t;
          out.breaks.push(t);
        } else if (kind === TIMER_START && stoppedAt !== null) {
          // Anything recorded during the pause stays apart from what follows it.
          if (t > stoppedAt) out.breaks.push(t - 1);
          stoppedAt = null;
        }
        break;
      }
      case MSG.session:
        if (out.sessions.length === MAX_SESSIONS) throw new ImportError(PROBLEM.damaged);
        out.sessions.push({
          startedAt: toMs(get(2)), sport: get(5), subSport: get(6),
          summary: {
            distanceM: hundredth(get(9)) ?? undefined, elapsedS: thousandth(get(7)) ?? undefined,
            movingS: thousandth(get(59)) ?? thousandth(get(8)) ?? undefined,
            climbM: get(22) ?? undefined, avgHr: get(16) ?? undefined,
          },
        });
    }
  }
  return out;
}

const hundredth = (n: number | null) => (n === null ? null : n / 100);
const thousandth = (n: number | null) => (n === null ? null : n / 1000);

/** Null when the app has nothing that fits. */
function sportOf(sport: number | null, sub: number | null): Sport | null {
  if (sport === 21 || sub === 28 || sub === 47) return 'ebike';
  switch (sport) {
    case 1: return sub === 3 ? 'trail_run' : 'run';
    case 2: return sub === 8 || sub === 9 ? 'mountain_ride' : sub === 11 || sub === 46 ? 'gravel_ride' : 'ride';
    case 4: return sub === 1 || sub === 45 ? 'run' : sub === 5 || sub === 6 ? 'ride' : sub === 14 ? 'row' : sub === 27 ? 'walk' : null;
    case 5: return 'swim';
    case 11: return 'walk';
    case 12: case 13: case 14: return 'ski';
    // Rowing, paddling, stand-up paddling, kayaking, rafting
    case 15: case 19: case 37: case 41: case 42: return 'row';
    // Mountaineering, hiking, snowshoeing
    case 16: case 17: case 35: return 'hike';
    case 30: case 33: return 'skate';
    default: return null;
  }
}

function toActivities(f: FitFile): ImportedActivity[] {
  // Points and pauses are normally in order already, but nothing guarantees it.
  const points = f.points.filter((p) => isRealTime(p.t)).sort((a, b) => a.t! - b.t!);
  const breaks = f.breaks.sort((a, b) => a - b);
  const none: Session = { startedAt: null, sport: null, subSport: null, summary: { distanceM: f.distanceM ?? undefined } };
  const sessions = f.sessions.length ? f.sessions.sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0)) : [none];

  let i = 0;
  let k = 0;
  return sessions.flatMap((s, n) => {
    // A triathlon is one file with a session for each part.
    const until = sessions[n + 1]?.startedAt ?? Infinity;
    // Some tools write the same session twice.
    if (s.startedAt === until) return [];
    const track = new TrackBuilder();
    const first = points[i];
    let last = first;
    let hrSum = 0;
    let hrCount = 0;
    for (; i < points.length && points[i]!.t! < until; i++) {
      const p = points[i]!;
      last = p;
      while (k < breaks.length && breaks[k]! < p.t!) { track.startLeg(); k++; }
      if (p.hr) { hrSum += p.hr; hrCount++; }
      track.add(p);
    }
    if (s.sport === SPORT_TRANSITION) return [];
    const spanS = first && last && last !== first ? (last.t! - first.t!) / 1000 : undefined;
    return finishActivity({
      sport: s.sport ? sportOf(s.sport, s.subSport) : sportOf(f.sport?.sport ?? null, f.sport?.subSport ?? null),
      title: null, points: track.points(), startedAt: s.startedAt ?? first?.t ?? null,
      summary: {
        ...s.summary, movingS: s.summary.movingS ?? spanS, elapsedS: s.summary.elapsedS ?? spanS,
        avgHr: s.summary.avgHr ?? (hrCount ? Math.round(hrSum / hrCount) : undefined),
      },
    }) ?? [];
  });
}

export const isFit = (b: Uint8Array, at = 0): boolean =>
  b.length >= at + 12 && b[at]! >= 12 && b[at + 8] === 46 && b[at + 9] === 70 && b[at + 10] === 73 && b[at + 11] === 84; // ".FIT"

export const parseFit = (bytes: Uint8Array): ImportedActivity[] => reading(() => {
  if (!isFit(bytes)) throw new ImportError(PROBLEM.unknown);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const files: FitFile[] = [];
  // Several FIT files can follow each other in one. Each has its own header and checksum.
  for (let at = 0; isFit(bytes, at);) {
    const from = at + bytes[at]!;
    const end = at + bytes[at]! + view.getUint32(at + 4, true);
    if (end + 2 > bytes.length || crc16(bytes, at, end) !== view.getUint16(end, true)) throw new ImportError(PROBLEM.damaged);
    files.push(readMessages(view, from, end));
    at = end + 2;
  }
  // Watches also store planned routes, workouts, and settings as FIT files.
  const found = files.filter((f) => f.type === null || f.type === FILE_TYPE_ACTIVITY).flatMap(toActivities);
  if (!found.length) throw new ImportError(PROBLEM.empty);
  return found;
});
