import * as Location from 'expo-location';
import { Stack } from 'expo-router';
import { useMemo, useState } from 'react';
import { Alert } from 'react-native';
import { formatClimb } from '../core/format';
import { boundsOf } from '../core/geo';
import { hiddenCircle } from '../core/privacy';
import type { LatLon } from '../core/types';
import { listActivities } from '../db/activities';
import { useQuery } from '../db/changes';
import { addZone, deleteZone, listZones, type SavedZone } from '../db/library';
import { useSettings } from '../db/settings';
import { startArea } from '../features/routes';
import { hasLocationPermission } from '../recording/source';
import { Button, Card, Choice, Empty, Field, IconButton, ListRow, Loading, Notice, Row, Screen, Section, T } from '../ui/kit';
import { MapView } from '../ui/MapView';
import { radius, useTheme } from '../ui/theme';

const SIZES = [200, 400, 800];

export default function PrivatePlaces() {
  const zones = useQuery('zones', ['zone'], listZones);
  const [adding, setAdding] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const units = useSettings((s) => s.units);

  const title = <Stack.Screen options={{ title: 'Private places' }} />;
  if (zones.error) return <Screen>{title}<Notice kind="bad">We could not load your private places. Go back and try again. ({zones.error.message})</Notice></Screen>;
  if (!zones.data) return <Screen>{title}<Loading /></Screen>;

  const remove = (z: SavedZone) => Alert.alert(`Delete “${z.name}”?`, 'Activities you share, also the ones you shared before, can then show routes near this place.', [
    { text: 'Keep it', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => { deleteZone(z.id).catch((e: Error) => setProblem(`The place was not deleted. Try again. (${e.message})`)); } },
  ]);

  if (adding) return <>{title}<Adder zones={zones.data} onDone={() => setAdding(false)} /></>;
  return (
    <Screen footer={<Button title="Add a place" icon="plus" onPress={() => setAdding(true)} />}>
      {title}
      {problem ? <Notice kind="bad">{problem}</Notice> : null}
      <T>When you share an activity, the part inside a private place is removed on this phone first, so it is never uploaded.</T>
      <T tone="soft">The hidden circle is shifted a little on purpose. If your home were exactly in the middle, people could work out the address.</T>
      <Notice kind="warn">A Safety link is different. While it is on, it shows your exact position to everyone who has the link, also inside your private places.</Notice>
      {zones.data.length ? (
        <Section title="Your places">
          <Card>
            {zones.data.map((z) => (
              <ListRow key={z.id} icon="shield-home-outline" title={z.name} detail={`Hidden circle of ${formatClimb(z.radiusM, units)}`}
                right={<IconButton name="trash-can-outline" label={`Delete ${z.name}`} tone="bad" onPress={() => remove(z)} />} />
            ))}
          </Card>
        </Section>
      ) : (
        <Card><Empty icon="shield-home-outline" title="No private places yet" body="Add your home, work, or any place that you do not want to show on shared activities." /></Card>
      )}
      <Notice>Places are saved only on this phone. When you add or delete one, activities that you shared before are updated too, the next time your phone is online.</Notice>
    </Screen>
  );
}

/** A circle as a closed line, for the map. */
function ring(centre: LatLon, radiusM: number): LatLon[] {
  const lat = radiusM / 111_195;
  const lon = lat / Math.max(0.01, Math.cos((centre.lat * Math.PI) / 180));
  return Array.from({ length: 49 }, (_, i) => {
    const a = (i / 48) * 2 * Math.PI;
    return { lat: centre.lat + lat * Math.sin(a), lon: centre.lon + lon * Math.cos(a) };
  });
}

function Adder({ zones, onDone }: { zones: readonly SavedZone[]; onDone: () => void }) {
  const { c } = useTheme();
  const units = useSettings((s) => s.units);
  const secret = useSettings((s) => s.secret);
  const [place, setPlace] = useState<LatLon | null>(null);
  const [name, setName] = useState('');
  const [radiusM, setRadius] = useState(400);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const start = useQuery('zone-start', [], async () => {
    // Uses the location only if the person already allowed it.
    const fix = await hasLocationPermission().then((ok) => (ok ? Location.getLastKnownPositionAsync() : null)).catch(() => null);
    return { area: startArea(fix && { lat: fix.coords.latitude, lon: fix.coords.longitude }, (await listActivities({ limit: 20 })).map((a) => a.preview)) };
  });

  const circle = useMemo(() => {
    if (!place) return null;
    const h = hiddenCircle(place, radiusM, secret);
    return ring(h, h.radiusM);
  }, [place, radiusM, secret]);
  const lines = useMemo(() => [
    ...zones.map((z) => { const h = hiddenCircle(z, z.radiusM, secret); return { id: z.id, pieces: [ring(h, h.radiusM)], color: c.faint, width: 2 }; }),
    ...(circle ? [{ id: 'new', pieces: [circle], color: c.brand, width: 3 }] : []),
  ], [zones, circle, secret, c]);
  const dots = useMemo(() => (place ? [{ id: 'place', ...place, radius: 7 }] : []), [place]);

  const save = async () => {
    if (!place) return;
    setBusy(true);
    try {
      await addZone({ ...place, name: name.trim(), radiusM });
      onDone();
    } catch (e) {
      setProblem(`The place was not saved. Try again. (${e instanceof Error ? e.message : String(e)})`);
      setBusy(false);
    }
  };

  return (
    <Screen footer={
      <Row>
        <Button title="Cancel" kind="quiet" onPress={onDone} style={{ flex: 1 }} />
        <Button title="Save place" busy={busy} disabled={!place || !name.trim()} onPress={() => void save()} style={{ flex: 1 }} />
      </Row>
    }>
      {problem ? <Notice kind="bad">{problem}</Notice> : null}
      <T>{place ? 'Everything inside the circle stays hidden. Tap again to move it.' : 'Move the map to the place, then tap it.'}</T>
      {start.loading ? <Loading /> : (
        <MapView label={place ? 'Map with your new private place' : 'Map. Tap a place to hide it.'} style={{ height: 320, borderRadius: radius.l }}
          lines={lines} dots={dots} fit={circle ? boundsOf(circle) : start.data?.area ?? null} fitKey={circle ? String(radiusM) : ''} onPress={setPlace} />
      )}
      <Field label="Name" value={name} onChangeText={setName} placeholder="Home" maxLength={40} hint="Only you see this name." />
      <Section title="How much to hide">
        <Choice<number> label="Size of the hidden circle" value={radiusM} onChange={setRadius} options={SIZES.map((m) => ({ value: m, label: formatClimb(m, units) }))} />
        <T v="small" tone="soft">Pick a larger circle where few people live. The circle reaches this far from its centre, in every direction.</T>
      </Section>
    </Screen>
  );
}
