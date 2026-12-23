import { Image } from 'expo-image';
import { router, Stack, useLocalSearchParams, type Href } from 'expo-router';
import { useMemo, useState, type ReactNode } from 'react';
import { Alert, Modal, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { effortsOf } from '../../core/activity';
import { formatClimb, formatDistance, formatDuration, formatSpeed } from '../../core/format';
import { boundsOf, simplify } from '../../core/geo';
import { buildTrack, chartSeries, EFFORT_DISTANCES, splitLength, splits, type ChartPoint, type Track } from '../../core/stats';
import { SPORT_INFO, type Activity, type Sport, type TrackPoint, type Units } from '../../core/types';
import { bestEfforts, getActivity, getTrack } from '../../db/activities';
import { useQuery } from '../../db/changes';
import { effortsInActivity, getStretch, listGear, listPhotos, stretchEfforts, type Photo } from '../../db/library';
import { useSettings } from '../../db/settings';
import { lapRows, legPieces } from '../../features/editing';
import { shareGpx } from '../../features/exporting';
import { photoUri, removeActivity } from '../../features/photos';
import { dayText, speedFigure, timeText } from '../../ui/ActivityCard';
import { AreaChart, LineChart, type XY } from '../../ui/charts';
import { Button, Card, Empty, Icon, IconButton, ListRow, Loading, Notice, Row, Screen, Section, Stat, T } from '../../ui/kit';
import { MapView } from '../../ui/MapView';
import { radius, space, SPORT_ICON, useTheme } from '../../ui/theme';
import { PRIVACY } from './edit/[id]';
import { effortText } from './new';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function ActivityScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: a, error } = useQuery(`activity:${id}`, ['activity'], () => getActivity(id));
  const [menu, setMenu] = useState(false);
  const [deleting, setDeleting] = useState(false);

  return (
    <>
      <Stack.Screen options={{
        title: a ? SPORT_INFO[a.sport].label : 'Activity',
        headerRight: a && !deleting ? () => <IconButton name="dots-vertical" label="More options" onPress={() => setMenu(true)} /> : undefined,
      }} />
      {a && !deleting ? <Detail activity={a} /> : (
        <Screen>
          {error ? <Notice kind="bad">{`This activity could not be read. Go back and try again. (${message(error)})`}</Notice>
            : a === undefined || deleting ? <Loading />
              : (
                <Empty icon="notebook-outline" title="This activity is gone" body="It was probably deleted. Your other activities are in the Journal."
                  action={<Button title="Open Journal" onPress={() => router.replace('/journal')} />} />
              )}
        </Screen>
      )}
      {a ? <Menu activity={a} open={menu} onClose={() => setMenu(false)} onDeleting={setDeleting} /> : null}
    </>
  );
}

function Menu({ activity: a, open, onClose, onDeleting }: { activity: Activity; open: boolean; onClose: () => void; onDeleting: (on: boolean) => void }) {
  const { c } = useTheme();
  const inset = useSafeAreaInsets();
  const pick = (then: () => void) => () => { onClose(); then(); };

  const share = () => {
    shareGpx(a.id).catch((e: unknown) => Alert.alert('The file was not made', `Try again. (${message(e)})`));
  };
  const remove = () => Alert.alert('Delete this activity?', `"${a.title}" is deleted with its route, notes, photos, and stretch times. This cannot be undone.`, [
    { text: 'Keep it', style: 'cancel' },
    {
      text: 'Delete', style: 'destructive', onPress: () => {
        onDeleting(true);
        removeActivity(a.id).then(
          () => (router.canGoBack() ? router.back() : router.replace('/')),
          (e: unknown) => { onDeleting(false); Alert.alert('Not deleted', `The activity is still here. Try again. (${message(e)})`); },
        );
      },
    },
  ]);

  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: c.scrim }}>
        <Pressable style={{ flex: 1 }} accessibilityRole="button" accessibilityLabel="Close menu" onPress={onClose} />
        <View accessibilityViewIsModal style={{ backgroundColor: c.card, borderTopLeftRadius: radius.l, borderTopRightRadius: radius.l, padding: space.l, paddingBottom: space.l + inset.bottom }}>
          <ListRow icon="pencil-outline" title="Edit" onPress={pick(() => router.push(`/activity/edit/${a.id}`))} />
          <ListRow icon="image-outline" title="Share a picture" detail="For a story or a message. Private places stay hidden." onPress={pick(() => router.push(`/activity/picture/${a.id}` as Href))} />
          {a.preview ? (
            <>
              <ListRow icon="export-variant" title="Export as GPX" detail="A file other apps can open. It contains the full route." onPress={pick(share)} />
              <ListRow icon="vector-polyline" title="Make a stretch from this" detail="Time yourself on one part of this route." onPress={pick(() => router.push(`/stretch/new?activity=${a.id}`))} />
            </>
          ) : null}
          <ListRow icon="trash-can-outline" title="Delete" onPress={pick(remove)} />
          <Button title="Cancel" kind="quiet" onPress={onClose} />
        </View>
      </View>
    </Modal>
  );
}

