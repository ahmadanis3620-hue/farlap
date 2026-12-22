import { router, Stack, type Href } from 'expo-router';
import { LIBRARY, nextWorkout, PLAN_INFO } from '../core/plans';
import { EFFORT_INFO, plannedSeconds, workoutSummary, type Workout } from '../core/workout';
import { saveSettings, useSettings } from '../db/settings';
import { Card, ListRow, Screen, Section, T } from '../ui/kit';

/** Rounded to 5 minutes, because distance steps are only a guess. */
const about = (w: Workout) => `About ${Math.max(5, Math.round(plannedSeconds(w.steps) / 300) * 5)} min`;

export default function Workouts() {
  const { plan, units, lastSport } = useSettings();
  const next = plan ? nextWorkout(plan) : null;

  const pick = (w: Workout) => {
    // The workouts are for running. A ride would make no sense of them.
    if (lastSport !== 'run' && lastSport !== 'trail_run' && lastSport !== 'walk') void saveSettings({ lastSport: 'run' });
    router.dismissTo({ pathname: '/go', params: { workout: w.id } } as Href);
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Guided workouts' }} />
      <T tone="soft">Farlap tells you each step out loud, so you can keep your phone in your pocket. Distances follow your GPS, and times stop when you stop.</T>
      {plan ? (
        <Section title={PLAN_INFO[plan.kind].title}>
          <Card>
            {next ? (
              <ListRow icon="calendar-check" title={`Next: ${next.title}`} detail={`${workoutSummary(next.steps, units)}. ${about(next)}.`} onPress={() => pick(next)} />
            ) : <T>You finished every workout in this plan.</T>}
            <ListRow icon="calendar-month-outline" title="See the whole plan" onPress={() => router.push('/plan' as Href)} />
          </Card>
        </Section>
      ) : (
        <Card onPress={() => router.push('/plan' as Href)} label="Training plans">
          <ListRow icon="calendar-month-outline" title="Training plans" detail="From your first run to a half marathon, three days a week" />
        </Card>
      )}
      <Section title="Any time">
        <Card>
          {LIBRARY.map((w) => (
            <ListRow key={w.id} icon="timer-outline" title={w.title} detail={`${workoutSummary(w.steps, units)}. ${about(w)}.`} onPress={() => pick(w)} />
          ))}
        </Card>
      </Section>
      <Section title="How hard is each step?">
        <Card>
          {(['walk', 'easy', 'steady', 'hard'] as const).map((e) => <ListRow key={e} title={EFFORT_INFO[e].label} detail={EFFORT_INFO[e].hint} />)}
        </Card>
      </Section>
    </Screen>
  );
}
