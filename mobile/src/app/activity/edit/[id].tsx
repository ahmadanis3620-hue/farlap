import { Image } from 'expo-image';
import { router, Stack, useLocalSearchParams, usePreventRemove } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import { Alert, View, type GestureResponderEvent } from 'react-native';
import { defaultTitle, formatDistance, formatDuration } from '../../../core/format';
import { boundsOf } from '../../../core/geo';
import { buildTrack } from '../../../core/stats';
import type { Activity, Privacy, Sport, TrackPoint, Units } from '../../../core/types';
import { getActivity, getTrack } from '../../../db/activities';
import { useQuery } from '../../../db/changes';
import { listPhotos, type Photo } from '../../../db/library';
import { useSettings } from '../../../db/settings';
import { areNotesPrivate, setNotesPrivate } from '../../../db/sync';
import { legPieces, manualText, readManual, saveEdit, stepIndex, type ManualErrors } from '../../../features/editing';
import { photoUri, pickPhotos, removePhoto } from '../../../features/photos';
import { SPORT_OPTIONS } from '../../../ui/ActivityCard';
import { Button, Card, Choice, Empty, Field, IconButton, Loading, Notice, Row, Screen, Section, SwitchRow, T, type IconName } from '../../../ui/kit';
import { MapView } from '../../../ui/MapView';
import { radius, space, useTheme } from '../../../ui/theme';
import { EffortPicker, GearPicker, ManualFields } from '../new';

export const PRIVACY: { value: Privacy; label: string; icon: IconName; detail: string }[] = [
  { value: 'private', label: 'Only you', icon: 'lock-outline', detail: 'Private. It stays on this phone.' },
  { value: 'followers', label: 'Followers', icon: 'account-multiple-outline', detail: 'People who follow you can see it. This needs an account.' },
  { value: 'public', label: 'Everyone', icon: 'earth', detail: 'Everyone who is signed in to Farlap can see it. This needs an account.' },
];

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Who can see an activity, and whether its notes go along. Also used when a recording is saved. */
export function SharePicker({ privacy, onPrivacy, notesPrivate, onNotesPrivate }: {
  privacy: Privacy; onPrivacy: (p: Privacy) => void; notesPrivate: boolean; onNotesPrivate: (on: boolean) => void;
}) {
  return (
    <Section title="Who can see it">
      <Choice label="Who can see it" options={PRIVACY} value={privacy} onChange={onPrivacy} />
      <T v="small" tone="soft">{PRIVACY.find((p) => p.value === privacy)!.detail}</T>
      {privacy === 'private' ? null : (
        <Card>
          <SwitchRow title="Keep notes on this phone" detail="The title, sport, route, and numbers are still shared." value={notesPrivate} onChange={onNotesPrivate} />
        </Card>
      )}
    </Section>
  );
}

export default function EditActivity() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, error } = useQuery(`edit:${id}`, ['activity'], async () => {
    const [activity, track, notesPrivate] = await Promise.all([getActivity(id), getTrack(id), areNotesPrivate(id)]);
    return { activity, points: track.points, notesPrivate };
  });
  return (
    <>
      <Stack.Screen options={{ title: 'Edit activity' }} />
      {data?.activity ? <EditForm key={id} activity={data.activity} points={data.points} hadNotesPrivate={data.notesPrivate} /> : (
        <Screen>
          {error ? <Notice kind="bad">{`This activity could not be read. Go back and try again. (${message(error)})`}</Notice>
            : !data ? <Loading />
              : (
                <Empty icon="notebook-outline" title="This activity is gone" body="It was probably deleted. Your other activities are in the Journal."
                  action={<Button title="Open Journal" onPress={() => router.replace('/journal')} />} />
              )}
        </Screen>
      )}
    </>
  );
}

