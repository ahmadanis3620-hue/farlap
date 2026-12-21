import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import * as Location from 'expo-location';
import { router, Stack, useLocalSearchParams, usePreventRemove, type Href } from 'expo-router';
import { useMemo, useReducer, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { formatDistance } from '../../core/format';
import { boundsOf, decodePolyline, encodePolyline, pathLength, type Bounds } from '../../core/geo';
import type { LatLon } from '../../core/types';
import { listActivities } from '../../db/activities';
import { useQuery } from '../../db/changes';
import { getRoute, saveRoute, type SavedRoute } from '../../db/library';
import { useSettings } from '../../db/settings';
import { canClose, canReturn, editDraft, newDraft, routeFromGpx, startArea } from '../../features/routes';
import { hasLocationPermission } from '../../recording/source';
import { Button, Empty, Field, Icon, Loading, Notice, Row, Screen, T, type IconName } from '../../ui/kit';
import { MapView } from '../../ui/MapView';
import { space, useTheme } from '../../ui/theme';

/** Bigger files are recordings of whole expeditions and would freeze the phone while reading. */
const MAX_FILE_BYTES = 25_000_000;

export default function PlanRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  // Not refreshed on purpose: this only sets where the editor starts.
  const { data, error } = useQuery(`route-editor:${id ?? ''}`, [], () => load(id));
  const title = <Stack.Screen options={{ title: id ? 'Edit route' : 'Plan a route' }} />;
  if (error) return <Screen>{title}<Notice kind="bad">We could not open the map editor. Go back and try again. ({error.message})</Notice></Screen>;
  if (!data) return <Screen>{title}<Loading /></Screen>;
  if (id && !data.route) {
    return <Screen>{title}<Empty icon="map-marker-off-outline" title="This route is gone" body="It may have been deleted. You can plan a new one from Places." /></Screen>;
  }
  return <>{title}<Editor {...data} /></>;
}

interface Start { route: SavedRoute | null; points: LatLon[]; area: Bounds | null }

async function load(id: string | undefined): Promise<Start> {
  if (id) {
    const route = await getRoute(id);
    const points = route ? decodePolyline(route.line) : [];
    return { route, points, area: boundsOf(points) };
  }
  // Uses the location only if the person already allowed it. Planning never asks.
  const fix = await hasLocationPermission().then((ok) => (ok ? Location.getLastKnownPositionAsync() : null)).catch(() => null);
  const here = fix && { lat: fix.coords.latitude, lon: fix.coords.longitude };
  const recent = await listActivities({ limit: 20 });
  return { route: null, points: [], area: startArea(here, recent.map((a) => a.preview)) };
}

