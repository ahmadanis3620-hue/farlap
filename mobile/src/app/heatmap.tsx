import { router, Stack } from 'expo-router';
import { useDeferredValue, useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { boundsOf } from '../core/geo';
import { SPORT_INFO, type Sport } from '../core/types';
import { listActivities } from '../db/activities';
import { useQuery } from '../db/changes';
import { heatChoices, heatOpacity, prepareHeat, usualArea, type HeatFilter } from '../features/heatmap';
import { Button, Choice, Empty, Loading, Notice, Screen, T } from '../ui/kit';
import { MapView } from '../ui/MapView';
import { space, SPORT_ICON, useTheme } from '../ui/theme';

const ALL = 'all';

export default function MyMap() {
  const { c } = useTheme();
  const inset = useSafeAreaInsets();
  const { data, error } = useQuery('heatmap', ['activity'], () => listActivities());
  const [filter, setFilter] = useState<HeatFilter>({ sport: null, year: null });
  const [wide, setWide] = useState(false);
  // Thousands of lines take a moment. The buttons answer at once and the map follows.
  const drawn = useDeferredValue(filter);

  const choices = useMemo(() => heatChoices(data ?? []), [data]);
  const heat = useMemo(() => prepareHeat(data ?? [], drawn), [data, drawn]);
  const lines = useMemo(() => heat.pieces.map((p) => ({ id: p.id, pieces: [p.points], width: 3, opacity: heatOpacity(heat.pieces.length) })), [heat]);
  const usual = useMemo(() => usualArea(heat.pieces), [heat]);
  const whole = useMemo(() => boundsOf(heat.pieces.flatMap((p) => p.points)), [heat]);
  const travelled = usual != null && whole != null && (whole.minLat < usual.minLat || whole.maxLat > usual.maxLat || whole.minLon < usual.minLon || whole.maxLon > usual.maxLon);

  const title = <Stack.Screen options={{ title: 'My map' }} />;
  if (error) return <Screen>{title}<Notice kind="bad">We could not read your activities. Go back and try again. ({error.message})</Notice></Screen>;
  if (!data) return <Screen>{title}<Loading /></Screen>;
  if (!choices.sports.length) {
    return (
      <Screen>
        {title}
        <Empty icon="map-outline" title="Your map is still blank" body="Record or import an activity with a route, and it is drawn here."
          action={<Button title="Record an activity" kind="go" onPress={() => router.dismissTo('/go')} />} />
      </Screen>
    );
  }

  const count = heat.pieces.length;
  const number = (n: number) => n.toLocaleString();
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      {title}
      <MapView label={`Map with ${count} of your activities`} style={{ flex: 1 }} lines={lines}
        fit={wide ? whole : usual ?? whole} fitKey={`${drawn.sport}|${drawn.year}|${wide}`} />
      <View style={{ backgroundColor: c.card, paddingVertical: space.m, paddingBottom: space.m + inset.bottom, gap: space.m }}>
        {choices.sports.length > 1 ? (
          <Strip>
            <Choice<Sport | typeof ALL> label="Sport" value={filter.sport ?? ALL} onChange={(v) => setFilter({ ...filter, sport: v === ALL ? null : v })}
              options={[{ value: ALL, label: 'All sports' }, ...choices.sports.map((s) => ({ value: s, label: SPORT_INFO[s].label, icon: SPORT_ICON[s] }))]} />
          </Strip>
        ) : null}
        {choices.years.length > 1 ? (
          <Strip>
            <Choice<number> label="Year" value={filter.year ?? 0} onChange={(v) => setFilter({ ...filter, year: v || null })}
              options={[{ value: 0, label: 'All years' }, ...choices.years.map((y) => ({ value: y, label: String(y) }))]} />
          </Strip>
        ) : null}
        <View style={{ paddingHorizontal: space.l, gap: space.s }}>
          {heat.capped ? (
            <Notice kind="warn">
              Showing your newest {number(count)} of {number(heat.total)} activities, so the map stays quick. Pick a sport or a year to see the others.
            </Notice>
          ) : (
            <T v="small" accessibilityLiveRegion="polite">
              {count === 0 ? 'Nothing matches. Pick another sport or year.' : count === 1 ? '1 activity on the map' : `${number(count)} activities on the map`}
            </T>
          )}
          <T v="small" tone="soft">Made on this phone from your own activities. Nobody else can see it.</T>
          {travelled || wide ? (
            <Button title={wide ? 'Show my usual area' : 'Show everywhere I have been'} kind="quiet" icon={wide ? 'home-outline' : 'earth'} onPress={() => setWide(!wide)} />
          ) : null}
        </View>
      </View>
    </View>
  );
}

/** One line of buttons that scrolls sideways, so the map keeps its space. */
function Strip({ children }: { children: React.ReactNode }) {
  return <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: space.l }}>{children}</ScrollView>;
}