function Detail({ activity: a }: { activity: Activity }) {
  const units = useSettings((s) => s.units);
  const saved = useQuery(`track:${a.id}`, ['activity'], () => getTrack(a.id));
  const points = saved.data?.points;
  const track = useMemo(() => (points && points.length > 1 ? buildTrack(points, a.sport) : null), [points, a.sport]);
  const privacy = PRIVACY.find((p) => p.value === a.privacy)!;
  const gear = useQuery('gear', ['gear', 'activity'], listGear).data?.find((g) => g.id === a.gearId);

  return (
    <Screen flush>
      {track ? <RouteMap points={track.points} /> : a.preview && saved.loading ? <View style={{ height: 300, justifyContent: 'center' }}><Loading /></View> : null}
      <View style={{ paddingHorizontal: space.l, paddingTop: track ? 0 : space.l, gap: space.l }}>
        <View style={{ gap: space.xs }}>
          <T v="title" accessibilityRole="header">{a.title}</T>
          <Row gap={space.xs}>
            <Icon name={SPORT_ICON[a.sport]} size={18} tone="soft" />
            <T v="small" tone="soft" style={{ flex: 1 }}>{`${dayText(a.startedAt)}, ${timeText(a.startedAt)}`}</T>
          </Row>
        </View>
        {saved.error ? <Notice kind="bad">The route could not be read, so the map and charts are missing. The numbers below are safe.</Notice> : null}
        <Numbers activity={a} units={units} />
        {a.notes ? <Card><T selectable>{a.notes}</T></Card> : null}
        <Photos activityId={a.id} />
        {track ? (
          <>
            <Stretches activityId={a.id} units={units} />
            <Charts track={track} sport={a.sport} units={units} />
            <Splits track={track} sport={a.sport} units={units} />
            <Laps track={track} laps={saved.data!.laps} sport={a.sport} units={units} />
            <Best activity={a} track={track} />
          </>
        ) : null}
        <Card style={{ gap: 0 }}>
          <ListRow icon="heart-pulse" title={a.rpe ? `Effort ${a.rpe} of 10` : 'No effort set'} detail={a.rpe ? effortText(a.rpe) : 'Say how hard it felt, and Farlap can work out a load.'}
            onPress={a.rpe ? undefined : () => router.push(`/activity/edit/${a.id}`)} />
          {gear ? <ListRow icon={gear.kind === 'bike' ? 'bike' : gear.kind === 'shoes' ? 'shoe-sneaker' : 'bag-personal-outline'} title={gear.name} detail={`${formatDistance(gear.totalM, units, 0)} so far`} onPress={() => router.push('/gear')} /> : null}
          <ListRow icon={privacy.icon} title={privacy.label} detail={privacy.detail} />
          {a.source === 'recorded' ? null : <ListRow icon={a.source === 'manual' ? 'pencil-outline' : 'file-import-outline'} title={a.source === 'manual' ? 'Added by hand' : 'Imported from a file'} />}
        </Card>
      </View>
    </Screen>
  );
}

