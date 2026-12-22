import { router, Stack, type Href } from 'expo-router';
import { useState } from 'react';
import { Alert, View } from 'react-native';
import { deleteMyAccount, updateProfile, type Me } from '../backend/api';
import { signOut, useSession } from '../backend/auth';
import { useSafetyLink } from '../backend/safety';
import { shortDay } from '../features/social';
import { Button, Card, Field, Icon, ListRow, Notice, Row, Screen, Section, SwitchRow, T } from '../ui/kit';
import { AccountNotices, Avatar, linkLeftOn, openPerson, SharingNotices, useAction, WithMe } from '../ui/social';
import { space } from '../ui/theme';

// The website tells people to open People, then "Your profile", then "Delete account".
// Keep those names in step with site/delete-account.html and site/privacy.html.
export default function Account() {
  return <><Stack.Screen options={{ title: 'Your profile' }} /><WithMe>{(me) => <Profile me={me} />}</WithMe></>;
}

const go = (to: string) => () => router.push(to as Href);

function Profile({ me }: { me: Me }) {
  const { email } = useSession();
  const link = useSafetyLink((s) => s.link);
  const [busy, act] = useAction();
  // What was just switched counts until the server has answered.
  const [isOpen, setOpen] = useState<boolean | null>(null);
  const approve = !(isOpen ?? me.isOpen);
  const change = async (on: boolean) => {
    setOpen(!on);
    if (!(await act(() => updateProfile({ isOpen: !on })))) setOpen(null);
  };
  const out = () => void act(async () => {
    const until = await signOut();
    if (until) Alert.alert('You are signed out', `${linkLeftOn(until)} Going online does not end it now. Signing in here again does.`);
  });
  const leave = () => {
    if (!link) { out(); return; }
    Alert.alert('Sign out?', 'Your Safety link ends too, so nobody can follow you any more.', [
      { text: 'Stay signed in', style: 'cancel' }, { text: 'Sign out', style: 'destructive', onPress: out },
    ]);
  };

  return (
    <Screen>
      <AccountNotices me={me} />
      <SharingNotices />
      <Card>
        <Row>
          <Avatar name={me.name} size={60} />
          <View style={{ flex: 1 }}>
            <T v="title" accessibilityRole="header">{me.name}</T>
            <T tone="soft" selectable>{`@${me.handle}`}</T>
            <T v="small" tone="soft">{`Joined ${shortDay(me.createdAt)}`}</T>
          </View>
        </Row>
        {me.bio ? <T>{me.bio}</T> : null}
        <View>
          <ListRow icon="pencil-outline" title="Edit profile" detail="Name, handle, and a few words about you" onPress={go('/profile/edit')} />
          <ListRow icon="run" title="What you share" detail="Your activities, as others see them" onPress={() => openPerson(me)} />
        </View>
      </Card>

      <Section title="Followers">
        <Card style={{ gap: 0 }}>
          <SwitchRow title="Approve new followers" value={approve} onChange={(on) => void change(on)}
            detail={approve ? 'Nobody follows you without your OK.' : 'Anyone who is signed in can follow you and see what you share with followers.'} />
          <CountRow icon="account-clock-outline" title="Requests" count={me.followRequests} to="/profile/follows?list=requests" />
          <CountRow icon="account-multiple-outline" title="Followers" count={me.followers} to="/profile/follows?list=followers" />
          <CountRow icon="account-arrow-right-outline" title="Following" count={me.following} to="/profile/follows?list=following" />
          <ListRow icon="account-cancel-outline" title="Blocked people" onPress={go('/blocked')} />
        </Card>
      </Section>

      <Section title="Account">
        <Card>
          <T v="small" tone="soft">{`You sign in with ${email ?? 'your email address'}. Only you see this address. When you sign out, what you shared stays online.`}</T>
          <Button title="Sign out" kind="quiet" icon="logout" busy={busy} onPress={leave} />
        </Card>
        <DeleteAccount />
      </Section>
    </Screen>
  );
}

function CountRow({ icon, title, count, to }: { icon: 'account-clock-outline' | 'account-multiple-outline' | 'account-arrow-right-outline'; title: string; count: number; to: string }) {
  return <ListRow icon={icon} title={title} onPress={go(to)} right={<Row gap={space.xs}><T tone="soft">{count.toLocaleString()}</T><Icon name="chevron-right" tone="faint" /></Row>} />;
}

// ---------- Delete account ----------

const WORD = 'DELETE';
const DELETED = [
  'Your email address, handle, name, bio, and the record of your sign-ins',
  'Every activity you shared, with its map, title, and notes',
  'Your comments, Cheers, follows, and blocks',
  'Your Quests, and your place in other people’s Quests and Crews',
  'Any Safety link that is on, with its positions',
  'Reports that you made and reports about you',
];

function DeleteAccount() {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, act] = useAction(setProblem);

  if (!open) return <Button title="Delete account" kind="danger" icon="trash-can-outline" onPress={() => setOpen(true)} />;
  const remove = async () => {
    if (!(await act(deleteMyAccount))) return;
    if (router.canGoBack()) router.back();
    Alert.alert('Your account is deleted', 'Activities on this phone are still here.');
  };
  return (
    <Card>
      <T v="heading" accessibilityRole="header">Delete your account?</T>
      <T>This happens at once and cannot be undone. It deletes:</T>
      <Lines lines={DELETED} icon="close" tone="bad" />
      <T v="small" tone="soft">If you own a Crew, it passes to one of its admins, or to the member who joined first. A Crew with no other members is deleted.</T>
      <T>What stays:</T>
      <Lines lines={['Activities on your phone, because they were never part of the account']} icon="check" tone="go" />
      <T v="small" tone="soft">Database backups and technical logs can still hold parts of your data for up to 30 days.</T>
      <Field label={`Type ${WORD} to confirm`} value={typed} onChangeText={setTyped} autoCapitalize="characters" autoCorrect={false} autoComplete="off" />
      {problem ? <Notice kind="bad">{problem}</Notice> : null}
      <Row>
        <Button title="Keep my account" kind="quiet" disabled={busy} onPress={() => { setOpen(false); setTyped(''); }} style={{ flex: 1 }} />
        <Button title="Delete account" kind="danger" busy={busy} disabled={typed.trim().toUpperCase() !== WORD} onPress={() => void remove()} style={{ flex: 1 }} />
      </Row>
    </Card>
  );
}

function Lines({ lines, icon, tone }: { lines: string[]; icon: 'close' | 'check'; tone: 'bad' | 'go' }) {
  return (
    <View style={{ gap: space.s }}>
      {lines.map((l) => <Row key={l} gap={space.s} style={{ alignItems: 'flex-start' }}><Icon name={icon} size={20} tone={tone} /><T style={{ flex: 1 }}>{l}</T></Row>)}
    </View>
  );
}
