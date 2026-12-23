import Constants from 'expo-constants';
import { Stack } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { View } from 'react-native';
import { isSocialAvailable } from '../backend/client';
import { BRAND } from '../config/brand';
import { Card, ListRow, Notice, Screen, Section, T } from '../ui/kit';
import { space } from '../ui/theme';

const MAPS = [
  { name: 'OpenStreetMap contributors', about: 'Map data, under the Open Database License', url: 'https://www.openstreetmap.org/copyright' },
  { name: 'OpenMapTiles', about: 'Map structure and styles', url: 'https://openmaptiles.org/' },
  { name: 'OpenFreeMap', about: 'Free map hosting', url: 'https://openfreemap.org/' },
];

/** Licences as stated in each package. */
const PARTS = [
  { name: 'React, React Native, Expo and Expo Router', licence: 'MIT' },
  { name: 'MapLibre React Native', licence: 'MIT' },
  { name: 'MapLibre Native', licence: 'BSD 2-Clause' },
  { name: 'React Native SVG, Reanimated and Gesture Handler', licence: 'MIT' },
  { name: 'Supabase JS, Zustand and fflate', licence: 'MIT' },
  { name: 'Material Design Icons', licence: 'Apache 2.0' },
  { name: 'Bricolage Grotesque font', licence: 'SIL Open Font License 1.1' },
];

export default function About() {
  const [problem, setProblem] = useState<string | null>(null);
  const open = (url: string) => {
    setProblem(null);
    WebBrowser.openBrowserAsync(url).catch(() => setProblem(`The page did not open. You can type this address in a browser: ${url}`));
  };
  return (
    <Screen>
      <Stack.Screen options={{ title: 'About' }} />
      <View style={{ gap: space.xs }}>
        <T v="title" accessibilityRole="header">{BRAND.name}</T>
        <T tone="soft">Version {Constants.expoConfig?.version ?? 'unknown'}</T>
      </View>
      <T>{BRAND.name} is free. There is no subscription and nothing is locked, and your data is never sold.</T>
      {problem ? <Notice kind="bad">{problem}</Notice> : null}

      <Section title="Your rights">
        <Card>
          <ListRow icon="shield-check-outline" title="Privacy policy" onPress={() => open(`${BRAND.siteUrl}/privacy.html`)} />
          {isSocialAvailable() ? <ListRow icon="file-document-outline" title="Terms of use" onPress={() => open(`${BRAND.siteUrl}/terms.html`)} /> : null}
          <ListRow icon="email-outline" title="Contact us" detail="For questions, reports, and your data"
            onPress={() => open(isSocialAvailable() ? `${BRAND.siteUrl}/terms.html#contact` : BRAND.feedbackUrl)} />
        </Card>
      </Section>

      <Section title="Maps">
        <Card>
          {MAPS.map((m) => <ListRow key={m.name} title={m.name} detail={m.about} onPress={() => open(m.url)} />)}
        </Card>
      </Section>

      <Section title="Built with">
        <Card>
          {PARTS.map((p) => <ListRow key={p.name} title={p.name} detail={p.licence} />)}
        </Card>
        <T v="small" tone="soft">Thank you to the people who make these and share them.</T>
      </Section>
    </Screen>
  );
}
