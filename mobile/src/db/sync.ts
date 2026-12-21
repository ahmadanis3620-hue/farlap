/**
 * What the phone remembers about its shared copies. `activity.sync` is 'local'
 * when the server has no copy, 'dirty' when it may have an old one, and 'synced'
 * when it is up to date.
 */
import { bump } from './changes';
import { getDb, inTransaction } from './database';

const ACCOUNT = 'sync.account';
const RULES = 'sync.rules';
/** Kept in the settings table, which ignores names it does not know. */
const NOTES = 'sync.private_notes.';

type Db = Awaited<ReturnType<typeof getDb>>;
const put = (db: Db, key: string, value: string) =>
  db.runAsync('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [key, JSON.stringify(value)]);
async function read(db: Db, key: string): Promise<string | null> {
  const row = await db.getFirstAsync<{ value: string }>('SELECT value FROM setting WHERE key = ?', [key]);
  return row ? (JSON.parse(row.value) as string) : null;
}

/**
 * Call before anything else in a sync. `rules` describes the trimming and the
 * private places. When they changed, everything already shared is sent again, so
 * a place added today also disappears from last year's activities.
 */
export async function beginSync(account: string, rules: string): Promise<void> {
  await inTransaction(async (db) => {
    const [oldAccount, oldRules] = [await read(db, ACCOUNT), await read(db, RULES)];
    if (oldAccount !== account) {
      // The copies belong to someone else now. This account starts with none.
      if (oldAccount) await db.runAsync('DELETE FROM remote_delete');
      await db.runAsync("UPDATE activity SET sync = 'local' WHERE sync <> 'local'");
      await put(db, ACCOUNT, account);
    } else if (oldRules !== rules) {
      await db.runAsync("UPDATE activity SET sync = 'dirty' WHERE sync = 'synced'");
    }
    if (oldRules !== rules) await put(db, RULES, rules);
    await db.runAsync('DELETE FROM setting WHERE substr(key, 1, ?) = ? AND substr(key, ?) NOT IN (SELECT id FROM activity)', [NOTES.length, NOTES, NOTES.length + 1]);
  });
}

/** Shared copies to delete: the activity is gone from the phone, or private again. */
export async function pendingRemovals(): Promise<string[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ id: string }>(
    "SELECT activity_id AS id FROM remote_delete UNION SELECT id FROM activity WHERE privacy = 'private' AND sync <> 'local'");
  return rows.map((r) => r.id);
}

export async function markRemoved(ids: readonly string[]): Promise<void> {
  await inTransaction(async (db) => {
    for (const id of ids) {
      await db.runAsync('DELETE FROM remote_delete WHERE activity_id = ?', [id]);
      // Unless it was shared again in the meantime. Then it still has to go up.
      await db.runAsync("UPDATE activity SET sync = 'local' WHERE id = ? AND privacy = 'private'", [id]);
    }
  });
}

/** Newest first, because those are the ones people are waiting to see. */
export async function pendingUploads(): Promise<string[]> {
  const db = await getDb();
  return (await db.getAllAsync<{ id: string }>("SELECT id FROM activity WHERE privacy <> 'private' AND sync <> 'synced' ORDER BY started_at DESC")).map((r) => r.id);
}

/**
 * Notes "the server may have a copy" before sending one. If the app is killed
 * halfway, deleting the activity then still removes the shared copy.
 */
export async function markSending(id: string): Promise<void> {
  await inTransaction((db) => db.runAsync("UPDATE activity SET sync = 'dirty' WHERE id = ? AND sync = 'local'", [id]));
}

/** An edit made while sending changes `updated_at`, so that activity stays dirty and is sent again. */
export async function markSent(id: string, updatedAt: number): Promise<void> {
  await inTransaction((db) => db.runAsync("UPDATE activity SET sync = 'synced' WHERE id = ? AND updated_at = ? AND sync = 'dirty'", [id, updatedAt]));
}

/** After the account is deleted there are no shared copies any more. */
export async function forgetUploads(): Promise<void> {
  await inTransaction(async (db) => {
    await db.runAsync("UPDATE activity SET sync = 'local'");
    await db.runAsync('DELETE FROM remote_delete');
    await db.runAsync('DELETE FROM setting WHERE key = ?', [ACCOUNT]);
  });
}

/** True when the person asked to keep the notes of this activity off the server. */
export async function areNotesPrivate(activityId: string): Promise<boolean> {
  return (await read(await getDb(), NOTES + activityId)) !== null;
}

export async function setNotesPrivate(activityId: string, isPrivate: boolean): Promise<void> {
  await inTransaction(async (db) => {
    if (isPrivate) await put(db, NOTES + activityId, 'yes');
    else await db.runAsync('DELETE FROM setting WHERE key = ?', [NOTES + activityId]);
    await db.runAsync("UPDATE activity SET updated_at = ?, sync = CASE sync WHEN 'synced' THEN 'dirty' ELSE sync END WHERE id = ?", [Date.now(), activityId]);
  });
  bump('activity');
}
