import { router, Stack, useLocalSearchParams, type Href } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Pressable, View } from 'react-native';
import { formatDistance, formatDuration, formatSpeed } from '../../core/format';
import { boundsOf, decodePolyline } from '../../core/geo';
import { SPORT_INFO, type LatLon } from '../../core/types';
import { useQuery } from '../../db/changes';
import { deleteStretch, getStretch, stretchEfforts, type Stretch, type StretchEffort } from '../../db/library';
import { useSettings } from '../../db/settings';
import { matchStretch } from '../../features/stretches';
import { dayText } from '../../ui/ActivityCard';
import { LineChart } from '../../ui/charts';
import { Button, Card, Empty, Icon, ListRow, Loading, Notice, Row, Screen, Section, Stat, T } from '../../ui/kit';
import { MapView } from '../../ui/MapView';
import { radius, space, useTheme } from '../../ui/theme';

/** Rows shown before the person asks for the rest. */
const FIRST = 10;

export default function StretchScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, error } = useQuery(`stretch-detail:${id}`, ['stretch', 'activity'], async () => {
    const stretch = await getStretch(id);
    return { stretch, points: stretch ? decodePolyline(stretch.line) : [], efforts: await stretchEfforts(id) };
  });
  const title = <Stack.Screen options={{ title: 'Stretch' }} />;
  if (error) return <Screen>{title}<Notice kind="bad">We could not open this stretch. Go back and try again. ({error.message})</Notice></Screen>;
  if (!data) return <Screen>{title}<Loading /></Screen>;
  if (!data.stretch) return <Screen>{title}<Empty icon="timer-off-outline" title="This stretch is gone" body="It may have been deleted. You can make a new one from any activity with a route." /></Screen>;
  return <>{title}<Detail stretch={data.stretch} points={data.points} efforts={data.efforts} /></>;
}

function Detail({ stretch, points, efforts }: { stretch: Stretch; points: LatLon[]; efforts: StretchEffort[] }) {
  const { c } = useTheme();
  const units = useSettings((s) => s.units);
  const [all, setAll] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const lines = useMemo(() => [{ id: 'stretch', pieces: [points], width: 6 }], [points]);
  const dots = useMemo(() => [
    { id: 'end', ...points[points.length - 1]!, radius: 7, color: c.bad }, { id: 'start', ...points[0]!, radius: 7, color: c.go },
  ], [points, c]);

  const best = efforts[0];
  const times = efforts.length === 1 ? '1 time' : `${efforts.length} times`;
  const remove = () => Alert.alert('Delete this stretch?', `“${stretch.name}”${efforts.length ? ` and its ${times}` : ''} will be deleted from this phone. Your activities stay.`, [
    { text: 'Keep it', style: 'cancel' },
    {
      text: 'Delete', style: 'destructive',
      onPress: () => { deleteStretch(stretch.id).then(() => router.back(), (e: Error) => setProblem(`The stretch was not deleted. Try again. (${e.message})`)); },
    },
  ]);

  return (
    <Screen>
      {problem ? <Notice kind="bad">{problem}</Notice> : null}
      <MapView label={`Map of ${stretch.name}`} style={{ height: 260, borderRadius: radius.l }} lines={lines} dots={dots} fit={boundsOf(points)} fitKey={stretch.id} />
      <View>
        <T v="title" accessibilityRole="header">{stretch.name}</T>
        <T tone="soft">{SPORT_INFO[stretch.sport].label}, {formatDistance(stretch.distanceM, units)}</T>
      </View>
      {best ? (
        <>
          <Card>
            <Row wrap>
              <Stat big label="Best time" value={formatDuration(best.seconds)} />
              <Stat label="On" value={dayText(best.startT)} />
            </Row>
            <Row wrap>
              <Stat label="Average at your best" value={formatSpeed(stretch.distanceM / best.seconds, stretch.sport, units)} />
              <Stat label="Attempts" value={String(efforts.length)} />
            </Row>
          </Card>
          <Progress efforts={efforts} />
          <Section title="Your times">
            <Card style={{ gap: 0, paddingVertical: space.s }}>
              {(all ? efforts : efforts.slice(0, FIRST)).map((e, i) => (
                <EffortRow key={`${e.activityId}:${e.startT}`} effort={e} rank={i + 1} best={best.seconds} />
              ))}
            </Card>
            {efforts.length > FIRST ? <Button title={all ? 'Show fewer' : `Show all ${times}`} kind="quiet" onPress={() => setAll(!all)} /> : null}
          </Section>
        </>
      ) : (
        <Card><Empty icon="timer-outline" title="No times yet" body="Record or import an activity along this stretch, in the same direction, and your time will show here." /></Card>
      )}
      <Recheck id={stretch.id} />
      <T v="small" tone="soft">Stretches are only on this phone. Nobody else can see them or your times.</T>
      <Button title="Delete stretch" kind="danger" icon="trash-can-outline" onPress={remove} />
    </Screen>
  );
}

