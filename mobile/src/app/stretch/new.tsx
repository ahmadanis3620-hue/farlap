import { router, Stack, useLocalSearchParams, type Href } from 'expo-router';
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { formatClimb, formatDistance } from '../../core/format';
import { boundsOf, encodePolyline, simplify } from '../../core/geo';
import { sportGroup } from '../../core/match';
import { buildTrack, type Track } from '../../core/stats';
import type { Activity } from '../../core/types';
import { getActivity, getTrack } from '../../db/activities';
import { useQuery } from '../../db/changes';
import { addStretch } from '../../db/library';
import { useSettings } from '../../db/settings';
import { cutTrack } from '../../features/routes';
import { matchStretch } from '../../features/stretches';
import { Button, Card, Empty, Field, Icon, Loading, Notice, Row, Screen, T } from '../../ui/kit';
import { MapView } from '../../ui/MapView';
import { radius, space, useTheme } from '../../ui/theme';

/** Shorter pieces cannot be timed well, because GPS is only good to a few metres. */
const MIN_M = 200;
/** Which other activities are compared with it. */
const COUNTS = { foot: 'Every run, walk or hike', wheels: 'Every ride', other: 'Every activity of this kind' };

export default function NewStretch() {
  const { activity: id } = useLocalSearchParams<{ activity?: string }>();
  const units = useSettings((s) => s.units);
  const { data, error } = useQuery(`stretch-from:${id ?? ''}`, [], async () => {
    const activity = id ? await getActivity(id) : null;
    return { activity, track: activity && buildTrack((await getTrack(activity.id)).points, activity.sport) };
  });
  const title = <Stack.Screen options={{ title: 'New stretch' }} />;
  if (error) return <Screen>{title}<Notice kind="bad">We could not open this activity. Go back and try again. ({error.message})</Notice></Screen>;
  if (!data) return <Screen>{title}<Loading /></Screen>;
  if (!data.activity || !data.track) {
    return (
      <Screen>
        {title}
        <Empty icon="timer-outline" title="Start from an activity" body="Open an activity in your Journal and tap “Make a stretch from this”."
          action={<Button title="Open Journal" onPress={() => router.dismissTo('/journal')} />} />
      </Screen>
    );
  }
  const total = data.track.dist[data.track.dist.length - 1] ?? 0;
  if (total < MIN_M) {
    return (
      <Screen>
        {title}
        <Empty icon="map-marker-distance" title="This activity is too short"
          body={`A stretch needs at least ${formatClimb(MIN_M, units)} of recorded route. Pick a longer activity.`} />
      </Screen>
    );
  }
  return <>{title}<Picker activity={data.activity} track={data.track} total={total} /></>;
}

type Step = { at: 'choose' } | { at: 'saving' } | { at: 'checking'; id: string; done: number; total: number } | { at: 'unchecked'; id: string; why: string };

