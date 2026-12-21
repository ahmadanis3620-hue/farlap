import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, SectionList, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { formatClimb, formatDistance, formatDuration } from '../../core/format';
import { addDays, nextPeriod, startOfDay, startOfPeriod, sumOf, type Sum } from '../../core/period';
import type { Activity, Sport } from '../../core/types';
import { listActivities } from '../../db/activities';
import { useQuery } from '../../db/changes';
import { useSettings } from '../../db/settings';
import { activitySummaries, type Summary } from '../../features/editing';
import { ActivityCard, SPORT_OPTIONS } from '../../ui/ActivityCard';
import { Button, Card, Choice, Empty, IconButton, Loading, Notice, Row, Screen, Stat, T } from '../../ui/kit';
import { radius, space, useTheme } from '../../ui/theme';
import { useNow } from './index';

const PAGE = 40;
const NOTHING: Sum = { distance: 0, time: 0, climb: 0, count: 0 };

const monthOf = (t: number) => startOfPeriod(t, 'month', true);
const monthText = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
const countText = (n: number) => `${n} ${n === 1 ? 'activity' : 'activities'}`;

function sumBy(list: readonly Summary[], key: (t: number) => number): Map<number, Sum> {
  const groups = new Map<number, Summary[]>();
  for (const a of list) {
    const k = key(a.startedAt);
    const g = groups.get(k);
    if (g) g.push(a); else groups.set(k, [a]);
  }
  return new Map([...groups].map(([k, g]) => [k, sumOf(g)]));
}

function Title() {
  return (
    <Row gap={0}>
      <T v="title" accessibilityRole="header" style={{ flex: 1 }}>Journal</T>
      <IconButton name="file-import-outline" label="Import files" onPress={() => router.push('/import')} />
      <IconButton name="plus" label="Add an activity by hand" onPress={() => router.push('/activity/new')} />
    </Row>
  );
}

export default function Journal() {
  const { data: all, error } = useQuery('summaries', ['activity'], activitySummaries);
  const now = useNow();
  const [picked, setPicked] = useState<Sport | 'all'>('all');
  const [month, setMonth] = useState(() => monthOf(now));
  const present = useMemo(() => {
    const used = new Set(all?.map((a) => a.sport));
    return SPORT_OPTIONS.filter((o) => used.has(o.value));
  }, [all]);
  // The last activity of the chosen sport may have been deleted meanwhile.
  const sport = picked !== 'all' && present.some((o) => o.value === picked) ? picked : null;
  const shown = useMemo(() => (all ?? []).filter((a) => !sport || a.sport === sport), [all, sport]);

  if (error || !all || !all.length) {
    return (
      <Screen top>
        <Title />
        {error ? <Notice kind="bad">Your journal could not be read. Close the app and open it again. Nothing has been deleted.</Notice>
          : !all ? <Loading />
            : (
              <Empty icon="notebook-outline" title="Your journal is empty" body="Activities you record, import, or add by hand are kept here."
                action={(
                  <View style={{ gap: space.s }}>
                    <Button title="Import files" icon="file-import-outline" onPress={() => router.push('/import')} />
                    <Button title="Add one by hand" kind="quiet" icon="pencil-outline" onPress={() => router.push('/activity/new')} />
                  </View>
                )} />
            )}
      </Screen>
    );
  }
  return (
    <Pages key={sport ?? 'all'} sport={sport} all={shown} header={(
      <View style={{ gap: space.l, paddingBottom: space.l }}>
        <Title />
        {present.length > 1 ? <Choice<Sport | 'all'> label="Sport" value={sport ?? 'all'} onChange={setPicked} options={[{ value: 'all', label: 'All' }, ...present]} /> : null}
        <Calendar all={shown} sport={sport} month={month} onMonth={setMonth} now={now} />
      </View>
    )} />
  );
}

// ---------- The list ----------

