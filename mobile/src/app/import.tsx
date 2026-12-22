import * as DocumentPicker from 'expo-document-picker';
import { router, Stack, type Href } from 'expo-router';
import { useRef, useState } from 'react';
import { View } from 'react-native';
import { healthAvailable } from '../features/health';
import { discardCopies, importFiles, type ImportProgress, type ImportResult } from '../features/importing';
import { Button, Card, ListRow, Notice, Row, Screen, Section, Stat, T } from '../ui/kit';
import { radius, useTheme } from '../ui/theme';

/** A long list of the same problem helps nobody. */
const SHOWN_PROBLEMS = 20;

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export default function ImportScreen() {
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  const stop = useRef(false);

  const pick = async () => {
    setProblem(null);
    let files: DocumentPicker.DocumentPickerAsset[];
    try {
      // No file types are named, because phones do not know GPX, TCX or FIT and would grey them out.
      const picked = await DocumentPicker.getDocumentAsync({ multiple: true, base64: false });
      if (picked.canceled) return;
      files = picked.assets;
    } catch {
      setProblem('The file picker did not open. Try again.');
      return;
    }
    stop.current = false;
    setStopping(false);
    setResult(null);
    setProgress({ done: 0, total: files.length, added: 0, name: '' });
    try {
      setResult(await importFiles(files, setProgress, () => stop.current));
    } catch (e) {
      setProblem(`Your files could not be added. Make sure the phone has free space, then try again. (${e instanceof Error ? e.message : String(e)})`);
    } finally {
      setProgress(null);
      discardCopies(files);
    }
  };

  const title = <Stack.Screen options={{ title: 'Import files' }} />;
  if (progress) {
    return (
      <Screen footer={<Button title={stopping ? 'Stopping after this file' : 'Stop'} kind="quiet" disabled={stopping}
        onPress={() => { stop.current = true; setStopping(true); }} />}>
        {title}
        <Working {...progress} />
      </Screen>
    );
  }
  if (result) {
    return (
      <Screen footer={<>
        {result.added ? <Button title="Open Journal" icon="notebook-outline" onPress={() => router.dismissTo('/journal')} /> : null}
        <Button title="Pick more files" kind={result.added ? 'quiet' : 'primary'} icon="file-plus-outline" onPress={() => void pick()} />
      </>}>
        {title}
        {problem ? <Notice kind="bad">{problem}</Notice> : null}
        <Result {...result} />
      </Screen>
    );
  }
  return (
    <Screen footer={<Button title="Pick files" icon="file-plus-outline" onPress={() => void pick()} />}>
      {title}
      {problem ? <Notice kind="bad">{problem}</Notice> : null}
      <T v="title" accessibilityRole="header">Bring your past activities with you</T>
      <T tone="soft">Most apps let you download your data as GPX, TCX or FIT files. You can add those here.</T>
      <Card>
        <ListRow icon="numeric-1-circle-outline" title="Get your files" detail="In the settings of your other app, or on its website, look for “Export” or “Download your data”. Many watches save FIT files you can copy." />
        <ListRow icon="numeric-2-circle-outline" title="Save them to this phone" detail="You can leave a zip as it is. All activities inside it are found." />
        <ListRow icon="numeric-3-circle-outline" title="Pick them here" detail="Choose one file or many at once. Activities you already have are skipped." />
      </Card>
      {healthAvailable() ? (
        <Card>
          <ListRow icon="heart-pulse" title="Workouts in Apple Health" detail="Bring them in without any files" onPress={() => router.push('/apple-health' as Href)} />
        </Card>
      ) : null}
      <Notice>Imported activities are private. Nobody else sees them unless you change that for an activity yourself.</Notice>
    </Screen>
  );
}

/** What is being read, for the words on screen. */
export interface ImportWords { one: string; many: string; again: string }
const FILES: ImportWords = { one: 'file', many: 'files', again: 'Pick the same files again to go on.' };
const upper = (w: string) => w[0]!.toUpperCase() + w.slice(1);

export function Working({ done, total, added, name, words = FILES }: ImportProgress & { words?: ImportWords }) {
  const { c } = useTheme();
  const share = total ? done / total : 0;
  return (
    <Card>
      <T v="heading" accessibilityRole="header">Adding your activities</T>
      <View accessible accessibilityRole="progressbar" accessibilityLabel={`${upper(words.many)} read`} accessibilityValue={{ min: 0, max: total, now: done }}
        style={{ height: 10, borderRadius: radius.full, backgroundColor: c.sunken, overflow: 'hidden' }}>
        <View style={{ width: `${share * 100}%`, height: '100%', borderRadius: radius.full, backgroundColor: c.go }} />
      </View>
      <T tone="soft">{`${upper(words.one)} ${Math.min(done + 1, total)} of ${total}, ${count(added, 'activity', 'activities')} added`}</T>
      {name ? <T v="small" tone="faint" numberOfLines={1}>{name}</T> : null}
      <T v="small" tone="soft">{`Keep the app open until this is done. Long ${words.many} can take a few seconds each.`}</T>
    </Card>
  );
}

export function Result({ added, duplicates, guessed, failed, stopped, words = FILES }: ImportResult & { words?: ImportWords }) {
  const heading = added ? `${count(added, 'activity', 'activities')} added`
    : duplicates && !failed.length ? 'You already have these' : 'Nothing was added';
  const more = failed.length - SHOWN_PROBLEMS;
  return (
    <>
      <T v="title" accessibilityRole="header">{heading}</T>
      {stopped ? <Notice>{`You stopped before all ${words.many} were read. ${words.again} What you already have is skipped.`}</Notice> : null}
      <Card>
        <Row wrap>
          <Stat label="Added" value={String(added)} />
          <Stat label="Already here" value={String(duplicates)} />
          <Stat label="Not added" value={String(failed.length)} />
        </Row>
      </Card>
      {guessed ? (
        <Notice>{`The files did not say which sport ${count(guessed, 'activity was', 'activities were')}, so we guessed from the speed. If a guess is wrong, open the activity and change it.`}</Notice>
      ) : null}
      {failed.length ? (
        <Section title="Not added">
          <Card>
            {failed.slice(0, SHOWN_PROBLEMS).map((f, i) => <ListRow key={i} icon="alert-circle-outline" title={f.name} detail={f.reason} />)}
            {more > 0 ? <T v="small" tone="soft">{`And ${count(more, `more ${words.one}`, `more ${words.many}`)}.`}</T> : null}
          </Card>
        </Section>
      ) : null}
    </>
  );
}
