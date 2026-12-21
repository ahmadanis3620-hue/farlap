import { distance } from './geo';
import type { LatLon } from './types';

/** A place whose surroundings must never be uploaded. */
export interface PrivateZone extends LatLon { radiusM: number }

/** Small non-cryptographic hash (FNV-1a), returned as a number from 0 to 1. */
function hash01(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  return (h >>> 0) / 0xffffffff;
}

/**
 * Hidden circle around a private place, with its centre moved off the place.
 *
 * If the circle were centred on someone's home, a few activities leaving in
 * different directions would show where the centre is. So the centre is shifted
 * by up to half the radius, in a direction that depends on a secret kept on the
 * phone. The shift is the same every time for the same place, because a fresh
 * random shift per activity could be averaged out. The place itself always stays
 * well inside the circle.
 */
export function hiddenCircle(place: LatLon, radiusM: number, secret: string): PrivateZone {
  // About 220 m cells, so starts a few metres apart share one shift.
  const cell = `${Math.round(place.lat * 500)},${Math.round(place.lon * 500)}`;
  const angle = hash01(`${secret}|a|${cell}`) * 2 * Math.PI;
  const shift = (0.2 + 0.3 * hash01(`${secret}|r|${cell}`)) * radiusM;
  const mPerDegLat = 111_195;
  const mPerDegLon = Math.max(1, mPerDegLat * Math.cos((place.lat * Math.PI) / 180));
  return {
    lat: place.lat + (shift * Math.sin(angle)) / mPerDegLat,
    lon: place.lon + (shift * Math.cos(angle)) / mPerDegLon,
    radiusM,
  };
}

/**
 * Removes the parts of a track that would reveal a private place. This runs on
 * the phone, before anything is uploaded.
 *
 * What is left comes back as separate pieces. Joining them would draw a straight
 * line across the gap that points at the hidden place.
 */
export function shareablePieces<T extends LatLon>(
  points: readonly T[], trimM: number, zones: readonly PrivateZone[], secret: string,
): T[][] {
  if (points.length < 2) return [];
  const circles = zones.map((z) => hiddenCircle(z, z.radiusM, secret));
  if (trimM > 0) {
    circles.push(
      hiddenCircle(points[0]!, trimM, secret),
      hiddenCircle(points[points.length - 1]!, trimM, secret),
    );
  }
  const pieces: T[][] = [];
  let run: T[] = [];
  const flush = () => { if (run.length > 1) pieces.push(run); run = []; };
  for (const p of points) {
    if (circles.some((c) => distance(c, p) < c.radiusM)) flush();
    else run.push(p);
  }
  flush();
  return pieces;
}
