/** Planning and following routes. No React Native or Expo here, so it can be tested without a phone. */
import { BRAND } from '../config/brand';
import { boundsOf, decodePolyline, distance, distanceToLine, isValidLatLon, simplify, type Bounds } from '../core/geo';
import { attribute, scanXml, toNumber, toTitle } from '../core/import/xml';
import type { Track } from '../core/stats';
import type { Activity, LatLon, Sport } from '../core/types';

// ---------------------------------------------------------------- Editor

export interface RouteDraft {
  points: readonly LatLon[];
  past: readonly (readonly LatLon[])[];
  future: readonly (readonly LatLon[])[];
}
export type DraftAction =
  | { type: 'add'; point: LatLon }
  | { type: 'load'; points: readonly LatLon[] }
  | { type: 'close' | 'outAndBack' | 'clear' | 'undo' | 'redo' };

const MAX_UNDO = 200;

export const newDraft = (points: readonly LatLon[] = []): RouteDraft => ({ points, past: [], future: [] });

const samePlace = (a: LatLon, b: LatLon) => distance(a, b) < 1;
const endsAtStart = (p: readonly LatLon[]) => p.length > 1 && samePlace(p[0]!, p[p.length - 1]!);

export const canClose = (p: readonly LatLon[]): boolean => p.length > 2 && !endsAtStart(p);
export const canReturn = (p: readonly LatLon[]): boolean => p.length > 1 && !endsAtStart(p);

/** Steps that would change nothing return the same draft, so undo never appears to do nothing. */
export function editDraft(d: RouteDraft, a: DraftAction): RouteDraft {
  const change = (points: readonly LatLon[]): RouteDraft => ({ points, past: [...d.past, d.points].slice(-MAX_UNDO), future: [] });
  switch (a.type) {
    case 'add': {
      // The map can be scrolled past the date line, where longitudes run beyond 180.
      const { lat, lon } = a.point;
      const p = { lat, lon: Math.abs(lon) > 180 ? ((((lon + 180) % 360) + 360) % 360) - 180 : lon };
      const last = d.points[d.points.length - 1];
      return !isValidLatLon(p) || (last && samePlace(last, p)) ? d : change([...d.points, p]);
    }
    case 'load': return change(a.points);
    case 'close': return canClose(d.points) ? change([...d.points, d.points[0]!]) : d;
    case 'outAndBack': return canReturn(d.points) ? change([...d.points, ...d.points.slice(0, -1).reverse()]) : d;
    case 'clear': return d.points.length ? change([]) : d;
    case 'undo': {
      const points = d.past[d.past.length - 1];
      return points ? { points, past: d.past.slice(0, -1), future: [d.points, ...d.future] } : d;
    }
    case 'redo': {
      const [points, ...future] = d.future;
      return points ? { points, past: [...d.past, d.points], future } : d;
    }
  }
}

/** Where a planning map should open: near the person, or else near their latest activity. */
export function startArea(here: LatLon | null, previews: readonly (string | null)[]): Bounds | null {
  const latest = previews.find((p) => p);
  const centre = here ?? (latest ? decodePolyline(latest)[0] : undefined);
  if (!centre) return null;
  const lat = 0.008;
  const lon = lat / Math.max(0.05, Math.cos((centre.lat * Math.PI) / 180));
  return boundsOf([{ lat: centre.lat - lat, lon: centre.lon - lon }, { lat: centre.lat + lat, lon: centre.lon + lon }]);
}

// ---------------------------------------------------------------- GPX

const xmlText = (s: string) => s
  // XML 1.0 has no way to write these characters, not even escaped.
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

