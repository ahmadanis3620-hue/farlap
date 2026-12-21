import { router, Stack, type Href } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { listMyCrews, searchCrews, type CrewCard } from '../../backend/api';
import { SPORT_INFO } from '../../core/types';
import { plural, ROLE_NAME } from '../../features/social';
import { Button, Card, Choice, Empty, Field, Icon, IconButton, Row, T } from '../../ui/kit';
import { PagedList, SignedIn, usePages, useSettled } from '../../ui/social';
import { space, SPORT_ICON } from '../../ui/theme';

type Tab = 'mine' | 'find';
const start = () => router.push('/crew/new' as Href);

export default function Crews() {
  const [tab, setTab] = useState<Tab>('mine');
  const tabs = <Choice<Tab> label="Which Crews" options={[{ value: 'mine', label: 'Your Crews' }, { value: 'find', label: 'Find a Crew' }]} value={tab} onChange={setTab} />;
  return (
    <>
      <Stack.Screen options={{ title: 'Crews', headerRight: () => <IconButton name="plus" label="Start a Crew" onPress={start} /> }} />
      <SignedIn>{tab === 'mine' ? <Yours tabs={tabs} onFind={() => setTab('find')} /> : <Find tabs={tabs} />}</SignedIn>
    </>
  );
}

function Yours({ tabs, onFind }: { tabs: React.ReactElement; onFind: () => void }) {
  const pages = usePages('crews:mine', listMyCrews, (x) => x.id);
  return (
    <PagedList pages={pages} idOf={(x) => x.id} render={(x) => <CrewRow crew={x} />} header={tabs}
      empty={(
        <Empty icon="account-group-outline" title="You are not in a Crew yet" body="A Crew is a group with its own page for activities, and with Quests that only its members see."
          action={(
            <View style={{ gap: space.s }}>
              <Button title="Find a Crew" icon="magnify" onPress={onFind} />
              <Button title="Start a Crew" icon="plus" kind="quiet" onPress={start} />
            </View>
          )} />
      )} />
  );
}

function Find({ tabs }: { tabs: React.ReactElement }) {
  const [text, setText] = useState('');
  const query = useSettled(text).trim();
  const pages = usePages(`crews:${query}`, (cursor) => searchCrews(query, cursor), (x) => x.id);
  return (
    <PagedList pages={pages} idOf={(x) => x.id} render={(x) => <CrewRow crew={x} />}
      header={<>{tabs}<Field label="Name" value={text} onChangeText={setText} placeholder="Sunday riders" autoCorrect={false} returnKeyType="search" maxLength={60} /></>}
      empty={<Empty icon="account-group-outline" title="No Crew found" body={query ? `No name contains “${query}”. Try another word, or start one.` : 'Nobody has started a Crew yet. You could be the first.'}
        action={<Button title="Start a Crew" icon="plus" kind="quiet" onPress={start} />} />} />
  );
}

function CrewRow({ crew: x }: { crew: CrewCard }) {
  const mine = x.myStatus === 'pending' ? 'You asked to join' : x.myRole ? ROLE_NAME[x.myRole] : null;
  const about = [x.sport ? SPORT_INFO[x.sport].label : 'Every sport', plural(x.members, 'member')].join(', ');
  return (
    <Card onPress={() => router.push(`/crew/${x.id}` as Href)} label={`${x.name}. ${about}. ${mine ?? ''}`} style={{ padding: space.m }}>
      <Row>
        <Icon name={x.sport ? SPORT_ICON[x.sport] : 'account-group-outline'} tone="brand" size={28} />
        <View style={{ flex: 1 }}>
          <T v="strong" numberOfLines={2}>{x.name}</T>
          <T v="small" tone="soft">{about}</T>
          {mine ? <T v="small" tone="go">{mine}</T> : null}
        </View>
        <Icon name="chevron-right" tone="faint" />
      </Row>
    </Card>
  );
}
