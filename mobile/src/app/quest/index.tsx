import { router, Stack, type Href } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { listQuests } from '../../backend/api';
import { Button, Choice, Empty, IconButton } from '../../ui/kit';
import { PagedList, QuestRow, SignedIn, usePages } from '../../ui/social';
import { space } from '../../ui/theme';
import { useNow } from '../(tabs)/index';

type Tab = 'mine' | 'open';
const start = () => router.push('/quest/new' as Href);

export default function Quests() {
  const [tab, setTab] = useState<Tab>('mine');
  return (
    <>
      <Stack.Screen options={{ title: 'Quests', headerRight: () => <IconButton name="plus" label="Start a Quest" onPress={start} /> }} />
      <SignedIn><List key={tab} tab={tab} onTab={setTab} /></SignedIn>
    </>
  );
}

function List({ tab, onTab }: { tab: Tab; onTab: (t: Tab) => void }) {
  const now = useNow();
  const pages = usePages(`quests:${tab}`, (cursor) => listQuests(tab, cursor), (q) => q.id);
  return (
    <PagedList pages={pages} idOf={(q) => q.id} render={(q) => <QuestRow quest={q} now={now} />}
      header={<Choice<Tab> label="Which Quests" options={[{ value: 'mine', label: 'Your Quests' }, { value: 'open', label: 'Join one' }]} value={tab} onChange={onTab} />}
      empty={tab === 'mine' ? (
        <Empty icon="target" title="No Quests yet" body="A Quest is a goal with an end date, like 100 km this month. Everyone in it sees how far the others are."
          action={(
            <View style={{ gap: space.s }}>
              <Button title="Start a Quest" icon="plus" onPress={start} />
              <Button title="Join one" kind="quiet" onPress={() => onTab('open')} />
            </View>
          )} />
      ) : (
        <Empty icon="target" title="Nothing to join right now" body="Quests from people you follow, from open profiles, and from your Crews appear here."
          action={<Button title="Start a Quest" icon="plus" kind="quiet" onPress={start} />} />
      )} />
  );
}
