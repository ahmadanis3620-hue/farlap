import * as DocumentPicker from 'expo-document-picker';
import { router, Stack, type Href } from 'expo-router';
import { useRef, useState } from 'react';
import { healthAvailable, healthWords } from '../features/health';
import { discardCopies, importFiles, type ImportProgress, type ImportResult } from '../features/importing';
import { Result, Working } from '../ui/ImportViews';
import { Button, Card, ListRow, Notice, Screen, T } from '../ui/kit';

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
          <ListRow icon="heart-pulse" title={`Workouts in ${healthWords.name}`} detail="Bring them in without any files" onPress={() => router.push('/apple-health' as Href)} />
        </Card>
      ) : null}
      <Notice>Imported activities are private. Nobody else sees them unless you change that for an activity yourself.</Notice>
    </Screen>
  );
}
