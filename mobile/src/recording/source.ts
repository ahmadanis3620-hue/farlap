import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { BRAND } from '../config/brand';
import type { RawFix } from './session';

const TASK = 'farlap-recording';

export type FixHandler = (fixes: RawFix[]) => Promise<void>;
let handler: FixHandler | null = null;

export const toFix = (l: Location.LocationObject): RawFix => ({
  t: Math.round(l.timestamp), lat: l.coords.latitude, lon: l.coords.longitude,
  ele: l.coords.altitude, acc: l.coords.accuracy,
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

export type StartProblem = 'permission' | 'services_off' | null;

export async function requestLocation(): Promise<StartProblem> {
  const p = await Location.requestForegroundPermissionsAsync();
  if (!p.granted) return 'permission';
  if (!(await Location.hasServicesEnabledAsync())) return 'services_off';
  return null;
}

export const hasLocationPermission = async (): Promise<boolean> =>
  (await Location.getForegroundPermissionsAsync()).granted;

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

export const isSourceRunning = (): Promise<boolean> =>
  Location.hasStartedLocationUpdatesAsync(TASK).catch(() => false);