function RouteMap({ points }: { points: readonly TrackPoint[] }) {
  const { c } = useTheme();
  const view = useMemo(() => ({
    // Three metres is less than the width of the drawn line.
    lines: [{ id: 'route', pieces: legPieces(points).map((p) => simplify(p, 3)), width: 5 }],
    fit: boundsOf(points),
  }), [points]);
  const start = points[0]!;
  const end = points[points.length - 1]!;
  const dots = useMemo(() => [
    { id: 'end', lat: end.lat, lon: end.lon, color: c.bad, radius: 7 }, { id: 'start', lat: start.lat, lon: start.lon, color: c.go, radius: 7 },
  ], [start, end, c.go, c.bad]);
  return (
    <View>
      <MapView style={{ height: 300 }} lines={view.lines} dots={dots} fit={view.fit} fitKey={`${start.t}-${end.t}`} label="Map of your route, with a dot at the start and at the finish" />
      <Row gap={space.l} style={{ paddingHorizontal: space.l, paddingTop: space.s }}>
        {([['Start', c.go], ['Finish', c.bad]] as const).map(([name, color]) => (
          <Row key={name} gap={6}>
            <View style={{ width: 10, height: 10, borderRadius: radius.full, backgroundColor: color }} />
            <T v="small" tone="soft">{name}</T>
          </Row>
        ))}
      </Row>
    </View>
  );
}

/** Takes "5.20 km" apart, so the unit can be smaller than the number. */
function part(label: string, text: string): { label: string; value: string; unit: string } {
  const i = text.indexOf(' ');
  return { label, value: text.slice(0, i), unit: text.slice(i + 1) };
}

/** Water is flat, so any climb there is only altitude noise from the GPS. */
const onWater = (sport: Sport): boolean => sport === 'swim' || sport === 'row';

const chunk = <X,>(list: X[], size: number): X[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, i * size + size));

function Numbers({ activity: a, units }: { activity: Activity; units: Units }) {
  const moved = a.distanceM >= 1;
  const all: ({ label: string; value: string; unit?: string } | null)[] = [
    { label: 'Time', value: formatDuration(a.movingS) },
    moved ? speedFigure(a, units) : null,
    a.climbM >= 1 && !onWater(a.sport) ? part('Climb', formatClimb(a.climbM, units)) : null,
    // The same number twice would only raise questions.
    a.elapsedS - a.movingS >= 5 ? { label: 'With stops', value: formatDuration(a.elapsedS) } : null,
    a.maxSpeed && moved ? part('Fastest', formatSpeed(a.maxSpeed, a.sport, units)) : null,
    a.avgHr ? { label: 'Heart rate', value: String(Math.round(a.avgHr)), unit: 'bpm' } : null,
    a.maxHr ? { label: 'Top heart rate', value: String(Math.round(a.maxHr)), unit: 'bpm' } : null,
    a.load != null ? { label: 'Load', value: String(Math.round(a.load)) } : null,
  ];
  return (
    <Card>
      {moved ? <Stat big {...part('Distance', formatDistance(a.distanceM, units))} /> : null}
      {/* Rows of three, built here. Wrapping with percentage widths left the second row blank on iPhone. */}
      {chunk(all.filter((f) => f != null), 3).map((row) => (
        <Row key={row[0]!.label}>
          {[0, 1, 2].map((i) => <View key={i} style={{ flex: 1 }}>{row[i] ? <Stat {...row[i]} /> : null}</View>)}
        </Row>
      ))}
    </Card>
  );
}

function Photos({ activityId }: { activityId: string }) {
  const { data } = useQuery(`photos:${activityId}`, ['photo'], () => listPhotos(activityId));
  const [open, setOpen] = useState<Photo | null>(null);
  const inset = useSafeAreaInsets();
  if (!data?.length) return null;
  return (
    <>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.s }}>
        {data.map((p, i) => (
          <Pressable key={p.id} accessibilityRole="imagebutton" accessibilityLabel={`Photo ${i + 1} of ${data.length}`} onPress={() => setOpen(p)}>
            <Image source={{ uri: photoUri(p) }} style={{ width: 150, height: 150, borderRadius: radius.m }} contentFit="cover" />
          </Pressable>
        ))}
      </ScrollView>
      <Modal visible={open != null} animationType="fade" onRequestClose={() => setOpen(null)} statusBarTranslucent navigationBarTranslucent>
        <View style={{ flex: 1, backgroundColor: '#000000', paddingTop: inset.top, paddingBottom: inset.bottom }}>
          {open ? <Image source={{ uri: photoUri(open) }} style={{ flex: 1 }} contentFit="contain" accessibilityLabel="Photo" /> : null}
          <View style={{ padding: space.l }}><Button title="Close" kind="quiet" onPress={() => setOpen(null)} /></View>
        </View>
      </Modal>
    </>
  );
}

