import '../config/polyfills';
// Loading the recorder here registers the background task before any screen exists.
import { restore } from '../recording/recorder';
import { BricolageGrotesque_600SemiBold } from '@expo-google-fonts/bricolage-grotesque/600SemiBold';
import { BricolageGrotesque_700Bold } from '@expo-google-fonts/bricolage-grotesque/700Bold';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { Appearance, AppState } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { restore as restoreSafetyLink } from '../backend/safety';
import { syncNow } from '../backend/share';
import { useDiagnostics } from '../config/diagnostics';
import { onChange } from '../db/changes';
import { loadSettings, useSettings } from '../db/settings';
import { Button, Empty, Screen } from '../ui/kit';
import { font, useTheme } from '../ui/theme';

void SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  useDiagnostics();
  const { c, dark } = useTheme();
  const [fontsReady, fontError] = useFonts({ BricolageGrotesque_600SemiBold, BricolageGrotesque_700Bold });
  const ready = useSettings((s) => s.ready);
  const appearance = useSettings((s) => s.appearance);
  // Alerts, pickers and the keyboard follow the choice too. Browsers have no such switch.
  useEffect(() => { Appearance.setColorScheme?.(appearance === 'system' ? 'auto' : appearance); }, [appearance]);
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    loadSettings().then(restore).then(() => setFailed(null), (e: unknown) => setFailed(e instanceof Error ? e.message : String(e)));
  }, [attempt]);
  useEffect(() => {
    if (!ready) return;
    // Sharing happens in the background and does nothing when it is not set up.
    void restoreSafetyLink().catch(() => undefined);
    void syncNow();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => { clearTimeout(timer); timer = setTimeout(() => void syncNow(), 3000); };
    const stop = onChange(['activity', 'zone'], soon);
    const app = AppState.addEventListener('change', (s) => { if (s === 'active') soon(); });
    return () => { clearTimeout(timer); stop(); app.remove(); };
  }, [ready]);
  const show = (fontsReady || !!fontError) && (ready || !!failed);
  useEffect(() => { if (show) void SplashScreen.hideAsync(); }, [show]);
  if (!show) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: c.bg }}>
      <SafeAreaProvider>
        <StatusBar style={dark ? 'light' : 'dark'} />
        {failed ? (
          <Screen top>
            <Empty icon="database-alert-outline" title="Your data could not be opened"
              body={`Nothing has been deleted. Make sure the phone has free space, then try again. (${failed})`}
              action={<Button title="Try again" onPress={() => setAttempt((n) => n + 1)} />} />
          </Screen>
        ) : (
          <Stack screenOptions={{
            headerStyle: { backgroundColor: c.bg }, headerTintColor: c.ink, headerShadowVisible: false,
            headerTitleStyle: { fontFamily: font.displaySemi }, contentStyle: { backgroundColor: c.bg }, headerBackButtonDisplayMode: 'minimal',
          }}>
            <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
            <Stack.Screen name="welcome" options={{ headerShown: false, gestureEnabled: false }} />
          </Stack>
        )}
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
