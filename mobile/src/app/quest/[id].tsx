import { router, Stack, useLocalSearchParams, type Href } from 'expo-router';
import { Alert, View } from 'react-native';
import { deleteQuest, getCrew, getQuest, getQuestProgress, joinQuest, leaveQuest, QUEST_NOTE, type QuestCard, type QuestResult } from '../../backend/api';
import { SPORT_INFO } from '../../core/types';
import { useSettings } from '../../db/settings';
import { plural, questAim, questDates, questOutcome, questState, questValue } from '../../features/social';
import { Meter } from '../../ui/charts';
import { Button, Card, Icon, ListRow, Loading, Notice, Row, Screen, T } from '../../ui/kit';
import { HeaderMenu, PagedList, PersonRow, Problem, SignedIn, useAction, useOne, usePages, type Option } from '../../ui/social';
import { space, SPORT_ICON } from '../../ui/theme';
import { useNow } from '../(tabs)/index';

export default function QuestScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <><Stack.Screen options={{ title: 'Quest' }} /><SignedIn><Loaded key={id} id={id} /></SignedIn></>;
}

function Loaded({ id }: { id: string }) {
  const { data, error, reload } = useOne(`quest:${id}`, async () => {
    const quest = await getQuest(id);
    // The Quest itself is what matters, so a Crew that does not load only hides Delete.
    const role = quest.crew && !quest.isMine ? await getCrew(quest.crew.id).then((x) => x.myRole, () => null) : null;
    return { quest, canDelete: quest.isMine || role === 'owner' || role === 'admin' };
  });
  if (!data) return <Screen>{error ? <Problem error={error} onRetry={() => void reload()} /> : <Loading />}</Screen>;
  return <Detail quest={data.quest} canDelete={data.canDelete} />;
}

function Detail({ quest: q, canDelete }: { quest: QuestCard; canDelete: boolean }) {
  const now = useNow();
  const units = useSettings((s) => s.units);
  const [busy, act] = useAction();
  const { phase, text } = questState(q, now);
  const results = usePages(`quest:${q.id}:results:${q.joined}`, async () => ({ items: await getQuestProgress(q.id), next: null }), (r) => r.person.id);
  const mine = results.items?.find((r) => r.isMe);
  const back = () => { if (router.canGoBack()) router.back(); else router.replace('/quest' as Href); };

  const leave = () => {
    const go = () => void act(() => leaveQuest(q.id));
    // Until it ends, joining again takes one tap.
    if (phase !== 'over') { go(); return; }
    Alert.alert('Leave this Quest?', 'Your total is removed. The Quest is over, so you cannot join again.', [{ text: 'Stay', style: 'cancel' }, { text: 'Leave', style: 'destructive', onPress: go }]);
  };
  const remove = () => Alert.alert(`Delete ${q.title}?`, 'It is deleted for everyone in it. This cannot be undone. Shared activities stay.', [
    { text: 'Keep it', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => void act(() => deleteQuest(q.id)).then((ok) => { if (ok) back(); }) },
  ]);
  const options: Option[] = [
    ...(q.joined ? [{ icon: 'logout', title: 'Leave Quest', detail: 'Removes your total.', onPress: leave } as const] : []),
    ...(canDelete ? [{ icon: 'trash-can-outline', title: 'Delete Quest', onPress: remove } as const] : []),
  ];

  return (
    <>
      <HeaderMenu options={options} about={q.isMine ? undefined : { kind: 'quest', id: q.id, by: q.creator }} onBlocked={back} />
      <PagedList lined pages={results} idOf={(r) => r.person.id} render={(r) => <Result quest={q} result={r} />}
        header={(
          <>
            <Card>
              <Row style={{ alignItems: 'flex-start' }}>
                <Icon name={phase === 'over' ? 'flag-checkered' : q.sport ? SPORT_ICON[q.sport] : 'target'} tone="brand" size={32} />
                <View style={{ flex: 1 }}>
                  <T v="title" accessibilityRole="header">{q.title}</T>
                  <T v="strong" tone={phase === 'on' ? 'go' : 'soft'}>{text}</T>
                </View>
              </Row>
              <View>
                <T>{`${questAim(q, units)}. ${q.sport ? `Counts only: ${SPORT_INFO[q.sport].label.toLowerCase()}.` : 'Counts every sport.'}`}</T>
                <T tone="soft">{`${questDates(q, now)}, ${plural(q.members, 'person', 'people')}`}</T>
              </View>
              {q.joined && mine ? (
                <View style={{ gap: space.s }}>
                  <T>{questOutcome(q, phase, mine, units)}</T>
                  <Meter ratio={mine.value / q.target} tone={mine.value >= q.target ? 'go' : 'brand'} label={questOutcome(q, phase, mine, units)} />
                </View>
              ) : null}
              {q.joined ? null : phase === 'over' ? <T tone="soft">This Quest is over, so you cannot join any more. Only the people in it see the results.</T>
                : <Button title="Join" busy={busy} onPress={() => void act(() => joinQuest(q.id))} />}
            </Card>
            {q.joined || phase !== 'over' ? <Notice>{QUEST_NOTE}</Notice> : null}
            <Card style={{ gap: 0, paddingVertical: space.s }}>
              {q.crew ? <ListRow icon="account-group-outline" title={q.crew.name} detail="Only members of this Crew see the Quest" onPress={() => router.push(`/crew/${q.crew!.id}` as Href)} /> : null}
              <PersonRow person={q.creator} detail={q.isMine ? 'you started it' : 'started it'} />
            </Card>
            {q.joined ? <T v="heading" accessibilityRole="header">{phase === 'over' ? 'Final result' : phase === 'soon' ? 'Who is in' : 'How it is going'}</T> : null}
          </>
        )}
        empty={!q.joined && phase !== 'over' ? <T tone="soft" center>Join to see who is in it and how far they are.</T> : null} />
    </>
  );
}

function Result({ quest: q, result: r }: { quest: QuestCard; result: QuestResult }) {
  const units = useSettings((s) => s.units);
  const reached = r.value >= q.target;
  const value = questValue(q.metric, r.value, units);
  return (
    <Row gap={space.s}>
      <T v="strong" tone={r.isMe ? 'brand' : 'soft'} center style={{ minWidth: 32, fontVariant: ['tabular-nums'] }} accessibilityLabel={`Place ${r.place}`}>{r.place}</T>
      <View style={{ flex: 1 }}>
        <PersonRow person={r.person} detail={r.isMe ? 'you' : undefined} right={(
          <View accessible accessibilityLabel={`${value}${reached ? ', target reached' : ''}`} style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
            {reached ? <Icon name="check-circle" tone="go" size={18} /> : null}
            <T v="strong" style={{ fontVariant: ['tabular-nums'] }}>{value}</T>
          </View>
        )} />
      </View>
    </Row>
  );
}
