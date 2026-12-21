import { router, Stack, type Href } from 'expo-router';
import { useState } from 'react';
import { Alert } from 'react-native';
import { defaultTitle, formatDistance, formatDuration } from '../core/format';
import { useSettings } from '../db/settings';
import { matchActivity } from '../features/stretches';
import * as recorder from '../recording/recorder';
import { useRecorder } from '../recording/recorder';
import { activeSeconds } from '../recording/session';
import { Button, Card, Empty, Field, Notice, Row, Screen, Stat } from '../ui/kit';
import { EffortPicker, GearPicker } from './activity/new';

export default function Finish() {
  const session = useRecorder((s) => s.session);
  const count = useRecorder((s) => s.points.length);
  const { units } = useSettings();
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [rpe, setRpe] = useState<number | null>(null);
  const [gearId, setGearId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!session) {
    return <Screen><Empty icon="flag-checkered" title="Nothing to save" body="This recording was already saved or discarded." action={<Button title="Go to Today" onPress={() => router.replace('/')} />} /></Screen>;
  }

  const save = async () => {
    setBusy(true);
    try {
      const a = await recorder.finish({ title, notes, rpe, gearId });
      if (!a) return;
      // The activity is safe already. Matching is a bonus and must not block the person.
      void matchActivity(a.id).catch(() => undefined);
      router.dismissAll();
      router.push(`/activity/${a.id}` as Href);
    } catch (e) {
      Alert.alert('Not saved yet', `Your recording is still here. Free up some storage and try again. (${e instanceof Error ? e.message : String(e)})`);
    } finally {
      setBusy(false);
    }
  };
  const discard = () => Alert.alert('Delete this recording?', `${formatDistance(session.totals.distanceM, units)} will be deleted. This cannot be undone.`, [
    { text: 'Keep it', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => void recorder.discard().then(() => router.replace('/')) },
  ]);

  return (
    <>
      <Stack.Screen options={{ title: 'Save activity' }} />
      <Screen footer={<Button title="Save" kind="go" busy={busy} onPress={() => void save()} />}>
        <Card>
          <Row wrap>
            <Stat label="Distance" value={formatDistance(session.totals.distanceM, units)} />
            <Stat label="Time" value={formatDuration(activeSeconds(session, session.pauseStartedAt ?? session.totals.last?.t ?? session.startedAt))} />
          </Row>
        </Card>
        {count < 2 ? <Notice kind="warn">No route was recorded, because the phone had no GPS signal. You can still save the time.</Notice> : null}
        <Field label="Title" value={title} onChangeText={setTitle} placeholder={defaultTitle(session.sport, session.startedAt)} maxLength={120} />
        <EffortPicker value={rpe} onChange={setRpe} />
        <GearPicker value={gearId} onChange={setGearId} />
        <Field label="Notes" value={notes} onChangeText={setNotes} multiline maxLength={4000} />
        <Button title="Delete recording" kind="quiet" icon="delete-outline" onPress={discard} />
      </Screen>
    </>
  );
}
