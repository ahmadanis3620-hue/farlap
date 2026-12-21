import { router, Stack } from 'expo-router';
import { useMemo, useState } from 'react';
import { Alert, View } from 'react-native';
import { formTrend, type FormDay } from '../core/load';
import { addDays, dailyLoads, startOfPeriod } from '../core/period';
import { useQuery } from '../db/changes';
import { useSettings } from '../db/settings';
import { activitySummaries, canWorkOutLoad, fillMissingLoads, type Summary } from '../features/editing';
import { AreaChart, LineChart } from '../ui/charts';
import { Button, Card, Choice, Empty, Loading, Notice, Row, Screen, Section, Stat, T } from '../ui/kit';
import { useTheme } from '../ui/theme';

/** Fitness is an average over about 42 days, so it needs that long before it means much. */
export const SETTLE_DAYS = 42;

/** Says only what the numbers say: how the last week compares with the last six. */
export function describeForm(form: number): string {
  if (form >= 5) return 'Your last week was lighter than your recent average, so you may feel fresher.';
  if (form <= -5) return 'Your last week was heavier than your recent average, so you may feel more tired.';
  return 'Your last week was close to your recent average.';
}

const RANGES = [{ value: 42, label: '6 weeks' }, { value: 90, label: '3 months' }, { value: 365, label: 'Year' }];
const dateText = (t: number) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

export default function Form() {
  const { data, error } = useQuery('summaries', ['activity'], activitySummaries);
  const [now] = useState(() => Date.now());
  const trend = useMemo(() => formTrend(dailyLoads(data ?? [], now)), [data, now]);

  return (
    <>
      <Stack.Screen options={{ title: 'Form' }} />
      <Screen>
        {error ? <Notice kind="bad">Your activities could not be read. Close the app and open it again.</Notice>
          : !data ? <Loading />
            : (
              <>
                {trend.length ? <Trend trend={trend} /> : null}
                <Missing all={data} />
                {trend.length ? null : <NoLoad any={data.length > 0} />}
                <Explain />
              </>
            )}
      </Screen>
    </>
  );
}

function Trend({ trend }: { trend: FormDay[] }) {
  const { c } = useTheme();
  const [days, setDays] = useState(90);
  const today = trend[trend.length - 1]!;
  const settled = trend.length >= SETTLE_DAYS;
  const settledFrom = addDays(trend[0]!.day, SETTLE_DAYS);

  const { shown, balance, body, ticks } = useMemo(() => {
    const part = trend.slice(-days);
    const pick = (f: (d: FormDay) => number) => part.map((d) => ({ x: d.day, y: f(d) }));
    const every = Math.max(1, Math.ceil(part.length / 4));
    return {
      shown: part,
      balance: [{ label: 'Fitness', color: c.brand, points: pick((d) => d.fitness) }, { label: 'Fatigue', color: c.go, points: pick((d) => d.fatigue) }],
      body: [{ label: 'Form', color: c.brand, points: pick((d) => d.form) }] as const,
      ticks: part.filter((_, i) => i % every === 0).map((d) => d.day),
    };
  }, [trend, days, c.brand, c.go]);

  const whole = (n: number) => String(Math.round(n));
  const early = settledFrom > shown[0]!.day ? { until: settledFrom, label: 'Shaded: settling in, not reliable yet' } : undefined;
  const span = `From ${dateText(shown[0]!.day)} to ${dateText(today.day)}.`;
  const caution = settled ? '' : ' These early numbers are not reliable yet.';

  return (
    <>
      {settled ? null : (
        <Notice kind="warn">
          {`This is day ${trend.length} of your trend. It needs about six weeks of activities before the numbers mean much, so do not plan around them yet.`}
        </Notice>
      )}
      {settled ? (
        <Card>
          <Row wrap>
            <Stat label="Form" value={whole(today.form)} big />
            <Stat label="Fitness" value={whole(today.fitness)} />
            <Stat label="Fatigue" value={whole(today.fatigue)} />
          </Row>
          <T>{describeForm(today.form)}</T>
        </Card>
      ) : null}
      <Choice label="Time range" options={RANGES} value={days} onChange={setDays} />
      {shown.length > 1 ? (
        <>
          <Card>
            <LineChart
              title="Fitness and fatigue" series={balance} zero minSpan={20} unit="" idle={dateText(today.day)} formatX={dateText} formatY={whole} xTicks={ticks} early={early}
              summary={`${span} Fitness went from ${whole(shown[0]!.fitness)} to ${whole(today.fitness)}, fatigue from ${whole(shown[0]!.fatigue)} to ${whole(today.fatigue)}.${caution}`}
            />
          </Card>
          <Card>
            <AreaChart
              title="Form" series={body} zero minSpan={20} unit="" idle={settled ? `Today ${whole(today.form)}` : 'Settling in'} formatX={dateText} formatY={whole} xTicks={ticks} early={early}
              summary={`${span} Form is now ${whole(today.form)}. ${settled ? describeForm(today.form) : ''}${caution}`}
            />
            <T v="small" tone="soft">Above zero means a lighter week than usual for you. Below zero means a heavier one.</T>
          </Card>
        </>
      ) : <T tone="soft">The chart starts tomorrow, when there are two days to compare.</T>}
      <Weeks trend={trend} />
    </>
  );
}

