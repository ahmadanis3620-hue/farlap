import { Directory, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import { signOut } from '../backend/auth';
import { leftByOther, stop as stopSafetyLink, visibleUntil } from '../backend/safety';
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

/** The server was not reached, so the page of a Safety link keeps showing old positions until then. */
export class LinkStillVisible extends Error {
  /** `others`: an account that is not signed in started it, so going online does not help. */
  constructor(readonly until: number, readonly others = false) {
    super('Your Safety link could not be ended.');
    this.name = 'LinkStillVisible';
  }
}

/**
 * Deletes every activity, route, stretch, goal, photo, and setting. It cannot be
 * undone. Before anything is deleted, a Safety link is ended on the server. When
 * that fails, this throws LinkStillVisible, unless `leaveLink` says to go on.
 */
export async function wipeEverything(o: { leaveLink?: boolean } = {}): Promise<void> {
  if (useRecorder.getState().session) throw new Error(RECORDING);
  await stopSafetyLink().catch(() => false);
  const until = await visibleUntil();
  if (until && !o.leaveLink) throw new LinkStillVisible(until, await leftByOther());
  // Links that are left stay on the list, so they end when the same account signs in again.
  await signOut().catch(() => undefined);
  await inTransaction(async (db) => {
    // The recorder writes here first, so this also catches a recording that no screen knows about yet.
    if (await db.getFirstAsync('SELECT 1 FROM live_session')) throw new Error(RECORDING);
    // Shared copies stay online until the account is deleted, which Settings explains. The ones
    // that were already deleted or made private stay on the list, or they would never be taken
    // down. What is left of that list is only random ids.
    await db.runAsync(`DELETE FROM shared_copy WHERE state IN ('asking', 'held', 'removed')
      OR activity_id IN (SELECT id FROM activity WHERE privacy <> 'private')`);
    await db.runAsync('UPDATE shared_copy SET rules = NULL, refused = 0');
    // Reading the names from the database means a table added later cannot be forgotten here.
    const tables = await db.getAllAsync<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite!_%' ESCAPE '!' AND name <> 'shared_copy'");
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