function Editor({ route, points: saved, area }: Start) {
  const { c } = useTheme();
  const inset = useSafeAreaInsets();
  const units = useSettings((s) => s.units);
  const [draft, edit] = useReducer(editDraft, saved, newDraft);
  const [name, setName] = useState(route?.name ?? '');
  const [naming, setNaming] = useState(false);
  const [busy, setBusy] = useState<'open' | 'save' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [view, setView] = useState({ area, key: 0 });
  const [done, setDone] = useState(false);

  const { points } = draft;
  const distanceM = useMemo(() => pathLength(points), [points]);
  const lines = useMemo(() => [{ id: 'route', pieces: [points], width: 5 }], [points]);
  const dots = useMemo(() => {
    const corners = points.length <= 300 ? points.slice(1, -1).map((p, i) => ({ id: `${i}`, ...p, radius: 4, color: c.route })) : [];
    const start = points[0];
    const end = points[points.length - 1];
    return [
      ...corners,
      ...(end && points.length > 1 ? [{ id: 'end', ...end, radius: 7, color: c.bad }] : []),
      ...(start ? [{ id: 'start', ...start, radius: 7, color: c.go }] : []),
    ];
  }, [points, c]);

  const changed = points !== saved || name.trim() !== (route?.name ?? '');
  const allowLeaving = usePreventRemove(changed && points.length > 0 && !done, ({ repeat }) => {
    Alert.alert('Leave without saving?', 'The changes to this route will be lost.', [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Leave', style: 'destructive', onPress: () => { setDone(true); repeat(); } },
    ]);
  });

  const openFile = async () => {
    setProblem(null);
    setBusy('open');
    try {
      const picked = await DocumentPicker.getDocumentAsync({ type: '*/*' });
      const file = picked.assets?.[0];
      if (!file) return;
      if ((file.size ?? 0) > MAX_FILE_BYTES) throw new Error('That file is too large for a route.');
      const found = routeFromGpx(await (file.file ?? new File(file.uri)).text());
      edit({ type: 'load', points: found.points });
      setView((v) => ({ area: boundsOf(found.points), key: v.key + 1 }));
      if (!name.trim()) setName(found.name ?? file.name.replace(/\.gpx$/i, ''));
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    setProblem(null);
    setBusy('save');
    try {
      const id = await saveRoute({
        id: route?.id, name: name.trim() || `${formatDistance(distanceM, units, 1)} route`, line: encodePolyline(points), distanceM, climbM: null,
      });
      setDone(true);
      allowLeaving();
      if (route) router.back();
      else router.replace(`/route/${id}` as Href);
    } catch (e) {
      setProblem(`The route was not saved. Make sure the phone has free space, then try again. (${e instanceof Error ? e.message : String(e)})`);
      setBusy(null);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.bg }} behavior="padding" keyboardVerticalOffset={inset.top + (Platform.OS === 'ios' ? 44 : 56)}>
      <MapView label={`Map for planning a route. ${points.length} points so far. Tap to add a point.`} style={{ flex: 1 }}
        lines={lines} dots={dots} fit={view.area} fitKey={String(view.key)} onPress={(point) => { if (!naming) edit({ type: 'add', point }); }} />
      <View style={{ backgroundColor: c.card, padding: space.l, paddingBottom: space.l + inset.bottom, gap: space.m }}>
        {problem ? <Notice kind="bad">{problem}</Notice> : null}
        {naming ? (
          <>
            <Field label="Name" value={name} onChangeText={setName} placeholder="River loop" maxLength={80} autoFocus returnKeyType="done"
              onSubmitEditing={() => void save()} hint="Leave it empty to use the distance as the name." />
            <Row>
              <Button title="Back to map" kind="quiet" onPress={() => setNaming(false)} style={{ flex: 1 }} />
              <Button title="Save" busy={busy === 'save'} onPress={() => void save()} style={{ flex: 1 }} />
            </Row>
          </>
        ) : (
          <>
            <Row style={{ justifyContent: 'space-between' }}>
              <View accessible accessibilityLiveRegion="polite" accessibilityLabel={`Distance ${formatDistance(distanceM, units)}`}>
                <T v="small" tone="soft">Distance</T>
                <T v="figure">{formatDistance(distanceM, units)}</T>
              </View>
              <Button title={route ? 'Save changes' : 'Save route'} disabled={points.length < 2 || !changed} onPress={() => setNaming(true)} />
            </Row>
            <Row gap={0} style={{ justifyContent: 'space-between' }}>
              <Tool icon="undo" label="Undo" disabled={!draft.past.length} onPress={() => edit({ type: 'undo' })} />
              <Tool icon="redo" label="Redo" disabled={!draft.future.length} onPress={() => edit({ type: 'redo' })} />
              <Tool icon="vector-polygon" label="Loop" hint="Joins the last point to the start" disabled={!canClose(points)} onPress={() => edit({ type: 'close' })} />
              <Tool icon="arrow-u-left-top" label="And back" hint="Returns to the start the same way" disabled={!canReturn(points)} onPress={() => edit({ type: 'outAndBack' })} />
              <Tool icon="eraser" label="Clear" hint="Removes every point. You can undo it." disabled={!points.length} onPress={() => edit({ type: 'clear' })} />
              <Tool icon="file-upload-outline" label="Open file" hint="Opens a route from a GPX file" disabled={busy === 'open'} onPress={() => void openFile()} />
            </Row>
            <T v="small" tone="soft">
              {points.length === 0 ? 'Tap the map to place your start, then keep tapping along the way. ' : points.length === 1 ? 'Now tap where you want to go next. ' : ''}
              Lines run straight between points, so add a few on each bend.
            </T>
          </>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}

function Tool({ icon, label, hint, disabled, onPress }: { icon: IconName; label: string; hint?: string; disabled: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityHint={hint} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
      style={({ pressed }) => ({ flex: 1, minHeight: 52, alignItems: 'center', justifyContent: 'center', gap: 2, opacity: disabled ? 0.35 : pressed ? 0.6 : 1 })}>
      <Icon name={icon} />
      <T numberOfLines={1} style={{ fontSize: 12, lineHeight: 16 }}>{label}</T>
    </Pressable>
  );
}
