import { Directory, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import { signOut } from '../backend/auth';
import { forget as forgetSafetyLink } from '../backend/safety';
import { bump, type Topic } from '../db/changes';
import { getDb, inTransaction } from '../db/database';
import { loadSettings } from '../db/settings';
import { useRecorder } from '../recording/recorder';

const TOPICS: readonly Topic[] = ['activity', 'gear', 'route', 'stretch', 'goal', 'zone', 'photo'];

export interface Holdings { activities: number; routes: number; stretches: number; photos: number }

/** What is on the phone now, so the person sees what they are about to lose. */
export async function countEverything(): Promise<Holdings> {
  const db = await getDb();
  const row = await db.getFirstAsync<Holdings>(`SELECT (SELECT COUNT(*) FROM activity) AS activities,
    (SELECT COUNT(*) FROM route) AS routes, (SELECT COUNT(*) FROM stretch) AS stretches, (SELECT COUNT(*) FROM photo) AS photos`);
  return row!;
}

const RECORDING = 'You are recording an activity. Finish or discard it first, then try again.';

/** Deletes every activity, route, stretch, goal, photo, and setting. It cannot be undone. */
export async function wipeEverything(): Promise<void> {
  if (useRecorder.getState().session) throw new Error(RECORDING);
  // Shared copies stay online until the account is deleted, which Settings explains.
  await forgetSafetyLink().catch(() => undefined);
  await signOut().catch(() => undefined);
  await inTransaction(async (db) => {
    // The recorder writes here first, so this also catches a recording that no screen knows about yet.
    if (await db.getFirstAsync('SELECT 1 FROM live_session')) throw new Error(RECORDING);
    // Reading the names from the database means a table added later cannot be forgotten here.
    // remote_delete stays: it only holds random IDs, and without it activities the person
    // already deleted would remain online.
    const tables = await db.getAllAsync<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite!_%' ESCAPE '!' AND name <> 'remote_delete'");
    for (const { name } of tables) await db.execAsync(`DELETE FROM "${name}"`);
  });
  try {
    // Deleted rows stay readable inside the file until it is rewritten.
    await (await getDb()).execAsync('VACUUM; PRAGMA wal_checkpoint(TRUNCATE);').catch(() => undefined);
    deleteFiles();
  } finally {
    await loadSettings();
    TOPICS.forEach(bump);
  }
}

function deleteFiles(): void {
  if (Platform.OS === 'web') return;
  const photos = new Directory(Paths.document, 'photos');
  if (photos.exists) photos.delete();
  // Copies of files the person imported or shared.
  for (const item of Paths.cache.list()) {
    // Some files here belong to the system and are in use. They hold nothing personal.
    try { item.delete(); } catch { /* Keep going with the rest. */ }
  }
}
