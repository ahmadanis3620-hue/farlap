import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate';
import type { TrackPoint } from './types';

/**
 * Packs a track for storage. Values are stored as whole-number differences from
 * the previous point and then compressed, which makes an hour of recording a few
 * tens of kilobytes. Positions keep 6 decimals (about 10 cm).
 */
const VERSION = 1;
type Column = (number | null)[];

const delta = (values: (number | null | undefined)[], scale: number): Column => {
  let prev = 0;
  return values.map((v) => {
    if (v == null || !Number.isFinite(v)) return null;
    const n = Math.round(v * scale);
    const d = n - prev;
    prev = n;
    return d;
  });
};

const undelta = (col: Column, scale: number): (number | null)[] => {
  let prev = 0;
  return col.map((d) => {
    if (d === null) return null;
    prev += d;
    return prev / scale;
  });
};

const OPTIONAL = [['ele', 10], ['acc', 10], ['hr', 1], ['cad', 1], ['pwr', 1]] as const;

export function packTrack(points: readonly TrackPoint[]): Uint8Array {
  const cols: Record<string, Column> = {
    t: delta(points.map((p) => p.t), 1),
    lat: delta(points.map((p) => p.lat), 1e6),
    lon: delta(points.map((p) => p.lon), 1e6),
    leg: delta(points.map((p) => p.leg), 1),
  };
  for (const [key, scale] of OPTIONAL) {
    if (points.some((p) => p[key] != null)) cols[key] = delta(points.map((p) => p[key]), scale);
  }
  if (points.some((p) => p.still)) cols.still = delta(points.map((p) => (p.still ? 1 : 0)), 1);
  return gzipSync(strToU8(JSON.stringify({ v: VERSION, n: points.length, cols })));
}

export function unpackTrack(data: Uint8Array): TrackPoint[] {
  const raw = JSON.parse(strFromU8(gunzipSync(data))) as { v: number; n: number; cols: Record<string, Column> };
  if (raw.v !== VERSION) throw new Error(`Unknown track version ${raw.v}`);
  const t = undelta(raw.cols.t!, 1);
  const lat = undelta(raw.cols.lat!, 1e6);
  const lon = undelta(raw.cols.lon!, 1e6);
  const leg = undelta(raw.cols.leg!, 1);
  const still = raw.cols.still && undelta(raw.cols.still, 1);
  const extra = OPTIONAL.filter(([k]) => raw.cols[k]).map(([k, s]) => [k, undelta(raw.cols[k]!, s)] as const);
  return t.map((time, i) => {
    const p: TrackPoint = { t: time!, lat: lat[i]!, lon: lon[i]!, leg: leg[i]! };
    for (const [k, col] of extra) p[k] = col[i];
    if (still?.[i]) p.still = true;
    return p;
  });
}