/** Loads one page and hands it up. It reads the page again when an activity changes. */
function Page({ sport, index, onRows }: { sport: Sport | null; index: number; onRows: (index: number, rows: Activity[] | null) => void }) {
  const { data, error } = useQuery(`journal:${sport}:${index}`, ['activity'], () => listActivities({ sport, limit: PAGE, offset: index * PAGE }));
  useEffect(() => { if (data || error) onRows(index, data ?? null); }, [data, error, index, onRows]);
  return null;
}

interface Month { start: number; data: Activity[] }

function Pages({ sport, all, header }: { sport: Sport | null; all: readonly Summary[]; header: React.ReactElement }) {
  const { c } = useTheme();
  const inset = useSafeAreaInsets();
  const units = useSettings((s) => s.units);
  const [pages, setPages] = useState<(Activity[] | null)[]>([]);
  const [wanted, setWanted] = useState(1);
  const onRows = useCallback((i: number, rows: Activity[] | null) => setPages((old) => {
    const next = old.slice();
    next[i] = rows;
    return next;
  }), []);

  const totals = useMemo(() => sumBy(all, monthOf), [all]);
  const months = useMemo(() => {
    const out: Month[] = [];
    // While pages reload after a change, a row can be in two of them for a moment.
    const seen = new Set<string>();
    for (const a of pages.flatMap((p) => p ?? [])) {
      if (seen.has(a.id)) continue;
      seen.add(a.id);
      const start = monthOf(a.startedAt);
      if (out[out.length - 1]?.start !== start) out.push({ start, data: [] });
      out[out.length - 1]!.data.push(a);
    }
    return out;
  }, [pages]);

  const newest = pages[wanted - 1];
  const failed = pages.some((p) => p === null);
  const more = newest?.length === PAGE;

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      {Array.from({ length: wanted }, (_, i) => <Page key={i} sport={sport} index={i} onRows={onRows} />)}
      <SectionList<Activity, Month>
        sections={months} keyExtractor={(a) => a.id} keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: space.l, paddingBottom: space.xxl, width: '100%', maxWidth: 720, alignSelf: 'center' }}
        style={{ paddingTop: inset.top }}
        stickySectionHeadersEnabled initialNumToRender={6} maxToRenderPerBatch={8} windowSize={7}
        onEndReachedThreshold={2} onEndReached={() => { if (more) setWanted(pages.length + 1); }}
        ListHeaderComponent={header}
        renderSectionHeader={({ section }) => {
          const t = totals.get(section.start) ?? NOTHING;
          return (
            <View style={{ backgroundColor: c.bg, paddingVertical: space.s }}>
              <T v="heading" accessibilityRole="header">{monthText(section.start)}</T>
              <T v="small" tone="soft">{`${countText(t.count)}, ${formatDistance(t.distance, units, 1)}, ${formatDuration(t.time)}`}</T>
            </View>
          );
        }}
        renderItem={({ item }) => <View style={{ paddingBottom: space.m }}><ActivityCard activity={item} /></View>}
        ListFooterComponent={failed ? <Notice kind="bad">Some activities could not be read. Close the app and open it again.</Notice> : more || !newest ? <Loading /> : undefined}
      />
    </View>
  );
}

// ---------- The calendar ----------

