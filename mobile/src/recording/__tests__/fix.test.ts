import { beforeEach, describe, expect, it, vi } from 'vitest';
import { at, T0 } from '../../core/__tests__/helpers';
import { totalsOf } from '../../core/stats';
import type { TrackPoint } from '../../core/types';
import { heightOf, isApproximate } from '../fix';
import { toFix as fromBrowser } from '../source.web';

const grant = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('expo-location', () => ({
  Accuracy: { BestForNavigation: 6 },
  ActivityType: { Fitness: 3 },
  requestForegroundPermissionsAsync: async () => grant.value,
  getForegroundPermissionsAsync: async () => grant.value,
  hasServicesEnabledAsync: async () => true,
}));
vi.mock('expo-task-manager', () => ({ defineTask: () => undefined }));

const { toFix, requestLocation, locationProblem } = await import('../source');

const fix = (altitude: number | null, altitudeAccuracy: number | null) => toFix({
  timestamp: T0, coords: { latitude: 51.5, longitude: -0.1, altitude, accuracy: 5, altitudeAccuracy, heading: null, speed: null },
});

describe('height of a fix', () => {
  it('is missing when the phone has none', () => {
    // Android sends 0 m with an accuracy of 0, Android 7 sends 0 m and no accuracy, iPhone a negative accuracy.
    expect(fix(0, 0).ele).toBeNull();
    expect(fix(0, null).ele).toBeNull();
    expect(fix(1600, -1).ele).toBeNull();
    expect(fix(null, null).ele).toBeNull();
    expect(fix(1600, 3).ele).toBe(1600);
    expect(fix(1600, null).ele).toBe(1600);
    expect(heightOf(Number.NaN, 3)).toBeNull();
  });
  it('is missing in the browser too', () => {
    const coords = { latitude: 51.5, longitude: -0.1, accuracy: 5, heading: null, speed: null };
    expect(fromBrowser({ timestamp: T0, coords: { ...coords, altitude: 0, altitudeAccuracy: null } as GeolocationCoordinates }, T0).ele).toBeNull();
    expect(fromBrowser({ timestamp: T0, coords: { ...coords, altitude: 12, altitudeAccuracy: 4 } as GeolocationCoordinates }, T0).ele).toBe(12);
  });
  it('does not turn fixes without height into a climb at 1600 m', () => {
    const points: TrackPoint[] = Array.from({ length: 600 }, (_, i) => ({
      t: T0 + i * 1000, ...at(i * 3), acc: i < 3 || (i > 300 && i < 305) ? 15 : 4, leg: 0,
      ele: i < 3 || (i > 300 && i < 305) ? fix(0, 0).ele : fix(1600, 3).ele,
    }));
    expect(totalsOf(points, 'run').climbM).toBe(0);
  });
});

describe('approximate location', () => {
  beforeEach(() => { grant.value = { granted: true, status: 'granted' }; });
  it('is noticed on Android and iPhone, before recording starts', async () => {
    expect(isApproximate({ android: { accuracy: 'coarse' } })).toBe(true);
    expect(isApproximate({ ios: { accuracy: 'reduced' } })).toBe(true);
    expect(isApproximate({ android: { accuracy: 'fine' } })).toBe(false);
    expect(isApproximate({ ios: { accuracy: 'full' } })).toBe(false);
    grant.value = { granted: true, android: { accuracy: 'coarse' } };
    expect(await requestLocation()).toBe('approximate');
    expect(await locationProblem()).toBe('approximate');
    grant.value = { granted: true, ios: { scope: 'whenInUse', accuracy: 'reduced' } };
    expect(await requestLocation()).toBe('approximate');
  });
  it('is no problem when precise location is allowed, and permission comes first', async () => {
    grant.value = { granted: true, android: { accuracy: 'fine' } };
    expect(await requestLocation()).toBeNull();
    expect(await locationProblem()).toBeNull();
    grant.value = { granted: false, android: { accuracy: 'none' } };
    expect(await requestLocation()).toBe('permission');
    expect(await locationProblem()).toBe('permission');
  });
});
