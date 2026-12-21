/** The personal heatmap: one person's own activities, prepared on their own phone. */
import { boundsOf, decodePolyline, type Bounds } from '../core/geo';
import type { Activity, LatLon, Sport } from '../core/types';

// Never add other people's activities here, and never suggest routes from it.
// Both are covered by patents. See docs/CLEAN_ROOM.md.

export type HeatSource = Pick<Activity, 'id' | 'sport' | 'startedAt' | 'preview'>;
export interface HeatFilter { sport: Sport | null; year: number | null }
export interface HeatPiece { id: string; points: LatLon[] }
export interface Heat {
  /** Newest first. */
  pieces: HeatPiece[];
  /** Matching activities that have a map line. */
  total: number;
  /** True when older activities were left out to keep the map quick. */
  capped: boolean;
}

/** More than this makes the map slow to move on an ordinary phone. */
export const HEAT_LIMIT = { activities: 2500, points: 200_000 } as const;

const yearOf = (t: number) => new Date(t).getFullYear();

/** The sports and years that have something to show. */
export function heatChoices(list: readonly HeatSource[]): { sports: Sport[]; years: number[] } {
  const drawn = list.filter((a) => a.preview);
  return {
    sports: [...new Set(drawn.map((a) => a.sport))].sort(),
    years: [...new Set(drawn.map((a) => yearOf(a.startedAt)))].sort((a, b) => b - a),
  };
}

/** `list` must be newest first, because the newest are kept when there are too many. */
export function prepareHeat(list: readonly HeatSource[], filter: HeatFilter, limit: { activities: number; points: number } = HEAT_LIMIT): Heat {
  const wanted = list.filter((a) => a.preview
    && (filter.sport == null || a.sport === filter.sport)
    && (filter.year == null || yearOf(a.startedAt) === filter.year));
  const pieces: HeatPiece[] = [];
  let left = limit.points;
  let seen = 0;
  for (const a of wanted) {
    if (pieces.length >= limit.activities || left <= 0) break;
    seen++;
    let points: LatLon[];
    // One damaged line must not take the whole map down.
    try { points = decodePolyline(a.preview!); } catch { continue; }
    if (points.length < 2) continue;
    left -= points.length;
    pieces.push({ id: a.id, points });
  }
  return { pieces, total: wanted.length, capped: seen < wanted.length };
}

/** Lines get fainter as more overlap, so well-used roads still stand out. */
export const heatOpacity = (count: number): number => Math.max(0.18, Math.min(0.7, 1.6 / Math.sqrt(Math.max(1, count))));

/**
 * The area to open the map on: around the place where most activities start.
 * One trip abroad would otherwise zoom the map out to the whole world.
 */
export function usualArea(pieces: readonly HeatPiece[]): Bounds | null {
  // Roughly 30 km squares.
  const square = (p: LatLon) => [Math.floor(p.lat / 0.27), Math.floor((p.lon * Math.cos((Math.round(p.lat) * Math.PI) / 180)) / 0.27)] as const;
  const counts = new Map<string, { n: number; at: readonly [number, number] }>();
  let top: { n: number; at: readonly [number, number] } | null = null;
  for (const { points } of pieces) {
    const at = square(points[0]!);
    const entry = counts.get(at.join()) ?? { n: 0, at };
    entry.n++;
    counts.set(at.join(), entry);
    if (!top || entry.n > top.n) top = entry;
  }
  if (!top) return null;
  const [y, x] = top.at;
  // Include the squares around it, because home may be close to an edge.
  return boundsOf(pieces.filter(({ points }) => {
    const [py, px] = square(points[0]!);
    return Math.abs(py - y) <= 1 && Math.abs(px - x) <= 1;
  }).flatMap((p) => p.points));
}
