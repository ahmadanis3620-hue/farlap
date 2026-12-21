import type { TrackPoint } from '../types';

export const T0 = Date.UTC(2026, 5, 1, 7, 0, 0);
const M_PER_DEG = 111_195.0797;

/** Metres north and east of a fixed place, as a position. */
export function at(north: number, east = 0): { lat: number; lon: number } {
  const lat0 = 51.5;
  return { lat: lat0 + north / M_PER_DEG, lon: -0.12 + east / (M_PER_DEG * Math.cos((lat0 * Math.PI) / 180)) };
}

/** Straight run north at a steady speed, one point per second. */
export function steady(seconds: number, speed: number, o: { fromM?: number; fromS?: number; leg?: number; hr?: number; ele?: (i: number) => number } = {}): TrackPoint[] {
  return Array.from({ length: seconds + 1 }, (_, i) => ({
    t: T0 + ((o.fromS ?? 0) + i) * 1000, ...at((o.fromM ?? 0) + i * speed), leg: o.leg ?? 0, acc: 4,
    ...(o.hr ? { hr: o.hr } : {}), ...(o.ele ? { ele: o.ele(i) } : {}),
  }));
}

/** Repeatable noise, so a failing test fails every time. */
export function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
