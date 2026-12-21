import { router, Stack, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Share, View } from 'react-native';
import type { Me } from '../backend/api';
import { MAX_HOURS, start, stop, useSafetyLink, type SafetyLink } from '../backend/safety';
import { BRAND } from '../config/brand';
import { SPORT_INFO } from '../core/types';
import { useSettings } from '../db/settings';
import { SAFETY_HOURS, timeLeft } from '../features/social';
import { useRecorder } from '../recording/recorder';
import { timeText } from '../ui/ActivityCard';
import { Button, Card, Choice, Empty, Icon, Notice, Row, Screen, Section, T, type IconName } from '../ui/kit';
import { AccountNotices, useAction, WithMe } from '../ui/social';
import { space } from '../ui/theme';

/** What site/privacy.html and site/terms.html promise about Safety links. Change those pages first. */
const FACTS: { icon: IconName; text: string }[] = [
  { icon: 'map-marker-radius-outline', text: 'It shows your exact position, also near your home. Hidden starts and private places do not apply to it.' },
  { icon: 'eye-outline', text: 'Anyone who has the link can open it, without an account. They see your name, the sport, when you were last heard from, and where you have been since you started it.' },
  { icon: 'timer-sand', text: 'It ends when you stop it, when you finish or delete the recording, or when the time runs out. After that, the positions are deleted from our server.' },
  { icon: 'signal-off', text: 'It needs battery and a connection. Without a connection, people see your last position until your phone is online again.' },
];

export default function Safety() {
  const link = useSafetyLink((s) => s.link);
  const now = useTick();
  const [ended, setEnded] = useState<'told' | 'offline' | null>(null);
  const left = link && timeLeft(link, now);
  return (
    <>
      <Stack.Screen options={{ title: 'Safety link' }} />
      {/* Stopping has to work without a connection, so nothing is loaded before showing an active link. */}
      {link && left ? <Active link={link} left={left} onEnded={setEnded} />
        : ended ? <Ended how={ended} onAgain={() => setEnded(null)} />
          : <WithMe offer={<Offer />}>{(me) => <Begin me={me} ranOut={link} onStarted={() => setEnded(null)} />}</WithMe>}
    </>
  );
}

function useTick(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function Facts() {
  return (
    <>
      <Notice kind="warn">This is not an emergency service. It does not call for help or notice an accident. In an emergency, call your local emergency number.</Notice>
      <Card>
        {FACTS.map((f) => (
          <Row key={f.icon} style={{ alignItems: 'flex-start' }}>
            <Icon name={f.icon} tone="brand" />
            <T style={{ flex: 1 }}>{f.text}</T>
          </Row>
        ))}
      </Card>
    </>
  );
}

function Offer() {
  return (
    <>
      <T>Send someone a private link, and they can see where you are while you record. It needs a free account.</T>
      <Button title="Sign in" onPress={() => router.push('/sign-in' as Href)} />
      <Facts />
    </>
  );
}

const send = (link: SafetyLink): Promise<unknown> => Share.share(
  { message: `Until ${timeText(link.expiresAt)} you can see where I am here: ${link.url}` },
  { dialogTitle: 'Send your Safety link', subject: `My ${BRAND.name} Safety link` },
);

function Begin({ me, ranOut, onStarted }: { me: Me; ranOut: SafetyLink | null; onStarted: () => void }) {
  const session = useRecorder((s) => s.session);
  const lastSport = useSettings((s) => s.lastSport);
  const [hours, setHours] = useState<number>(4);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, act] = useAction(setProblem);
  const sport = session?.sport ?? lastSport;

  const begin = () => void act(async () => {
    const link = await start(sport, hours);
    onStarted();
    // The link is on either way. If the sheet does not open, the next screen offers it again.
    void send(link).catch(() => undefined);
  });

  return (
    <Screen footer={(
      <>
        {problem ? <Notice kind="bad">{problem}</Notice> : null}
        <Button title="Start and send the link" icon="shield-account-outline" kind="go" busy={busy} onPress={begin} />
      </>
    )}>
      <AccountNotices me={me} />
      {ranOut ? <Notice>{`Your last link ran out at ${timeText(ranOut.expiresAt)}.`}</Notice> : null}
      <T>Send someone a private link, and they can see where you are while you record.</T>
      <Section title="How long">
        <Choice<number> label="How long the link works" value={hours} onChange={setHours}
          options={SAFETY_HOURS.filter((h) => h <= MAX_HOURS).map((h) => ({ value: h, label: h === 1 ? '1 hour' : `${h} hours` }))} />
        <T v="small" tone="soft">{session ? `For your ${SPORT_INFO[sport].label.toLowerCase()}, which you are recording now.` : 'You can start it before you record. Positions are sent from the moment you tap Start on the Go tab.'}</T>
      </Section>
      <Facts />
    </Screen>
  );
}

