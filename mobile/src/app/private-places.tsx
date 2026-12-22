import * as Location from 'expo-location';
import { Stack } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import { Alert } from 'react-native';
import { formatClimb } from '../core/format';
import { boundsOf } from '../core/geo';
import type { Spot } from '../core/privacy';
import type { LatLon } from '../core/types';
import { listActivities } from '../db/activities';
import { useQuery } from '../db/changes';
import { addZone, deleteZone, listZones, type SavedZone } from '../db/library';
import { useSettings } from '../db/settings';
import { keepSpot, previewSpot, SIZES_M, zoneCircles, zoneRadius } from '../db/spots';
import { startArea } from '../features/routes';
import { hasLocationPermission } from '../recording/source';
import { Button, Card, Choice, Empty, Field, IconButton, ListRow, Loading, Notice, Row, Screen, Section, T } from '../ui/kit';
import { MapView } from '../ui/MapView';
import { askToShowMore } from '../ui/share';
import { radius, useTheme } from '../ui/theme';

export default function PrivatePlaces() {
  const zones = useQuery('zones', ['zone'], listZones);
  const [adding, setAdding] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const units = useSettings((s) => s.units);

  const title = <Stack.Screen options={{ title: 'Private places' }} />;
  if (zones.error) return <Screen>{title}<Notice kind="bad">We could not load your private places. Go back and try again. ({zones.error.message})</Notice></Screen>;
  if (!zones.data) return <Screen>{title}<Loading /></Screen>;

  const deletePlace = async (z: SavedZone) => {
    setProblem(null);
    try {
      await deleteZone(z.id);
      await askToShowMore();
    } catch (e) {
      setProblem(`The place was not deleted. Try again. (${e instanceof Error ? e.message : String(e)})`);
    }
  };
  const remove = (z: SavedZone) => Alert.alert(`Delete “${z.name}”?`, 'Activities you share from now on can then show routes near this place. The ones you already shared keep it hidden.', [
    { text: 'Keep it', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => void deletePlace(z) },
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
      <Notice>Places are saved only on this phone. When you add one, it is also hidden on activities you already shared, the next time your phone is online. When you delete one, those stay as they are, unless you say otherwise.</Notice>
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
  const circles = useQuery('zone-circles', ['zone'], zoneCircles).data;
  // The circle belongs to the spot, not to the exact place, so nearby places can share one.
  const [picked, setPicked] = useState<{ place: LatLon; spot: Spot } | null>(null);
  const place = picked?.place;
  const taps = useRef(0);
  const [name, setName] = useState('');
  const [radiusM, setRadius] = useState(400);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const start = useQuery('zone-start', [], async () => {
    // Uses the location only if the person already allowed it.
    const fix = await hasLocationPermission().then((ok) => (ok ? Location.getLastKnownPositionAsync() : null)).catch(() => null);
    return { area: startArea(fix && { lat: fix.coords.latitude, lon: fix.coords.longitude }, (await listActivities({ limit: 20 })).map((a) => a.preview)) };
  });

  const pick = (at: LatLon) => {
    const tap = ++taps.current;
    setProblem(null);
    previewSpot(at).then(
      (spot) => { if (tap === taps.current) setPicked({ place: at, spot }); },
      (e: Error) => setProblem(`That did not work. Tap the place again. (${e.message})`),
    );
  };

  // A place far from the middle of a shared spot gets a larger circle. Show the one that is used.
  const circle = useMemo(() => (picked ? ring(picked.spot.centre, zoneRadius(picked.place, picked.spot, radiusM)) : null), [picked, radiusM]);
  const lines = useMemo(() => [
    ...zones.flatMap((z) => { const h = circles?.get(z.id); return h ? [{ id: z.id, pieces: [ring(h, h.radiusM)], color: c.faint, width: 2 }] : []; }),
    ...(circle ? [{ id: 'new', pieces: [circle], color: c.brand, width: 3 }] : []),
  ], [zones, circles, circle, c]);
  const dots = useMemo(() => (place ? [{ id: 'place', ...place, radius: 7 }] : []), [place]);

  const save = async () => {
    if (!picked) return;
    setBusy(true);
    try {
      await keepSpot(picked.spot);
      await addZone({ ...picked.place, name: name.trim(), radiusM });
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
          lines={lines} dots={dots} fit={circle ? boundsOf(circle) : start.data?.area ?? null} fitKey={circle ? String(radiusM) : ''} onPress={pick} />
      )}
      <Field label="Name" value={name} onChangeText={setName} placeholder="Home" maxLength={40} hint="Only you see this name." />
      <Section title="How much to hide">
        <Choice<number> label="Size of the hidden circle" value={radiusM} onChange={setRadius} options={SIZES_M.map((m) => ({ value: m, label: formatClimb(m, units) }))} />
        <T v="small" tone="soft">Pick a larger circle where few people live. The circle reaches this far from its centre, in every direction.</T>
      </Section>
    </Screen>
  );
}
