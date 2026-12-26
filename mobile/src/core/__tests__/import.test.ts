import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { gzipSync, strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getTrack, insertActivity, listActivities } from '../../db/activities';
import { getDb } from '../../db/database';
import { addStretch, stretchEfforts } from '../../db/library';
import { useSettings } from '../../db/settings';
import { exportEverything, fileTitle, shareGpx, shareRouteGpx } from '../../features/exporting';
import { importFromHealth, sendToHealth } from '../../features/health';
import { importFiles } from '../../features/importing';
import { matchActivity, matchStretch } from '../../features/stretches';
import { deriveActivity } from '../activity';
import { WORKOUT } from '../health';
import { toCsv, toGpx } from '../export';
import { distance, encodePolyline } from '../geo';
import {
  importKey, ImportError, listZip, MAX_FILE_BYTES, parseFit, parseGpx, parseTcx, PROBLEM, readActivityFile, readZipEntry,
  type ByteSource,
} from '../import';
import { deriveImported } from '../import/derive';
import { gunzip } from '../import/unpack';
import type { TrackPoint } from '../types';
import { at, rng, steady, T0 } from './helpers';

// ---------------------------------------------------------------- Phone parts, replaced for these tests

const phone = vi.hoisted(() => ({ files: new Map<string, Uint8Array>(), shared: [] as string[] }));

const rn = vi.hoisted(() => ({ Platform: { OS: 'android' as string } }));
vi.mock('react-native', () => rn);
/** A pretend Apple Health. `asked` counts permission sheets. */
const apple = vi.hoisted(() => ({
  workouts: [] as import('../health').HealthWorkout[], saved: [] as import('../health').HealthWorkoutForSaving[],
  asked: 0, since: [] as (number | null)[], broken: new Set<number>(),
}));
vi.mock('../../health/health', () => ({
  health: {
    available: () => true,
    words: { name: 'Apple Health', allow: 'Turn it on.' },
    ask: async () => { apple.asked++; },
    list: async (since: number | null) => {
      apple.since.push(since);
      return apple.workouts.filter((w) => since == null || w.start >= since).map((w, i) => ({
        type: w.type, start: w.start,
        read: async () => { if (apple.broken.has(i)) throw new Error('gone'); return w; },
      }));
    },
    save: async (w: import('../health').HealthWorkoutForSaving) => { apple.saved.push(w); },
  },
}));
vi.mock('expo-sharing', () => ({ isAvailableAsync: async () => true, shareAsync: async (uri: string) => { phone.shared.push(uri); } }));
vi.mock('expo-file-system', () => {
  const join = (parts: (string | { uri: string })[]) => parts.map((p) => (typeof p === 'string' ? p : p.uri)).join('/');
  class File {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) { this.uri = join(parts); }
    get size() { return phone.files.get(this.uri)?.length ?? 0; }
    create() { phone.files.set(this.uri, new Uint8Array(0)); }
    delete() { phone.files.delete(this.uri); }
    async write(text: string) { phone.files.set(this.uri, new TextEncoder().encode(text)); }
    open() {
      const { uri } = this;
      if (!phone.files.has(uri)) throw new Error('No such file');
      return {
        offset: 0, size: phone.files.get(uri)!.length, close() {},
        async readBytes(n: number) { return phone.files.get(uri)!.slice(this.offset, this.offset + n); },
        writeBytesSync(b: Uint8Array) { phone.files.set(uri, new Uint8Array([...phone.files.get(uri)!, ...b])); },
      };
    }
  }
  class Directory extends File { exists = false; }
  return { File, Directory, FileMode: { ReadOnly: 'r', WriteOnly: 'w' }, Paths: { cache: { uri: 'file:///cache' } } };
});
/** The app's real SQL, run by the SQLite that comes with Node. */
vi.mock('expo-sqlite', () => ({
  openDatabaseAsync: async () => {
    const db = new DatabaseSync(':memory:');
    const plain = (r: Record<string, unknown> | undefined) => (r ? { ...r } : null);
    return {
      execAsync: async (sql: string) => { db.exec(sql); },
      runAsync: async (sql: string, args: SQLInputValue[] = []) => db.prepare(sql).run(...args),
      getAllAsync: async (sql: string, args: SQLInputValue[] = []) => db.prepare(sql).all(...args).map(plain),
      getFirstAsync: async (sql: string, args: SQLInputValue[] = []) => plain(db.prepare(sql).get(...args)),
    };
  },
}));

// ---------------------------------------------------------------- Writers

const iso = (t: number) => new Date(t).toISOString();
const why = (run: () => unknown): string => {
  let result: unknown;
  try {
    result = run();
  } catch (e) {
    expect(e).toBeInstanceOf(ImportError);
    return (e as Error).message;
  }
  throw new Error(`Expected an ImportError, got ${JSON.stringify(result).slice(0, 200)}`);
};

/** Checksum written from the definition, bit by bit, so it does not share a mistake with the reader's table. */
function crc(bytes: readonly number[]): number {
  let c = 0;
  for (const b of bytes) {
    c ^= b;
    for (let i = 0; i < 8; i++) c = c & 1 ? (c >> 1) ^ 0xa001 : c >> 1;
  }
  return c;
}

const TYPES = {
  enum: [0x00, 1], uint8: [0x02, 1], uint16: [0x84, 2], sint32: [0x85, 4], uint32: [0x86, 4], string: [0x07, 1], uint64: [0x8f, 8],
} as const;
type FieldDef = [num: number, type: keyof typeof TYPES, count?: number];

class FitWriter {
  body: number[] = [];
  private defs = new Map<number, { fields: FieldDef[]; big: boolean; extra: number }>();