function Stretches({ activityId, units }: { activityId: string; units: Units }) {
  const { data, error } = useQuery(`stretches:${activityId}`, ['stretch', 'activity'], async () => {
    const found = await effortsInActivity(activityId);
    return Promise.all(found.map(async (e) => {
      const [stretch, times] = await Promise.all([getStretch(e.stretchId), stretchEfforts(e.stretchId)]);
      return { ...e, stretch, rank: times.filter((x) => x.seconds < e.seconds).length + 1, of: times.length };
    }));
  });
  if (error) return <Notice kind="bad">Your stretch times could not be read. Go back and open this activity again.</Notice>;
  if (!data?.length) return null;
  return (
    <Section title="Stretches">
      <Card style={{ gap: 0 }}>
        {data.map((e) => (e.stretch ? (
          <ListRow key={`${e.stretchId}${e.startT}`} icon={e.rank === 1 && e.of > 1 ? 'medal-outline' : 'vector-polyline'} title={e.stretch.name}
            detail={`${formatDistance(e.stretch.distanceM, units)}, ${e.of === 1 ? 'your first time' : e.rank === 1 ? `your fastest of ${e.of}` : `number ${e.rank} of your ${e.of} times`}`}
            right={<T v="figure" style={{ fontSize: 18 }}>{formatDuration(e.seconds)}</T>} onPress={() => router.push(`/stretch/${e.stretchId}`)} />
        ) : null))}
      </Card>
    </Section>
  );
}

// ---------- Charts and tables ----------

/** Length that a pace is given for, and the length of one split. A swim is too short for whole kilometres. */
const paceLength = (sport: Sport, units: Units): number =>
  SPORT_INFO[sport].speedStyle === 'swim_pace' ? (units === 'metric' ? 100 : 91.44) : splitLength(units);

