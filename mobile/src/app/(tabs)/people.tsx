import { router, useFocusEffect, type Href } from 'expo-router';
import { useCallback } from 'react';
import { Pressable, View } from 'react-native';
import { getFeed, type Me } from '../../backend/api';
import { syncNow } from '../../backend/share';
import { BRAND } from '../../config/brand';
import { bump } from '../../db/changes';
import { plural } from '../../features/social';
import { Button, Card, Empty, Icon, ListRow, Row, T, type IconName } from '../../ui/kit';
import { AccountNotices, PagedList, PostCard, usePages, WithMe } from '../../ui/social';
import { radius, space, useTheme } from '../../ui/theme';

export default function People() {
  return <WithMe title="People" offer={<Offer />}>{(me) => <Feed me={me} />}</WithMe>;
}

const EXTRAS: { icon: IconName; title: string; body: string }[] = [
  { icon: 'account-multiple-outline', title: 'Follow friends', body: 'See what they share, cheer, and leave a comment.' },
  { icon: 'account-group-outline', title: 'Crews', body: 'Groups for your team, your street, or your Sunday ride.' },
  { icon: 'target', title: 'Quests', body: 'Reach a goal together before a date.' },
  { icon: 'shield-account-outline', title: 'Safety links', body: 'Let someone you trust see where you are while you are out.' },
];

function Offer() {
  return (
    <>
      <T tone="soft">{`${BRAND.name} works without an account. A free account adds the parts you do together.`}</T>
      <Card style={{ gap: space.l }}>
        {EXTRAS.map((e) => (
          <Row key={e.title} style={{ alignItems: 'flex-start' }}>
            <Icon name={e.icon} tone="go" />
            <View style={{ flex: 1 }}>
              <T v="strong">{e.title}</T>
              <T tone="soft">{e.body}</T>
            </View>
          </Row>
        ))}
      </Card>
      <Button title="Sign in or make an account" onPress={() => router.push('/sign-in' as Href)} />
      <T v="small" tone="soft">You only need an email address. Activities stay private until you choose to share them.</T>
    </>
  );
}

function Feed({ me }: { me: Me }) {
  const pages = usePages(`feed:${me.id}`, getFeed, (p) => p.id);
  // Something recorded a moment ago may still have to go up.
  useFocusEffect(useCallback(() => {
    void syncNow().then((r) => { if (r.uploaded || r.removed) bump('social'); });
  }, []));
  return (
    <PagedList top pages={pages} idOf={(p) => p.id} render={(p) => <PostCard post={p} />}
      header={(
        <>
          <T v="title" accessibilityRole="header">People</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>
            <Tile icon="account-circle-outline" title="Your profile" to="/account" />
            <Tile icon="account-search-outline" title="Find people" to="/profile/find" />
            <Tile icon="account-group-outline" title="Crews" to="/crew" />
            <Tile icon="target" title="Quests" to="/quest" />
          </View>
          <AccountNotices me={me} />
          {me.followRequests ? (
            <Card style={{ paddingVertical: space.s }}>
              <ListRow icon="account-clock-outline" title={`${plural(me.followRequests, 'person wants', 'people want')} to follow you`} detail="Accept or decline"
                onPress={() => router.push('/profile/follows?list=requests' as Href)} />
            </Card>
          ) : null}
        </>
      )}
      empty={(
        <Empty icon="account-multiple-plus-outline" title="Nothing here yet" body="What you and the people you follow share appears here."
          action={<Button title="Find people" icon="account-search-outline" onPress={() => router.push('/profile/find' as Href)} />} />
      )} />
  );
}

function Tile({ icon, title, to }: { icon: IconName; title: string; to: string }) {
  const { c } = useTheme();
  return (
    <Pressable accessibilityRole="button" onPress={() => router.push(to as Href)}
      style={({ pressed }) => ({
        flexGrow: 1, flexBasis: '45%', minHeight: 52, borderRadius: radius.m, backgroundColor: c.card, paddingHorizontal: space.m,
        flexDirection: 'row', alignItems: 'center', gap: space.s, opacity: pressed ? 0.7 : 1,
      })}>
      <Icon name={icon} tone="brand" />
      <T v="strong" style={{ flexShrink: 1 }}>{title}</T>
    </Pressable>
  );
}