function EditForm({ activity: a, points, hadNotesPrivate }: { activity: Activity; points: TrackPoint[]; hadNotesPrivate: boolean }) {
  const units = useSettings((s) => s.units);
  const [start] = useState(() => ({
    // The default title shows as a placeholder, so it follows a change of sport.
    title: a.title === defaultTitle(a.sport, a.startedAt) ? '' : a.title,
    text: manualText(a, units),
  }));
  const [title, setTitle] = useState(start.title);
  const [notes, setNotes] = useState(a.notes);
  const [sport, setSport] = useState<Sport>(a.sport);
  const [rpe, setRpe] = useState(a.rpe);
  const [gearId, setGearId] = useState(a.gearId);
  const [privacy, setPrivacy] = useState(a.privacy);
  const [notesPrivate, setNotesOn] = useState(hadNotesPrivate);
  const [text, setText] = useState(start.text);
  const [startedAt, setStartedAt] = useState(a.startedAt);
  const [errors, setErrors] = useState<ManualErrors>({});
  const [range, setRange] = useState<[number, number]>([0, points.length - 1]);
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);

  const hasTrack = points.length > 1;
  const retyped = !hasTrack && (startedAt !== a.startedAt || JSON.stringify(text) !== JSON.stringify(start.text));
  const cropped = hasTrack && (range[0] > 0 || range[1] < points.length - 1);
  const dirty = title !== start.title || notes !== a.notes || sport !== a.sport || rpe !== a.rpe || gearId !== a.gearId
    || privacy !== a.privacy || notesPrivate !== hadNotesPrivate || retyped || cropped;

  const allowLeaving = usePreventRemove(dirty && !leaving, ({ repeat }) => {
    if (busy) return;
    Alert.alert('Leave without saving?', 'Your changes to this activity will be lost.', [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Leave', style: 'destructive', onPress: () => { setLeaving(true); repeat(); } },
    ]);
  });

  const write = async () => {
    // Untouched numbers are not sent, so rounding in the form cannot change them.
    const checked = retyped ? readManual(text, startedAt, sport, units, Date.now()) : null;
    setErrors(checked?.errors ?? {});
    if (checked && !checked.value) return;
    setBusy(true);
    try {
      // Notes are held back before anything is shared, and released only after the new text is saved.
      if (notesPrivate && !hadNotesPrivate) await setNotesPrivate(a.id, true);
      const matched = await saveEdit(a.id, {
        title, notes: notes.trim(), sport, rpe, gearId, privacy, manual: checked?.value ?? undefined,
        crop: cropped ? { fromT: points[range[0]]!.t, toT: points[range[1]]!.t } : undefined,
      });
      if (!notesPrivate && hadNotesPrivate) await setNotesPrivate(a.id, false);
      setLeaving(true);
      allowLeaving();
      if (router.canGoBack()) router.back();
      else router.replace(`/activity/${a.id}`);
      if (!matched) Alert.alert('Saved, with one gap', 'Your changes are saved, but the stretch times for this activity could not be worked out.');
    } catch (e) {
      setBusy(false);
      Alert.alert('Not saved', `Nothing was changed. Try again. (${message(e)})`);
    }
  };
  const save = () => {
    if (!cropped) { void write(); return; }
    const last = points.length - 1;
    const seconds = (points[range[0]]!.t - points[0]!.t + points[last]!.t - points[range[1]]!.t) / 1000;
    Alert.alert('Crop this activity?', `${formatDuration(seconds)} of the recording will be deleted. This cannot be undone.`, [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Crop and save', style: 'destructive', onPress: () => void write() },
    ]);
  };

  return (
    <Screen footer={(
      <>
        {Object.keys(errors).length ? <T v="small" tone="bad" accessibilityRole="alert">Check the fields marked in red.</T> : null}
        <Button title="Save changes" busy={busy} disabled={!dirty} onPress={save} />
      </>
    )}>
      <Field label="Title" value={title} onChangeText={setTitle} placeholder={defaultTitle(sport, startedAt)} maxLength={120} />
      <Section title="Sport">
        <Choice label="Sport" options={SPORT_OPTIONS} value={sport} onChange={(v) => { setSport(v); setErrors({}); }} />
        {hasTrack && sport !== a.sport ? <T v="small" tone="soft">The route is measured again for the new sport, so distance and time can change a little.</T> : null}
      </Section>
      {hasTrack ? null : (
        <ManualFields text={text} startedAt={startedAt} errors={errors}
          onText={(t) => { setText(t); setErrors({}); }} onStartedAt={(t) => { setStartedAt(t); setErrors({}); }} />
      )}
      <EffortPicker value={rpe} onChange={setRpe} />
      <GearPicker value={gearId} onChange={setGearId} />
      <Field label="Notes" value={notes} onChangeText={setNotes} multiline maxLength={4000} />
      <Photos activityId={a.id} />
      <SharePicker privacy={privacy} onPrivacy={setPrivacy} notesPrivate={notesPrivate} onNotesPrivate={setNotesOn} />
      {points.length >= 20 ? <Crop points={points} sport={a.sport} units={units} range={range} onRange={setRange} /> : null}
    </Screen>
  );
}

