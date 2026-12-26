/** The backup and restore controls in Settings, and the gentle reminder on Today. */
import Constants from 'expo-constants';
import * as DocumentPicker from 'expo-document-picker';
import { useState } from 'react';
import { View } from 'react-native';
import { backupDue, lastBackupText } from '../core/backup';
import { saveSettings, useSettings } from '../db/settings';
import { backUpEverything, restoreFromFile, restoreSummary, type BackupProgress } from '../features/backup';
import { Button, Card, Icon, ListRow, Notice, Row, T } from './kit';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const counted = (p: BackupProgress | null) => (p && p.total ? `${p.done.toLocaleString()} of ${p.total.toLocaleString()} activities` : '');

/** Makes a backup, with what the screen needs to show while it runs. */
function useBackUp() {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<BackupProgress | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await backUpEverything({ app: Constants.expoConfig?.version ?? null, onProgress: setProgress });
    } catch (e) {
      setProblem(`The backup was not made. Make sure the phone has free space, then try again. (${message(e)})`);
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };
  return { busy, progress, problem, run };
}

/** Two rows for the "Your data" card in Settings. */
export function BackupRows() {
  const backupAt = useSettings((s) => s.backupAt);
  // Read once: "today" or "3 days ago" does not change while Settings is open.
  const [now] = useState(() => Date.now());
  const backup = useBackUp();
  const [restoring, setRestoring] = useState(false);
  const [progress, setProgress] = useState<BackupProgress | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const restore = async () => {
    setProblem(null);
    setDone(null);
    let file: DocumentPicker.DocumentPickerAsset | undefined;
    try {
      // No type is named: phones label zip files in different ways and might grey the backup out.
      const picked = await DocumentPicker.getDocumentAsync({ multiple: false, copyToCacheDirectory: true });
      if (picked.canceled) return;
      file = picked.assets[0];
    } catch {
      setProblem('The file picker did not open. Try again.');
      return;
    }
    if (!file) return;
    setRestoring(true);
    try {
      setDone(restoreSummary(await restoreFromFile(file, setProgress)));
    } catch (e) {
      setProblem(message(e));
    } finally {
      setRestoring(false);
      setProgress(null);
    }
  };

  return (
    <>
      <ListRow icon="content-save-outline" title={backup.busy ? 'Making your backup' : 'Back up everything'}
        detail={counted(backup.progress) || `${lastBackupText(backupAt, now)}. One file with all your activities, photos, gear, goals and settings. Keep it somewhere safe, like Files, iCloud Drive or Google Drive.`}
        onPress={backup.busy || restoring ? undefined : () => void backup.run()} />
      {backup.problem ? <Notice kind="bad">{backup.problem}</Notice> : null}
      <ListRow icon="backup-restore" title={restoring ? 'Restoring your backup' : 'Restore from a backup'}
        detail={counted(progress) || 'Brings back everything in a backup file, also on a new phone. Nothing on this phone is deleted.'}
        onPress={restoring || backup.busy ? undefined : () => void restore()} />
      {done ? <Notice>{done}</Notice> : null}
      {problem ? <Notice kind="bad">{problem}</Notice> : null}
    </>
  );
}

/** Shown on Today after every few activities without a backup. "Not now" waits for the next few. */
export function BackupReminder({ count }: { count: number }) {
  const { backupCount, backupLaterCount, backupAt } = useSettings();
  const backup = useBackUp();
  if (!backupDue(count, backupCount, backupLaterCount) && !backup.busy) return null;
  const since = backupAt == null ? 'You have not made a backup yet.' : `${(count - backupCount).toLocaleString()} new since your last backup.`;
  return (
    <Card>
      <Row style={{ alignItems: 'flex-start' }}>
        <Icon name="content-save-outline" tone="brand" />
        <View style={{ flex: 1, gap: 4 }}>
          <T v="strong">Keep a copy of your activities</T>
          <T v="small" tone="soft">{`There is no account, so your activities are only on this phone. ${since} A backup file brings them back on a new phone.`}</T>
        </View>
      </Row>
      {backup.problem ? <Notice kind="bad">{backup.problem}</Notice> : null}
      {/* Two buttons side by side, not inside the card's own press: screen readers reach each one. */}
      <Row>
        <Button title="Not now" kind="quiet" disabled={backup.busy} onPress={() => void saveSettings({ backupLaterCount: count })} style={{ flex: 1 }} />
        <Button title={backup.busy ? counted(backup.progress) || 'Backing up' : 'Back up now'} busy={backup.busy} onPress={() => void backup.run()} style={{ flex: 1 }} />
      </Row>
    </Card>
  );
}
