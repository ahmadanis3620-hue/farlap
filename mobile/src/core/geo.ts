import type { LatLon } from './types';

/** Mean Earth radius (IUGG), metres. */
const R = 6_371_008.8;
const rad = Math.PI / 180;

/** Great-circle distance in metres (haversine formula). */
export function distance(a: LatLon, b: LatLon): number {
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const s = Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

export function isValidLatLon(p: LatLon): boolean {
  return Number.isFinite(p.lat) && Number.isFinite(p.lon) &&
    Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180;
}

/** Local flat projection in metres around an origin. Good to a few tens of km. */
export function toLocal(origin: LatLon, p: LatLon): { x: number; y: number } {
  let dLon = p.lon - origin.lon;
  if (dLon > 180) dLon -= 360;
  if (dLon < -180) dLon += 360;
  return { x: dLon * rad * R * Math.cos(origin.lat * rad), y: (p.lat - origin.lat) * rad * R };
}

/** Distance in metres from p to the line a-b, and how far along it (0 to 1). */
export function distanceToLine(p: LatLon, a: LatLon, b: LatLon): { d: number; f: number } {
  const A = toLocal(p, a);
  const B = toLocal(p, b);
  const dx = B.x - A.x;
  const dy = B.y - A.y;
  const len2 = dx * dx + dy * dy;
  const f = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(A.x * dx + A.y * dy) / len2));
  return { d: Math.hypot(A.x + f * dx, A.y + f * dy), f };
}

/** Nearest distance in metres from a point to a whole line. */
export function distanceToPath(p: LatLon, path: readonly LatLon[]): number {
  if (path.length === 0) return Infinity;
  if (path.length === 1) return distance(p, path[0]!);
  let best = Infinity;
  for (let i = 1; i < path.length; i++) {
    best = Math.min(best, distanceToLine(p, path[i - 1]!, path[i]!).d);
  }
  return best;
}

export interface Bounds { minLat: number; minLon: number; maxLat: number; maxLon: number }

export function boundsOf(points: readonly LatLon[]): Bounds | null {
  if (points.length === 0) return null;
  const b: Bounds = { minLat: 90, minLon: 180, maxLat: -90, maxLon: -180 };
  for (const p of points) {
    if (p.lat < b.minLat) b.minLat = p.lat;
    if (p.lat > b.maxLat) b.maxLat = p.lat;
    if (p.lon < b.minLon) b.minLon = p.lon;
    if (p.lon > b.maxLon) b.maxLon = p.lon;
  }
  return b;
}

export function pathLength(points: readonly LatLon[]): number {
  let d = 0;
  for (let i = 1; i < points.length; i++) d += distance(points[i - 1]!, points[i]!);
  return d;
}

/** Douglas-Peucker simplification. Iterative, so long tracks cannot overflow the stack. */
export function simplify<T extends LatLon>(points: readonly T[], toleranceM: number): T[] {
  if (points.length <= 2) return points.slice();
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [from, to] = stack.pop()!;
    let worst = toleranceM;
    let at = -1;
    for (let i = from + 1; i < to; i++) {
      const { d } = distanceToLine(points[i]!, points[from]!, points[to]!);
      if (d > worst) { worst = d; at = i; }
    }
    if (at > 0) {
      keep[at] = 1;
      stack.push([from, at], [at, to]);
    }
  }
  return points.filter((_, i) => keep[i] === 1);
}

/** Encoded polyline, using Google's published format at 5 decimal places (about 1 m). */
export function encodePolyline(points: readonly LatLon[]): string {
  let out = '';
  let pLat = 0;
  let pLon = 0;
  const put = (v: number) => {
    let n = v < 0 ? ~(v << 1) : v << 1;
    while (n >= 0x20) {
      out += String.fromCharCode((0x20 | (n & 0x1f)) + 63);
      n >>= 5;
    }
    out += String.fromCharCode(n + 63);
  };
  for (const p of points) {
    const lat = Math.round(p.lat * 1e5);
    const lon = Math.round(p.lon * 1e5);
    put(lat - pLat);
    put(lon - pLon);
    pLat = lat;
    pLon = lon;
  }
  return out;
}

export function decodePolyline(s: string): LatLon[] {
  const out: LatLon[] = [];
  let i = 0;
  let lat = 0;
  let lon = 0;
  const get = () => {
    let shift = 0;
    let result = 0;
    let byte: number;
    do {
      byte = s.charCodeAt(i++) - 63;
      if (!(byte >= 0)) throw new Error('Broken polyline');
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < s.length) {
    lat += get();
    lon += get();
    out.push({ lat: lat / 1e5, lon: lon / 1e5 });
  }
  return out;
}
