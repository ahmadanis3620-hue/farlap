import { router, Stack, type Href } from 'expo-router';
import { useState } from 'react';
import { createCrew, LIMITS, type CrewDetails } from '../../backend/api';
import type { Sport } from '../../core/types';
import { SPORT_OPTIONS } from '../../ui/ActivityCard';
import { Button, Card, Choice, Field, Notice, Screen, Section, SwitchRow, T } from '../../ui/kit';
import { useAction, WithMe } from '../../ui/social';

export default function NewCrew() {
  return (
    <>
      <Stack.Screen options={{ title: 'Start a Crew' }} />
      <WithMe>{() => <CrewForm start={{ name: '', about: '', sport: null, isOpen: false }} button="Start the Crew" onSave={async (c) => { router.replace(`/crew/${await createCrew(c)}` as Href); }} />}</WithMe>
    </>
  );
}

export function CrewForm({ start, button, onSave }: { start: CrewDetails; button: string; onSave: (c: CrewDetails) => Promise<void> }) {
  const [name, setName] = useState(start.name);
  const [about, setAbout] = useState(start.about);
  const [sport, setSport] = useState<Sport | 'all'>(start.sport ?? 'all');
  const [isOpen, setOpen] = useState(start.isOpen);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, act] = useAction(setProblem);
  const short = [...name.trim()].length < 3;

  return (
    <Screen footer={(
      <>
        {problem ? <Notice kind="bad">{problem}</Notice> : null}
        <Button title={button} busy={busy} disabled={short} onPress={() => void act(() => onSave({ name, about, sport: sport === 'all' ? null : sport, isOpen }))} />
      </>
    )}>
      <Field label="Name" value={name} onChangeText={setName} maxLength={LIMITS.crewName} autoCapitalize="words" placeholder="Sunday riders" hint="At least 3 characters." />
      <Field label="What is it about? (optional)" value={about} onChangeText={setAbout} maxLength={LIMITS.crewAbout} multiline />
      <Section title="Sport">
        <Choice<Sport | 'all'> label="Sport" options={[{ value: 'all', label: 'Every sport' }, ...SPORT_OPTIONS]} value={sport} onChange={setSport} />
      </Section>
      <Card>
        <SwitchRow title="Approve new members" value={!isOpen} onChange={(v) => setOpen(!v)}
          detail={isOpen ? 'Off. Anyone who is signed in can join.' : 'On. The owner and admins accept each new member.'} />
      </Card>
      <T v="small" tone="soft">Everyone who is signed in can find the Crew, read its name and description, and see who runs it. Only members see who else is in it.</T>
    </Screen>
  );
}
