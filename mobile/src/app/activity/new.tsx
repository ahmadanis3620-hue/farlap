import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { router, Stack } from 'expo-router';
import { useState } from 'react';
import { Alert, Platform, Pressable, View } from 'react-native';
import { deriveActivity } from '../../core/activity';
import { defaultTitle } from '../../core/format';
import { sessionLoad } from '../../core/load';
import type { Privacy, Sport } from '../../core/types';
import { insertActivity } from '../../db/activities';
import { useQuery } from '../../db/changes';
import { listGear } from '../../db/library';
import { saveSettings, useSettings } from '../../db/settings';
import { EMPTY_MANUAL, readManual, type ManualErrors, type ManualText } from '../../features/editing';
import { dayText, SPORT_OPTIONS, timeText } from '../../ui/ActivityCard';
import { Button, Choice, Field, Icon, Row, Screen, Section, T, type IconName } from '../../ui/kit';
import { notesHint, openUp, SharePicker } from '../../ui/share';
import { radius, space, useTheme } from '../../ui/theme';

/** Short names match the ones shown when a recording is saved. */
const EFFORT: readonly [string, string][] = [
  ['Very easy', 'Hardly any effort at all.'],
  ['Easy', 'You could keep this up all day.'],
  ['Light', 'You can chat without thinking about it.'],
  ['Comfortable', 'You are working, but it feels fine.'],
  ['Steady', 'You can still talk in full sentences.'],
  ['Somewhat hard', 'You can talk, but only a sentence at a time.'],
  ['Hard', 'A few words at a time.'],
  ['Very hard', 'You would rather not talk.'],
  ['Nearly all out', 'You could hold this for only a short while.'],
  ['All out', 'You had nothing left at the end.'],
];
export const effortText = (rpe: number): string => EFFORT[rpe - 1]?.[0] ?? '';

/** Effort from 1 to 10. Tapping the chosen number again clears it. */
export function EffortPicker({ value, onChange }: { value: number | null; onChange: (v: number | null) => void }) {
  const { c } = useTheme();
  const chosen = value ? EFFORT[value - 1] : null;
  return (
    <Section title="How hard was it?">
      <View accessibilityRole="radiogroup" accessibilityLabel="Effort from 1 to 10" style={{ gap: space.s }}>
        {[1, 6].map((from) => (
          <Row key={from} gap={space.s}>
            {[0, 1, 2, 3, 4].map((i) => {
              const n = from + i;
              const on = n === value;
              return (
                <Pressable key={n} accessibilityRole="radio" accessibilityState={{ checked: on }} accessibilityLabel={`${n}, ${effortText(n)}`}
                  onPress={() => onChange(on ? null : n)}
                  style={{ flex: 1, height: 46, borderRadius: radius.m, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? c.brand : c.sunken }}>
                  <T v="strong" tone={on ? 'onBrand' : 'ink'}>{n}</T>
                </Pressable>
              );
            })}
          </Row>
        ))}
      </View>
      <T v="small" tone="soft" accessibilityLiveRegion="polite">{chosen ? `${chosen[0]}. ${chosen[1]}` : 'Optional. Farlap uses it to work out your load.'}</T>
    </Section>
  );
}

/** Gear in use, plus the chosen one even when it was retired later. */
export function GearPicker({ value, onChange }: { value: string | null; onChange: (id: string | null) => void }) {
  const gear = useQuery('gear', ['gear'], listGear).data?.filter((g) => !g.retired || g.id === value) ?? [];
  if (!gear.length) return null;
  return (
    <Section title="Gear">
      <Choice label="Gear" value={value ?? ''} onChange={(v) => onChange(v || null)} options={[{ value: '', label: 'None' }, ...gear.map((g) => ({ value: g.id, label: g.name }))]} />
    </Section>
  );
}

