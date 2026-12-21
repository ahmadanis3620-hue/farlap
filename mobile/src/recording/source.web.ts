/** Browser preview only. Browsers cannot record in the background. */
import * as Location from 'expo-location';
import type { RawFix } from './session';
import type { FixHandler, StartProblem } from './source';

let handler: FixHandler | null = null;
let sub: Location.LocationSubscription | null = null;

const toFix = (l: Location.LocationObject): RawFix => ({
  t: Math.round(l.timestamp), lat: l.coords.latitude, lon: l.coords.longitude,
  ele: l.coords.altitude, acc: l.coords.accuracy,
});

export function defineRecordingTask(h: FixHandler): void { handler = h; }

export async function requestLocation(): Promise<StartProblem> {
  const p = await Location.requestForegroundPermissionsAsync();
  return p.granted ? null : 'permission';
}
export const hasLocationPermission = async (): Promise<boolean> =>
  (await Location.getForegroundPermissionsAsync()).granted;

export async function startSource(): Promise<void> {
  await stopSource();
  sub = await Location.watchPositionAsync(
    { accuracy: Location.Accuracy.BestForNavigation, timeInterval: 1000, distanceInterval: 0 },
    (l) => { void handler?.([toFix(l)]); },
  );
}
export async function stopSource(): Promise<void> { sub?.remove(); sub = null; }
export const isSourceRunning = async (): Promise<boolean> => sub !== null;