function EffortRow({ effort, rank, best }: { effort: StretchEffort; rank: number; best: number }) {
  const behind = Math.round(effort.seconds) - Math.round(best);
  const day = dayText(effort.startT);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Number ${rank}, ${formatDuration(effort.seconds)}, ${day}. Opens the activity.`}
      onPress={() => router.push(`/activity/${effort.activityId}` as Href)} style={({ pressed }) => ({ minHeight: 48, justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}>
      <Row>
        <View style={{ width: 28, alignItems: 'center' }}>
          {rank === 1 ? <Icon name="trophy-outline" tone="go" /> : <T tone="soft" style={{ fontVariant: ['tabular-nums'] }}>{rank}</T>}
        </View>
        <T style={{ flex: 1 }}>{day}</T>
        <T v="small" tone="soft" style={{ fontVariant: ['tabular-nums'] }}>{behind > 0 ? `+${formatDuration(behind)}` : ''}</T>
        <T v="strong" style={{ fontVariant: ['tabular-nums'], minWidth: 56, textAlign: 'right' }}>{formatDuration(effort.seconds)}</T>
      </Row>
    </Pressable>
  );
}

/** Times in the order they happened. Two or more are needed to show a trend. */
function Progress({ efforts }: { efforts: readonly StretchEffort[] }) {
  const { c } = useTheme();
  const inOrder = useMemo(() => [...efforts].sort((a, b) => a.startT - b.startT), [efforts]);
  const series = useMemo(() => [{ label: 'Time', color: c.brand, points: inOrder.map((e) => ({ x: e.startT, y: e.seconds })) }], [inOrder, c.brand]);
  const first = inOrder[0]!;
  const last = inOrder[inOrder.length - 1]!;
  const ends = useMemo(() => [first.startT, last.startT], [first.startT, last.startT]);
  if (inOrder.length < 2) return null;
  const change = Math.round(first.seconds) - Math.round(last.seconds);
  const trend = change === 0 ? 'Same as your first time' : `${formatDuration(Math.abs(change))} ${change > 0 ? 'faster' : 'slower'} than your first time`;
  return (
    <Card>
      <LineChart title="Progress" series={series} time invert minSpan={20} unit="" formatY={formatDuration} formatX={dayText} xTicks={ends}
        idle={`Latest ${formatDuration(last.seconds)}`} summary={`Latest ${formatDuration(last.seconds)}. ${trend}.`} height={180} />
      <T v="small" tone="soft">{trend}. Faster times are higher up.</T>
    </Card>
  );
}

/** For times that are missing, for example because the first check was interrupted. */
function Recheck({ id }: { id: string }) {
  const [state, setState] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => { open.current = false; };
  }, []);
  const tell = (text: string) => { if (open.current) setState(text); };
  const check = async () => {
    setBusy(true);
    tell('Starting');
    try {
      await matchStretch(id, (done, total) => { if (total) tell(`Checked ${done.toLocaleString()} of ${total.toLocaleString()} activities nearby`); });
      tell('Every activity has been checked');
    } catch (e) {
      tell(`The check stopped. Try again. (${e instanceof Error ? e.message : String(e)})`);
    } finally {
      if (open.current) setBusy(false);
    }
  };
  return <Card><ListRow icon="refresh" title="Is a time missing?" detail={state ?? 'Check all your activities again'} onPress={busy ? undefined : () => void check()} /></Card>;
}
