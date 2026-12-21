import { Stack } from 'expo-router';
import { useState } from 'react';
import { Alert, View } from 'react-native';
import { goalProgress, type Goal, type Metric, type Period } from '../core/period';
import { SPORT_INFO, type Sport } from '../core/types';
import { useQuery } from '../db/changes';
import { deleteGoal, listGoals, saveGoal } from '../db/library';
import { useSettings } from '../db/settings';
import { activitySummaries, goalProgressText, goalTargetText, goalTitle, goalUnitName, parseGoalTarget } from '../features/editing';
import { SPORT_OPTIONS } from '../ui/ActivityCard';
import { Meter } from '../ui/charts';
import { Button, Card, Choice, Empty, Field, IconButton, Loading, Notice, Row, Screen, T } from '../ui/kit';

const METRICS: { value: Metric; label: string }[] = [
  { value: 'distance', label: 'Distance' }, { value: 'time', label: 'Time' }, { value: 'climb', label: 'Climb' }, { value: 'count', label: 'Activities' },
];
const PERIODS: { value: Period; label: string }[] = [
  { value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }, { value: 'year', label: 'Year' },
];

export default function Goals() {
  const { units, weekStartsMonday } = useSettings();
  const [open, setOpen] = useState<Goal | 'new' | null>(null);
  const [now] = useState(() => Date.now());
  const { data, error } = useQuery('goals', ['goal', 'activity'], async () => {
    const [goals, all] = await Promise.all([listGoals(), activitySummaries()]);
    return { goals, all };
  });

  const remove = (g: Goal) => Alert.alert('Delete this goal?', `${goalTitle(g)}, ${goalTargetText(g, units)} ${goalUnitName(g.metric, units)}`.trim() + '. Your activities stay.', [
    { text: 'Keep it', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => void deleteGoal(g.id).catch(() => Alert.alert('The goal was not deleted', 'Try again.')) },
  ]);

  return (
    <>
      <Stack.Screen options={{ title: 'Goals' }} />
      <Screen footer={data?.goals.length && !open ? <Button title="Add a goal" icon="plus" onPress={() => setOpen('new')} /> : undefined}>
        {error ? <Notice kind="bad">Your goals could not be read. Close the app and open it again.</Notice> : !data ? <Loading /> : null}
        {data && !data.goals.length && !open ? (
          <Empty icon="target" title="No goals yet" body="Pick something to aim for, like 20 km a week or 10 activities a month."
            action={<Button title="Add a goal" icon="plus" onPress={() => setOpen('new')} />} />
        ) : null}
        {open === 'new' ? <GoalForm onClose={() => setOpen(null)} /> : null}
        {data?.goals.map((g) => {
          if (open !== 'new' && open?.id === g.id) return <GoalForm key={g.id} goal={g} onClose={() => setOpen(null)} />;
          const p = goalProgress(g, data.all, now, weekStartsMonday);
          const text = goalProgressText(g, p.value, units);
          return (
            <Card key={g.id}>
              <Row gap={0}>
                <View style={{ flex: 1 }}>
                  <T v="heading">{goalTitle(g)}</T>
                  <T tone="soft">{p.ratio >= 1 ? `${text}. Done` : text}</T>
                </View>
                <IconButton name="pencil-outline" label={`Edit ${goalTitle(g)}`} onPress={() => setOpen(g)} />
                <IconButton name="trash-can-outline" label={`Delete ${goalTitle(g)}`} onPress={() => remove(g)} />
              </Row>
              <Meter ratio={p.ratio} tone={p.ratio >= 1 ? 'go' : 'brand'} label={text} />
            </Card>
          );
        })}
      </Screen>
    </>
  );
}

function GoalForm({ goal, onClose }: { goal?: Goal; onClose: () => void }) {
  const units = useSettings((s) => s.units);
  const [metric, setMetric] = useState<Metric>(goal?.metric ?? 'distance');
  const [period, setPeriod] = useState<Period>(goal?.period ?? 'week');
  const [sport, setSport] = useState<Sport | 'all'>(goal?.sport ?? 'all');
  const before = goal ? goalTargetText(goal, units) : '';
  const [text, setText] = useState(before);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const unit = goalUnitName(metric, units);

  const save = async () => {
    // Unchanged text keeps the exact target, which can have more decimals than are shown.
    const target = goal && metric === goal.metric && text === before ? goal.target : parseGoalTarget(text, metric, units);
    if (target === null) { setError(metric === 'count' ? 'Enter a whole number above zero.' : 'Enter a number above zero.'); return; }
    setBusy(true);
    try {
      await saveGoal({ id: goal?.id, metric, period, sport: sport === 'all' ? null : sport, target });
      onClose();
    } catch {
      setError('The goal was not saved. Try again.');
      setBusy(false);
    }
  };

  return (
    <Card>
      <T v="heading">{goal ? 'Edit goal' : 'New goal'}</T>
      <Choice label="What to count" options={METRICS} value={metric} onChange={(m) => { setMetric(m); setError(null); }} />
      <Choice label="How often it starts over" options={PERIODS} value={period} onChange={setPeriod} />
      <Field label={unit ? `Target in ${unit}` : 'Number of activities'} value={text} onChangeText={(t) => { setText(t); setError(null); }} error={error}
        keyboardType={metric === 'count' ? 'number-pad' : 'decimal-pad'} maxLength={8} />
      <T v="small" tone="soft">{sport === 'all' ? 'Counts every sport' : `Counts only: ${SPORT_INFO[sport].label.toLowerCase()}`}</T>
      <Choice<Sport | 'all'> label="Sport" options={[{ value: 'all', label: 'All sports' }, ...SPORT_OPTIONS]} value={sport} onChange={setSport} />
      <Row>
        <Button title="Cancel" kind="quiet" onPress={onClose} style={{ flex: 1 }} />
        <Button title="Save" busy={busy} onPress={() => void save()} style={{ flex: 1 }} />
      </Row>
    </Card>
  );
}
