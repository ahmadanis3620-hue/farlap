import { router, Stack, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { cleanHandle, getPerson, handleProblem, LIMITS, updateProfile, type Me } from '../../backend/api';
import { isReserved } from '../../features/social';
import { Button, Field, Notice, Screen } from '../../ui/kit';
import { useAction, useSettled, WithMe } from '../../ui/social';

export default function EditProfile() {
  return <><Stack.Screen options={{ title: 'Edit profile' }} /><WithMe>{(me) => <Form me={me} />}</WithMe></>;
}

function Form({ me }: { me: Me }) {
  const [name, setName] = useState(me.name);
  const handle = useHandle(me.handle);
  const [bio, setBio] = useState(me.bio);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, act] = useAction(setProblem);
  const changed = name.trim() !== me.name || cleanHandle(handle.text) !== me.handle || bio.trim() !== me.bio;

  const save = async () => {
    if (!(await act(() => updateProfile({ name, handle: handle.text, bio })))) return;
    if (router.canGoBack()) router.back();
    else router.replace('/account' as Href);
  };

  return (
    <Screen footer={(
      <>
        {problem ? <Notice kind="bad">{problem}</Notice> : null}
        <Button title="Save" busy={busy} disabled={!changed || !name.trim() || !handle.ok} onPress={() => void save()} />
      </>
    )}>
      <Field label="Name" value={name} onChangeText={setName} maxLength={LIMITS.name} autoCapitalize="words" />
      <HandleField handle={handle} />
      <Field label="About you (optional)" value={bio} onChangeText={setBio} maxLength={LIMITS.bio} multiline hint="Everyone who is signed in can read this." />
    </Screen>
  );
}

// ---------- The handle, also used when making a profile ----------

export interface HandleState { text: string; set: (text: string) => void; ok: boolean; /** What to say under the field. */ note: string; bad: boolean }

/** Checks a handle while the person types. `own` is the one they have now, or empty. */
export function useHandle(own: string): HandleState {
  const [text, set] = useState(own);
  const [answer, setAnswer] = useState<{ handle: string; free: boolean | null } | null>(null);
  const handle = cleanHandle(text);
  const settled = useSettled(handle);
  const problem = handleProblem(text) ?? (isReserved(handle) ? 'This one is reserved. Try another one.' : null);

  useEffect(() => {
    if (!settled || settled === own || handleProblem(settled) || isReserved(settled)) return;
    let live = true;
    getPerson({ handle: settled }).then(
      () => { if (live) setAnswer({ handle: settled, free: false }); },
      // "Unavailable" nearly always means that nobody has it. Saving makes sure.
      (e: { problem?: string }) => { if (live) setAnswer({ handle: settled, free: e.problem === 'unavailable' ? true : null }); },
    );
    return () => { live = false; };
  }, [settled, own]);

  const free = answer?.handle === handle ? answer.free : undefined;
  const same = handle === own && own !== '';
  // Do not complain before there is something to complain about.
  if (!handle) return { text, set, ok: false, bad: false, note: '3 to 20 letters, numbers, or underscores.' };
  if (problem) return { text, set, ok: false, bad: true, note: problem };
  if (same) return { text, set, ok: true, bad: false, note: 'This is your handle now.' };
  if (free === false) return { text, set, ok: false, bad: true, note: 'Someone already uses that handle. Try another one.' };
  return { text, set, ok: true, bad: false, note: free ? `@${handle} looks free.` : free === null ? 'We check this handle when you save.' : 'Checking' };
}

export function HandleField({ handle: h }: { handle: HandleState }) {
  return <Field label="Handle" value={h.text} onChangeText={h.set} error={h.bad ? h.note : null} hint={h.note} placeholder="sam_rivera"
    autoCapitalize="none" autoCorrect={false} autoComplete="off" maxLength={LIMITS.handle + 1} />;
}
