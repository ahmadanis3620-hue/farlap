import { router, Stack, type Href } from 'expo-router';
import { useState } from 'react';
import { Alert } from 'react-native';
import { daysUntil, nextWorkout, PLAN_INFO, PLAN_KINDS, schedule, type PlanKind } from '../core/plans';
import { workoutSummary } from '../core/workout';
import { useSettings } from '../db/settings';
import { DAY_SETS, endPlan, setDone, startPlan } from '../features/training';
import { Button, Card, Choice, Icon, ListRow, Notice, Row, Screen, Section, T } from '../ui/kit';

const dayName = (d: number, style: 'short' | 'long' = 'short') => new Date(2026, 5, 7 + d).toLocaleDateString(undefined, { weekday: style });
const daysText = (days: number[]) => days.map((d) => dayName(d)).join(', ');
const dateText = (t: number) => new Date(t).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

export default function PlanScreen() {
  const plan = useSettings((s) => s.plan);
  return (
    <>
      <Stack.Screen options={{ title: plan ? PLAN_INFO[plan.kind].title : 'Training plans' }} />
      {plan ? <Following /> : <Choose />}
    </>
  );
}

function Choose() {
  const [kind, setKind] = useState<PlanKind>('start');
  const [days, setDays] = useState(0);
  const [busy, setBusy] = useState(false);
  const info = PLAN_INFO[kind];
  const begin = async () => {
    setBusy(true);
    try {
      await startPlan(kind, DAY_SETS[days]!);
    } catch (e) {
      Alert.alert('The plan could not be saved', `Free up some space on the phone, then try again. (${e instanceof Error ? e.message : String(e)})`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Screen footer={<Button title={`Start ${info.title}`} kind="go" icon="calendar-check" busy={busy} onPress={() => void begin()} />}>
      <T v="title" accessibilityRole="header">Pick a goal</T>
      <T tone="soft">Three runs a week, with a day off between most of them. Each run is a guided workout: Farlap says every step out loud.</T>
      <Card>
        {PLAN_KINDS.map((k) => (
          <ListRow key={k} icon={k === kind ? 'radiobox-marked' : 'radiobox-blank'} title={`${PLAN_INFO[k].title}, ${PLAN_INFO[k].weeks} weeks`}
            detail={`${PLAN_INFO[k].goal}. ${PLAN_INFO[k].forWho}`} onPress={() => setKind(k)} />
        ))}
      </Card>
      <Section title="Run on">
        <Choice<number> label="Training days" value={days} onChange={setDays} options={DAY_SETS.map((set, i) => ({ value: i, label: daysText(set) }))} />
      </Section>
      <Notice>If you miss a day, nothing is lost: the next run is always the first one you have not done. If a run hurts, stop and rest. Ask a doctor before you start if you have a health condition.</Notice>
    </Screen>
  );
}

function Following() {
  const { plan, units } = useSettings();
  // Today, as the screen opened. The list does not need to change at midnight.
  const [now] = useState(() => Date.now());
  if (!plan) return null;
  const info = PLAN_INFO[plan.kind];
  const all = schedule(plan);
  const done = new Set(plan.done);
  const next = nextWorkout(plan);
  const weeks = Array.from({ length: info.weeks }, (_, i) => all.filter((x) => x.workout.week === i + 1));

  const stop = () => Alert.alert('End this plan?', 'Your activities stay. You can start a plan again at any time.', [
    { text: 'Keep it', style: 'cancel' },
    { text: 'End plan', style: 'destructive', onPress: () => void endPlan() },
  ]);
  const toggle = (id: string, title: string) => {
    const was = done.has(id);
    Alert.alert(title, was ? 'Mark this workout as not done?' : 'Mark this workout as done without recording it?', [
      { text: 'Cancel', style: 'cancel' },
      { text: was ? 'Not done' : 'Done', onPress: () => void setDone(id, !was) },
    ]);
  };

  return (
    <Screen footer={next ? <Button title={`Start: ${next.title}`} kind="go" icon="play" onPress={() => router.dismissTo({ pathname: '/go', params: { workout: next.id } } as Href)} /> : undefined}>
      <T v="title" accessibilityRole="header">{info.goal}</T>
      <T tone="soft">{`${done.size} of ${all.length} runs done. ${daysText(plan.days)}.`}</T>
      {!next ? <Notice>You did every run in this plan. Well done! Start a new one whenever you like.</Notice> : null}
      {weeks.map((list, i) => (
        <Section key={i} title={`Week ${i + 1}`}>
          <Card>
            {list.map(({ workout: w, day }) => {
              const isDoneNow = done.has(w.id);
              const until = daysUntil(day, now);
              const when = isDoneNow ? 'Done' : w.id === next?.id ? (until <= 0 ? 'Next, today' : `Next, ${dateText(day)}`) : dateText(day);
              return (
                <ListRow key={w.id} icon={isDoneNow ? 'check-circle' : w.id === next?.id ? 'play-circle-outline' : 'circle-outline'}
                  title={w.title} detail={`${when}. ${workoutSummary(w.steps, units)}`} onPress={() => toggle(w.id, w.title)} />
              );
            })}
          </Card>
        </Section>
      ))}
      <Row style={{ justifyContent: 'center' }}><Icon name="information-outline" size={18} tone="soft" /><T v="small" tone="soft">Tap a run to mark it done or not done.</T></Row>
      <Button title="End this plan" kind="quiet" icon="close-circle-outline" onPress={stop} />
    </Screen>
  );
}
