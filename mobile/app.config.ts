import type { ExpoConfig } from 'expo/config';
import { withInfoPlist, type ConfigPlugin } from 'expo/config-plugins';

const NAME = 'Farlap';
/** Permanent after the first store upload. Based on a domain the owner controls. */
const APP_ID = 'com.ahmaddataguru.farlap';

const LOCATION_REASON = `${NAME} uses your location to draw your route and measure distance while you record an activity, including when the screen is off.`;

/** expo-task-manager asks for background fetch. Recording only needs the location mode. */
const withLocationModeOnly: ConfigPlugin = (c) => withInfoPlist(c, (i) => {
  i.modResults.UIBackgroundModes = ['location'];
  return i;
});

const config: ExpoConfig = {
  name: NAME,
  slug: 'farlap',
  scheme: 'farlap',
  version: '1.0.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'automatic',
  ios: {
    bundleIdentifier: APP_ID,
    supportsTablet: false,
    infoPlist: { ITSAppUsesNonExemptEncryption: false },
  },
  android: {
    package: APP_ID,
    adaptiveIcon: {
      backgroundColor: '#4A2260',
      foregroundImage: './assets/android-icon-foreground.png',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
    // Android 13 asks before showing the "recording" notification.
    permissions: ['android.permission.POST_NOTIFICATIONS'],
    // Libraries add these on their own. Farlap needs none of them.
    blockedPermissions: [
      'android.permission.ACCESS_BACKGROUND_LOCATION',
      'android.permission.RECORD_AUDIO',
      'android.permission.CAMERA',
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
      'android.permission.READ_MEDIA_IMAGES',
      'android.permission.READ_MEDIA_VIDEO',
      'android.permission.SYSTEM_ALERT_WINDOW',
      // expo-task-manager would restart its tasks after a reboot. A recording is offered for recovery instead.
      'android.permission.RECEIVE_BOOT_COMPLETED',
    ],
  },
  web: { favicon: './assets/favicon.png', bundler: 'metro', output: 'single' },
  plugins: [
    'expo-router',
    ['expo-splash-screen', { backgroundColor: '#4A2260', image: './assets/splash-icon.png', imageWidth: 160 }],
    ['expo-location', {
      locationWhenInUsePermission: LOCATION_REASON,
      locationAlwaysAndWhenInUsePermission: LOCATION_REASON,
      locationAlwaysPermission: LOCATION_REASON,
      locationFullAccuracyPermission: false,
      motionUsagePermission: false,
      isIosBackgroundLocationEnabled: true,
      isAndroidForegroundServiceEnabled: true,
      // Off on purpose. A recording the user starts, with a notification, does not need it.
      isAndroidBackgroundLocationEnabled: false,
      androidForegroundServiceIcon: './assets/notification-icon.png',
    }],
    ['expo-image-picker', {
      photosPermission: `${NAME} opens your photos so you can add pictures to an activity.`,
      cameraPermission: false, microphonePermission: false,
    }],
    // Apple Health. Nothing runs in the background: Farlap only reads or saves when the person is using it.
    ['@kingstinct/react-native-healthkit', {
      NSHealthShareUsageDescription: `${NAME} reads your workouts, their routes and your heart rate from Apple Health when you bring them in. They stay on this phone unless you share an activity yourself.`,
      NSHealthUpdateUsageDescription: `${NAME} saves the activities you record to Apple Health, with their route, so they count in the Health and Fitness apps.`,
      background: false,
    }],
    'expo-sqlite', 'expo-font', 'expo-web-browser', 'expo-image', 'expo-sharing',
    '@react-native-community/datetimepicker', '@maplibre/maplibre-react-native',
  ],
  // The browser version lives in a folder of a website, for example /farlap/app.
  experiments: { typedRoutes: true, baseUrl: process.env.WEB_BASE_URL ?? '' },
  extra: {
    supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL ?? '',
    supabaseKey: process.env.EXPO_PUBLIC_SUPABASE_KEY ?? '',
    eas: process.env.EAS_PROJECT_ID ? { projectId: process.env.EAS_PROJECT_ID } : undefined,
  },
};

export default withLocationModeOnly(config);
