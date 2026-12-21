import { Stack } from 'expo-router';
import { useState } from 'react';
import { Linking, Platform, Pressable, View } from 'react-native';
import { BRAND } from '../config/brand';
import { Button, Card, Icon, Notice, Row, Screen, Section, T } from '../ui/kit';
import { space } from '../ui/theme';

interface Guide { key: string; title: string; match: RegExp; steps: string[] }

// Menu names come from each maker's public settings and change between versions.
const GUIDES: readonly Guide[] = [
  {
    key: 'samsung', title: 'Samsung', match: /samsung/i, steps: [
      'Open the app settings with the button above.',
      'Tap Battery, then choose Unrestricted.',
      'Go back to the main phone settings. Open Battery, then Background usage limits.',
      `Open Never sleeping apps, tap the plus sign and add ${BRAND.name}.`,
    ],
  },
  {
    key: 'xiaomi', title: 'Xiaomi, Redmi and POCO', match: /xiaomi|redmi|poco/i, steps: [
      'Open the app settings with the button above.',
      'Turn on Autostart.',
      'Tap Battery saver, then choose No restrictions.',
      `Open the recent apps view, hold the ${BRAND.name} card and tap the lock.`,
    ],
  },
  {
    key: 'oppo', title: 'Oppo and Realme', match: /oppo|realme/i, steps: [
      'Open the app settings with the button above.',
      'Tap Battery usage.',
      'Turn on Allow background activity and Allow auto launch.',
      `Open the recent apps view, tap the menu on the ${BRAND.name} card and choose Lock.`,
    ],
  },
  {
    key: 'oneplus', title: 'OnePlus', match: /oneplus/i, steps: [
      'Open the app settings with the button above.',
      'Tap Battery usage, or Battery on older phones.',
      'Turn on Allow background activity, or choose Unrestricted.',
      `Open the recent apps view, tap the menu on the ${BRAND.name} card and choose Lock.`,
    ],
  },
  {
    key: 'huawei', title: 'Huawei and Honor', match: /huawei|honor/i, steps: [
      'Open the main phone settings, then Battery.',
      'Tap App launch, or Launch manager on some phones.',
      `Find ${BRAND.name} and switch it from automatic to manual.`,
      'Turn on all three options: Auto-launch, Secondary launch and Run in background.',
    ],
  },
  {
    key: 'other', title: 'Google Pixel, Motorola and others', match: /./, steps: [
      'Open the app settings with the button above.',
      'Tap App battery usage, or Battery on some phones.',
      'Choose Unrestricted, or turn on Allow background usage.',
    ],
  },
];

const mine = (): string => {
  const maker = Platform.OS === 'android' ? `${Platform.constants.Manufacturer} ${Platform.constants.Brand}` : '';
  return GUIDES.find((g) => g.match.test(maker))?.key ?? 'other';
};

export default function BatteryHelp() {
  const [own] = useState(mine);
  const [open, setOpen] = useState<string | null>(own);
  const title = <Stack.Screen options={{ title: 'Keep recording going' }} />;
  const button = Platform.OS === 'web' ? null : <Button title="Open app settings" icon="cog-outline" onPress={() => void Linking.openSettings()} />;

  if (Platform.OS === 'ios') {
    return (
      <Screen>
        {title}
        <T>An iPhone keeps recording with the screen off. These three things can stop it.</T>
        <Card>
          <Steps list={[
            `Do not swipe ${BRAND.name} away in the app switcher while you record. That closes it.`,
            'In the app settings, tap Location, choose While Using the App and turn on Precise Location.',
            'Low Power Mode can slow down location updates. Turn it off for long activities.',
          ]} />
        </Card>
        {button}
      </Screen>
    );
  }

  const ordered = [...GUIDES.filter((g) => g.key === own), ...GUIDES.filter((g) => g.key !== own)];
  return (
    <Screen>
      {title}
      <T>Some Android phones close apps to save battery, even while they record. A setting on your phone stops that. You only need to do it once.</T>
      {button}
      <Section title="Steps for your phone">
        {ordered.map((g) => (
          <Card key={g.key} style={{ gap: space.s }}>
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: open === g.key }} onPress={() => setOpen(open === g.key ? null : g.key)}
              style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}>
              <Row>
                <T v="strong" style={{ flex: 1 }}>{g.title}</T>
                <Icon name={open === g.key ? 'chevron-up' : 'chevron-down'} tone="faint" />
              </Row>
            </Pressable>
            {open === g.key ? <Steps list={g.steps} /> : null}
          </Card>
        ))}
      </Section>
      <T v="small" tone="soft">The names can differ a little on your phone. Look for words like battery, background or auto-start.</T>
      <Notice>If the phone still stops a recording, nothing up to that moment is lost. Open {BRAND.name} again to continue or save it.</Notice>
    </Screen>
  );
}

function Steps({ list }: { list: readonly string[] }) {
  return (
    <View style={{ gap: space.m }}>
      {list.map((s, i) => (
        <Row key={s} style={{ alignItems: 'flex-start' }}>
          <T v="strong" tone="brand" style={{ width: 20, fontVariant: ['tabular-nums'] }}>{i + 1}</T>
          <T style={{ flex: 1 }}>{s}</T>
        </Row>
      ))}
    </View>
  );
}