function Picker({ activity, track, total }: { activity: Activity; track: Track; total: number }) {
  const { c } = useTheme();
  const units = useSettings((s) => s.units);
  const [range, setRange] = useState<[number, number]>(total / 2 >= MIN_M ? [total / 4, (total * 3) / 4] : [0, total]);
  const [name, setName] = useState('');
  const [step, setStep] = useState<Step>({ at: 'choose' });
  const [problem, setProblem] = useState<string | null>(null);
  const [zoom, setZoom] = useState(0);
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => { open.current = false; };
  }, []);

  const [from, to] = range;
  const setFrom = (m: number) => setRange(([, end]) => [Math.max(0, Math.min(end - MIN_M, m)), end]);
  const setTo = (m: number) => setRange(([start]) => [start, Math.min(total, Math.max(start + MIN_M, m))]);

  // Dragging must stay smooth, so the map may lag a moment behind the numbers.
  const shown = useDeferredValue(range);
  const cut = useMemo(() => cutTrack(track, shown[0], shown[1]), [track, shown]);
  const whole = useMemo(() => cutTrack(track, 0, total).line, [track, total]);
  const lines = useMemo(() => [
    { id: 'all', pieces: [whole], color: c.faint, width: 3, opacity: 0.6 },
    { id: 'part', pieces: [cut.line], color: c.route, width: 6 },
  ], [whole, cut, c]);
  const dots = useMemo(() => [
    { id: 'end', ...cut.line[cut.line.length - 1]!, radius: 7, color: c.bad }, { id: 'start', ...cut.line[0]!, radius: 7, color: c.go },
  ], [cut, c]);

  const check = async (id: string) => {
    setStep({ at: 'checking', id, done: 0, total: 0 });
    try {
      await matchStretch(id, (done, all) => { if (open.current) setStep({ at: 'checking', id, done, total: all }); });
      // Do not pull the person back here if they have already moved on.
      if (open.current) router.replace(`/stretch/${id}` as Href);
    } catch (e) {
      if (open.current) setStep({ at: 'unchecked', id, why: e instanceof Error ? e.message : String(e) });
    }
  };
  const save = async () => {
    setProblem(null);
    setStep({ at: 'saving' });
    try {
      const { line } = cutTrack(track, from, to);
      const id = await addStretch({ name: name.trim(), sport: activity.sport, line: encodePolyline(simplify(line, 3)), distanceM: to - from });
      await check(id);
    } catch (e) {
      setProblem(`The stretch was not saved. Make sure the phone has free space, then try again. (${e instanceof Error ? e.message : String(e)})`);
      setStep({ at: 'choose' });
    }
  };

  if (step.at === 'checking') {
    return (
      <Screen>
        <Empty icon="timer-sand" title="Looking for your other times" body={step.total
          ? `Checked ${step.done.toLocaleString()} of ${step.total.toLocaleString()} activities nearby. You can leave this screen while it works.`
          : 'Your stretch is saved. Now we check your other activities for it.'} />
      </Screen>
    );
  }
  if (step.at === 'unchecked') {
    return (
      <Screen>
        <Notice kind="warn">Your stretch is saved, but your other activities were not all checked. ({step.why})</Notice>
        <Button title="Check again" onPress={() => void check(step.id)} />
        <Button title="Open the stretch" kind="quiet" onPress={() => router.replace(`/stretch/${step.id}` as Href)} />
      </Screen>
    );
  }

  return (
    <Screen footer={<Button title="Save stretch" busy={step.at === 'saving'} disabled={!name.trim() || cut.gap} onPress={() => void save()} />}>
      {problem ? <Notice kind="bad">{problem}</Notice> : null}
      <T tone="soft">Choose the part of “{activity.title}” that you want to time. {COUNTS[sportGroup(activity.sport)]} along it counts, if it goes in the same direction.</T>
      <View>
        <MapView label={`Map of the chosen part, ${formatDistance(to - from, units)} long`} style={{ height: 300, borderRadius: radius.l }}
          lines={lines} dots={dots} fit={boundsOf(zoom ? cut.line : whole)} fitKey={String(zoom)} />
      </View>
      <Card>
        <Row style={{ justifyContent: 'space-between' }}>
          <View accessible>
            <T v="small" tone="soft">Length</T>
            <T v="figure">{formatDistance(to - from, units)}</T>
          </View>
          <Button title="Zoom to it" kind="quiet" icon="magnify" onPress={() => setZoom((n) => n + 1)} />
        </Row>
        <RangeBar total={total} from={from} to={to} onFrom={setFrom} onTo={setTo} describe={(m) => formatDistance(m, units)} />
        <Fine label="Start" at={from} onMove={(by) => setFrom(from + by)} />
        <Fine label="End" at={to} onMove={(by) => setTo(to + by)} />
        {cut.gap ? <Notice kind="warn">The recording has a gap in this part, so the path is not known. Move the start or the end past it.</Notice> : null}
      </Card>
      <Field label="Name" value={name} onChangeText={setName} placeholder="Canal path to the bridge" maxLength={80} hint={`At least ${formatClimb(MIN_M, units)} long. Only you can see it.`} />
    </Screen>
  );
}

const HANDLE = 44;

/**
 * A bar with a handle at each end. The handles sit outside the chosen part, so
 * they never cover each other, however short it is.
 */