function Active({ link, left, onEnded }: { link: SafetyLink; left: string; onEnded: (how: 'told' | 'offline') => void }) {
  const problem = useSafetyLink((s) => s.problem);
  const recording = useRecorder((s) => s.session != null);
  const recovered = useRecorder((s) => s.recovered);
  const [sheet, setSheet] = useState(true);
  const [busy, act] = useAction();
  const end = () => Alert.alert('Stop your Safety link?', 'The page stops working for everyone who has it. Later you would have to send a new link.', [
    { text: 'Keep it on', style: 'cancel' },
    { text: 'Stop', style: 'destructive', onPress: () => void act(async () => { onEnded(await stop() ? 'told' : 'offline'); }) },
  ]);

  return (
    <Screen footer={<Button title="Stop the link" kind="danger" icon="stop-circle-outline" busy={busy} onPress={end} />}>
      <Card>
        <Row>
          <Icon name="shield-check-outline" tone="go" size={32} />
          <View style={{ flex: 1 }}>
            <T v="title" accessibilityRole="header">Your link is on</T>
            <T tone="soft">{`Ends by itself in ${left}, at ${timeText(link.expiresAt)}`}</T>
          </View>
        </Row>
        <Button title="Send the link" icon="share-variant" onPress={() => void send(link).then(() => setSheet(true), () => setSheet(false))} />
        {sheet ? null : <Notice kind="warn">The share menu did not open. Copy the link below instead.</Notice>}
        <View style={{ gap: space.xs }}>
          <T v="small" tone="soft">Or hold the link to copy it:</T>
          <T v="small" selectable>{link.url}</T>
        </View>
      </Card>
      {!recording ? (
        <Card>
          <T v="strong">No positions yet</T>
          <T tone="soft">You are not recording. People who open the link see your position once you tap Start.</T>
          <Button title="Go to Start" kind="quiet" onPress={() => router.navigate('/go' as Href)} />
        </Card>
      ) : recovered ? (
        <Card>
          <T v="strong">Your recording was interrupted</T>
          <T tone="soft">No new positions are sent until you continue it.</T>
          <Button title="Open the recording" kind="quiet" onPress={() => router.navigate('/go' as Href)} />
        </Card>
      ) : problem ? <Notice kind="warn">{`New positions are not getting through. They are kept and sent later. ${problem}`}</Notice>
        : <Notice>Your position is sent about every 15 seconds while you record.</Notice>}
      <Facts />
    </Screen>
  );
}

function Ended({ how, onAgain }: { how: 'told' | 'offline'; onAgain: () => void }) {
  return (
    <Screen>
      {how === 'told' ? <Empty icon="shield-check-outline" title="Your link has ended" body="The page no longer works, and the positions are deleted from our server." /> : (
        <>
          <Empty icon="cloud-off-outline" title="Stopped on this phone" body="No new positions are sent." />
          <Notice kind="warn">Your phone is offline, so the page keeps showing the last positions until your phone is online again or the time runs out.</Notice>
        </>
      )}
      <Button title="Start a new link" kind="quiet" onPress={onAgain} />
    </Screen>
  );
}
