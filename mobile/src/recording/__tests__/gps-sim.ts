/**
 * Simulated GPS for the recording tests: a true path, one point a second, plus
 * the kinds of error phones make. Two models, since real phones differ:
 * - 'drift': smooth error that wanders over about 20 s, as from phones that
 *   smooth their fixes, with a little fast noise on top.
 * - 'jumpy': fast white noise, plus a leap of 15 to 60 m for 1 to 4 seconds
 *   about every five minutes.
 */
import { at, rng, T0 } from '../../core/__tests__/helpers';
import type { Sport } from '../../core/types';
import * as m from '../session';

export type XY = [number, number];

export interface Noise { model: 'drift' | 'jumpy'; sigma: number; white: number; acc: number; accSpread: number }

export const NOISE = {
  /** Under trees: drift of about 4 m, the phone says about 9 m. */
  'drift-trees': { model: 'drift', sigma: 4, white: 0.3, acc: 9, accSpread: 3 },
  /** Between tall buildings: drift of about 8 m, the phone says about 15 m. */
  'drift-city': { model: 'drift', sigma: 8, white: 0.4, acc: 15, accSpread: 6 },
  'jumpy-trees': { model: 'jumpy', sigma: 0, white: 2, acc: 9, accSpread: 3 },
  'jumpy-city': { model: 'jumpy', sigma: 0, white: 4, acc: 15, accSpread: 6 },
} as const satisfies Record<string, Noise>;

const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());

/** The error in metres east and north for each second, and the accuracy the phone reports. */
function errors(n: Noise, seed: number, length: number): { x: number; y: number; acc: number }[] {
  const r = rng(seed);
  const out: { x: number; y: number; acc: number }[] = [];
  // Second order Gauss-Markov drift, with a time constant of 20 s.
  const l = 1 / 20;
  const q = 4 * l ** 3 * n.sigma ** 2;
  const s = [n.sigma * gauss(r), n.sigma * l * gauss(r), n.sigma * gauss(r), n.sigma * l * gauss(r)];
  let leap = 0, lx = 0, ly = 0;
  for (let i = 0; i < length; i++) {
    if (n.model === 'drift') {
      for (let k = 0; k < 10; k++) {
        for (const j of [0, 2]) {
          const x = s[j]!, v = s[j + 1]!;
          s[j] = x + 0.1 * v;
          s[j + 1] = v + 0.1 * (-l * l * x - 2 * l * v) + Math.sqrt(q * 0.1) * gauss(r);
        }
      }
    } else if (leap > 0) {
      leap--;
    } else if (r() < 1 / 300) {
      leap = 1 + Math.floor(r() * 4);
      const d = 15 + r() * 45, w = r() * 2 * Math.PI;
      lx = Math.cos(w) * d;
      ly = Math.sin(w) * d;
    }
    const jump = n.model === 'jumpy' && leap > 0;
    out.push({
      x: (n.model === 'drift' ? s[0]! : 0) + n.white * gauss(r) + (jump ? lx : 0),
      y: (n.model === 'drift' ? s[2]! : 0) + n.white * gauss(r) + (jump ? ly : 0),
      acc: Math.max(2, n.acc + n.accSpread * gauss(r)),
    });
  }
  return out;
}

export const straight = (speed: number, s: number): XY[] => Array.from({ length: s }, (_, i) => [i * speed, 0]);

/** Bends of 120 degrees with the given radius, left and right in turn. Optionally with stops. */
export function winding(speed: number, s: number, radius: number, every = 0, stop = 0): XY[] {
  let x = 0, y = 0, h = 0, sign = 1;
  let left = (radius * 2 * Math.PI) / 3;
  const out: XY[] = [];
  for (let i = 0; i < s; i++) {
    out.push([x, y]);
    if (every && i % (every + stop) >= every) continue;
    for (let k = 0; k < 10; k++) {
      const d = speed / 10;
      h += (sign * d) / radius;
      x += Math.cos(h) * d;
      y += Math.sin(h) * d;
      left -= d;
      if (left <= 0) {
        sign = -sign;
        left = (radius * 2 * Math.PI) / 3;
      }
    }
  }
  return out;
}

/** A straight way, moving for `every` seconds, then standing for `stop` seconds. */
export function withStops(speed: number, s: number, every: number, stop: number): XY[] {
  const out: XY[] = [];
  let d = 0;
  for (let i = 0; out.length < s; i++) {
    if (i % (every + stop) < every) d += speed;
    out.push([d, 0]);
  }
  return out;
}

const lengthOf = (p: XY[]) => p.reduce((a, q, i) => a + (i ? Math.hypot(q[0] - p[i - 1]![0], q[1] - p[i - 1]![1]) : 0), 0);

/** Records the path with simulated GPS and returns the distance error in percent, or metres for a path of length 0. */
export function record(sport: Sport, path: XY[], noise: Noise | null, seed: number, o: { autoPause?: boolean; acc?: number } = {}): { error: number; distanceM: number } {
  const err = noise ? errors(noise, seed, path.length) : null;
  let s = m.startSession('x', sport, T0, o.autoPause ?? true);
  for (let i = 0; i < path.length; i++) {
    const e = err?.[i] ?? { x: 0, y: 0, acc: o.acc ?? 5 };
    s = m.onFix(s, { t: T0 + i * 1000, ...at(path[i]![0] + e.y, path[i]![1] + e.x), acc: e.acc }).session;
  }
  const true_ = lengthOf(path);
  return { distanceM: s.totals.distanceM, error: true_ > 0 ? 100 * (s.totals.distanceM / true_ - 1) : s.totals.distanceM };
}
