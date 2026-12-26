import { router, useFocusEffect, type Href } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { AppState, Pressable, View } from 'react-native';
import { formatDistance, formatDuration } from '../../core/format';
import { formTrend } from '../../core/load';
import { addDays, dailyLoads, goalProgress, startOfPeriod, sumOf, weekStreak } from '../../core/period';
import { nextWorkout, PER_WEEK, PLAN_INFO } from '../../core/plans';
import type { Activity } from '../../core/types';
import { workoutSummary } from '../../core/workout';
import { listActivities } from '../../db/activities';
import { useQuery } from '../../db/changes';
import { listGear, listGoals } from '../../db/library';
import { useSettings } from '../../db/settings';
import { useRecorder } from '../../recording/recorder';
import { activitySummaries, goalProgressText, goalTitle, type Summary } from '../../features/editing';
import { ActivityCard } from '../../ui/ActivityCard';
import { BackupReminder } from '../../ui/backup';
import { BarStrip, Meter } from '../../ui/charts';
import { Button, Card, Empty, Icon, IconButton, ListRow, Loading, Notice, Row, Screen, Section, Stat, T } from '../../ui/kit';
import { describeForm, SETTLE_DAYS } from '../form';
import { isDue, wearText } from '../gear';

/** The current time, refreshed when the person comes back to this screen or to the app. */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useFocusEffect(useCallback(() => {
    setNow(Date.now());
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') setNow(Date.now()); });
    return () => sub.remove();
  }, []));
  return now;
}

