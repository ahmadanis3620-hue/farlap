import { describe, expect, it } from 'vitest';
import type { Sport } from '../../core/types';
import { NOISE, record, straight, winding, withStops, type XY } from './gps-sim';

/**
 * Distance recorded from simulated GPS, one hour each, against the true length.
 * The filter was tuned on other seeds, so these seeds test it on traces it never saw.
 * Comments give the worst error here, then about what the older filter gave on
 * traces of the same kind, in percent.
 */
const SEEDS = [11, 12];
const HOUR = 3600;
const PATHS = {
  bends8: (v: number) => winding(v, HOUR, 8),
  bends12: (v: number) => winding(v, HOUR, 12),
  straight: (v: number) => straight(v, HOUR),
  /** 90 s moving, 25 s standing, over and over. */
  stops: (v: number) => withStops(v, HOUR, 90, 25),
  /** 5 minutes moving, 3 minutes standing. */
  longstop: (v: number) => withStops(v, HOUR, 300, 180),
  bendstop: (v: number) => winding(v, HOUR, 12, 90, 25),
} satisfies Record<string, (v: number) => XY[]>;

type Case = [Sport, number, keyof typeof PATHS, keyof typeof NOISE, number];

const worst = (sport: Sport, speed: number, path: keyof typeof PATHS, noise: keyof typeof NOISE) =>
  Math.max(...SEEDS.map((seed) => Math.abs(record(sport, PATHS[path](speed), NOISE[noise], seed).error)));

describe('recorded distance', () => {
  it.each<Case>([
    // Tight bends on trails, where every bend used to be cut short.
    ['mountain_ride', 3.5, 'bends8', 'drift-trees', 3], // 0.3, was -5.3
    ['mountain_ride', 3.5, 'bends8', 'drift-city', 3], // 0.4, was -8.0
    ['trail_run', 2.2, 'bends12', 'drift-trees', 3], // 0.4, was -1.9
    ['trail_run', 2.2, 'bends12', 'drift-city', 3], // 0.9, was -2.8
    ['trail_run', 2.2, 'bends12', 'jumpy-trees', 3], // 0.4, was 16.6
    // Straight roads.
    ['ride', 6, 'straight', 'drift-city', 3], // 0.7, was 0.3
    ['run', 2.8, 'straight', 'drift-city', 3], // 2.0, was 1.0
    ['ride', 6, 'straight', 'jumpy-city', 3], // 2.1, was 15.6
    ['run', 2.8, 'straight', 'jumpy-trees', 4], // 3.5, was 12.7
    // Stops, where drift while standing used to be counted.
    ['walk', 1.3, 'stops', 'drift-trees', 3], // 2.4, was 1.3
    ['walk', 1.3, 'stops', 'jumpy-trees', 3], // 2.6, was 32.3
    ['run', 2.8, 'longstop', 'drift-city', 3], // 2.3, was 5.1
    ['hike', 0.9, 'bendstop', 'drift-trees', 3], // 1.6, was 1.7
  ])('is within 3 percent or close: %s at %f m/s, %s, %s', (sport, speed, path, noise, limit) => {
    expect(worst(sport, speed, path, noise)).toBeLessThanOrEqual(limit);
  });

  // Slow sports with stops in poor GPS are better than before but not yet within 3 percent.
  // These limits keep them from getting worse.
  it.each<Case>([
    ['hike', 0.9, 'longstop', 'drift-trees', 5.5], // 4.0, was 6.8
    ['hike', 0.9, 'stops', 'drift-trees', 5.5], // 4.3, was 4.1
    ['swim', 0.8, 'longstop', 'drift-trees', 6], // 4.4, was 8.0
    ['walk', 1.3, 'longstop', 'drift-city', 7.5], // 6.1, was 13.5
    ['walk', 1.3, 'stops', 'drift-city', 8], // 6.9, was 8.4
    ['run', 2.8, 'stops', 'jumpy-city', 7], // 5.4, was 55.5
    // Tight bends with jumpy fixes are now cut short instead of counted too long.
    ['mountain_ride', 3.5, 'bends8', 'jumpy-trees', 8.5], // -6.9, was 7.6
  ])('stays close: %s at %f m/s, %s, %s', (sport, speed, path, noise, limit) => {
    expect(worst(sport, speed, path, noise)).toBeLessThanOrEqual(limit);
  });

  it.each([8, 12, 15])('follows tight bends exactly when there is no noise, at %i m accuracy', (acc) => {
    // Before, this was cut short by 4.7, 7.7 and 8.7 percent.
    expect(Math.abs(record('mountain_ride', winding(3.5, HOUR, 8), null, 0, { acc }).error)).toBeLessThan(1);
    expect(Math.abs(record('trail_run', winding(2.5, HOUR, 12), null, 0, { acc }).error)).toBeLessThan(1);
  });

  it.each<[Sport, keyof typeof NOISE, boolean]>([
    ['run', 'drift-city', true], ['hike', 'drift-city', true], ['swim', 'drift-city', false], ['walk', 'drift-trees', false],
    ['ride', 'jumpy-city', true], ['walk', 'jumpy-city', false], ['hike', 'jumpy-trees', true],
  ])('adds almost nothing over 30 minutes standing still: %s, %s, auto-pause %s', (sport, noise, autoPause) => {
    // Up to 600 m before, in a city.
    for (const seed of SEEDS) expect(record(sport, straight(0, 1800), NOISE[noise], seed, { autoPause }).distanceM).toBeLessThan(15);
  });
});