export function routeToGpx(name: string, points: readonly LatLon[]): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<gpx version="1.1" creator="${xmlText(BRAND.name)}" xmlns="http://www.topografix.com/GPX/1/1">`,
    `  <rte><name>${xmlText(name)}</name>`,
    ...points.map((p) => `    <rtept lat="${p.lat.toFixed(6)}" lon="${p.lon.toFixed(6)}"/>`),
    '  </rte>',
    '</gpx>',
    '',
  ].join('\n');
}

/**
 * Reads the most detailed line in a GPX file. Planned routes come as <rte> or as a
 * track without times, and parseGpx() turns both away because it wants activities.
 */
export function routeFromGpx(text: string): { name: string | null; points: LatLon[] } {
  if (!/<(\w{1,20}:)?gpx[\s/>]/i.test(text.slice(0, 8192))) throw new Error('This is not a GPX file.');
  interface Line { name: string | null; points: LatLon[] }
  const lines: Line[] = [];
  let fileName: string | null = null;
  scanXml(text, {
    open(tagName, tag) {
      if (tagName === 'trk' || tagName === 'rte') lines.push({ name: null, points: [] });
      else if (tagName === 'trkpt' || tagName === 'rtept') {
        const p = { lat: toNumber(attribute(tag, 'lat')) ?? NaN, lon: toNumber(attribute(tag, 'lon')) ?? NaN };
        if (isValidLatLon(p)) lines[lines.length - 1]?.points.push(p);
      }
    },
    close(tagName, value, parent) {
      if (tagName !== 'name') return;
      if (parent === 'trk' || parent === 'rte') lines[lines.length - 1]!.name = toTitle(value);
      else if (parent === 'metadata' || parent === 'gpx') fileName = toTitle(value);
    },
  });
  const best = lines.reduce<Line>((a, b) => (b.points.length > a.points.length ? b : a), { name: null, points: [] });
  // Closer than this the points only repeat each other, and every one slows the map down.
  const points = simplify(best.points, 2);
  if (!points.some((p) => !samePlace(p, points[0]!))) throw new Error('There is no route in this file.');
  return { name: best.name ?? fileName, points };
}

// ---------------------------------------------------------------- Time estimate

/** Average moving speed (m/s) over the latest activities of each sport. `list` is newest first. */
export function usualSpeeds(list: readonly Pick<Activity, 'sport' | 'distanceM' | 'movingS'>[], latest = 10): Map<Sport, number> {
  const sums = new Map<Sport, { n: number; m: number; s: number }>();
  for (const a of list) {
    if (!(a.distanceM > 0 && a.movingS > 0)) continue;
    const t = sums.get(a.sport) ?? { n: 0, m: 0, s: 0 };
    if (t.n < latest) sums.set(a.sport, { n: t.n + 1, m: t.m + a.distanceM, s: t.s + a.movingS });
  }
  return new Map([...sums].map(([sport, t]) => [sport, t.m / t.s]));
}

// ---------------------------------------------------------------- Following

/** Two parts of a route closer together than this cannot be told apart by GPS alone. */
const NEAR_M = 40;

export interface RouteProgress { offRouteM: number; doneM: number; leftM: number }

/**
 * How far along a route a position is.
 *
 * Loops and out-and-back routes pass the same place more than once. Pass the
 * previous `doneM` so the answer carries on from there instead of jumping to the
 * other pass. Without it, the earliest pass wins.
 */
export function routeProgress(line: readonly LatLon[], position: LatLon, prevDoneM?: number): RouteProgress {
  if (line.length === 0) return { offRouteM: Infinity, doneM: 0, leftM: 0 };
  const near: { d: number; f: number; at: number }[] = [];
  let total = 0;
  for (let i = 1; i < line.length; i++) {
    const { d, f } = distanceToLine(position, line[i - 1]!, line[i]!);
    const len = distance(line[i - 1]!, line[i]!);
    near.push({ d, f, at: total + f * len });
    total += len;
  }
  if (!near.length) return { offRouteM: distance(position, line[0]!), doneM: 0, leftM: 0 };

  const offRouteM = near.reduce((m, n) => Math.min(m, n.d), Infinity);
  // Going forwards is more likely than going back, and a closer match is more likely
  // than one that only fits because of GPS error.
  const cost = (n: { d: number; at: number }) => {
    if (prevDoneM == null) return n.at;
    const step = n.at - prevDoneM;
    return (step >= 0 ? step : -2 * step) + 3 * (n.d - offRouteM);
  };
  const reach = prevDoneM == null ? NEAR_M / 4 : NEAR_M;
  const doneM = near
    // Leave out pieces that only lead up to a closer one, or the answer would lag behind.
    .filter((n, i) => {
      const nextTo = n.f === 0 ? near[i - 1] : n.f === 1 ? near[i + 1] : undefined;
      return n.d <= offRouteM + reach && n.d <= (nextTo?.d ?? Infinity) + 0.01;
    })
    .reduce((a, b) => (cost(b) < cost(a) ? b : a)).at;
  return { offRouteM, doneM, leftM: total - doneM };
}

// ---------------------------------------------------------------- Cutting a stretch

/**
 * The part of a track between two distances from its start, with exact ends.
 * `gap` is true when the recording jumps inside it, so the real path is unknown.
 */
export function cutTrack({ points, dist }: Track, fromM: number, toM: number): { line: LatLon[]; gap: boolean } {
  // Points recorded while standing still share one distance. Start after them and end before them.
  const last = points.length - 1;
  let i = 0;
  while (i < last && dist[i + 1]! <= fromM) i++;
  let j = i;
  while (j < last && dist[j]! < toM) j++;
  const between = (k: number, m: number): LatLon => {
    const [a, b] = [points[k]!, points[Math.min(k + 1, last)]!];
    const len = (dist[k + 1] ?? dist[k]!) - dist[k]!;
    const f = len > 0 ? Math.max(0, Math.min(1, (m - dist[k]!) / len)) : 0;
    return { lat: a.lat + f * (b.lat - a.lat), lon: a.lon + f * (b.lon - a.lon) };
  };
  const line = [between(i, fromM)];
  let gap = false;
  for (let k = i + 1; k < j; k++) {
    if (dist[k] === dist[k - 1] && distance(points[k - 1]!, points[k]!) > 100) gap = true;
    line.push({ lat: points[k]!.lat, lon: points[k]!.lon });
  }
  if (j > i) line.push(between(j - 1, toM));
  return { line, gap };
}
