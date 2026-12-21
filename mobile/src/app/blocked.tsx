import { Stack } from 'expo-router';
import { View } from 'react-native';
import { listBlocked, unblock, type Person } from '../backend/api';
import { Button, Empty, Row, T } from '../ui/kit';
import { Avatar, PagedList, SignedIn, useAction, usePages } from '../ui/social';
import { space } from '../ui/theme';

export default function Blocked() {
  return <><Stack.Screen options={{ title: 'Blocked people' }} /><SignedIn><List /></SignedIn></>;
}

function List() {
  const pages = usePages('blocked', listBlocked, (p) => p.id);
  return (
    <PagedList lined pages={pages} idOf={(p) => p.id} render={(p) => <Line person={p} />}
      header={<T tone="soft">You and the people here do not see each other. They are not told. Unblocking does not bring back follows or comments.</T>}
      empty={<Empty icon="account-cancel-outline" title="You have not blocked anyone" body="To block someone, open their profile and use the menu at the top." />} />
  );
}

/** Not a link, because a blocked person has no profile to open. */
function Line({ person: p }: { person: Person }) {
  const [busy, act] = useAction();
  return (
    <Row style={{ minHeight: 56 }}>
      <Avatar name={p.name} />
      <View style={{ flex: 1 }}>
        <T v="strong" numberOfLines={1}>{p.name}</T>
        <T v="small" tone="soft">{`@${p.handle}`}</T>
      </View>
      <Button title="Unblock" kind="quiet" busy={busy} style={{ minHeight: 44, paddingHorizontal: space.m }} onPress={() => void act(() => unblock(p.id))} />
    </Row>
  );
}
