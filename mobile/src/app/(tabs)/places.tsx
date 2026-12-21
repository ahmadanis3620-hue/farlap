import { router, type Href } from 'expo-router';
import { useMemo, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { formatDistance, formatDuration } from '../../core/format';
import { SPORT_INFO } from '../../core/types';
import { listActivities } from '../../db/activities';
import { useQuery, type QueryState } from '../../db/changes';
import { listRoutes, listStretches } from '../../db/library';
import { useSettings } from '../../db/settings';
import { heatOpacity, prepareHeat, usualArea } from '../../features/heatmap';
import { Button, Card, Empty, Icon, Loading, Notice, Row, Screen, Section, T } from '../../ui/kit';
import { MapView } from '../../ui/MapView';
import { RouteThumb } from '../../ui/RouteThumb';
import { radius, space } from '../../ui/theme';

/** The preview is small, so recent activities are enough. */
const PREVIEW = { activities: 200, points: 20_000 };

export default function Places() {
  const units = useSettings((s) => s.units);
  const heat = useQuery('places:map', ['activity'], async () =>
    prepareHeat(await listActivities({ limit: PREVIEW.activities }), { sport: null, year: null }, PREVIEW));
  const routes = useQuery('routes', ['route'], listRoutes);
  const stretches = useQuery('stretches', ['stretch', 'activity'], listStretches);

  const pieces = heat.data?.pieces;
  const lines = useMemo(() => (pieces ?? []).map((p) => ({ id: p.id, pieces: [p.points], width: 3, opacity: heatOpacity(pieces!.length) })), [pieces]);
  const area = useMemo(() => usualArea(pieces ?? []), [pieces]);

  return (
    <Screen top>
      <T v="title" accessibilityRole="header">Places</T>

      <Section title="My map">
        <Loaded query={heat} what="your map">
          {area ? (
            <View style={{ height: 200, borderRadius: radius.l, overflow: 'hidden' }}>
              <MapView label="Map of your recent activities" style={{ flex: 1 }} lines={lines} fit={area} fitKey={pieces?.[0]?.id} interactive={false} />
              {/* The map would keep the touch for itself, so the button lies on top of it. */}
              <Pressable accessibilityRole="button" accessibilityLabel="Open my map" onPress={() => router.push('/heatmap' as Href)}
                style={({ pressed }) => [StyleSheet.absoluteFill, { opacity: pressed ? 0.6 : 1, justifyContent: 'flex-start', alignItems: 'flex-end', padding: space.s }]}>
                <Card style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingVertical: space.s, paddingHorizontal: space.m }}>
                  <Icon name="arrow-expand" size={18} tone="brand" />
                  <T v="small" style={{ fontWeight: '600' }}>Open</T>
                </Card>
              </Pressable>
            </View>
          ) : (
            <Card>
              <Empty icon="map-outline" title="Your map is still blank" body="Every activity you record or import is drawn here. Only you can see it." />
            </Card>
          )}
        </Loaded>
      </Section>

      <Section title="Routes">
        <Loaded query={routes} what="your routes">
          {routes.data?.length ? routes.data.map((r) => (
            <Card key={r.id} label={`${r.name}, ${formatDistance(r.distanceM, units)}`} onPress={() => router.push(`/route/${r.id}` as Href)} style={{ padding: space.m }}>
              <Row>
                <RouteThumb line={r.line} size={56} />
                <View style={{ flex: 1 }}>
                  <T v="strong" numberOfLines={2}>{r.name}</T>
                  <T v="small" tone="soft">{formatDistance(r.distanceM, units)}</T>
                </View>
                <Icon name="chevron-right" tone="faint" />
              </Row>
            </Card>
          )) : (
            <Card>
              <Empty icon="map-marker-path" title="No routes yet" body="Draw one on the map, or open a GPX file. Then follow it while you record." />
            </Card>
          )}
        </Loaded>
        <Button title="Plan a route" icon="plus" kind="quiet" onPress={() => router.push('/route/new' as Href)} />
      </Section>

      <Section title="Stretches">
        <T v="small" tone="soft">A stretch is a piece of road or trail that you time yourself on. To make one, open an activity in your Journal and tap “Make a stretch from this”.</T>
        <Loaded query={stretches} what="your stretches">
          {stretches.data?.length ? stretches.data.map((s) => {
            const times = s.count === 1 ? '1 time' : `${s.count} times`;
            const about = `${SPORT_INFO[s.sport].label}, ${formatDistance(s.distanceM, units)}`;
            return (
              <Card key={s.id} label={`${s.name}. ${about}. ${s.bestS != null ? `Best ${formatDuration(s.bestS)}, ${times}` : 'No times yet'}`}
                onPress={() => router.push(`/stretch/${s.id}` as Href)} style={{ padding: space.m }}>
                <Row>
                  <RouteThumb line={s.line} size={56} />
                  <View style={{ flex: 1 }}>
                    <T v="strong" numberOfLines={2}>{s.name}</T>
                    <T v="small" tone="soft">{about}</T>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <T v="strong" style={{ fontVariant: ['tabular-nums'] }}>{s.bestS != null ? formatDuration(s.bestS) : '–'}</T>
                    <T v="small" tone="soft">{s.bestS != null ? `Best of ${s.count}` : 'No times yet'}</T>
                  </View>
                </Row>
              </Card>
            );
          }) : (
            <Card>
              <Empty icon="timer-outline" title="No stretches yet" body="Pick the part of an activity that you want to time. Your other activities are checked for it too."
                action={<Button title="Open Journal" kind="quiet" onPress={() => router.navigate('/journal' as Href)} />} />
            </Card>
          )}
        </Loaded>
      </Section>
    </Screen>
  );
}

function Loaded({ query, what, children }: { query: QueryState<unknown>; what: string; children: ReactNode }) {
  if (query.error) return <Notice kind="bad">We could not load {what}. Close the app and open it again. ({query.error.message})</Notice>;
  // Reloading keeps the old list on screen, so nothing flickers.
  return query.data === undefined ? <Loading /> : <>{children}</>;
}