function Charts({ track, sport, units }: { track: Track; sport: Sport; units: Units }) {
  const { c } = useTheme();
  const metric = units === 'metric';
  const long = splitLength(units);
  const foot = metric ? 1 : 0.3048;
  const byPace = SPORT_INFO[sport].speedStyle !== 'speed';
  const per = paceLength(sport, units);

  const { speed, ele, hr } = useMemo(() => {
    const rows = chartSeries(track, 160);
    const line = (y: (p: ChartPoint) => number | null): XY[] => rows.map((p) => ({ x: p.d / long, y: y(p) }));
    return {
      // Standing still has no pace, so it becomes a gap.
      speed: line((p) => (!byPace ? (p.speed * 3600) / long : p.speed > 0 && per / p.speed < 3600 ? per / p.speed : null)),
      ele: line((p) => (p.ele == null ? null : p.ele / foot)),
      hr: line((p) => p.hr),
    };
  }, [track, long, foot, byPace, per]);

  const total = track.dist[track.dist.length - 1] ?? 0;
  const seconds = track.moving[track.moving.length - 1] ?? 0;
  const known = (l: XY[]) => l.flatMap((p) => (p.y == null ? [] : [p.y]));
  const whole = (n: number) => String(Math.round(n));
  const formatX = (d: number) => `${Number(d.toFixed(total < 2 * long ? 2 : 1))} ${metric ? 'km' : 'mi'}`;
  const [speeds, heights, beats] = [known(speed), known(ele), known(hr)];

  const charts: ReactNode[] = [];
  if (speeds.length > 1 && total > 0 && seconds > 0) {
    const best = byPace ? Math.min(...speeds) : Math.max(...speeds);
    const text = (mps: number) => formatSpeed(mps, sport, units);
    const title = byPace ? 'Pace' : 'Speed';
    charts.push(
      <Card key="speed">
        <LineChart title={title} xFrom={0} formatX={formatX} unit={text(1).split(' ').slice(1).join(' ')} series={[{ label: title, color: c.brand, points: speed }]}
          invert={byPace} time={byPace} zero={!byPace} trim minSpan={byPace ? 60 : 10} formatY={byPace ? formatDuration : (v) => String(Number(v.toFixed(1)))}
          idle={`Average ${text(total / seconds)}`}
          summary={`Average ${text(total / seconds)}. Fastest part ${text(byPace ? per / best : (best * long) / 3600)}.`} />
        {byPace ? <T v="small" tone="faint">Faster is higher. Stops leave a gap.</T> : null}
      </Card>,
    );
  }
  if (heights.length > 1 && !onWater(sport)) {
    const [low, high] = [Math.min(...heights), Math.max(...heights)];
    const unit = metric ? 'm' : 'ft';
    charts.push(
      <Card key="ele">
        <AreaChart title="Elevation" xFrom={0} formatX={formatX} unit={unit} minSpan={metric ? 30 : 100} formatY={whole} series={[{ label: 'Elevation', color: c.go, points: ele }]}
          idle={`${whole(low)} to ${whole(high)} ${unit}`} summary={`Lowest ${whole(low)} ${unit}, highest ${whole(high)} ${unit}.`} />
      </Card>,
    );
  }
  if (beats.length > 1) {
    const mean = whole(beats.reduce((x, y) => x + y, 0) / beats.length);
    charts.push(
      <Card key="hr">
        <LineChart title="Heart rate" xFrom={0} formatX={formatX} unit="bpm" minSpan={30} formatY={whole} series={[{ label: 'Heart rate', color: c.bad, points: hr }]}
          idle={`Average ${mean} bpm`} summary={`Average ${mean} beats per minute, highest ${whole(Math.max(...beats))}.`} />
      </Card>,
    );
  }
  return charts.length ? <Section title="Along the way">{charts}</Section> : null;
}

const cell = { width: 56, textAlign: 'right', fontVariant: ['tabular-nums'] } as const;
const FIRST_ROWS = 12;

/** One row per km, mile, or 100 m. A longer bar means faster, and the fastest full split stands out. */
function Splits({ track, sport, units }: { track: Track; sport: Sport; units: Units }) {
  const { c } = useTheme();
  const [all, setAll] = useState(false);
  const length = paceLength(sport, units);
  const rows = useMemo(() => splits(track, length, sport).map((s) => ({ ...s, speed: s.movingS > 0 ? s.distanceM / s.movingS : 0 })), [track, length, sport]);
  if (!rows.length) return null;

  const swim = SPORT_INFO[sport].speedStyle === 'swim_pace';
  const head = units === 'metric' ? (swim ? '100 m' : 'Km') : swim ? '100 yd' : 'Mile';
  const top = Math.max(...rows.map((r) => r.speed), 0.01);
  const full = rows.filter((r) => !r.partial);
  const fastest = full.length > 1 ? full.reduce((p, q) => (q.speed > p.speed ? q : p)) : null;
  const climb = !onWater(sport) && rows.some((r) => r.climbM >= 1);
  const hr = rows.some((r) => r.avgHr);
  return (
    <Section title="Splits">
      <Card style={{ gap: space.xs }}>
        <Row gap={space.s}>
          <T v="small" tone="soft" style={{ width: 48 }}>{head}</T>
          <T v="small" tone="soft" style={{ flex: 1 }}>{SPORT_INFO[sport].speedStyle === 'speed' ? 'Speed' : 'Pace'}</T>
          {climb ? <T v="small" tone="soft" style={cell}>Climb</T> : null}
          {hr ? <T v="small" tone="soft" style={cell}>bpm</T> : null}
        </Row>
        {(all ? rows : rows.slice(0, FIRST_ROWS)).map((r) => {
          const name = r.partial ? String(Number((r.distanceM / length).toFixed(2))) : String(r.index);
          const speed = formatSpeed(r.speed, sport, units);
          const best = r === fastest;
          return (
            <View key={r.index} accessible accessibilityLabel={[`${r.partial ? 'Last' : head} ${name}`, speed, best && 'your fastest', climb && `climb ${formatClimb(r.climbM, units)}`, r.avgHr && `heart rate ${r.avgHr}`].filter(Boolean).join(', ')}>
              <Row gap={space.s} style={{ minHeight: 40 }}>
                <T v="small" style={{ width: 48, fontVariant: ['tabular-nums'] }}>{name}</T>
                <View style={{ flex: 1, gap: 3 }}>
                  <T v="small" style={{ fontWeight: best ? '700' : '400', fontVariant: ['tabular-nums'] }}>{best ? `${speed}, fastest` : speed}</T>
                  <View style={{ height: 6, width: `${(r.speed / top) * 100}%`, borderTopRightRadius: 3, borderBottomRightRadius: 3, backgroundColor: c.brand, opacity: best || !fastest ? 1 : 0.5 }} />
                </View>
                {climb ? <T v="small" style={cell}>{formatClimb(r.climbM, units)}</T> : null}
                {hr ? <T v="small" style={cell}>{r.avgHr ?? ''}</T> : null}
              </Row>
            </View>
          );
        })}
        {rows.length > FIRST_ROWS ? <Button kind="quiet" style={{ marginTop: space.s }} title={all ? 'Show fewer' : `Show all ${rows.length}`} onPress={() => setAll(!all)} /> : null}
      </Card>
    </Section>
  );
}

