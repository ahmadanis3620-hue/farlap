import { router, Stack, useLocalSearchParams, type Href } from 'expo-router';
import { View } from 'react-native';
import { acceptFollower, getPerson, getPersonPosts, removeFollower, type PersonCard } from '../../backend/api';
import { noPostsText, shortDay } from '../../features/social';
import { Button, Card, Empty, Loading, Row, Screen, Stat, T } from '../../ui/kit';
import { Avatar, FollowButton, HeaderMenu, PagedList, PostCard, Problem, SignedIn, useAction, useOne, usePages } from '../../ui/social';

export default function PersonScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <><Stack.Screen options={{ title: 'Profile' }} /><SignedIn><Profile key={id} id={id} /></SignedIn></>;
}

function Profile({ id }: { id: string }) {
  const { data: p, error, reload } = useOne(`person:${id}`, () => getPerson({ id }));
  if (!p) return <Screen>{error ? <Problem error={error} onRetry={() => void reload()} /> : <Loading />}</Screen>;
  return (
    <>
      {p.isMe ? null : <HeaderMenu about={{ kind: 'person', id: p.id, by: p }} onBlocked={() => { if (router.canGoBack()) router.back(); else router.replace('/people' as Href); }} />}
      <Posts person={p} />
    </>
  );
}

function Posts({ person: p }: { person: PersonCard }) {
  const pages = usePages(`posts:${p.id}`, (cursor) => getPersonPosts(p.id, cursor), (x) => x.id);
  return (
    <PagedList pages={pages} idOf={(x) => x.id} render={(x) => <PostCard post={x} />} header={<About person={p} />}
      empty={<Empty icon={p.isMe || p.isOpen || p.myFollow === 'accepted' ? 'map-marker-path' : 'lock-outline'} title="Nothing to see yet" body={noPostsText(p)} />} />
  );
}

function About({ person: p }: { person: PersonCard }) {
  const [busy, act] = useAction();
  return (
    <>
      <Card>
        <Row>
          <Avatar name={p.name} size={60} />
          <View style={{ flex: 1 }}>
            <T v="title" accessibilityRole="header">{p.name}</T>
            <T tone="soft" selectable>{`@${p.handle}`}</T>
            <T v="small" tone="soft">{`Joined ${shortDay(p.createdAt)}${p.followsMe === 'accepted' ? '. Follows you' : ''}`}</T>
          </View>
        </Row>
        {p.bio ? <T selectable>{p.bio}</T> : null}
        <Row wrap>
          <Stat label="Followers" value={p.followers.toLocaleString()} />
          <Stat label="Following" value={p.following.toLocaleString()} />
        </Row>
        {p.isMe ? <Button title="Edit profile" kind="quiet" icon="pencil-outline" onPress={() => router.push('/profile/edit' as Href)} /> : <FollowButton person={p} />}
        {p.myFollow === 'pending' ? <T v="small" tone="soft">{`${p.name} has not answered your request yet.`}</T> : null}
      </Card>
      {p.followsMe === 'pending' ? (
        <Card>
          <T v="strong">{`${p.name} wants to follow you`}</T>
          <Row>
            <Button title="Decline" kind="quiet" disabled={busy} style={{ flex: 1 }} onPress={() => void act(() => removeFollower(p.id))} />
            <Button title="Accept" busy={busy} style={{ flex: 1 }} onPress={() => void act(() => acceptFollower(p.id))} />
          </Row>
        </Card>
      ) : null}
    </>
  );
}
