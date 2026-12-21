import { Redirect, router } from 'expo-router';
import { Tabs } from 'expo-router/js-tabs';
import { useEffect } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSettings } from '../../db/settings';
import { restore, useRecorder } from '../../recording/recorder';
import { Icon, type IconName } from '../../ui/kit';
import { useTheme } from '../../ui/theme';

const TABS: { name: string; title: string; icon: IconName }[] = [
  { name: 'index', title: 'Today', icon: 'white-balance-sunny' },
  { name: 'journal', title: 'Journal', icon: 'notebook-outline' },
  { name: 'go', title: 'Go', icon: 'play-circle' },
  { name: 'places', title: 'Places', icon: 'map-outline' },
  { name: 'people', title: 'People', icon: 'account-group-outline' },
];

export default function TabsLayout() {
  const { c } = useTheme();
  const { bottom } = useSafeAreaInsets();
  const welcomed = useSettings((s) => s.welcomed);
  const recording = useRecorder((s) => s.session != null);
  // Reopening the app during a recording goes straight back to it. The root layout reports a failed restore.
  useEffect(() => {
    if (welcomed) void restore().then(() => { if (useRecorder.getState().session) router.navigate('/go'); }, () => undefined);
  }, [welcomed]);
  if (!welcomed) return <Redirect href="/welcome" />;
  return (
    <Tabs screenOptions={{
      headerShown: false, tabBarActiveTintColor: c.brand, tabBarInactiveTintColor: c.soft,
      tabBarStyle: { backgroundColor: c.card, borderTopColor: c.line, height: 58 + bottom }, tabBarLabelStyle: { fontSize: 12, fontWeight: '600' },
    }}>
      {TABS.map((t) => (
        <Tabs.Screen key={t.name} name={t.name} options={{
          title: t.title,
          tabBarBadge: t.name === 'go' && recording ? '●' : undefined,
          tabBarBadgeStyle: { backgroundColor: c.go, color: c.onGo },
          tabBarIcon: ({ focused }) => <Icon name={t.icon} size={t.name === 'go' ? 30 : 24} tone={t.name === 'go' ? 'go' : focused ? 'brand' : 'soft'} />,
        }} />
      ))}
    </Tabs>
  );
}