function Laps({ track, laps, sport, units }: { track: Track; laps: number[]; sport: Sport; units: Units }) {
  const { c } = useTheme();
  const rows = useMemo(() => lapRows(track, laps), [track, laps]);
  if (!rows.length) return null;
  return (
    <Section title="Laps">
      <Card style={{ gap: space.xs }}>
        <Row gap={space.s}>
          <T v="small" tone="soft" style={{ width: 32 }}>Lap</T>
          {['Distance', 'Time', SPORT_INFO[sport].speedStyle === 'speed' ? 'Speed' : 'Pace'].map((h) => <T key={h} v="small" tone="soft" style={{ flex: 1, textAlign: 'right' }}>{h}</T>)}
        </Row>
        {rows.map((r) => {
          const texts = [formatDistance(r.distanceM, units), formatDuration(r.movingS), formatSpeed(r.movingS > 0 ? r.distanceM / r.movingS : 0, sport, units)];
          return (
            <View key={r.index} accessible accessibilityLabel={`Lap ${r.index}, ${texts.join(', ')}`} style={{ borderTopWidth: 1, borderColor: c.line }}>
              <Row gap={space.s} style={{ minHeight: 36 }}>
                <T v="small" style={{ width: 32 }}>{r.index}</T>
                {texts.map((t, i) => <T key={i} v="small" style={{ flex: 1, textAlign: 'right', fontVariant: ['tabular-nums'] }}>{t}</T>)}
              </Row>
            </View>
          );
        })}
      </Card>
    </Section>
  );
}

function Best({ activity: a, track }: { activity: Activity; track: Track }) {
  const mine = useMemo(() => effortsOf(track.points, a.sport), [track, a.sport]);
  const records = useQuery('best', ['activity'], bestEfforts).data;
  if (!mine.length) return null;
  return (
    <Section title="Best efforts" action={<Button title="All records" kind="quiet" style={{ minHeight: 44 }} onPress={() => router.push('/records')} />}>
      <Card style={{ gap: 0 }}>
        {mine.map((e) => {
          const top = records?.find((r) => r.key === e.key)?.activityId === a.id;
          return (
            <ListRow key={e.key} icon={top ? 'trophy-outline' : 'timer-outline'} title={EFFORT_DISTANCES.find((d) => d.key === e.key)!.label}
              detail={top ? 'Your best so far' : undefined} right={<T v="figure" style={{ fontSize: 18 }}>{formatDuration(e.seconds)}</T>} />
          );
        })}
      </Card>
    </Section>
  );
}
