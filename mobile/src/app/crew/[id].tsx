import { router, Stack, useLocalSearchParams, type Href } from 'expo-router';
import { useState, type ReactElement } from 'react';
import { Alert, View } from 'react-native';
import {
  acceptCrewMember, deleteCrew, getCrew, getCrewPosts, joinCrew, leaveCrew, listCrewMembers, listCrewQuests, removeCrewMember, setCrewRole,
  type CrewCard, type CrewMember, type Person,
} from '../../backend/api';
import { SPORT_INFO } from '../../core/types';
import { memberSteps, plural, ROLE_NAME, type MemberStep } from '../../features/social';
import { Button, Card, Choice, Empty, Icon, IconButton, Loading, Row, Screen, T } from '../../ui/kit';
import { HeaderMenu, More, PagedList, PersonRow, PostCard, Problem, QuestRow, SignedIn, useAction, useOne, usePages, type Option, type Pages } from '../../ui/social';
import { space, SPORT_ICON } from '../../ui/theme';
import { useNow } from '../(tabs)/index';

export default function CrewScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <><Stack.Screen options={{ title: 'Crew' }} /><SignedIn><Loaded key={id} id={id} /></SignedIn></>;
}

function Loaded({ id }: { id: string }) {
  const { data: crew, error, reload } = useOne(`crew:${id}`, () => getCrew(id));
  if (!crew) return <Screen>{error ? <Problem error={error} onRetry={() => void reload()} /> : <Loading />}</Screen>;
  return <Detail crew={crew} />;
}

/** Only members see who is in a Crew. After it was handed over, the owner can be anywhere in the list. */
async function findOwner(crewId: string): Promise<Person | null> {
  let cursor: string | null = null;
  do {
    const page: Awaited<ReturnType<typeof listCrewMembers>> = await listCrewMembers(crewId, 'accepted', cursor);
    const owner = page.items.find((m) => m.role === 'owner');
    if (owner) return owner.person;
    cursor = page.next;
  } while (cursor);
  return null;
}

type Tab = 'posts' | 'quests' | 'members' | 'requests';

function Detail({ crew: x }: { crew: CrewCard }) {
  const [picked, setTab] = useState<Tab>('posts');
  const [, act] = useAction();
  const member = x.myStatus === 'accepted';
  const admin = member && x.myRole !== 'member';
  const requests = usePages(`crew:${x.id}:requests:${admin}`, async (cursor) => (admin ? listCrewMembers(x.id, 'pending', cursor) : { items: [], next: null }), (m) => m.person.id);
  const { data: owner } = useOne(`crew:${x.id}:owner:${member}`, async () => (member ? findOwner(x.id) : null));
  const waiting = requests.items?.length ?? 0;
  const tab = picked === 'requests' && !admin ? 'posts' : picked;
  const back = () => { if (router.canGoBack()) router.back(); else router.replace('/crew' as Href); };

  const leave = () => {
    const alone = x.members <= 1;
    Alert.alert(`Leave ${x.name}?`, x.myRole !== 'owner' ? `You also leave its Quests.${x.isOpen ? '' : ' To come back, someone has to accept you again.'}`
      : alone ? 'Nobody else is in it, so the Crew is deleted.' : 'It passes to an admin, or to the member who joined first. You also leave its Quests.', [
      { text: 'Stay', style: 'cancel' },
      { text: 'Leave', style: 'destructive', onPress: () => void act(() => leaveCrew(x.id)).then((ok) => { if (ok && alone) back(); }) },
    ]);
  };
  const remove = () => Alert.alert(`Delete ${x.name}?`, 'The Crew and its Quests are deleted for everyone. This cannot be undone. To leave it to someone else, use Hand over in the member list.', [
    { text: 'Keep it', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => void act(() => deleteCrew(x.id)).then((ok) => { if (ok) back(); }) },
  ]);
  const options: Option[] = [
    ...(admin ? [{ icon: 'pencil-outline', title: 'Edit Crew', onPress: () => router.push(`/crew/edit?id=${x.id}` as Href) } as const] : []),
    ...(member ? [{ icon: 'logout', title: 'Leave Crew', onPress: leave } as const] : []),
    ...(x.myRole === 'owner' ? [{ icon: 'trash-can-outline', title: 'Delete Crew', onPress: remove } as const] : []),
  ];

  const header = (
    <>
      <About crew={x} />
      {member ? (
        <Choice<Tab> label="Show" value={tab} onChange={setTab} options={[
          { value: 'posts', label: 'Activities' }, { value: 'quests', label: 'Quests' }, { value: 'members', label: 'Members' },
          ...(admin ? [{ value: 'requests', label: waiting ? `Requests (${waiting}${requests.more ? '+' : ''})` : 'Requests' } as const] : []),
        ]} />
      ) : null}
    </>
  );
  return (
    <>
      <HeaderMenu options={options} about={x.myRole === 'owner' ? undefined : { kind: 'crew', id: x.id, by: owner ?? null }} onBlocked={back} />
      {!member ? <Screen>{header}<T tone="soft">Members see each other here, with their activities and Quests.</T></Screen>
        : tab === 'posts' ? <Posts crewId={x.id} header={header} />
          : tab === 'quests' ? <Quests crewId={x.id} header={header} />
            : tab === 'members' ? <Members crew={x} header={header} />
              : <Requests crewId={x.id} pages={requests} header={header} />}
    </>
  );
}