function RangeBar({ total, from, to, onFrom, onTo, describe }: {
  total: number; from: number; to: number; onFrom: (m: number) => void; onTo: (m: number) => void; describe: (m: number) => string;
}) {
  const { c } = useTheme();
  const [width, setWidth] = useState(0);
  const inner = Math.max(1, width - 2 * HANDLE);
  const x = (m: number) => HANDLE + (m / total) * inner;
  const metres = (px: number) => ((px - HANDLE) / inner) * total;
  return (
    <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={{ height: HANDLE, justifyContent: 'center' }}>
      <View style={{ height: 8, marginHorizontal: HANDLE, borderRadius: radius.full, backgroundColor: c.sunken }} />
      {width ? (
        <>
          <View style={{ position: 'absolute', left: x(from), width: x(to) - x(from), height: 8, backgroundColor: c.brand }} />
          <Handle side="start" x={x(from)} value={describe(from)} onDrag={(px) => onFrom(metres(px))} onStep={(n) => onFrom(from + (n * total) / 100)} />
          <Handle side="end" x={x(to)} value={describe(to)} onDrag={(px) => onTo(metres(px))} onStep={(n) => onTo(to + (n * total) / 100)} />
        </>
      ) : null}
    </View>
  );
}

function Handle({ side, x, value, onDrag, onStep }: { side: 'start' | 'end'; x: number; value: string; onDrag: (x: number) => void; onStep: (n: 1 | -1) => void }) {
  const { c } = useTheme();
  const grab = useRef({ page: 0, x: 0 });
  const start = side === 'start';
  return (
    <View
      accessible accessibilityRole="adjustable" accessibilityLabel={start ? 'Start of the stretch' : 'End of the stretch'} accessibilityValue={{ text: value }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]} onAccessibilityAction={(e) => onStep(e.nativeEvent.actionName === 'increment' ? 1 : -1)}
      onStartShouldSetResponder={() => true} onResponderTerminationRequest={() => false}
      onResponderGrant={(e) => {
        grab.current = { page: e.nativeEvent.pageX, x };
        // Tells the page not to scroll while a handle is held.
        return true;
      }}
      onResponderMove={(e) => onDrag(grab.current.x + e.nativeEvent.pageX - grab.current.page)}
      style={{
        position: 'absolute', left: start ? x - HANDLE : x, width: HANDLE, height: HANDLE, alignItems: 'center', justifyContent: 'center', backgroundColor: c.brand,
        borderTopLeftRadius: start ? radius.m : 0, borderBottomLeftRadius: start ? radius.m : 0, borderTopRightRadius: start ? 0 : radius.m, borderBottomRightRadius: start ? 0 : radius.m,
      }}
    >
      <Icon name={start ? 'chevron-left' : 'chevron-right'} tone="onBrand" />
    </View>
  );
}

/** Small steps, because one pixel on the bar can be hundreds of metres on a long ride. */
function Fine({ label, at, onMove }: { label: string; at: number; onMove: (metres: number) => void }) {
  const { c } = useTheme();
  const units = useSettings((s) => s.units);
  const metric = units === 'metric';
  return (
    <View style={{ gap: space.xs }}>
      <T v="small" tone="soft">{label} at <T v="small" style={{ fontWeight: '700' }}>{formatDistance(at, units)}</T></T>
      <Row gap={space.s}>
        {[-100, -10, 10, 100].map((n) => {
          const amount = `${Math.abs(metric ? n : n * 3)} ${metric ? 'm' : 'ft'}`;
          return (
            <Pressable key={n} accessibilityRole="button" accessibilityLabel={`Move the ${label.toLowerCase()} ${amount} ${n < 0 ? 'back' : 'forward'}`}
              onPress={() => onMove(metric ? n : n * 3 * 0.3048)}
              style={({ pressed }) => ({ flex: 1, minHeight: 44, borderRadius: radius.m, alignItems: 'center', justifyContent: 'center', backgroundColor: c.sunken, opacity: pressed ? 0.6 : 1 })}>
              <T v="small" style={{ fontWeight: '600' }}>{n < 0 ? '−' : '+'}{amount}</T>
            </Pressable>
          );
        })}
      </Row>
    </View>
  );
}
