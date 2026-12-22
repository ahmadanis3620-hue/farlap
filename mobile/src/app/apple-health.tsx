import { router, Stack } from 'expo-router';
import { useRef, useState } from 'react';
import { askHealth, healthAvailable, healthProblem, importFromHealth } from '../features/health';
import type { ImportProgress, ImportResult } from '../features/importing';
import { saveSettings, useSettings } from '../db/settings';
import { Button, Card, ListRow, Notice, Screen, Section, SwitchRow, T } from '../ui/kit';
import { Result, Working, type ImportWords } from '../ui/ImportViews';

const WORKOUTS: ImportWords = { one: 'workout', many: 'workouts', again: 'Tap Bring in workouts again to go on.' };

export default function AppleHealth() {
  const healthSave = useSettings((s) => s.healthSave);
  const readAt = useSettings((s) => s.healthReadAt);
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [stopping, setStopping] = useState(false);
  const stop = useRef(false);
  const title = <Stack.Screen options={{ title: 'Apple Health' }} />;

  if (!healthAvailable()) {
    return (
      <Screen>
        {title}
        <Notice>Apple Health is only on iPhone. On Android, you can import files from your watch instead.</Notice>
      </Screen>
    );
  }

  const turn = async (on: boolean) => {
    setProblem(null);
    if (!on) return void saveSettings({ healthSave: false }).catch((e: unknown) => setProblem(String(e)));
    setAsking(true);
    try {
      await askHealth();
      await saveSettings({ healthSave: true });
    } catch (e) {
      setProblem(healthProblem(e));
    } finally {
      setAsking(false);
    }
  };

  const bringIn = async () => {
    setProblem(null);
    setResult(null);
    stop.current = false;
    setStopping(false);
    setProgress({ done: 0, total: 0, added: 0, name: '' });
    try {
      setResult(await importFromHealth(setProgress, () => stop.current));
    } catch (e) {
      setProblem(healthProblem(e));
    } finally {
      setProgress(null);
    }
  };

  if (progress) {
    return (
      <Screen footer={<Button title={stopping ? 'Stopping after this workout' : 'Stop'} kind="quiet" disabled={stopping}
        onPress={() => { stop.current = true; setStopping(true); }} />}>
        {title}
        {progress.total ? <Working {...progress} words={WORKOUTS} /> : <T tone="soft">Asking Apple Health for your workouts…</T>}
      </Screen>
    );
  }
  if (result) {
    return (
      <Screen footer={<>
        {result.added ? <Button title="Open Journal" icon="notebook-outline" onPress={() => router.dismissTo('/journal')} /> : null}
        <Button title="Done" kind={result.added ? 'quiet' : 'primary'} onPress={() => setResult(null)} />
      </>}>
        {title}
        <Result {...result} words={WORKOUTS} />
        {!result.added && !result.duplicates && !result.failed.length ? (
          <Notice>{'No new runs, walks, hikes, rides, swims, rows, ski or skate workouts were found. If you have some, Farlap may not be allowed to read them: in the Health app, tap your picture, then Apps, then Farlap, and turn on Workouts and Workout Routes.'}</Notice>
        ) : null}
      </Screen>
    );
  }

  return (
    <Screen footer={<Button title="Bring in workouts" icon="heart-pulse" onPress={() => void bringIn()} />}>
      {title}
      {problem ? <Notice kind="bad">{problem}</Notice> : null}
      <T tone="soft">Farlap can work with the Health app on this iPhone. Apple asks you first, and you choose what Farlap may read and save.</T>
      <Section title="Save">
        <Card>
          <SwitchRow title={asking ? 'Asking Apple Health…' : 'Save my recordings'} detail="Activities you record in Farlap go to Apple Health too, with their route. They then count in the Health and Fitness apps."
            value={healthSave} onChange={(on) => void turn(on)} />
        </Card>
      </Section>
      <Section title="Bring in">
        <Card>
          <ListRow icon="watch-variant" title="Workouts from your Apple Watch and other apps" detail="Runs, walks, hikes, rides, swims, rows, ski and skate workouts, with their route and heart rate. Ones you already have are skipped." />
          <T v="small" tone="soft">
            {readAt ? `Last time was ${new Date(readAt).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}. Only newer workouts are read now.` : 'The first time, all your workouts are read. That can take a minute.'}
          </T>
        </Card>
      </Section>
      <Notice>Workouts you bring in are private. What Farlap reads from Apple Health stays on this phone unless you share an activity yourself, and it is never used for ads.</Notice>
    </Screen>
  );
}