function About({ crew: x }: { crew: CrewCard }) {
  const [busy, act] = useAction();
  return (
    <Card>
      <Row>
        <Icon name={x.sport ? SPORT_ICON[x.sport] : 'account-group-outline'} tone="brand" size={32} />
        <View style={{ flex: 1 }}>
          <T v="title" accessibilityRole="header">{x.name}</T>
          <T v="small" tone="soft">{[x.sport ? SPORT_INFO[x.sport].label : 'Every sport', plural(x.members, 'member'), x.isOpen ? 'anyone can join' : 'new members need approval'].join(', ')}</T>
        </View>
      </Row>
      {x.about ? <T selectable>{x.about}</T> : null}
      {x.myStatus === null ? <Button title={x.isOpen ? 'Join' : 'Ask to join'} busy={busy} onPress={() => void act(() => joinCrew(x.id))} /> : null}
      {x.myStatus === 'pending' ? (
        <>
          <T tone="soft">You asked to join. The owner or an admin has to accept you.</T>
          <Button title="Cancel request" kind="quiet" busy={busy} onPress={() => void act(() => leaveCrew(x.id))} />
        </>
      ) : null}
    </Card>
  );
}

function Posts({ crewId, header }: { crewId: string; header: ReactElement }) {
  const pages = usePages(`crew:${crewId}:posts`, (cursor) => getCrewPosts(crewId, cursor), (p) => p.id);
  return <PagedList pages={pages} idOf={(p) => p.id} render={(p) => <PostCard post={p} />} header={header}
    empty={<Empty icon="map-marker-path" title="Nothing here yet" body="You see what members share with everyone, and what those you follow share with followers." />} />;
}

function Quests({ crewId, header }: { crewId: string; header: ReactElement }) {
  const now = useNow();
  const pages = usePages(`crew:${crewId}:quests`, (cursor) => listCrewQuests(crewId, cursor), (q) => q.id);
  const start = () => router.push(`/quest/new?crew=${crewId}` as Href);
  return <PagedList pages={pages} idOf={(q) => q.id} render={(q) => <QuestRow quest={q} now={now} />}
    header={<>{header}<Button title="Start a Quest" icon="plus" kind="quiet" onPress={start} /></>}
    empty={<Empty icon="target" title="No Quests yet" body="Pick a goal and an end date, and see who joins." />} />;
}

const STEPS: Record<MemberStep, Pick<Option, 'icon' | 'title' | 'detail'>> = {
  make_admin: { icon: 'shield-star-outline', title: 'Make admin', detail: 'Admins edit the Crew, and accept and remove members.' },
  make_member: { icon: 'account-outline', title: 'Make a normal member' },
  hand_over: { icon: 'crown-outline', title: 'Hand over the Crew', detail: 'They become the owner.' },
  remove: { icon: 'account-remove-outline', title: 'Remove from the Crew' },
};

function Members({ crew, header }: { crew: CrewCard; header: ReactElement }) {
  const pages = usePages(`crew:${crew.id}:members`, (cursor) => listCrewMembers(crew.id, 'accepted', cursor), (m) => m.person.id);
  return <PagedList lined pages={pages} idOf={(m) => m.person.id} render={(m) => <MemberRow crew={crew} member={m} />} header={header} />;
}

function MemberRow({ crew, member: m }: { crew: CrewCard; member: CrewMember }) {
  const [, act] = useAction();
  const { id, name } = m.person;
  const ask = (title: string, body: string, yes: string, work: () => Promise<unknown>) => Alert.alert(title, body, [
    { text: 'Cancel', style: 'cancel' }, { text: yes, style: 'destructive', onPress: () => void act(work) },
  ]);
  const run: Record<MemberStep, () => void> = {
    make_admin: () => void act(() => setCrewRole(crew.id, id, 'admin')),
    make_member: () => void act(() => setCrewRole(crew.id, id, 'member')),
    hand_over: () => ask(`Make ${name} the owner?`, `You become an admin. After that, only ${name} can hand it back.`, 'Hand over', () => setCrewRole(crew.id, id, 'owner')),
    remove: () => ask(`Remove ${name}?`, 'They also leave the Quests of this Crew.', 'Remove', () => removeCrewMember(crew.id, id)),
  };
  return (
    <PersonRow person={m.person} detail={[m.isMe ? 'you' : '', m.role === 'member' ? '' : ROLE_NAME[m.role].toLowerCase()].filter(Boolean).join(', ') || undefined}
      right={m.isMe ? undefined : (
        <More label={`More options for ${name}`} about={{ kind: 'person', id, by: m.person }}
          options={memberSteps(crew.myRole, m).map((s) => ({ ...STEPS[s], onPress: run[s] }))} />
      )} />
  );
}

function Requests({ crewId, pages, header }: { crewId: string; pages: Pages<CrewMember>; header: ReactElement }) {
  return <PagedList lined pages={pages} idOf={(m) => m.person.id} render={(m) => <RequestRow crewId={crewId} member={m} />} header={header}
    empty={<Empty icon="account-clock-outline" title="No requests" body="People who want to join wait here for your answer." />} />;
}

function RequestRow({ crewId, member: m }: { crewId: string; member: CrewMember }) {
  const [busy, act] = useAction();
  return (
    <PersonRow person={m.person} right={(
      <Row gap={0}>
        <Button title="Accept" busy={busy} style={{ minHeight: 44, paddingHorizontal: space.m }} onPress={() => void act(() => acceptCrewMember(crewId, m.person.id))} />
        <IconButton name="close" label={`Decline ${m.person.name}`} onPress={() => void act(() => removeCrewMember(crewId, m.person.id))} />
      </Row>
    )} />
  );
}
