import { PermissionsAndroid, Platform } from 'react-native';

/**
 * Android 13 and later hide notifications until the person agrees. Recording
 * works either way, so the answer does not matter and is never asked for twice.
 */
export async function askForNotifications(): Promise<void> {
  if (Platform.OS !== 'android' || Number(Platform.Version) < 33) return;
  await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS!).catch(() => undefined);
}
