import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert } from 'react-native';
import { acceptFollower, listFollows, removeFollower, unfollow, type FollowList, type Person } from '../../backend/api';
import { Button, Choice, Empty, IconButton, Row } from '../../ui/kit';
import { PagedList, PersonRow, SignedIn, useAction, usePages } from '../../ui/social';
import { space } from '../../ui/theme';

const LISTS: { value: FollowList; label: string; title: string; body: string }[] = [
  { value: 'followers', label: 'Followers', title: 'No followers yet', body: 'Give your friends your handle, so that they can find you.' },
  { value: 'following', label: 'Following', title: 'You follow nobody yet', body: 'Use Find people on the People tab.' },
  { value: 'requests', label: 'Requests', title: 'No requests', body: 'People who want to follow you wait here for your answer.' },
  { value: 'asked', label: 'Waiting', title: 'Nobody to wait for', body: 'When you ask to follow someone, they stay here until they answer.' },
];

export default function Follows() {
  const { list } = useLocalSearchParams<{ list?: string }>();
  const [which, setWhich] = useState<FollowList>(LISTS.find((l) => l.value === list)?.value ?? 'followers');
  return (
    <>
      <Stack.Screen options={{ title: 'Followers and following' }} />
      <SignedIn><List key={which} which={which} onWhich={setWhich} /></SignedIn>
    </>
  );
}

function List({ which, onWhich }: { which: FollowList; onWhich: (w: FollowList) => void }) {
  const pages = usePages(`follows:${which}`, (cursor) => listFollows(which, cursor), (p) => p.id);
  const about = LISTS.find((l) => l.value === which)!;
  return (
    <PagedList lined pages={pages} idOf={(p) => p.id} render={(p) => <PersonRow person={p} right={<Actions person={p} which={which} />} />}
      header={<Choice<FollowList> label="List" options={LISTS} value={which} onChange={onWhich} />}
      empty={<Empty icon="account-multiple-outline" title={about.title} body={about.body} />} />
  );
}

function Actions({ person: p, which }: { person: Person; which: FollowList }) {
  const [busy, act] = useAction();
  const small = { minHeight: 44, paddingHorizontal: space.m };
  if (which === 'requests') {
    return (
      <Row gap={0}>
        <Button title="Accept" busy={busy} style={small} onPress={() => void act(() => acceptFollower(p.id))} />
        <IconButton name="close" label={`Decline ${p.name}`} onPress={() => void act(() => removeFollower(p.id))} />
      </Row>
    );
  }
  if (which === 'asked') return <Button title="Cancel request" kind="quiet" busy={busy} style={small} onPress={() => void act(() => unfollow(p.id))} />;
  if (which === 'followers') {
    const remove = () => Alert.alert(`Remove ${p.name}?`, 'They no longer see what you share with followers. They can ask to follow you again.', [
      { text: 'Keep', style: 'cancel' }, { text: 'Remove', style: 'destructive', onPress: () => void act(() => removeFollower(p.id)) },
    ]);
    return <Button title="Remove" kind="quiet" busy={busy} style={small} onPress={remove} />;
  }
  const stop = () => Alert.alert(`Unfollow ${p.name}?`, 'If they approve their followers, you need their OK to follow again.', [
    { text: 'Keep following', style: 'cancel' }, { text: 'Unfollow', style: 'destructive', onPress: () => void act(() => unfollow(p.id)) },
  ]);
  return <Button title="Unfollow" kind="quiet" busy={busy} style={small} onPress={stop} />;
}
