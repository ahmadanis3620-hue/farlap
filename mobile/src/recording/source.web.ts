/**
 * Browser version. Browsers cannot record in the background.
 * This uses the browser directly, because expo-location 58 sends updates under the
 * browser's own watch number, which in Safari's engine never reach the listener.
 */
import { heightOf } from './fix';
import type { RawFix } from './session';
import type { FixHandler, StartProblem } from './source';

const DAY_MS = 86_400_000;
/** PERMISSION_DENIED in the browser's location errors. */
const DENIED = 1;

let handler: FixHandler | null = null;
let watch: number | null = null;

export function toFix(p: Pick<GeolocationPosition, 'coords' | 'timestamp'>, now = Date.now()): RawFix {
  // Some browsers count from another year or in another unit. Then the time it arrived is the best guess.
  const t = Math.abs(p.timestamp - now) < DAY_MS ? Math.round(p.timestamp) : now;
  return { t, lat: p.coords.latitude, lon: p.coords.longitude, ele: heightOf(p.coords.altitude, p.coords.altitudeAccuracy), acc: p.coords.accuracy };
}

export function defineRecordingTask(h: FixHandler): void { handler = h; }

export const requestLocation = (): Promise<StartProblem> => new Promise((resolve) => {
  if (!('geolocation' in navigator)) { resolve('services_off'); return; }
  navigator.geolocation.getCurrentPosition(
    () => resolve(null),
    // No signal yet is fine. Recording starts and waits for it.
    (e) => resolve(e.code === DENIED ? 'permission' : null),
    { enableHighAccuracy: true, timeout: 8000, maximumAge: 60_000 },
  );
});

export async function hasLocationPermission(): Promise<boolean> {
  try {
    return (await navigator.permissions.query({ name: 'geolocation' })).state === 'granted';
  } catch {
    return false;
  }
}

/** Why recording cannot get a route right now, without asking anything. Not asked yet is no problem. */
export async function locationProblem(): Promise<StartProblem> {
  try {
    return (await navigator.permissions.query({ name: 'geolocation' })).state === 'denied' ? 'permission' : null;
  } catch {
    return null;
  }
}

export async function startSource(): Promise<void> {
  await stopSource();
  watch = navigator.geolocation.watchPosition(
    (p) => { void handler?.([toFix(p)]); },
    undefined,
    { enableHighAccuracy: true, maximumAge: 0 },
  );
}

export async function stopSource(): Promise<void> {
  if (watch != null) navigator.geolocation.clearWatch(watch);
  watch = null;
}

export const isSourceRunning = async (): Promise<boolean> => watch != null;