// ---------- Photos ----------

function Photos({ activityId }: { activityId: string }) {
  const { data } = useQuery(`photos:${activityId}`, ['photo'], () => listPhotos(activityId));
  const [busy, setBusy] = useState(false);
  const add = async () => {
    setBusy(true);
    try {
      await pickPhotos(activityId);
    } catch (e) {
      Alert.alert('Not every photo was added', `Check that the phone has free space, then try again. (${message(e)})`);
    } finally {
      setBusy(false);
    }
  };
  const remove = (p: Photo) => Alert.alert('Remove this photo?', 'It is deleted from Farlap. The original stays in your photo library.', [
    { text: 'Keep it', style: 'cancel' },
    { text: 'Remove', style: 'destructive', onPress: () => void removePhoto(p).catch(() => Alert.alert('The photo was not removed', 'Try again.')) },
  ]);
  return (
    <Section title="Photos">
      {data?.length ? (
        <Row wrap gap={space.s}>
          {data.map((p, i) => (
            <View key={p.id} style={{ width: 100, alignItems: 'center' }}>
              <Image source={{ uri: photoUri(p) }} style={{ width: 100, height: 100, borderRadius: radius.m }} contentFit="cover" accessibilityLabel={`Photo ${i + 1}`} />
              <IconButton name="trash-can-outline" label={`Remove photo ${i + 1}`} onPress={() => remove(p)} />
            </View>
          ))}
        </Row>
      ) : null}
      <Button title="Add photos" kind="quiet" icon="image-plus" busy={busy} onPress={() => void add()} />
      <T v="small" tone="faint">Photos are saved right away. Farlap removes the location stored inside them.</T>
    </Section>
  );
}

// ---------- Cropping ----------

const KNOB = 28;

/** A bar with two ends. The nearest end follows the finger. */
function RangeBar({ last, range, onRange }: { last: number; range: [number, number]; onRange: (r: [number, number]) => void }) {
  const { c } = useTheme();
  const [width, setWidth] = useState(0);
  const side = useRef<0 | 1>(0);
  const gap = Math.min(10, last);
  const x = (i: number) => (i / last) * (width - KNOB);
  const follow = (e: GestureResponderEvent, first: boolean) => {
    const i = Math.round(((e.nativeEvent.locationX - KNOB / 2) / (width - KNOB)) * last);
    if (first) side.current = Math.abs(i - range[0]) <= Math.abs(i - range[1]) ? 0 : 1;
    onRange(side.current === 0 ? [Math.max(0, Math.min(i, range[1] - gap)), range[1]] : [range[0], Math.min(last, Math.max(i, range[0] + gap))]);
  };
  return (
    // The buttons below do the same job for screen readers and for small steps.
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ height: 48, justifyContent: 'center' }}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      onStartShouldSetResponder={() => true} onMoveShouldSetResponder={() => true} onResponderTerminationRequest={() => false}
      onResponderGrant={(e) => { follow(e, true); return true; }} onResponderMove={(e) => follow(e, false)}>
      <View style={{ pointerEvents: 'none', height: 8, borderRadius: radius.full, backgroundColor: c.sunken }} />
      {width ? (
        <>
          <View style={{ pointerEvents: 'none', position: 'absolute', left: x(range[0]) + KNOB / 2, width: x(range[1]) - x(range[0]), height: 8, backgroundColor: c.brand }} />
          {range.map((i, k) => (
            <View key={k} style={{ pointerEvents: 'none', position: 'absolute', left: x(i), width: KNOB, height: KNOB, borderRadius: radius.full, backgroundColor: c.brand, borderWidth: 3, borderColor: c.card }} />
          ))}
        </>
      ) : null}
    </View>
  );
}

