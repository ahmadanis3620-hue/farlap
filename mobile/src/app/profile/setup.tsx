import { router, Stack, type Href } from 'expo-router';
import { useState } from 'react';
import { createProfile, LIMITS } from '../../backend/api';
import { signOut, useSession } from '../../backend/auth';
import { syncNow } from '../../backend/share';
import { bump } from '../../db/changes';
import { Button, Card, Field, Notice, Screen, T } from '../../ui/kit';
import { SignedIn, SiteLinks, Tick, useAction } from '../../ui/social';
import { HandleField, useHandle } from './edit';

export default function ProfileSetup() {
  return <><Stack.Screen options={{ title: 'Your profile' }} /><SignedIn><Form /></SignedIn></>;
}

function Form() {
  const { email } = useSession();
  const [name, setName] = useState('');
  const handle = useHandle('');
  const [terms, setTerms] = useState(false);
  const [age, setAge] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, act] = useAction(setProblem);

  const leave = () => { if (router.canGoBack()) router.back(); else router.replace('/people' as Href); };
  const save = async () => {
    if (!(await act(() => createProfile({ handle: handle.text, name, acceptedTerms: true })))) return;
    void syncNow().then(() => bump('social'));
    leave();
  };

  return (
    <Screen footer={(
      <>
        {problem ? <Notice kind="bad">{problem}</Notice> : null}
        <Button title="Make my profile" busy={busy} disabled={!name.trim() || !handle.ok || !terms || !age} onPress={() => void save()} />
      </>
    )}>
      <T>Everyone who signs in can see your name and handle. You do not have to use your real name.</T>
      <Field label="Name" value={name} onChangeText={setName} maxLength={LIMITS.name} autoComplete="name" autoCapitalize="words" placeholder="Sam Rivera" />
      <HandleField handle={handle} />
      <T v="small" tone="soft">You approve each new follower. You can change that later in your profile.</T>
      <Card>
        <SiteLinks />
        <Tick title="I accept the terms and community rules" value={terms} onChange={setTerms} />
        <Tick title="I am 13 or older, and old enough in my country to make an account by myself" value={age} onChange={setAge} />
      </Card>
      <T v="small" tone="soft">{`Signed in as ${email ?? 'you'}.`}</T>
      <Button title="Use another email address" kind="quiet" disabled={busy} onPress={() => void act(signOut).then((ok) => { if (ok) leave(); })} />
    </Screen>
  );
}
