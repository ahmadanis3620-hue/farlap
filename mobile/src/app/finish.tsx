import { router, Stack, type Href } from 'expo-router';
import { useState } from 'react';
import { Alert } from 'react-native';
import { defaultTitle, formatDistance, formatDuration } from '../core/format';
import type { Privacy } from '../core/types';
import { useSettings } from '../db/settings';
import { healthAvailable, healthProblem, healthWords, sendToHealth } from '../features/health';
import { matchActivity } from '../features/stretches';
import { askForReviewOnce } from '../features/review';
import { noteWorkout } from '../features/training';
import * as recorder from '../recording/recorder';
import { useRecorder } from '../recording/recorder';
import { activeSeconds, endOf } from '../recording/session';
import { Button, Card, Empty, Field, Notice, Row, Screen, Stat } from '../ui/kit';
import { notesHint, openUp, SharePicker } from '../ui/share';
import { EffortPicker, GearPicker } from './activity/new';

export default function Finish() {
  const session = useRecorder((s) => s.session);
  const count = useRecorder((s) => s.points.length);
  const { units, defaultPrivacy } = useSettings();
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [rpe, setRpe] = useState<number | null>(null);
  const [gearId, setGearId] = useState<string | null>(null);
  const [privacy, setPrivacy] = useState<Privacy>(defaultPrivacy);
  const [notesPrivate, setNotesOn] = useState(false);
  const [busy, setBusy] = useState(false);
  // Finish is reached from a pause or an interrupted recording. Then this screen and
  // recorder.finish both end it when the pause began, and this time is not used.
  const [openedAt] = useState(() => Date.now());

  if (!session) {
    return <Screen><Empty icon="flag-checkered" title="Nothing to save" body="This recording was already saved or discarded." action={<Button title="Go to Today" onPress={() => router.replace('/')} />} /></Screen>;
  }

  const save = async () => {
    setBusy(true);
    try {
      // Saved as private first, so nothing can be uploaded before the choices below are kept.
      const workout = session.workout;
      const a = await recorder.finish({ title: title.trim() || workout?.workout.title || '', notes, rpe, gearId, privacy: 'private' });
      if (!a) return;
      // A plan run done is worth keeping, but never worth failing the save for.
      await noteWorkout(workout).catch(() => undefined);
      // Opening it up is the last step. If it fails, too few people see it, never too many.
      await openUp(a, privacy, notesPrivate);
      // The activity is safe already. Matching is a bonus and must not block the person.
      void matchActivity(a.id).catch(() => undefined);
      if (useSettings.getState().healthSave && healthAvailable()) {
        void sendToHealth(a.id).catch((e: unknown) => Alert.alert(`Not saved to ${healthWords.name}`, `Your activity is saved in Farlap. ${healthProblem(e)}`));
      } else {
        // Not together with the health app's answer, which may need the screen.
        void askForReviewOnce().catch(() => undefined);
      }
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
            <Stat label="Time" value={formatDuration(activeSeconds(session, endOf(session, openedAt)))} />
          </Row>
        </Card>
        {count < 2 ? <Notice kind="warn">No route was recorded, because the phone had no GPS signal. You can still save the time.</Notice> : null}
        <Field label="Title" value={title} onChangeText={setTitle} placeholder={session.workout?.workout.title ?? defaultTitle(session.sport, session.startedAt)} maxLength={120} />
        <EffortPicker value={rpe} onChange={setRpe} />
        <GearPicker value={gearId} onChange={setGearId} />
        <Field label="Notes" value={notes} onChangeText={setNotes} multiline maxLength={4000} hint={notesHint(privacy, notesPrivate)} />
        <SharePicker privacy={privacy} onPrivacy={setPrivacy} notesPrivate={notesPrivate} onNotesPrivate={setNotesOn} />
        <Button title="Delete recording" kind="quiet" icon="delete-outline" onPress={discard} />
      </Screen>
    </>
  );
}
