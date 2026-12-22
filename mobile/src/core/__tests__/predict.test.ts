import { describe, expect, it } from 'vitest';
import { predictRaces, riegel } from '../predict';

describe('race predictions', () => {
  it('follows Riegel: doubling the distance takes 2 ^ 1.06 times as long', () => {
    expect(riegel(1500, 5000, 10_000)).toBeCloseTo(1500 * 2 ** 1.06, 6);
    expect(riegel(1500, 5000, 10_000)).toBeCloseTo(3127.4, 0);
  });
  it('uses the closest known effort for each distance', () => {
    const p = predictRaces({ '5k': 1500, half: 6600 });
    expect(p.map((x) => [x.key, x.from.key])).toEqual([['5k', '5k'], ['10k', '5k'], ['half', 'half'], ['full', 'half']]);
    expect(p[0]!.seconds).toBe(1500);
    expect(p[3]!.seconds).toBeCloseTo(6600 * 2 ** 1.06, 0);
  });
  it('does not stretch a short effort too far, and ignores 400 m', () => {
    expect(predictRaces({ '1k': 240 }).map((x) => x.key)).toEqual(['5k']);
    expect(predictRaces({ '400m': 80 })).toEqual([]);
    expect(predictRaces({})).toEqual([]);
    // From 5 km the marathon is just within reach.
    expect(predictRaces({ '5k': 1500 }).at(-1)).toMatchObject({ key: 'full', seconds: expect.closeTo(14_385, -1) });
  });
});