function greeting(now: number): string {
  const h = new Date(now).getHours();
  return h < 5 ? 'Hello' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

export default function Today() {
  const now = useNow();
  const units = useSettings((s) => s.units);
  const recording = useRecorder((s) => s.session != null);
  const { data, error } = useQuery('today', ['activity', 'goal', 'gear'], async () => {
    const [all, latest, goals, gear] = await Promise.all([activitySummaries(), listActivities({ limit: 1 }), listGoals(), listGear()]);
    return { all, latest: latest[0], goals, gear };
  });

  return (
    <Screen top>
      <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <View style={{ flex: 1 }}>
          <T v="title" accessibilityRole="header">{greeting(now)}</T>
          <T tone="soft">{new Date(now).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</T>
        </View>
        <IconButton name="cog-outline" label="Settings" onPress={() => router.push('/settings')} />
      </Row>

      {recording ? (
        <Card onPress={() => router.push('/go')} label="A recording is open. Go back to it.">
          <Row>
            <Icon name="record-circle-outline" tone="go" />
            <T v="strong" style={{ flex: 1 }}>A recording is open</T>
            <Icon name="chevron-right" tone="faint" />
          </Row>
        </Card>
      ) : null}
      {!recording ? <PlanCard /> : null}
      {error ? <Notice kind="bad">Your activities could not be read. Close the app and open it again. Nothing has been deleted.</Notice>
        : !data ? <Loading />
          : !data.latest ? <FirstTime />
            : (
              <>
                <Week all={data.all} now={now} />
                {data.goals.length ? <Goals goals={data.goals} all={data.all} now={now} /> : null}
                <FormCard all={data.all} now={now} />
                <BackupReminder count={data.all.length} />
                {data.gear.filter(isDue).map((g) => (
                  <Card key={g.id} onPress={() => router.push('/gear')} label={`${g.name}, ${wearText(g, units)}`}>
                    <Row>
                      <Icon name="shoe-sneaker" tone="warn" />
                      <View style={{ flex: 1 }}>
                        <T v="strong">{g.name}</T>
                        <T v="small" tone="soft">{wearText(g, units)}</T>
                      </View>
                      <Icon name="chevron-right" tone="faint" />
                    </Row>
                  </Card>
                ))}
                <Section title="Latest"><ActivityCard activity={data.latest} /></Section>
              </>
            )}

      <Section title="More">
        <Card style={{ gap: 0 }}>
          <ListRow icon="calendar-month-outline" title="Training plans" detail="From your first run to a half marathon" onPress={() => router.push('/plan' as Href)} />
          <ListRow icon="timer-outline" title="Guided workouts" detail="Intervals and run-walk, said out loud" onPress={() => router.push('/workouts' as Href)} />
          <ListRow icon="trophy-outline" title="Records" detail="Your best times and biggest days" onPress={() => router.push('/records')} />
          <ListRow icon="chart-timeline-variant" title="Form" detail="How training adds up over weeks" onPress={() => router.push('/form')} />
          <ListRow icon="target" title="Goals" detail="Weekly, monthly, and yearly targets" onPress={() => router.push('/goals')} />
          <ListRow icon="shoe-sneaker" title="Gear" detail="Distance on shoes and bikes" onPress={() => router.push('/gear')} />
        </Card>
      </Section>
    </Screen>
  );
}

/** The next run of the plan, with a button to start it. */
function PlanCard() {
  const { plan, units } = useSettings();
  if (!plan) return null;
  const next = nextWorkout(plan);
  const info = PLAN_INFO[plan.kind];
  const progress = `${info.title}, ${plan.done.length} of ${info.weeks * PER_WEEK} done`;
  const upNext = next ? `Next: ${next.title}` : 'Plan finished. Well done!';
  const steps = next ? workoutSummary(next.steps, units) : null;
  // Two controls side by side, not one inside the other: iPhone screen readers
  // cannot reach a button inside another button.
  return (
    <Card>
      <Pressable accessibilityRole="button" accessibilityLabel={[progress, upNext, steps].filter(Boolean).join('. ')}
        accessibilityHint="Opens the plan" onPress={() => router.push('/plan' as Href)} style={({ pressed }) => pressed && { opacity: 0.75 }}>
        <Row>
          <Icon name="calendar-check" tone="go" />
          <View style={{ flex: 1 }}>
            <T v="small" tone="soft">{progress}</T>
            <T v="strong">{upNext}</T>
            {steps ? <T v="small" tone="soft">{steps}</T> : null}
          </View>
          <Icon name="chevron-right" tone="faint" />
        </Row>
      </Pressable>
      {next ? <Button title="Start this run" kind="go" icon="play" onPress={() => router.navigate({ pathname: '/go', params: { workout: next.id } } as Href)} /> : null}
    </Card>
  );
}

function FirstTime() {
  return (
    <Card>
      <Empty icon="map-marker-path" title="Your first one starts here"
        body="Record a walk, run, or ride. Or bring in activities you already have as GPX, TCX, or FIT files." />
      <Button title="Record an activity" kind="go" icon="play-circle" onPress={() => router.push('/go')} />
      <Button title="Import files" kind="quiet" icon="file-import-outline" onPress={() => router.push('/import')} />
      <Button title="Add one by hand" kind="quiet" icon="pencil-outline" onPress={() => router.push('/activity/new')} />
    </Card>
  );
}

function Week({ all, now }: { all: readonly Summary[]; now: number }) {
  const { units, weekStartsMonday } = useSettings();
  const { days, sum, streak } = useMemo(() => {
    const start = startOfPeriod(now, 'week', weekStartsMonday);
    const within = (from: number, to: number) => all.filter((a) => a.startedAt >= from && a.startedAt < to);
    return {
      days: Array.from({ length: 7 }, (_, i) => {
        const day = addDays(start, i);
        return { day, today: now >= day && now < addDays(day, 1), sum: day > now ? null : sumOf(within(day, addDays(day, 1))) };
      }),
      sum: sumOf(within(start, addDays(start, 7))),
      streak: weekStreak(all.map((a) => a.startedAt), now, weekStartsMonday),
    };
  }, [all, now, weekStartsMonday]);
  const name = (t: number, weekday: 'narrow' | 'long') => new Date(t).toLocaleDateString(undefined, { weekday });
  const active = days.filter((d) => d.sum?.count);

  return (
    <Card>
      <T v="heading" accessibilityRole="header">This week</T>
      <Row wrap style={{ alignItems: 'flex-end' }}>
        <Stat label="Distance" value={formatDistance(sum.distance, units, 1).split(' ')[0]!} unit={units === 'metric' ? 'km' : 'mi'} big />
        <Stat label="Time" value={formatDuration(sum.time)} />
        <Stat label="Activities" value={String(sum.count)} />
      </Row>
      <BarStrip
        title="Moving time" unit="min" time minSpan={1800} idle="Tap a day"
        formatY={(t) => String(Math.round(t / 60))}
        summary={active.length ? active.map((d) => `${name(d.day, 'long')}, ${Math.round(d.sum!.time / 60)} minutes`).join('. ') : 'No movement yet this week.'}
        bars={days.map((d) => ({
          key: String(d.day), label: name(d.day, 'narrow'), strong: d.today, value: d.sum && d.sum.time,
          detail: `${name(d.day, 'long')}  ${d.sum ? (d.sum.count ? `${formatDuration(d.sum.time)}, ${formatDistance(d.sum.distance, units, 1)}` : 'Rest') : 'Still to come'}`,
        }))}
      />
      {streak > 1 ? (
        <Row gap={8}>
          <Icon name="calendar-check" tone="go" size={20} />
          <T v="small" style={{ flex: 1 }}>{`${streak} weeks in a row.${sum.count ? '' : ' One activity this week keeps it going.'}`}</T>
        </Row>
      ) : null}
    </Card>
  );
}

function Goals({ goals, all, now }: { goals: Awaited<ReturnType<typeof listGoals>>; all: readonly Summary[]; now: number }) {
  const { units, weekStartsMonday } = useSettings();
  return (
    <Card onPress={() => router.push('/goals')} label={`Goals. ${goals.map((g) => `${goalTitle(g)}, ${goalProgressText(g, goalProgress(g, all, now, weekStartsMonday).value, units)}`).join('. ')}`}>
      <T v="heading">Goals</T>
      {goals.map((g) => {
        const p = goalProgress(g, all, now, weekStartsMonday);
        const text = goalProgressText(g, p.value, units);
        return (
          <View key={g.id} style={{ gap: 6 }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <T v="small" style={{ flex: 1 }}>{goalTitle(g)}</T>
              {p.ratio >= 1 ? <Icon name="check-circle" tone="go" size={18} /> : null}
              <T v="small" tone="soft">{text}</T>
            </Row>
            <Meter ratio={p.ratio} tone={p.ratio >= 1 ? 'go' : 'brand'} label={`${goalTitle(g)}, ${text}`} />
          </View>
        );
      })}
    </Card>
  );
}

function FormCard({ all, now }: { all: readonly Pick<Activity, 'startedAt' | 'load'>[]; now: number }) {
  const trend = useMemo(() => formTrend(dailyLoads(all, now)), [all, now]);
  const today = trend[trend.length - 1];
  if (!today) return null;
  const settled = trend.length >= SETTLE_DAYS;
  const text = settled ? describeForm(today.form) : `Still settling in. Day ${trend.length} of about ${SETTLE_DAYS}, so do not read much into it yet.`;
  return (
    <Card onPress={() => router.push('/form')} label={`Form. ${text}`}>
      <Row style={{ justifyContent: 'space-between' }}>
        <T v="heading">Form</T>
        {settled ? <T v="figure">{Math.round(today.form)}</T> : null}
      </Row>
      <T v="small" tone="soft">{text}</T>
    </Card>
  );
}
