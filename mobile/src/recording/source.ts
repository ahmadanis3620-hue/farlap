import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { BRAND } from '../config/brand';
import { heightOf, isApproximate } from './fix';
import type { RawFix } from './session';

const TASK = 'farlap-recording';

export type FixHandler = (fixes: RawFix[]) => Promise<void>;
let handler: FixHandler | null = null;

export const toFix = (l: Location.LocationObject): RawFix => ({
  t: Math.round(l.timestamp), lat: l.coords.latitude, lon: l.coords.longitude,
  ele: heightOf(l.coords.altitude, l.coords.altitudeAccuracy), acc: l.coords.accuracy,
});

/**
 * Must be called while the app's code loads, not from a screen. After Android
 * restarts the app in the background there is no screen, only this task.
 */
export function defineRecordingTask(h: FixHandler): void {
  handler = h;
  TaskManager.defineTask<{ locations?: Location.LocationObject[] }>(TASK, async ({ data, error }) => {
    if (error || !data?.locations?.length) return;
    await handler?.(data.locations.map(toFix));
  });
}

/** 'approximate': only approximate location is allowed, which cannot record a route. */
export type StartProblem = 'permission' | 'approximate' | 'services_off' | null;

export async function requestLocation(): Promise<StartProblem> {
  const p = await Location.requestForegroundPermissionsAsync();
  if (!p.granted) return 'permission';
  if (isApproximate(p)) return 'approximate';
  if (!(await Location.hasServicesEnabledAsync())) return 'services_off';
  return null;
}

export const hasLocationPermission = async (): Promise<boolean> =>
  (await Location.getForegroundPermissionsAsync()).granted;

/** Why recording cannot get a route right now, without asking anything. */
export async function locationProblem(): Promise<StartProblem> {
  try {
    const p = await Location.getForegroundPermissionsAsync();
    if (!p.granted) return 'permission';
    return isApproximate(p) ? 'approximate' : null;
  } catch {
    return null;
  }
}

export async function startSource(): Promise<void> {
  await Location.startLocationUpdatesAsync(TASK, {
    accuracy: Location.Accuracy.BestForNavigation,
    timeInterval: 1000,
    distanceInterval: 0,
    activityType: Location.ActivityType.Fitness,
    pausesUpdatesAutomatically: false,
    showsBackgroundLocationIndicator: true,
    foregroundService: {
      notificationTitle: `${BRAND.name} is recording`,
      notificationBody: 'Your route is being saved. Open the app to pause or finish.',
      notificationColor: '#4A2260',
      // Keep recording if the app is swiped away. The session is restored on return.
      killServiceOnDestroy: false,
    },
  });
}

export async function stopSource(): Promise<void> {
  if (await Location.hasStartedLocationUpdatesAsync(TASK).catch(() => false)) {
    await Location.stopLocationUpdatesAsync(TASK);
  }
}

/**
 * Only says the task is registered. Registrations are saved and restored when the
 * app starts, so after the app was closed this is true although nothing may run.
 */
export const isSourceRunning = (): Promise<boolean> =>
  Location.hasStartedLocationUpdatesAsync(TASK).catch(() => false);