function Crop({ points, sport, units, range, onRange }: {
  points: TrackPoint[]; sport: Sport; units: Units; range: [number, number]; onRange: (r: [number, number]) => void;
}) {
  const { c } = useTheme();
  const last = points.length - 1;
  const [from, to] = range;
  const { dist, moving } = useMemo(() => buildTrack(points, sport), [points, sport]);
  const whole = useMemo(() => ({ fit: boundsOf(points), pieces: legPieces(thin(points, 0, points.length - 1)) }), [points]);
  const lines = useMemo(() => [
    { id: 'all', pieces: whole.pieces, color: c.faint, opacity: 0.5, width: 3 },
    { id: 'kept', pieces: legPieces(thin(points, from, to)), width: 5 },
  ], [whole, points, from, to, c.faint]);
  const dots = useMemo(() => [
    { id: 'start', lat: points[from]!.lat, lon: points[from]!.lon, color: c.go }, { id: 'end', lat: points[to]!.lat, lon: points[to]!.lon, color: c.bad },
  ], [points, from, to, c.go, c.bad]);
  const cut = (seconds: number, metres: number) => (seconds > 0 ? `${formatDuration(seconds)}, ${formatDistance(metres, units)}` : 'Nothing');
  const nudge = (side: 0 | 1, seconds: number) => {
    const i = stepIndex(points, range[side], seconds);
    onRange(side === 0 ? [Math.min(i, to - 1), to] : [from, Math.max(i, from + 1)]);
  };

  return (
    <Section title="Crop" action={from > 0 || to < last ? <Button title="Undo crop" kind="quiet" style={{ minHeight: 44 }} onPress={() => onRange([0, last])} /> : undefined}>
      <Card>
        <T v="small" tone="soft">Cut off the start or end, for example when you forgot to stop. Drag the two ends, or use the buttons for five seconds at a time.</T>
        <MapView style={{ height: 220, borderRadius: radius.m }} lines={lines} dots={dots} fit={whole.fit} label="Map of the route. The part you keep is highlighted." interactive={false} />
        <RangeBar last={last} range={range} onRange={onRange} />
        <CutRow title="Cut from the start" text={cut((points[from]!.t - points[0]!.t) / 1000, dist[from]!)} less={() => nudge(0, -5)} more={() => nudge(0, 5)} />
        <CutRow title="Cut from the end" text={cut((points[last]!.t - points[to]!.t) / 1000, dist[last]! - dist[to]!)} less={() => nudge(1, 5)} more={() => nudge(1, -5)} />
        <T v="strong">{`Keeps ${formatDistance(dist[to]! - dist[from]!, units)} in ${formatDuration(moving[to]! - moving[from]!)}`}</T>
      </Card>
    </Section>
  );
}

function CutRow({ title, text, less, more }: { title: string; text: string; less: () => void; more: () => void }) {
  return (
    <Row gap={0}>
      <View style={{ flex: 1 }}>
        <T v="small" tone="soft">{title}</T>
        <T accessibilityLiveRegion="polite">{text}</T>
      </View>
      <IconButton name="minus" label={`${title}: 5 seconds less`} onPress={less} />
      <IconButton name="plus" label={`${title}: 5 seconds more`} onPress={more} />
    </Row>
  );
}

/** Few enough points to redraw the map while a finger moves. */
function thin(points: readonly TrackPoint[], from: number, to: number): TrackPoint[] {
  const every = Math.ceil(points.length / 1200);
  return points.filter((_, i) => i >= from && i <= to && (i % every === 0 || i === from || i === to));
}
