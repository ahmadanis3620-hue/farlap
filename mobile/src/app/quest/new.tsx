import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { router, Stack, useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { createQuest, getCrew, LIMITS, listMyCrews, QUEST_NOTE } from '../../backend/api';
import { addDays, type Metric } from '../../core/period';
import type { Sport } from '../../core/types';
import { useSettings } from '../../db/settings';
import { goalUnitName } from '../../features/editing';
import { messageOf, readQuest, type QuestErrors } from '../../features/social';
import { dayText, SPORT_OPTIONS } from '../../ui/ActivityCard';
import { Button, Choice, Field, Icon, Loading, Notice, Row, Screen, Section, T } from '../../ui/kit';
import { useAction, useOne, WithMe } from '../../ui/social';
import { radius, space, useTheme } from '../../ui/theme';

const METRICS: { value: Metric; label: string }[] = [
  { value: 'distance', label: 'Distance' }, { value: 'time', label: 'Time' }, { value: 'climb', label: 'Climb' }, { value: 'count', label: 'Activities' },
];

export default function NewQuest() {
  const { crew } = useLocalSearchParams<{ crew?: string }>();
  return <><Stack.Screen options={{ title: 'Start a Quest' }} /><WithMe>{(me) => <Form crew={crew ?? ''} isOpen={me.isOpen} />}</WithMe></>;
}

function Form({ crew, isOpen }: { crew: string; isOpen: boolean }) {
  const units = useSettings((s) => s.units);
  const [now] = useState(() => Date.now());
  const [title, setTitle] = useState('');
  const [metric, setMetric] = useState<Metric>('distance');
  const [sport, setSport] = useState<Sport | 'all'>('all');
  const [amount, setAmount] = useState('');
  const [first, setFirst] = useState(now);
  const [last, setLast] = useState(() => addDays(now, 29));
  const [crewId, setCrewId] = useState(crew);
  const [errors, setErrors] = useState<QuestErrors>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, act] = useAction(setProblem);
  const crews = useOne('crews:for-quest', async () => {
    const mine = (await listMyCrews()).items.filter((x) => x.myStatus === 'accepted');
    // The one we came from may be further down than the first page.
    return !crew || mine.some((x) => x.id === crew) ? mine : [await getCrew(crew), ...mine];
  });
  const unit = goalUnitName(metric, units);
  const forCrew = crews.data?.find((x) => x.id === crewId);
  const edit = <V,>(set: (v: V) => void) => (v: V) => { set(v); setErrors({}); };

  const save = async () => {
    const { value, errors: found } = readQuest({ title, metric, sport: sport === 'all' ? null : sport, amount, first, last }, units, Date.now());
    setErrors(found);
    if (value) await act(async () => { router.replace(`/quest/${await createQuest({ ...value, crewId: crewId || null })}` as Href); });
  };

  return (
    <Screen footer={(
      <>
        {Object.keys(errors).length ? <T v="small" tone="bad" accessibilityRole="alert">Check the fields marked in red.</T> : null}
        {problem ? <Notice kind="bad">{problem}</Notice> : null}
        <Button title="Start the Quest" busy={busy} onPress={() => void save()} />
      </>
    )}>
      <Field label="Name" value={title} onChangeText={edit(setTitle)} maxLength={LIMITS.questTitle} placeholder="100 km before spring" error={errors.title} />
      <Section title="Goal for each person">
        <Choice label="What to count" options={METRICS} value={metric} onChange={edit(setMetric)} />
        <Field label={unit ? `Target in ${unit}` : 'Number of activities'} value={amount} onChangeText={edit(setAmount)} error={errors.amount}
          keyboardType={metric === 'count' ? 'number-pad' : 'decimal-pad'} maxLength={8} placeholder={metric === 'climb' ? '1000' : metric === 'count' ? '12' : metric === 'time' ? '10' : '100'} />
      </Section>
      <Section title="Sport">
        <Choice<Sport | 'all'> label="Sport" options={[{ value: 'all', label: 'Every sport' }, ...SPORT_OPTIONS]} value={sport} onChange={setSport} />
      </Section>
      <Section title="Dates">
        <Row gap={space.s}>
          <DayField label="First day" value={first} onChange={edit(setFirst)} />
          <DayField label="Last day" value={last} onChange={edit(setLast)} />
        </Row>
        {errors.dates ? <T v="small" tone="bad" accessibilityRole="alert">{errors.dates}</T> : null}
      </Section>
      <Section title="Who can join">
        {crews.data ? (
          <Choice label="Who can join" value={crewId} onChange={setCrewId} options={[{ value: '', label: isOpen ? 'Everyone' : 'Your followers' }, ...crews.data.map((x) => ({ value: x.id, label: x.name }))]} />
        ) : crews.error ? <Notice kind="warn">{`Your Crews did not load, so you cannot pick one now. ${messageOf(crews.error)}`}</Notice> : <Loading />}
        <T v="small" tone="soft">
          {crewId ? `Only members of ${forCrew?.name ?? 'the Crew'} can see and join it.`
            : isOpen ? 'Your profile is open, so everyone who is signed in can see and join it.' : 'Only people who follow you can see and join it.'}
        </T>
      </Section>
      <Notice>{`You join it right away. ${QUEST_NOTE}`}</Notice>
      <T v="small" tone="soft">A Quest cannot be changed later, because people join it as it is.</T>
    </Screen>
  );
}

function DayField({ label, value, onChange }: { label: string; value: number; onChange: (t: number) => void }) {
  const { c, dark } = useTheme();
  if (Platform.OS === 'ios') {
    return (
      <View style={{ flex: 1, gap: space.xs, alignItems: 'flex-start' }}>
        <T v="small" tone="soft">{label}</T>
        <DateTimePicker mode="date" display="compact" value={new Date(value)} accentColor={c.brand} themeVariant={dark ? 'dark' : 'light'}
          onValueChange={(_, d) => onChange(d.getTime())} accessibilityLabel={label} />
      </View>
    );
  }
  return (
    <View style={{ flex: 1, gap: space.xs }}>
      <T v="small" tone="soft">{label}</T>
      <Pressable accessibilityRole="button" accessibilityLabel={`${label}, ${dayText(value)}`}
        onPress={() => DateTimePickerAndroid.open({ mode: 'date', value: new Date(value), onValueChange: (_, d) => onChange(d.getTime()) })}
        style={{ minHeight: 50, borderRadius: radius.m, borderWidth: 1, borderColor: c.line, backgroundColor: c.card, flexDirection: 'row', alignItems: 'center', gap: space.s, paddingHorizontal: space.m }}>
        <Icon name="calendar-blank-outline" size={20} tone="soft" />
        <T style={{ flexShrink: 1 }}>{dayText(value)}</T>
      </Pressable>
    </View>
  );
}
