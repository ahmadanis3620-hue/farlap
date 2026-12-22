/**
 * Race time predictions from best efforts, with Peter Riegel's published formula
 * (1977): time = known time × (distance / known distance) ^ 1.06. A rough guide,
 * best between about 1.5 km and the marathon, for someone who trains for the distance.
 */
import { EFFORT_DISTANCES } from './stats';

export const RIEGEL = 1.06;

/** Distances predicted, by effort key. */
export const PREDICTED = ['5k', '10k', 'half', 'full'] as const;

/** A known effort is used for a distance at most this many times longer. Further than that, the guess is poor. */
const MAX_STRETCH = 9;

export interface Prediction {
  key: (typeof PREDICTED)[number];
  m: number;
  seconds: number;
  /** The effort it comes from. */
  from: { key: string; m: number; seconds: number };
}

export const riegel = (seconds: number, fromM: number, toM: number): number => seconds * (toM / fromM) ** RIEGEL;

/**
 * Each distance comes from the known effort closest to it, so a fast kilometre does
 * not promise a marathon time. Efforts are best times by key, for example { '5k': 1500 }.
 */
export function predictRaces(best: Readonly<Record<string, number>>): Prediction[] {
  const known = EFFORT_DISTANCES.filter((d) => best[d.key] != null && best[d.key]! > 0 && d.m >= 1000);
  return PREDICTED.flatMap((key) => {
    const target = EFFORT_DISTANCES.find((d) => d.key === key)!;
    const usable = known.filter((d) => target.m / d.m <= MAX_STRETCH);
    if (!usable.length) return [];
    const from = usable.reduce((a, b) => (Math.abs(Math.log(b.m / target.m)) < Math.abs(Math.log(a.m / target.m)) ? b : a));
    const seconds = riegel(best[from.key]!, from.m, target.m);
    return [{ key, m: target.m, seconds, from: { key: from.key, m: from.m, seconds: best[from.key]! } }];
  });
}
