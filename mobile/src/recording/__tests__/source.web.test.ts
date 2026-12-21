import { describe, expect, it } from 'vitest';
import { toFix } from '../source.web';

const NOW = Date.UTC(2026, 11, 21, 12);
const at = (timestamp: number) => toFix({ timestamp, coords: { latitude: 51.5, longitude: -0.1, altitude: null, accuracy: 5 } as GeolocationCoordinates }, NOW).t;

describe('browser location times', () => {
  it('keeps a normal time, also one from a few minutes ago', () => {
    expect(at(NOW - 120)).toBe(NOW - 120);
    expect(at(NOW - 300_000)).toBe(NOW - 300_000);
  });
  it('replaces times in another unit or counted from 2001', () => {
    expect(at(NOW * 1000)).toBe(NOW);
    expect(at(NOW - Date.UTC(2001, 0, 1))).toBe(NOW);
  });
});