/** The same trend as numbers, one row per week. */
function Weeks({ trend }: { trend: FormDay[] }) {
  const monday = useSettings((s) => s.weekStartsMonday);
  const rows = useMemo(() => {
    const weeks = new Map<number, { load: number; last: FormDay }>();
    for (const d of trend.slice(-56)) {
      const w = startOfPeriod(d.day, 'week', monday);
      weeks.set(w, { load: (weeks.get(w)?.load ?? 0) + d.load, last: d });
    }
    // The first of these weeks is usually cut off, which would make its load look low.
    return [...weeks].slice(weeks.size > 8 ? 1 : 0).reverse();
  }, [trend, monday]);
  const cell = { flex: 1, textAlign: 'right', fontVariant: ['tabular-nums'] } as const;
  return (
    <Section title="Week by week">
      <Card style={{ gap: 6 }}>
        <Row>
          <T v="small" tone="soft" style={{ flex: 1.4 }}>Week of</T>
          {['Load', 'Fitness', 'Fatigue', 'Form'].map((h) => <T key={h} v="small" tone="soft" style={cell}>{h}</T>)}
        </Row>
        {rows.map(([start, { load, last }]) => (
          <View key={start} accessible accessibilityLabel={`Week of ${dateText(start)}. Load ${Math.round(load)}, fitness ${Math.round(last.fitness)}, fatigue ${Math.round(last.fatigue)}, form ${Math.round(last.form)}.`}>
            <Row style={{ minHeight: 28 }}>
              <T v="small" style={{ flex: 1.4 }}>{dateText(start)}</T>
              {[load, last.fitness, last.fatigue, last.form].map((n, i) => <T key={i} v="small" style={cell}>{Math.round(n)}</T>)}
            </Row>
          </View>
        ))}
      </Card>
    </Section>
  );
}

function NoLoad({ any }: { any: boolean }) {
  return (
    <Card>
      <Empty icon="chart-timeline-variant" title="Nothing to show yet"
        body={any ? 'None of your activities has a load. Load says how demanding an activity was, and it needs your effort or your heart rate.'
          : 'Record or import a few activities first. The trend builds up from there.'} />
      <T v="strong">Two ways to get a load</T>
      <T v="small" tone="soft">Open an activity, choose Edit, and say how hard it felt from 1 to 10. You can also do this each time you save a new one.</T>
      <T v="small" tone="soft">If your activities have heart rate, set your maximum and resting heart rate in Settings.</T>
      <Button title={any ? 'Open Journal' : 'Record an activity'} onPress={() => router.navigate(any ? '/journal' : '/go')} />
      <Button title="Open Settings" kind="quiet" icon="cog-outline" onPress={() => router.push('/settings')} />
    </Card>
  );
}

/** Says how much of the picture is missing, and fills in what can be worked out. */
function Missing({ all }: { all: readonly Summary[] }) {
  const { maxHr, restHr } = useSettings();
  const [busy, setBusy] = useState(false);
  const without = all.filter((a) => a.load == null);
  const ready = without.filter((a) => canWorkOutLoad(a, { maxHr, restHr })).length;
  if (!without.length || without.length === all.length && !ready) return null;
  const fill = () => {
    setBusy(true);
    fillMissingLoads()
      .catch((e: unknown) => Alert.alert('That did not work', `Nothing was changed. Try again. (${e instanceof Error ? e.message : String(e)})`))
      .finally(() => setBusy(false));
  };
  return (
    <>
      <Notice>
        {ready ? `${ready} of your activities ${ready === 1 ? 'has' : 'have'} heart rate but no load yet. Farlap can work ${ready === 1 ? 'it' : 'them'} out now.`
          : `${without.length} of ${all.length} activities ${without.length === 1 ? 'has' : 'have'} no load and ${without.length === 1 ? 'is' : 'are'} left out. To include more, say how hard they felt.`}
      </Notice>
      {ready ? <Button title="Work out missing loads" kind="quiet" busy={busy} onPress={fill} /> : null}
    </>
  );
}

function Explain() {
  return (
    <Section title="What this means">
      <T><T v="strong">Load</T> is one number for how demanding an activity was. It comes from time and heart rate, or from time and how hard it felt. A hard hour is about 100.</T>
      <T><T v="strong">Fitness</T> is your average daily load over about six weeks. It moves slowly.</T>
      <T><T v="strong">Fatigue</T> is the same over about one week. It moves fast.</T>
      <T><T v="strong">Form</T> is yesterday’s fitness minus yesterday’s fatigue, so what you do today counts from tomorrow. It goes up after easy days and down after hard ones.</T>
      <Notice>This is an estimate from a simple model. It does not know about sleep, illness, or stress, and it is not medical advice. Trust how you feel, and ask a doctor about anything that worries you.</Notice>
    </Section>
  );
}