  define(local: number, global: number, fields: FieldDef[], o: { big?: boolean; dev?: number[] } = {}): this {
    const big = !!o.big;
    const number = big ? [global >> 8, global & 255] : [global & 255, global >> 8];
    this.body.push(0x40 | (o.dev ? 0x20 : 0) | local, 0, big ? 1 : 0, ...number, fields.length);
    for (const [num, type, n = 1] of fields) this.body.push(num, TYPES[type][1] * n, TYPES[type][0]);
    if (o.dev) this.body.push(o.dev.length, ...o.dev.flatMap((size, i) => [i, size, 0]));
    this.defs.set(local, { fields, big, extra: (o.dev ?? []).reduce((a, b) => a + b, 0) });
    return this;
  }
  data(local: number, values: number[], header = local): this {
    const { fields, big, extra } = this.defs.get(local)!;
    this.body.push(header);
    fields.forEach(([, type, n = 1], f) => {
      const [, size] = TYPES[type];
      const v = new DataView(new ArrayBuffer(size));
      const value = values[f] ?? 0;
      if (size === 1) v.setUint8(0, value & 255);
      else if (size === 2) v.setUint16(0, value & 0xffff, !big);
      else if (size === 4) v.setUint32(0, value >>> 0, !big);
      for (let k = 0; k < n; k++) for (let i = 0; i < size; i++) this.body.push(v.getUint8(i));
    });
    for (let i = 0; i < extra; i++) this.body.push(0xee);
    return this;
  }
  /** Compressed header: two bits of message number, five bits of time. */
  short(local: number, seconds: number, values: number[]): this {
    return this.data(local, values, 0x80 | (local << 5) | (seconds & 31));
  }
  done(headerSize: 12 | 14 = 14): Uint8Array {
    const n = this.body.length;
    const head = [headerSize, 0x20, 0x54, 0x08, n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24, 0x2e, 0x46, 0x49, 0x54];
    if (headerSize === 14) {
      const h = crc(head);
      head.push(h & 255, h >> 8);
    }
    const all = [...head, ...this.body];
    const c = crc(all);
    return Uint8Array.from([...all, c & 255, c >> 8]);
  }
}

const fitTime = (t: number) => Math.round(t / 1000) - 631_065_600;
const semi = (deg: number) => Math.round((deg * 2 ** 31) / 180);
const RECORD: FieldDef[] = [[253, 'uint32'], [0, 'sint32'], [1, 'sint32'], [2, 'uint16'], [3, 'uint8'], [4, 'uint8'], [7, 'uint16']];
const record = (p: TrackPoint) => [
  fitTime(p.t), semi(p.lat), semi(p.lon), p.ele == null ? 0xffff : Math.round((p.ele + 500) * 5), p.hr ?? 255, p.cad ?? 255, p.pwr ?? 0xffff,
];
/** Time, start, sport, sub-sport, elapsed ms, timer ms, distance cm, average heart rate, climb m */
const SESSION: FieldDef[] = [
  [253, 'uint32'], [2, 'uint32'], [5, 'enum'], [6, 'enum'], [7, 'uint32'], [8, 'uint32'], [9, 'uint32'], [16, 'uint8'], [22, 'uint16'],
];
const EVENT: FieldDef[] = [[253, 'uint32'], [0, 'enum'], [1, 'enum']];

function fitOf(points: TrackPoint[], o: { sport?: number; sub?: number; big?: boolean; header?: 12 | 14 } = {}): Uint8Array {
  const [first, last] = [points[0]!, points[points.length - 1]!];
  const w = new FitWriter().define(0, 0, [[0, 'enum'], [4, 'uint32']]).data(0, [4, fitTime(first.t)]).define(1, 20, RECORD, o);
  for (const p of points) w.data(1, record(p));
  if (o.sport !== undefined) {
    const ms = last.t - first.t;
    w.define(2, 18, SESSION, o).data(2, [fitTime(last.t), fitTime(first.t), o.sport, o.sub ?? 0, ms, ms, 0xffffffff, 255, 0xffff]);
  }
  return w.done(o.header);
}

const gpx = (body: string) => `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1">${body}</gpx>`;
const heart = (p: TrackPoint) => (p.hr ? `<extensions><hr>${p.hr}</hr></extensions>` : '');
const trkpt = (p: TrackPoint, extra = heart(p)) =>
  `<trkpt lat="${p.lat}" lon="${p.lon}">${p.ele == null ? '' : `<ele>${p.ele}</ele>`}<time>${iso(p.t)}</time>${extra}</trkpt>`;
const seg = (pts: TrackPoint[], extra?: string) => `<trkseg>${pts.map((p) => trkpt(p, extra)).join('\n')}</trkseg>`;

const near = (a: TrackPoint[], b: TrackPoint[], m: number) => {
  expect(a).toHaveLength(b.length);
  a.forEach((p, i) => {
    expect(p.t).toBe(b[i]!.t);
    expect(p.leg).toBe(b[i]!.leg);
    expect(distance(p, b[i]!)).toBeLessThan(m);
  });
};

// ---------------------------------------------------------------- Tests

