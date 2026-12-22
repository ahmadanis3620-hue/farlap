import { router, Stack, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { getMe } from '../backend/api';
import { sendCode, useSession, verifyCode } from '../backend/auth';
import { syncNow } from '../backend/share';
import { bump } from '../db/changes';
import { waitLeft } from '../features/social';
import { Button, Field, Notice, Screen, T } from '../ui/kit';
import { NotSwitchedOn, SiteLinks, useAction } from '../ui/social';

/** One screen for both steps, so the email address is still there when the code does not arrive. */
export default function SignIn() {
  const { status } = useSession();
  const [email, setEmail] = useState('');
  const [sentAt, setSentAt] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, act] = useAction(setProblem);

  const send = () => act(async () => { await sendCode(email); setSentAt(Date.now()); });

  if (status === 'off') return <Screen><Stack.Screen options={{ title: 'Sign in' }} /><NotSwitchedOn /></Screen>;
  return (
    <>
      <Stack.Screen options={{ title: 'Sign in' }} />
      {sentAt == null ? (
        <Screen>
          <T>Type your email address and we send you a code. There is no password. If you are new here, this also makes your account.</T>
          <Field label="Email address" value={email} onChangeText={(v) => { setEmail(v); setProblem(null); }} error={problem} placeholder="you@example.com" autoFocus
            keyboardType="email-address" autoCapitalize="none" autoCorrect={false} autoComplete="email" textContentType="emailAddress" maxLength={254}
            returnKeyType="send" onSubmitEditing={() => { if (email.trim()) void send(); }} />
          <Button title="Send me a code" busy={busy} disabled={!email.trim()} onPress={() => void send()} />
          <T v="small" tone="soft">Signing in shares nothing by itself. If activities on this phone are already set to Followers or Everyone, we ask you about them first.</T>
          <SiteLinks />
        </Screen>
      ) : (
        <Code email={email.trim()} sentAt={sentAt} sending={busy} sendProblem={problem} onResend={() => void send()}
          onOtherEmail={() => { setSentAt(null); setProblem(null); }} />
      )}
    </>
  );
}

function Code({ email, sentAt, sending, sendProblem, onResend, onOtherEmail }: {
  email: string; sentAt: number; sending: boolean; sendProblem: string | null; onResend: () => void; onOtherEmail: () => void;
}) {
  const [code, setCode] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, act] = useAction(setProblem);
  const wait = useWait(sentAt);

  const check = async () => {
    if (!(await act(() => verifyCode(email, code)))) return;
    // Without a connection right now, the screen we return to asks again.
    const me = await getMe().catch(() => undefined);
    if (me === null) { router.replace('/profile/setup' as Href); return; }
    void syncNow().then(() => bump('social'));
    if (router.canGoBack()) router.back();
    else router.replace('/people' as Href);
  };

  return (
    <Screen>
      <T>{`We sent a code to ${email}. It can take a minute. Look in your spam folder too.`}</T>
      <Field label="Code" value={code} onChangeText={(v) => { setCode(v); setProblem(null); }} error={problem} autoFocus keyboardType="number-pad"
        autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={14} returnKeyType="done" onSubmitEditing={() => { if (code.trim()) void check(); }}
        style={{ fontSize: 24, letterSpacing: 4, minHeight: 60 }} />
      <Button title="Sign in" busy={busy} disabled={!code.trim()} onPress={() => void check()} />
      {sendProblem ? <Notice kind="bad">{sendProblem}</Notice> : null}
      <Button title={wait ? `Send a new code in ${wait} s` : 'Send a new code'} kind="quiet" busy={sending} disabled={wait > 0 || busy} onPress={onResend} />
      <Button title="Use another email address" kind="quiet" disabled={busy} onPress={onOtherEmail} />
    </Screen>
  );
}

/** Seconds until another code may be asked for. */
function useWait(sentAt: number): number {
  const [now, setNow] = useState(sentAt);
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
      if (!waitLeft(sentAt, Date.now())) clearInterval(timer);
    }, 500);
    return () => clearInterval(timer);
  }, [sentAt]);
  return waitLeft(sentAt, now);
}
