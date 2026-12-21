import { Directory, File, Paths } from 'expo-file-system';
import { router, Stack, useLocalSearchParams, type Href } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { useMemo, useState } from 'react';
import { Alert, View } from 'react-native';
import { formatDistance, formatDuration, formatSpeed } from '../../core/format';
import { boundsOf, decodePolyline } from '../../core/geo';
import { SPORT_INFO, type LatLon, type Sport } from '../../core/types';
import { listActivities } from '../../db/activities';
import { useQuery } from '../../db/changes';
import { deleteRoute, getRoute, saveRoute, type SavedRoute } from '../../db/library';
import { useSettings } from '../../db/settings';
import { routeToGpx, usualSpeeds } from '../../features/routes';
import { Button, Card, Choice, Empty, Field, IconButton, ListRow, Loading, Notice, Row, Screen, Stat, T } from '../../ui/kit';
import { MapView } from '../../ui/MapView';
import { radius, space, SPORT_ICON, useTheme } from '../../ui/theme';

export default function RouteScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, error } = useQuery(`route-detail:${id}`, ['route'], async () => {
    const route = await getRoute(id);
    return { route, points: route ? decodePolyline(route.line) : [] };
  });
  const title = <Stack.Screen options={{ title: 'Route' }} />;
  if (error) return <Screen>{title}<Notice kind="bad">We could not open this route. Go back and try again. ({error.message})</Notice></Screen>;
  if (!data) return <Screen>{title}<Loading /></Screen>;
  if (!data.route) return <Screen>{title}<Empty icon="map-marker-off-outline" title="This route is gone" body="It may have been deleted. You can plan a new one from Places." /></Screen>;
  return <>{title}<Detail route={data.route} points={data.points} /></>;
}

function Detail({ route, points }: { route: SavedRoute; points: LatLon[] }) {
  const { c } = useTheme();
  const [name, setName] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);

  const lines = useMemo(() => [{ id: 'route', pieces: [points], width: 5 }], [points]);
  const dots = useMemo(() => [
    { id: 'end', ...points[points.length - 1]!, radius: 7, color: c.bad }, { id: 'start', ...points[0]!, radius: 7, color: c.go },
  ], [points, c]);

  /** Runs an action and explains it if it fails. */
  const attempt = async (what: string, work: () => Promise<unknown>) => {
    setProblem(null);
    try { await work(); } catch (e) { setProblem(`${what} (${e instanceof Error ? e.message : String(e)})`); }
  };
  const rename = () => attempt('The name was not saved. Try again.', async () => {
    await saveRoute({ ...route, name: name!.trim() });
    setName(null);
  });
  const share = async () => {
    setSharing(true);
    await attempt('The route could not be shared. Try again.', () => shareGpx(route.name, points));
    setSharing(false);
  };
  const remove = () => Alert.alert('Delete this route?', `“${route.name}” will be deleted from this phone. Your activities stay.`, [
    { text: 'Keep it', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => void attempt('The route was not deleted. Try again.', async () => { await deleteRoute(route.id); router.back(); }) },
  ]);

  return (
    <Screen footer={<Button title="Go with this route" kind="go" icon="navigation-variant-outline"
      // Goes back to the tabs. navigate() would put a second copy of them on top.
      onPress={() => router.dismissTo({ pathname: '/(tabs)/go', params: { route: route.id } })} />}>
      {problem ? <Notice kind="bad">{problem}</Notice> : null}
      <MapView label={`Map of ${route.name}`} style={{ height: 320, borderRadius: radius.l }} lines={lines} dots={dots}
        fit={boundsOf(points)} fitKey={route.line} />
      {name === null ? (
        <Row>
          <T v="title" accessibilityRole="header" style={{ flex: 1 }}>{route.name}</T>
          <IconButton name="pencil-outline" label="Rename this route" onPress={() => setName(route.name)} />
        </Row>
      ) : (
        <Card>
          <Field label="Name" value={name} onChangeText={setName} maxLength={80} autoFocus returnKeyType="done" error={name.trim() ? null : 'Give the route a name.'}
            onSubmitEditing={() => { if (name.trim()) void rename(); }} />
          <Row>
            <Button title="Cancel" kind="quiet" onPress={() => setName(null)} style={{ flex: 1 }} />
            <Button title="Save name" disabled={!name.trim()} onPress={() => void rename()} style={{ flex: 1 }} />
          </Row>
        </Card>
      )}
      <Estimate distanceM={route.distanceM} />
      <Card>
        <ListRow icon="map-marker-plus-outline" title="Change the line" onPress={() => router.push(`/route/new?id=${route.id}` as Href)} />
        <ListRow icon="share-variant-outline" title={sharing ? 'Getting the file ready' : 'Share as a GPX file'} detail="Works with most watches, bike computers and map apps"
          onPress={sharing ? undefined : () => void share()} />
      </Card>
      <T v="small" tone="soft">Planned on {new Date(route.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}.</T>
      <Button title="Delete route" kind="danger" icon="trash-can-outline" onPress={remove} />
    </Screen>
  );
}

/** How long the route should take, from the person's own latest activities. */
function Estimate({ distanceM }: { distanceM: number }) {
  const units = useSettings((s) => s.units);
  const lastSport = useSettings((s) => s.lastSport);
  const [picked, setPicked] = useState<Sport | null>(null);
  const { data: speeds, error } = useQuery('usual-speeds', ['activity'], async () => usualSpeeds(await listActivities({ limit: 500 })));
  const sports = [...(speeds?.keys() ?? [])];
  const sport = picked && speeds?.has(picked) ? picked : speeds?.has(lastSport) ? lastSport : sports[0];
  const speed = sport && speeds?.get(sport);
  return (
    <Card>
      <Row wrap>
        <Stat label="Distance" value={formatDistance(distanceM, units)} />
        {speed ? <Stat label="Likely time" value={formatDuration(Math.round(distanceM / speed / 60) * 60)} /> : null}
      </Row>
      {speed && sport ? (
        <View style={{ gap: space.m }}>
          {sports.length > 1 ? (
            <Choice<Sport> label="Sport for the likely time" value={sport} onChange={setPicked}
              options={sports.map((s) => ({ value: s, label: SPORT_INFO[s].label, icon: SPORT_ICON[s] }))} />
          ) : null}
          <T v="small" tone="soft">
            Based on your latest activities of this kind, at {formatSpeed(speed, sport, units)}. Hills and stops add time.
          </T>
        </View>
      ) : (
        <T v="small" tone="soft">{error ? 'We could not work out your usual speed.' : speeds ? 'Record a few activities and your likely time will show here.' : 'Working out your likely time.'}</T>
      )}
    </Card>
  );
}

async function shareGpx(name: string, points: readonly LatLon[]): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) throw new Error('This device has no way to share files');
  // Letters from every language are fine in a file name. These characters are not.
  const safe = name.replace(/[\\/:*?#%"<>|\u0000-\u001F]+/g, ' ').trim().slice(0, 60) || 'route';
  const folder = new Directory(Paths.cache, 'export');
  // Older files are removed, because they show where the person goes.
  if (folder.exists) folder.delete();
  folder.create({ intermediates: true });
  const file = new File(folder, `${safe}.gpx`);
  await file.write(routeToGpx(name, points));
  await Sharing.shareAsync(file.uri, { mimeType: 'application/gpx+xml', UTI: 'com.topografix.gpx', dialogTitle: `Share ${name}` });
}