describe('GPX', () => {
  it('reads tracks, segments, titles, and sensors from any maker', () => {
    const garmin = '<extensions><ns3:TrackPointExtension xmlns:ns3="x"><ns3:hr>140</ns3:hr><ns3:cad>85</ns3:cad></ns3:TrackPointExtension></extensions>';
    const other = '<extensions><power>210</power><gpxdata:hr>150</gpxdata:hr></extensions>';
    const text = gpx(`<metadata><name>File</name></metadata><trk><name><![CDATA[Tom & Ann's]]> &lt;run&gt; &#128512;</name><type>running</type>
      ${seg(steady(20, 3, { ele: (i) => 10 + i }), garmin)}${seg(steady(20, 3, { fromM: 60, fromS: 300 }), other)}</trk>`);
    const [a, ...more] = parseGpx(text);
    expect(more).toEqual([]);
    expect(a).toMatchObject({ sport: 'run', title: "Tom & Ann's <run> \u{1F600}", startedAt: T0 });
    expect(a!.guessedSport).toBeUndefined();
    expect(a!.points).toHaveLength(42);
    expect(a!.points[5]).toMatchObject({ t: T0 + 5000, ele: 15, hr: 140, cad: 85, leg: 0 });
    expect(a!.points[21]).toMatchObject({ hr: 150, pwr: 210, leg: 1 });
  });
  it('reads GPX 1.0, prefixed tags, single quotes, comments, and a byte order mark', () => {
    const p = steady(3, 3);
    const points = p.map((q) => `<g:trkpt lon='${q.lon}' note='x > y' lat='${q.lat}'><g:time>${iso(q.t)}</g:time><g:speed>3</g:speed></g:trkpt>`);
    const a = parseGpx(`\uFEFF  <?xml version='1.0'?><!-- a > b --><g:gpx version='1.0' xmlns:g='http://www.topografix.com/GPX/1/0'>
      <g:name>Old</g:name><g:trk><g:trkseg>${points.join('')}</g:trkseg></g:trk></g:gpx>`)[0]!;
    expect(a.title).toBe('Old');
    near(a.points, p, 0.01);
  });
  it('joins tracks from one outing and separates the rest', () => {
    const one = steady(100, 3);
    const two = steady(100, 3, { fromM: 300, fromS: 1200 });
    const next = steady(100, 3, { fromS: 86_400 });
    const list = parseGpx(gpx([one, two, next].map((p) => `<trk>${seg(p)}</trk>`).join('')));
    expect(list.map((a) => a.points.length)).toEqual([202, 101]);
    expect(list[0]!.points[101]!.leg).toBe(1);
    const mixed = gpx(`<trk><type>cycling</type>${seg(one)}</trk><trk><type>running</type>${seg(two)}</trk>`);
    expect(parseGpx(mixed).map((a) => a.sport)).toEqual(['ride', 'run']);
  });
  it('drops bad points, sorts, and never repeats a time', () => {
    const p = steady(10, 3);
    const time = '<time>2026-06-01T07:00:03Z</time>';
    const bad = [
      `<trkpt lat="91" lon="0">${time}</trkpt>`, `<trkpt lat="0x10" lon="0">${time}</trkpt>`, `<trkpt lat="0" lon="0">${time}</trkpt>`,
      `<trkpt lat="" lon="1">${time}</trkpt>`, `<trkpt lon="1">${time}</trkpt>`, '<trkpt lat="51.5" lon="-0.12"/>',
      '<trkpt lat="51.5" lon="-0.12"><time>1970-01-01T00:00:00Z</time></trkpt>', '<trkpt lat="51.5" lon="-0.12"><time>yesterday</time></trkpt>',
    ];
    const mixed = [p[4]!, p[0]!, p[2]!, p[2]!, p[1]!, p[3]!, ...p.slice(5)];
    const a = parseGpx(gpx(`<trk><trkseg>${bad.join('')}${mixed.map((q) => trkpt(q)).join('')}</trkseg></trk>`))[0]!;
    near(a.points, p, 0.01);
  });
  it('reads times with a zone, with fractions, and without either', () => {
    const times = ['2026-06-01T09:00:00+02:00', '2026-06-01T07:00:01.25Z', '2026-06-01T07:00:02', '2026-06-01T02:00:03.5000000-0500'];
    const points = times.map((t, i) => `<trkpt lat="${51 + i / 1e4}" lon="0.1"><time>${t}</time></trkpt>`);
    const a = parseGpx(gpx(`<trk><trkseg>${points.join('')}</trkseg></trk>`))[0]!;
    expect(a.points.map((p) => p.t - T0)).toEqual([0, 1250, 2000, 3500]);
  });
  it('explains files it cannot use', () => {
    expect(why(() => parseGpx(gpx('<rte><rtept lat="1" lon="1"/><rtept lat="2" lon="2"/></rte>')))).toBe(PROBLEM.noTimes);
    expect(why(() => parseGpx(gpx('<trk><trkseg><trkpt lat="1" lon="1"/><trkpt lat="2" lon="2"/></trkseg></trk>')))).toBe(PROBLEM.noTimes);
    expect(why(() => parseGpx(gpx('')))).toBe(PROBLEM.empty);
    expect(why(() => parseGpx('<kml></kml>'))).toBe(PROBLEM.unknown);
    expect(why(() => parseGpx('hello'))).toBe(PROBLEM.unknown);
  });
  it('notices every kind of cut or broken file', () => {
    const text = gpx(`<trk><name>Run</name>${seg(steady(30, 3, { ele: () => 5 }))}</trk>`);
    for (let i = 1; i < text.length; i += 7) why(() => parseGpx(text.slice(0, i)));
    why(() => parseGpx(text.replace('</trkseg>', '')));
    why(() => parseGpx(text.replace(/lat="/g, 'lat=')));
  });
});

describe('hostile XML', () => {
  it('refuses entities instead of expanding them', () => {
    const more = Array.from({ length: 9 }, (_, i) => `<!ENTITY ${'bcdefghij'[i]} "${`&${'abcdefghi'[i]};`.repeat(10)}">`).join('');
    const bomb = `<?xml version="1.0"?><!DOCTYPE gpx [<!ENTITY a "aaaaaaaaaa">${more}]><gpx><trk><name>&j;</name></trk></gpx>`;
    const started = performance.now();
    why(() => parseGpx(bomb));
    expect(performance.now() - started).toBeLessThan(100);
  });
  it('handles strange names, deep nesting, and odd text without trouble', () => {
    const odd = '<extensions><constructor>7</constructor><toString>1</toString></extensions>';
    const a = parseGpx(gpx(`<__proto__><polluted>1</polluted></__proto__><trk><name>&#0;&#x110000;&bad; ok</name>${seg(steady(3, 3), odd)}</trk>`))[0]!;
    expect(a.title).toBe('&bad; ok');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    why(() => parseGpx('<gpx>' + '<a>'.repeat(100_000)));
  });
  it('stays fast on input made to be slow', () => {
    const big = 2_000_000;
    const started = performance.now();
    for (const text of [
      '<gpx ' + 'a'.repeat(big), '<gpx ' + 'lat='.repeat(big / 4) + '>', `<gpx><trkpt lat${' '.repeat(big)}x></trkpt></gpx>`,
      `<gpx><trk><trkseg><trkpt ${'lat '.repeat(big / 4)}></trkpt></trkseg></trk></gpx>`,
      '<gpx>' + '<'.repeat(big), '<gpx>' + '&'.repeat(big), '<gpx><trk><name>' + '&#'.repeat(big / 2) + '</name></trk></gpx>',
      `<gpx><trk><trkseg><trkpt lat="${'1'.repeat(big)}" lon="1"/></trkseg></trk></gpx>`, '<gpx>' + '<!--'.repeat(big / 4),
    ]) why(() => readActivityFile('x.gpx', strToU8(text)));
    expect(performance.now() - started).toBeLessThan(3000);
  });
});

describe('TCX', () => {
  const tp = (p: TrackPoint, place = true) => `<Trackpoint><Time>${iso(p.t)}</Time>
    ${place ? `<Position><LatitudeDegrees>${p.lat}</LatitudeDegrees><LongitudeDegrees>${p.lon}</LongitudeDegrees></Position>` : ''}
    <AltitudeMeters>12.5</AltitudeMeters><DistanceMeters>9</DistanceMeters><HeartRateBpm xsi:type="x"><Value>${p.hr ?? 130}</Value></HeartRateBpm>
    <Cadence>80</Cadence><Extensions><TPX xmlns="y"><Speed>3</Speed><Watts>200</Watts></TPX></Extensions></Trackpoint>`;
  const track = (pts: TrackPoint[], place = true) => `<Track>${pts.map((p) => tp(p, place)).join('')}</Track>`;
  const lap = (tracks: string, start: number, s = 100, m = 300) => `<Lap StartTime="${iso(start)}"><TotalTimeSeconds>${s}</TotalTimeSeconds>
    <DistanceMeters>${m}</DistanceMeters><AverageHeartRateBpm><Value>200</Value></AverageHeartRateBpm>${tracks}</Lap>`;
  const tcx = (body: string) => `<?xml version="1.0"?><TrainingCenterDatabase xmlns="z"><Activities>${body}</Activities></TrainingCenterDatabase>`;

  it('keeps going at a lap, and starts a new leg at a pause', () => {
    const a = steady(100, 3);
    const b = steady(50, 3, { fromM: 303, fromS: 101 });
    const c = steady(50, 3, { fromM: 460, fromS: 400 });
    const [x, ...more] = parseTcx(tcx(`<Activity Sport="Biking"><Id>1</Id>${lap(track(a), T0)}${lap(track(b) + track(c), T0 + 101_000)}</Activity>`));
    expect(more).toEqual([]);
    expect(x).toMatchObject({ sport: 'ride', title: null, startedAt: T0, summary: { distanceM: 600, movingS: 200, elapsedS: 450, avgHr: 130 } });
    expect(x!.points.map((p) => p.leg)).toEqual([...[...a, ...b].map(() => 0), ...c.map(() => 1)]);
    expect(x!.points[0]).toMatchObject({ ele: 12.5, hr: 130, cad: 80, pwr: 200 });
  });
  it('keeps an indoor activity by its totals', () => {
    const text = tcx(`<Activity Sport="Running">${lap(track(steady(600, 3, { hr: 150 }), false), T0, 600, 1800)}</Activity>`);
    expect(parseTcx(text)).toEqual([
      { sport: 'run', title: null, startedAt: T0, points: [], summary: { distanceM: 1800, movingS: 600, elapsedS: 600, avgHr: 150 } },
    ]);
  });
  it('reads each part of a multisport session, and guesses an unnamed sport', () => {
    const part = (sport: string, from: number, v: number) =>
      `<Activity Sport="${sport}">${lap(track(steady(200, v, { fromS: from })), T0 + from * 1000)}</Activity>`;
    const list = parseTcx(tcx(`<MultiSportSession><FirstSport>${part('Other', 0, 9)}</FirstSport><NextSport>${part('Running', 300, 3)}</NextSport></MultiSportSession>`));
    expect(list.map((a) => [a.sport, a.guessedSport])).toEqual([['ride', true], ['run', undefined]]);
  });
  it('explains a planned route, and notices a cut file', () => {
    const course = '<TrainingCenterDatabase><Courses><Course><Track></Track></Course></Courses></TrainingCenterDatabase>';
    expect(why(() => parseTcx(course))).toBe(PROBLEM.noTimes);
    const text = tcx(`<Activity Sport="Running">${lap(track(steady(20, 3)), T0)}</Activity>`);
    for (let i = 1; i < text.length; i += 11) why(() => parseTcx(text.slice(0, i)));
  });
});

describe('FIT', () => {
  const run = steady(300, 3, { hr: 150, ele: (i) => 20 + i / 10 });

  it('uses the checksum from the FIT protocol (CRC-16/ARC, published check value)', () => {
    expect(crc([...'123456789'].map((c) => c.charCodeAt(0)))).toBe(0xbb3d);
  });
  it.each([[14, false], [12, false], [14, true]] as const)('reads positions, height, and heart rate (header %i, big endian %s)', (header, big) => {
    const a = parseFit(fitOf(run, { sport: 1, header, big }))[0]!;
    expect(a).toMatchObject({ sport: 'run', startedAt: T0, summary: { movingS: 300, elapsedS: 300 } });
    near(a.points, run, 0.02);
    expect(a.points[100]!.ele).toBeCloseTo(30, 1);
    expect(a.points[100]!.hr).toBe(150);
    expect(a.points[100]!.cad).toBeUndefined();
    expect(a.points[100]!.pwr).toBeUndefined();
  });
  it('skips developer fields and types it does not know', () => {
    const w = new FitWriter().define(3, 20, [
      [5, 'uint32'], [200, 'string', 9], [201, 'uint64'], [253, 'uint32'], [0, 'sint32'], [1, 'sint32'], [87, 'uint16', 3], [3, 'uint8'],
    ], { dev: [4, 1, 7] });
    run.forEach((p, i) => w.data(3, [i * 300, 65, 0, fitTime(p.t), semi(p.lat), semi(p.lon), 1, 99]));
    const a = parseFit(w.done())[0]!;
    near(a.points, run, 0.02);
    expect(a.points[7]!.hr).toBe(99);
    expect(a.summary!.distanceM).toBeCloseTo(900, 0);
  });
  it('reads times packed into message headers, past the point where they wrap', () => {
    const w = new FitWriter().define(0, 20, [[253, 'uint32'], [0, 'sint32'], [1, 'sint32']]).define(2, 20, [[0, 'sint32'], [1, 'sint32']]);
    const pts = run.filter((_, i) => i % 7 === 0);
    pts.forEach((p, i) => (i === 0
      ? w.data(0, [fitTime(p.t), semi(p.lat), semi(p.lon)])
      : w.short(2, fitTime(p.t), [semi(p.lat), semi(p.lon)])));
    near(parseFit(w.done())[0]!.points, pts, 0.02);
  });
  it('prefers the more exact height, and drops values marked as missing', () => {
    const w = new FitWriter().define(0, 20, [...RECORD, [78, 'uint32']]);
    run.slice(0, 4).forEach((p, i) => w.data(0, [...record(p), i === 3 ? 0xffffffff : (123.4 + 500) * 5]));
    // No position, and a time counted from when the device was switched on.
    w.data(0, [fitTime(T0 + 4000), 0x7fffffff, 0x7fffffff]).data(0, [5, semi(51), semi(0.1)]);
    const { points } = parseFit(w.done())[0]!;
    expect(points).toHaveLength(4);
    expect(points[0]!.ele).toBeCloseTo(123.4, 5);
    expect(points[3]!.ele).toBeCloseTo(20.4, 5);
  });
  it('starts a new leg where the timer was stopped', () => {
    const later = steady(100, 3, { fromM: 1000, fromS: 900 });
    const w = new FitWriter().define(1, 20, RECORD).define(2, 21, EVENT).data(2, [fitTime(T0), 0, 0]);
    for (const p of run) w.data(1, record(p));
    w.data(2, [fitTime(run[300]!.t), 0, 4]).data(2, [fitTime(later[0]!.t), 0, 0]);
    for (const p of later) w.data(1, record(p));
    w.data(2, [fitTime(later[100]!.t), 0, 9]);
    expect(parseFit(w.done())[0]!.points.map((p) => p.leg)).toEqual([...run.map(() => 0), ...later.map(() => 1)]);
  });
  it.each([
    [2, 8, 'mountain_ride'], [2, 46, 'gravel_ride'], [21, 0, 'ebike'], [1, 3, 'trail_run'], [17, 0, 'hike'], [5, 17, 'swim'],
    [4, 6, 'ride'], [12, 0, 'ski'], [30, 0, 'skate'], [41, 0, 'row'],
  ])('knows sport %i, %i', (sport, sub, want) => {
    const a = parseFit(fitOf(run, { sport, sub }))[0]!;
    expect([a.sport, a.guessedSport]).toEqual([want, undefined]);
  });
  it('guesses a sport it has no match for', () => {
    expect(parseFit(fitOf(run, { sport: 25 }))[0]).toMatchObject({ sport: 'run', guessedSport: true });
    expect(parseFit(fitOf(steady(300, 1.3)))[0]).toMatchObject({ sport: 'walk', guessedSport: true });
  });
  it('keeps an indoor activity by its totals', () => {
    const w = new FitWriter().define(0, 20, [[253, 'uint32'], [3, 'uint8']]).define(1, 18, SESSION);
    for (let i = 0; i <= 60; i++) w.data(0, [fitTime(T0 + i * 10_000), 140]);
    w.data(1, [fitTime(T0 + 600_000), fitTime(T0), 1, 1, 610_000, 600_000, 200_000, 255, 12]);
    expect(parseFit(w.done())).toEqual([{
      sport: 'run', title: null, startedAt: T0, points: [], summary: { distanceM: 2000, movingS: 600, elapsedS: 610, climbM: 12, avgHr: 140 },
    }]);
  });
  it('splits a triathlon into its sports and leaves out the changes between them', () => {
    const parts = [[5, 1.2, 0], [3, 0.5, 400], [2, 9, 500], [1, 3, 1000]] as const;
    const w = new FitWriter().define(1, 20, RECORD).define(2, 18, SESSION);
    for (const [, v, from] of parts) for (const p of steady(90, v, { fromS: from })) w.data(1, record(p));
    for (const [sport, , from] of parts) {
      w.data(2, [fitTime(T0 + 2_000_000), fitTime(T0 + from * 1000), sport, 0, 90_000, 90_000, 0xffffffff, 255, 0xffff]);
    }
    expect(parseFit(w.done()).map((a) => [a.sport, a.startedAt - T0, a.points.length]))
      .toEqual([['swim', 0, 91], ['ride', 500_000, 91], ['run', 1_000_000, 91]]);
  });
  it('reads files joined together, and a file inside a larger buffer', () => {
    const a = fitOf(run, { sport: 1 });
    const b = fitOf(steady(50, 8, { fromS: 7200 }), { sport: 2, header: 12 });
    const both = new Uint8Array(a.length + b.length + 5);
    both.set(a, 3);
    both.set(b, 3 + a.length);
    expect(parseFit(both.subarray(3)).map((x) => x.sport)).toEqual(['run', 'ride']);
  });
  it('turns away routes and settings that watches also store', () => {
    const w = new FitWriter().define(0, 0, [[0, 'enum']]).data(0, [6]).define(1, 20, RECORD);
    for (const p of run) w.data(1, record(p));
    expect(why(() => parseFit(w.done()))).toBe(PROBLEM.empty);
    expect(why(() => parseFit(new FitWriter().done()))).toBe(PROBLEM.empty);
  });
  it('notices every cut and every changed byte', () => {
    const file = fitOf(run.slice(0, 20), { sport: 1 });
    for (let i = 0; i < file.length; i++) why(() => parseFit(file.slice(0, i)));
    for (let i = 0; i < file.length; i++) {
      const bad = file.slice();
      bad[i] = bad[i]! ^ 0x15;
      why(() => parseFit(bad));
    }
  });
  it('survives nonsense that has a valid checksum', () => {
    const r = rng(42);
    const started = performance.now();
    for (let n = 0; n < 1500; n++) {
      const w = new FitWriter();
      if (n % 2) w.define(1, 20, RECORD);
      for (let i = 0; i < 300; i++) w.body.push(n % 2 && i % 25 === 0 ? 1 : Math.floor(r() * 256));
      try { parseFit(w.done()); } catch (e) { expect(e).toBeInstanceOf(ImportError); }
    }
    expect(performance.now() - started).toBeLessThan(5000);
  });
});

describe('any file', () => {
  const pts = steady(200, 3, { hr: 140 });
  const xml = strToU8(gpx(`<trk>${seg(pts)}</trk>`));

  it('goes by what is inside, not by the name', () => {
    expect(readActivityFile('photo.jpg', fitOf(pts, { sport: 1 }))[0]!.points).toHaveLength(201);
    expect(readActivityFile('ride.fit', xml)[0]!.points).toHaveLength(201);
    expect(readActivityFile('', gzipSync(fitOf(pts)))[0]!.points).toHaveLength(201);
    expect(readActivityFile('run.gpx.gz', gzipSync(xml))[0]!.points).toHaveLength(201);
  });
  it('explains what is wrong', () => {
    expect(why(() => readActivityFile('a.pdf', strToU8('%PDF-1.7')))).toBe(PROBLEM.unknown);
    expect(why(() => readActivityFile('a.fit', strToU8('rubbish')))).toBe(PROBLEM.damaged);
    expect(why(() => readActivityFile('a.gpx', new Uint8Array(0)))).toBe('This file is empty.');
    expect(why(() => readActivityFile('a.gpx', new Uint8Array(MAX_FILE_BYTES + 1)))).toBe(PROBLEM.tooLarge);
    expect(why(() => readActivityFile('a.gz', gzipSync(gzipSync(xml))))).toBe(PROBLEM.unknown);
  });
  // Unpacking past the limit can take several seconds on a busy computer.
  it('stops unpacking at the limit, and notices a cut .gz', () => {
    const bomb = gzipSync(new Uint8Array(MAX_FILE_BYTES + 10_000_000));
    expect(bomb.length).toBeLessThan(100_000);
    expect(why(() => readActivityFile('a.gpx.gz', bomb))).toBe(PROBLEM.tooLarge);
    const packed = gzipSync(xml);
    expect(gunzip(packed)).toEqual(xml);
    for (const n of [2, 5, 10, 12, 100, packed.length >> 1, packed.length - 20]) why(() => readActivityFile('a.gpx.gz', packed.slice(0, n)));
  }, 20_000);
  it('reads accents in older files', () => {
    const body = `<gpx version="1.0"><trk><name>Zürich Café</name>${seg(pts)}</trk></gpx>`;
    expect(readActivityFile('a.gpx', strToU8(`<?xml version="1.0" encoding="ISO-8859-1"?>${body}`, true))[0]!.title).toBe('Zürich Café');
    expect(readActivityFile('a.gpx', strToU8(`<?xml version="1.0" encoding="UTF-8"?>${body}`))[0]!.title).toBe('Zürich Café');
  });
  it('gives the same key to the same activity as GPX and as FIT', () => {
    const track = steady(1234, 3.1);
    const fromGpx = parseGpx(gpx(`<trk>${seg(track)}</trk>`))[0]!;
    expect(importKey(fromGpx)).toBe(`${T0 / 60_000}:38`);
    expect(importKey(parseFit(fitOf(track, { sport: 1 }))[0]!)).toBe(importKey(fromGpx));
    expect(importKey({ ...fromGpx, startedAt: T0 + 120_000 })).not.toBe(importKey(fromGpx));
    expect(importKey({ startedAt: T0, points: [], summary: { distanceM: 3830 } })).toBe(importKey(fromGpx));
  });
  it('reads an 8 hour file in reasonable time', () => {
    const long = Array.from({ length: 28_800 }, (_, i): TrackPoint => ({ t: T0 + i * 1000, ...at(i * 3), leg: 0, ele: 5 }));
    const extra = '<extensions><a:TPX><a:hr>120</a:hr><a:cad>80</a:cad></a:TPX></extensions>';
    const text = strToU8(gpx(`<trk>${seg(long, extra)}</trk>`));
    const started = performance.now();
    expect(readActivityFile('long.gpx', text)[0]!.points).toHaveLength(28_800);
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

describe('export', () => {
  const pts: TrackPoint[] = [
    ...steady(50, 3, { hr: 141, ele: (i) => 10 + i / 10 }).map((p, i) => ({ ...p, cad: i, pwr: 200 + i })),
    ...steady(50, 3, { fromM: 200, fromS: 500, leg: 1 }),
  ];
  const { activity } = deriveActivity(pts, { sport: 'gravel_ride', source: 'recorded', now: T0, title: `<"Tom" & 'Ann'>\u0007 ü`, notes: 'a < b' });

  it('comes back the same', () => {
    const text = toGpx(activity, pts);
    const [a, ...more] = parseGpx(text);
    expect(more).toEqual([]);
    expect(a).toMatchObject({ sport: 'gravel_ride', title: `<"Tom" & 'Ann'> ü`, startedAt: T0 });
    near(a!.points, pts, 0.1);
    expect(a!.points[7]).toMatchObject({ ele: 10.7, hr: 141, cad: 7, pwr: 207 });
    expect(a!.points[60]!.hr).toBeUndefined();
    expect(text.match(/<trkseg>/g)).toHaveLength(2);
    expect(text).toContain('xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1"');
    expect(toGpx(activity, [])).not.toContain('trkseg');
  });
  it('never lets a title become a spreadsheet formula', () => {
    const text = (title: string) => toCsv([{ ...activity, title, notes: '' }], () => null);
    for (const bad of ['=1+1', '+1', '-1', '@SUM(A1)', '\t=1', '  =cmd|x', '\r=1']) expect(text(bad)).toContain(`,"'${bad}",`);
    expect(text('Run, "fast"')).toContain(',"Run, ""fast""",');
    expect(text('Two\nlines')).toContain(',"Two\nlines",');
    expect(text('Easy run')).toContain(',Easy run,Gravel ride,');
  });
  it('names files so that every system accepts them', () => {
    const t = new Date(2026, 5, 1, 8).getTime();
    expect(fileTitle({ startedAt: t, title: 'Köln: a/b\\c?*' })).toBe('2026-06-01 Köln a b c');
    expect(fileTitle({ startedAt: t, title: '../..' })).toBe(`2026-06-01 ${t}`);
  });
});

describe('zip', () => {
  const source = (b: Uint8Array): ByteSource => ({ size: b.length, read: async (from, n) => b.slice(from, from + n) });
  const xml = strToU8(gpx(`<trk>${seg(steady(50, 3))}</trk>`));

  it('finds activity files in any folder and nothing else', async () => {
    const src = source(zipSync({
      'export/activities/1.gpx': xml, 'export/activities/2.FIT.gz': [gzipSync(xml), { level: 0 }], 'photos/a.jpg': new Uint8Array(9),
      '__MACOSX/export/._1.gpx': new Uint8Array(3), 'export/notes.csv': strToU8('a'), 'Läufe/3.tcx': xml,
    }));
    const list = await listZip(src);
    expect(list.map((e) => e.name)).toEqual(['export/activities/1.gpx', 'export/activities/2.FIT.gz', 'Läufe/3.tcx']);
    expect(await readZipEntry(src, list[0]!)).toEqual(xml);
    expect(readActivityFile('2.FIT.gz', await readZipEntry(src, list[1]!))[0]!.points).toHaveLength(51);
  });
  it('stops at the limit whatever size the zip claims', async () => {
    const src = source(zipSync({ 'bomb.gpx': new Uint8Array(5_000_000) }));
    const [e] = await listZip(src);
    await expect(readZipEntry(src, e!, 1_000_000)).rejects.toThrow(PROBLEM.tooLarge);
  });
  it('never fails with anything but an explanation', async () => {
    const zip = zipSync({ 'a.gpx': xml, 'b.gpx': xml });
    const r = rng(5);
    for (let n = 0; n < 400; n++) {
      const bad = n % 2 ? zip.slice(0, Math.floor(r() * zip.length)) : zip.slice();
      for (let k = 0; k < 3 && bad.length; k++) bad[Math.floor(r() * bad.length)] = Math.floor(r() * 256);
      try {
        for (const e of await listZip(source(bad))) await readZipEntry(source(bad), e, 1_000_000);
      } catch (e) {
        expect(e).toBeInstanceOf(ImportError);
      }
    }
  });
});

describe('importing and exporting on the phone', () => {
  const put = (name: string, bytes: Uint8Array) => {
    phone.files.set(`file:///${name}`, bytes);
    return { uri: `file:///${name}`, name };
  };
  const run = steady(1200, 3, { hr: 150 });
  const body = (pts: TrackPoint[], name = '', type = 'running') => strToU8(gpx(`<trk><name>${name}</name><type>${type}</type>${seg(pts)}</trk>`));

  beforeEach(async () => {
    phone.files.clear();
    phone.shared.length = 0;
    const db = await getDb();
    for (const table of ['activity', 'stretch']) await db.runAsync(`DELETE FROM ${table}`);
    useSettings.setState({ maxHr: 190, restHr: 50 });
  });

  it('adds good files, skips what is already here, and explains the rest', async () => {
    const seen: string[] = [];
    const r = await importFiles([
      put('a.gpx', body(run, 'First')), put('bad.gpx', strToU8('<gpx><trk>')), put('same.fit', fitOf(run, { sport: 1 })),
      'file:///missing%20one.gpx', put('b.gpx', body(steady(600, 8, { fromS: 90_000 }), '', '')),
    ], (p) => seen.push(`${p.done}/${p.total}`));
    expect(r).toEqual({
      added: 2, duplicates: 1, guessed: 1, stopped: false,
      failed: [{ name: 'bad.gpx', reason: PROBLEM.damaged }, { name: 'missing one.gpx', reason: expect.stringContaining('could not be opened') }],
    });
    expect(seen).toEqual(['0/5', '1/5', '2/5', '4/5', '5/5']);
    const [second, first] = await listActivities();
    expect(first).toMatchObject({ title: 'First', sport: 'run', source: 'imported', privacy: 'private', avgHr: 150, importKey: `${T0 / 60_000}:36` });
    expect(first!.load).toBeGreaterThan(0);
    expect(first!.distanceM).toBeCloseTo(3600, -2);
    expect(second!.sport).toBe('ride');
    expect((await getTrack(first!.id)).points).toHaveLength(1201);
  });
  it('recognises an activity that was recorded in this app', async () => {
    const d = deriveActivity(run, { sport: 'run', source: 'recorded', now: T0 });
    await insertActivity(d.activity, run, d.efforts);
    expect(await importFiles([put('a.gpx', strToU8(toGpx(d.activity, run)))])).toMatchObject({ added: 0, duplicates: 1 });
    // The same minute, but clearly another activity.
    expect(await importFiles([put('b.gpx', body(steady(100, 3)))])).toMatchObject({ added: 1 });
  });
  it('reads a whole zip, and stops between files when asked', async () => {
    const files = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`export/${i}.gpx`, body(steady(300, 3, { fromS: i * 90_000 }))]));
    const zip = put('all.zip', zipSync({ ...files, 'export/broken.fit': strToU8('no'), 'photo.jpg': new Uint8Array(50) }));
    let asked = 0;
    expect(await importFiles([zip], undefined, () => ++asked > 3)).toMatchObject({ added: 2, stopped: true });
    expect(await importFiles([zip])).toMatchObject({
      added: 4, duplicates: 2, stopped: false, failed: [{ name: 'broken.fit', reason: PROBLEM.damaged }],
    });
    expect(await importFiles([put('none.zip', zipSync({ 'a.txt': strToU8('a') }))])).toMatchObject({
      added: 0, failed: [{ name: 'none.zip', reason: 'There are no GPX, TCX or FIT files in this zip.' }],
    });
  });
  it('keeps the totals of an indoor activity', async () => {
    const w = new FitWriter().define(1, 18, SESSION)
      .data(1, [fitTime(T0 + 600_000), fitTime(T0), 1, 1, 610_000, 600_000, 200_000, 145, 12]);
    await importFiles([put('indoor.fit', w.done())]);
    const [a] = await listActivities();
    expect(a).toMatchObject({ sport: 'run', distanceM: 2000, movingS: 600, elapsedS: 610, climbM: 12, avgHr: 145, preview: null });
    expect(a!.load).toBeGreaterThan(0);
  });
  it('finds stretch times for new and for old activities', async () => {
    const line = encodePolyline(run.slice(200, 601));
    const early = await addStretch({ name: 'Early', sport: 'trail_run', line, distanceM: 1200 });
    const forBikes = await addStretch({ name: 'Bikes', sport: 'ride', line, distanceM: 1200 });
    await importFiles([put('a.gpx', body(run)), put('b.gpx', body(steady(1200, 3.5, { fromS: 90_000 })))]);
    expect((await stretchEfforts(early)).map((e) => Math.round(e.seconds))).toEqual([343, 400]);
    expect(await stretchEfforts(forBikes)).toEqual([]);

    const late = await addStretch({ name: 'Late', sport: 'run', line, distanceM: 1200 });
    const seen: number[] = [];
    expect(await matchStretch(late, (done) => seen.push(done))).toBe(2);
    expect(seen).toEqual([0, 1, 2]);
    // Checking again changes nothing.
    const [newest] = await listActivities();
    expect(await matchActivity(newest!.id)).toBe(2);
    expect(await stretchEfforts(late)).toHaveLength(2);
    expect(await matchActivity('gone')).toBe(0);
    expect(await matchStretch('gone')).toBe(0);
  });
  it('exports one GPX file, and everything as a zip that can be imported again', async () => {
    const paused = [...run, ...steady(100, 3, { fromM: 3700, fromS: 2000, leg: 1 })];
    for (const [i, pts] of [paused, steady(400, 3, { fromS: 90_000 }), steady(500, 4, { fromS: 91_000 })].entries()) {
      const d = deriveActivity(pts, { sport: 'run', source: 'recorded', now: T0, title: i ? 'Lunch run' : '=Paused' });
      await insertActivity(d.activity, pts, d.efforts);
    }
    const manual = deriveActivity([], { sport: 'swim', source: 'manual', now: T0, startedAt: T0 - 86_400_000, elapsedS: 60 });
    await insertActivity(manual.activity, [], []);

    await shareGpx((await listActivities())[2]!.id);
    expect(phone.shared[0]).toBe('file:///cache/export/2026-06-01 Paused.gpx');
    near(parseGpx(strFromU8(phone.files.get(phone.shared[0]!)!))[0]!.points, paused, 0.2);
    await expect(shareGpx(manual.activity.id)).rejects.toThrow('no route');

    expect(await exportEverything()).toBe(4);
    const inside = unzipSync(phone.files.get(phone.shared[1]!)!);
    expect(Object.keys(inside).sort()).toEqual([
      'activities.csv', 'activities/2026-06-01 Paused.gpx', 'activities/2026-06-02 Lunch run 2.gpx', 'activities/2026-06-02 Lunch run.gpx',
    ]);
    const csv = strFromU8(inside['activities.csv']!).trim().split('\r\n');
    expect(csv).toHaveLength(5);
    expect(csv[3]).toContain(`,"'=Paused",Run,3.9`);
    expect(csv[4]).toMatch(/,Open-water swim,0,.*,$/);

    const before = (await listActivities()).map((a) => Math.round(a.distanceM));
    expect(await importFiles([{ uri: phone.shared[1]! }])).toMatchObject({ added: 0, duplicates: 3, failed: [] });
    await (await getDb()).runAsync('DELETE FROM activity');
    expect(await importFiles([{ uri: phone.shared[1]! }])).toMatchObject({ added: 3, failed: [] });
    expect((await listActivities()).map((a) => Math.round(a.distanceM))).toEqual(before.slice(0, 3));
  });
  it('says so when there is nothing to export', async () => {
    await expect(exportEverything()).rejects.toThrow('no activities');
  });
  it('saves the same files as downloads in a browser, which has no share sheet', async () => {
    const d = deriveActivity(run, { sport: 'run', source: 'recorded', now: T0, title: 'Park run' });
    await insertActivity(d.activity, run, d.efforts);
    const saved: { name: string; blob: Blob }[] = [];
    const blobs = new Map<string, Blob>();
    vi.stubGlobal('document', {
      body: { appendChild: () => undefined },
      createElement: () => ({
        href: '', download: '', remove: () => undefined,
        click(this: { href: string; download: string }) { saved.push({ name: this.download, blob: blobs.get(this.href)! }); },
      }),
    });
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => {
      const url = `blob:test/${blobs.size}`;
      blobs.set(url, b as Blob);
      return url;
    });
    rn.Platform.OS = 'web';
    try {
      await shareGpx(d.activity.id);
      expect(await exportEverything()).toBe(1);
      await shareRouteGpx('Park: loop', run.slice(0, 50));
    } finally {
      rn.Platform.OS = 'android';
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
    expect(phone.shared).toEqual([]);
    expect(saved.map((f) => f.name)).toEqual([`${fileTitle(d.activity)}.gpx`, expect.stringMatching(/ Farlap export\.zip$/), 'Park  loop.gpx']);
    expect(saved.map((f) => f.blob.type)).toEqual(['application/gpx+xml', 'application/zip', 'application/gpx+xml']);
    near(parseGpx(await saved[0]!.blob.text())[0]!.points, run, 0.2);
    const inside = unzipSync(new Uint8Array(await saved[1]!.blob.arrayBuffer()));
    expect(Object.keys(inside).sort()).toEqual(['activities.csv', `activities/${fileTitle(d.activity)}.gpx`]);
    expect(await saved[2]!.blob.text()).toContain('<name>Park: loop</name>');
  });
});

describe('Apple Health on the phone', () => {
  const route = (seconds: number, fromS = 0) => steady(seconds, 3, { fromS }).map((p) => ({ t: p.t, lat: p.lat, lon: p.lon, acc: 5 }));
  const run = (fromS: number) => ({
    type: WORKOUT.running, start: T0 + fromS * 1000, end: T0 + (fromS + 600) * 1000, distanceM: 1800, movingS: 600,
    routes: [route(600, fromS)], heart: [{ t: T0 + fromS * 1000, bpm: 150 }],
  });

  beforeEach(async () => {
    const db = await getDb();
    for (const table of ['activity', 'stretch', 'setting']) await db.runAsync(`DELETE FROM ${table}`);
    useSettings.setState({ maxHr: 190, restHr: 50, healthReadAt: null });
    Object.assign(apple, { workouts: [], saved: [], asked: 0, since: [], broken: new Set() });
  });

  it('brings in workouts once, privately, and later only reads newer ones', async () => {
    apple.workouts = [run(0), { ...run(90_000), type: 50 }, run(200_000)];
    const before = Date.now();
    const first = await importFromHealth();
    expect(first).toEqual({ added: 2, duplicates: 0, guessed: 0, failed: [], stopped: false });
    expect(apple.asked).toBe(1);
    const all = await listActivities();
    expect(all.map((a) => [a.sport, a.source, a.privacy])).toEqual([['run', 'imported', 'private'], ['run', 'imported', 'private']]);
    expect(all[0]!.distanceM).toBeCloseTo(1800, -1);
    expect((await getTrack(all[1]!.id)).points).toHaveLength(601);
    const readAt = useSettings.getState().healthReadAt!;
    expect(readAt).toBeGreaterThanOrEqual(before);

    // Read again from a day before, because Health can get workouts late. Those are skipped as duplicates.
    expect(await importFromHealth()).toMatchObject({ added: 0 });
    expect(apple.since).toEqual([null, readAt - 24 * 3600_000]);
  });
  it('does not move on after a workout it could not read, so it is tried again', async () => {
    apple.workouts = [run(0), run(200_000)];
    apple.broken.add(0);
    expect(await importFromHealth()).toMatchObject({ added: 1, failed: [{ name: expect.stringMatching(/^Run, /), reason: expect.stringContaining('route') }] });
    expect(useSettings.getState().healthReadAt).toBeNull();
    apple.broken.clear();
    expect(await importFromHealth()).toMatchObject({ added: 1, duplicates: 1, failed: [] });
  });
  it('stops between workouts when asked, and keeps what it added', async () => {
    apple.workouts = [run(0), run(200_000), run(400_000)];
    let asked = 0;
    expect(await importFromHealth(undefined, () => ++asked > 1)).toMatchObject({ added: 1, stopped: true });
    expect(useSettings.getState().healthReadAt).toBeNull();
  });
  it('sends a recording with its route', async () => {
    const pts = steady(600, 3);
    const d = deriveActivity(pts, { sport: 'ride', source: 'recorded', now: T0 });
    await insertActivity(d.activity, pts, d.efforts);
    await sendToHealth(d.activity.id);
    expect(apple.saved).toHaveLength(1);
    expect(apple.saved[0]).toMatchObject({ type: WORKOUT.cycling, start: T0 });
    expect(apple.saved[0]!.places).toHaveLength(601);
    expect(apple.saved[0]!.distanceM).toBeCloseTo(1800, -1);
    await sendToHealth('missing');
    expect(apple.saved).toHaveLength(1);
  });
});

describe('totals of an imported activity', () => {
  const file = (summary: object, points = steady(2000, 3)) =>
    deriveImported({ sport: 'run', title: null, startedAt: T0, points, summary }, T0).activity;

  it('keeps the distance and time of the watch when GPS was lost for a while', () => {
    expect(file({ distanceM: 10_000, movingS: 3333 })).toMatchObject({ distanceM: 10_000, movingS: 3333, elapsedS: 3333 });
  });
  it('uses the points when the file has no total, or one that cannot be true', () => {
    expect(file({}).distanceM).toBeCloseTo(6000, -1);
    expect(file({ distanceM: 90_000, movingS: 2000 }).distanceM).toBeCloseTo(6000, -1);
    expect(file({ distanceM: 1200, movingS: 2000 }).distanceM).toBeCloseTo(6000, -1);
  });
});