function PickerButton({ icon, text, label, onPress }: { icon: IconName; text: string; label: string; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${label}, ${text}`} onPress={onPress}
      style={{ flex: 1, minHeight: 50, borderRadius: radius.m, borderWidth: 1, borderColor: c.line, backgroundColor: c.card, flexDirection: 'row', alignItems: 'center', gap: space.s, paddingHorizontal: space.m }}>
      <Icon name={icon} size={20} tone="soft" />
      <T style={{ flexShrink: 1 }}>{text}</T>
    </Pressable>
  );
}

function WhenField({ value, onChange, error }: { value: number; onChange: (t: number) => void; error?: string }) {
  const { c, dark } = useTheme();
  const open = (mode: 'date' | 'time') => DateTimePickerAndroid.open({
    mode, value: new Date(value), maximumDate: mode === 'date' ? new Date() : undefined, onValueChange: (_, d) => onChange(d.getTime()),
  });
  return (
    <View style={{ gap: space.xs }}>
      <T v="small" tone="soft">Started</T>
      {Platform.OS === 'ios' ? (
        <View style={{ flexDirection: 'row' }}>
          <DateTimePicker mode="datetime" display="compact" value={new Date(value)} maximumDate={new Date()} accentColor={c.brand}
            themeVariant={dark ? 'dark' : 'light'} onValueChange={(_, d) => onChange(d.getTime())} accessibilityLabel="Date and time it started" />
        </View>
      ) : (
        <Row gap={space.s}>
          <PickerButton icon="calendar-blank-outline" label="Date" text={dayText(value)} onPress={() => open('date')} />
          <PickerButton icon="clock-outline" label="Time" text={timeText(value)} onPress={() => open('time')} />
        </Row>
      )}
      {error ? <T v="small" tone="bad" accessibilityRole="alert">{error}</T> : null}
    </View>
  );
}

/** Date, duration, distance, and climb. Also used to correct an activity that has no route. */
export function ManualFields({ text, onText, startedAt, onStartedAt, errors }: {
  text: ManualText; onText: (t: ManualText) => void; startedAt: number; onStartedAt: (t: number) => void; errors: ManualErrors;
}) {
  const units = useSettings((s) => s.units);
  const set = (key: keyof ManualText) => (v: string) => onText({ ...text, [key]: v });
  return (
    <>
      <WhenField value={startedAt} onChange={onStartedAt} error={errors.date} />
      <View style={{ gap: space.xs }}>
        <Row gap={space.s} style={{ alignItems: 'flex-start' }}>
          {(['hours', 'minutes', 'seconds'] as const).map((k) => (
            <View key={k} style={{ flex: 1 }}>
              <Field label={{ hours: 'Hours', minutes: 'Minutes', seconds: 'Seconds' }[k]} value={text[k]} onChangeText={set(k)} keyboardType="number-pad" maxLength={3} placeholder="0" />
            </View>
          ))}
        </Row>
        {errors.duration ? <T v="small" tone="bad" accessibilityRole="alert">{errors.duration}</T> : null}
      </View>
      <Field label={units === 'metric' ? 'Distance in km' : 'Distance in miles'} value={text.distance} onChangeText={set('distance')} keyboardType="decimal-pad" maxLength={8} placeholder="0" error={errors.distance} />
      <Field label={units === 'metric' ? 'Climb in metres' : 'Climb in feet'} value={text.climb} onChangeText={set('climb')} keyboardType="decimal-pad" maxLength={6} placeholder="0" error={errors.climb} />
    </>
  );
}

export default function NewActivity() {
  const settings = useSettings();
  const [sport, setSport] = useState<Sport>(settings.lastSport);
  const [title, setTitle] = useState('');
  const [text, setText] = useState(EMPTY_MANUAL);
  const [startedAt, setStartedAt] = useState(() => Date.now() - 3600_000);
  const [rpe, setRpe] = useState<number | null>(null);
  const [gearId, setGearId] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [privacy, setPrivacy] = useState<Privacy>(settings.defaultPrivacy);
  const [notesPrivate, setNotesOn] = useState(false);
  const [errors, setErrors] = useState<ManualErrors>({});
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const now = Date.now();
    const { value, errors: found } = readManual(text, startedAt, sport, settings.units, now);
    setErrors(found);
    if (!value) return;
    setBusy(true);
    try {
      const { activity } = deriveActivity([], {
        sport, source: 'manual', now, title, notes: notes.trim(), privacy: 'private', gearId,
        startedAt, elapsedS: value.movingS,
      });
      const { movingS, distanceM, climbM } = value;
      Object.assign(activity, { movingS, distanceM, climbM, rpe });
      activity.load = sessionLoad(activity, settings);
      await insertActivity(activity, [], []);
      await openUp(activity, privacy, notesPrivate);
      void saveSettings({ lastSport: sport }).catch(() => undefined);
      router.replace(`/activity/${activity.id}`);
    } catch (e) {
      Alert.alert('Not saved', `What you typed is still here. Free up some storage and try again. (${e instanceof Error ? e.message : String(e)})`);
      setBusy(false);
    }
  };

  return (
    <>
      <Stack.Screen options={{ title: 'Add an activity' }} />
      <Screen footer={(
        <>
          {Object.keys(errors).length ? <T v="small" tone="bad" accessibilityRole="alert">Check the fields marked in red.</T> : null}
          <Button title="Save" busy={busy} onPress={() => void save()} />
        </>
      )}>
        <Section title="Sport"><Choice label="Sport" options={SPORT_OPTIONS} value={sport} onChange={(v) => { setSport(v); setErrors({}); }} /></Section>
        <Field label="Title" value={title} onChangeText={setTitle} placeholder={defaultTitle(sport, startedAt)} maxLength={120} />
        <ManualFields text={text} startedAt={startedAt} errors={errors}
          onText={(t) => { setText(t); setErrors({}); }} onStartedAt={(t) => { setStartedAt(t); setErrors({}); }} />
        <EffortPicker value={rpe} onChange={setRpe} />
        <GearPicker value={gearId} onChange={setGearId} />
        <Field label="Notes" value={notes} onChangeText={setNotes} multiline maxLength={4000} hint={notesHint(privacy, notesPrivate)} />
        <SharePicker privacy={privacy} onPrivacy={setPrivacy} notesPrivate={notesPrivate} onNotesPrivate={setNotesOn} />
      </Screen>
    </>
  );
}
