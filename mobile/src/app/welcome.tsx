import { router } from 'expo-router';
import { View } from 'react-native';
import { BRAND } from '../config/brand';
import { saveSettings, useSettings } from '../db/settings';
import { Button, Choice, Icon, Row, Screen, T, type IconName } from '../ui/kit';
import { space } from '../ui/theme';

const POINTS: { icon: IconName; title: string; body: string }[] = [
  { icon: 'gift-outline', title: 'Everything is free', body: 'No subscription, no ads, no locked features.' },
  { icon: 'cellphone-lock', title: 'Your activities stay on this phone', body: 'You do not need an account. Nothing is shared unless you choose to share it.' },
  { icon: 'map-marker-path', title: 'Record, plan and look back', body: 'Runs, rides, walks and more, with routes, records and training trends.' },
];

export default function Welcome() {
  const units = useSettings((s) => s.units);
  const done = async () => {
    await saveSettings({ welcomed: true });
    router.replace('/');
  };
  return (
    <Screen top footer={<Button title="Get started" onPress={() => void done()} />}>
      <View style={{ gap: space.s, paddingTop: space.xl }}>
        <T v="hero" accessibilityRole="header">{BRAND.name}</T>
        <T tone="soft">{BRAND.tagline}</T>
      </View>
      <View style={{ gap: space.l, paddingVertical: space.l }}>
        {POINTS.map((p) => (
          <Row key={p.title} style={{ alignItems: 'flex-start' }}>
            <Icon name={p.icon} tone="go" size={28} />
            <View style={{ flex: 1 }}>
              <T v="strong">{p.title}</T>
              <T tone="soft">{p.body}</T>
            </View>
          </Row>
        ))}
      </View>
      <View style={{ gap: space.s }}>
        <T v="strong">Show distances in</T>
        <Choice label="Units" value={units} onChange={(v) => void saveSettings({ units: v })}
          options={[{ value: 'metric', label: 'Kilometres' }, { value: 'imperial', label: 'Miles' }]} />
      </View>
    </Screen>
  );
}