function Calendar({ all, sport, month, onMonth, now }: {
  all: readonly Summary[]; sport: Sport | null; month: number; onMonth: (m: number) => void; now: number;
}) {
  const { c } = useTheme();
  const { units, weekStartsMonday } = useSettings();
  const [day, setDay] = useState<number | null>(null);
  const byDay = useMemo(() => sumBy(all, startOfDay), [all]);
  const first = startOfPeriod(month, 'week', weekStartsMonday);
  const end = nextPeriod(month, 'month');
  const cells: number[] = [];
  for (let d = first; d < end || cells.length % 7; d = addDays(d, 1)) cells.push(d);
  const inMonth = cells.filter((d) => d >= month && d < end);
  const most = Math.max(1, ...inMonth.map((d) => byDay.get(d)?.distance ?? 0));
  const total = inMonth.reduce<Sum>((s, d) => {
    const x = byDay.get(d) ?? NOTHING;
    return { distance: s.distance + x.distance, time: s.time + x.time, climb: s.climb + x.climb, count: s.count + x.count };
  }, NOTHING);
  const turn = (to: number) => { onMonth(to); setDay(null); };

  return (
    <View style={{ gap: space.m }}>
      <Card style={{ paddingHorizontal: space.s }}>
        <Row gap={0} style={{ justifyContent: 'space-between' }}>
          <IconButton name="chevron-left" label="Previous month" onPress={() => turn(monthOf(month - 1))} />
          <T v="heading" accessibilityLiveRegion="polite">{monthText(month)}</T>
          {end <= now ? <IconButton name="chevron-right" label="Next month" onPress={() => turn(end)} /> : <View style={{ width: 44 }} />}
        </Row>
        <View>
          <View style={{ flexDirection: 'row' }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            {cells.slice(0, 7).map((d) => <T key={d} v="small" tone="faint" center style={{ flex: 1 }}>{new Date(d).toLocaleDateString(undefined, { weekday: 'narrow' })}</T>)}
          </View>
          {Array.from({ length: cells.length / 7 }, (_, w) => (
            <View key={w} style={{ flexDirection: 'row' }}>
              {cells.slice(w * 7, w * 7 + 7).map((d) => {
                if (d < month || d >= end) return <View key={d} style={{ flex: 1 }} />;
                const s = byDay.get(d);
                // Area, not width, follows the distance, so twice as far looks twice as big.
                const size = s ? 7 + 13 * Math.sqrt(s.distance / most) : 0;
                const today = d === startOfDay(now);
                return (
                  <Pressable key={d} accessibilityRole="button" accessibilityState={{ selected: d === day }} disabled={d > now}
                    accessibilityLabel={`${new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}, ${s ? `${countText(s.count)}, ${formatDistance(s.distance, units, 1)}` : 'nothing'}`}
                    onPress={() => setDay(d === day ? null : d)}
                    style={{ flex: 1, height: 52, alignItems: 'center', paddingTop: 4, borderRadius: radius.s, backgroundColor: d === day ? c.sunken : undefined }}>
                    <T v="small" tone={today ? 'brand' : d > now ? 'faint' : s ? 'ink' : 'soft'} style={today || s ? { fontWeight: '700' } : undefined}>{new Date(d).getDate()}</T>
                    <View style={{ height: 22, justifyContent: 'center' }}>
                      {s ? <View style={{ width: size, height: size, borderRadius: radius.full, backgroundColor: c.brand }} /> : null}
                    </View>
                  </Pressable>
                );
              })}
            </View>
          ))}
        </View>
        <View style={{ paddingHorizontal: space.s, gap: space.s }}>
          {total.count ? (
            <>
              <Row wrap>
                <Stat label="Distance" value={formatDistance(total.distance, units, 1).split(' ')[0]!} unit={units === 'metric' ? 'km' : 'mi'} />
                <Stat label="Time" value={formatDuration(total.time)} />
                <Stat label="Climb" value={formatClimb(total.climb, units).split(' ')[0]!} unit={units === 'metric' ? 'm' : 'ft'} />
              </Row>
              <T v="small" tone="faint">A bigger dot means more distance. Tap a day to see it.</T>
            </>
          ) : <T v="small" tone="soft">Nothing in this month.</T>}
        </View>
      </Card>
      {day != null ? <Day key={day} day={day} sport={sport} /> : null}
    </View>
  );
}

function Day({ day, sport }: { day: number; sport: Sport | null }) {
  const { data, error } = useQuery(`day:${day}:${sport}`, ['activity'], () => listActivities({ from: day, to: addDays(day, 1), sport }));
  return (
    <View style={{ gap: space.s }}>
      <T v="heading">{new Date(day).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</T>
      {error ? <Notice kind="bad">This day could not be read. Tap it again.</Notice>
        : !data ? <Loading />
          : data.length ? data.map((a) => <ActivityCard key={a.id} activity={a} />)
            : <T tone="soft">Nothing on this day.</T>}
    </View>
  );
}
