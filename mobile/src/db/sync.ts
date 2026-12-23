/**
 * What the phone remembers about its shared copies, for each account that was
 * ever signed in here. The table `shared_copy` has a row for every activity of
 * which the server may have a copy. Triggers in schema.ts mark a copy as old when
 * its activity changes. A copy has to go when its activity is private or gone.
 * After that, a copy of an activity that is still here stays as 'removed', with
 * what was hidden on it: sharing it again must not show what a copy hid before.
 */
import { bump } from './changes';
import { getDb, inTransaction } from './database';
import { circleM, readRules, zoneCircles, type Rules } from './spots';

/** The account that synced last on this phone. */
const ACCOUNT = 'sync.account';
/** Kept in the settings table, which ignores names it does not know. */
const NOTES = 'sync.private_notes.';
const ONLINE = "('sending', 'dirty', 'synced')";

type Db = Awaited<ReturnType<typeof getDb>>;
const put = (db: Db, key: string, value: string) =>
  db.runAsync('INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [key, JSON.stringify(value)]);
async function read(db: Db, key: string): Promise<string | null> {
  const row = await db.getFirstAsync<{ value: string }>('SELECT value FROM setting WHERE key = ?', [key]);
  return row ? (JSON.parse(row.value) as string) : null;
}
const lastAccount = async (): Promise<string> => (await read(await getDb(), ACCOUNT)) ?? '';

/**
 * Call when someone signs out. What is saved from now on was saved without an
 * account, so the next sign-in asks about it, also when the same person comes back.
 */
export async function forgetLastAccount(): Promise<void> {
  await inTransaction((db) => db.runAsync('DELETE FROM setting WHERE key = ?', [ACCOUNT]));
}

/** What is hidden on everything that is shared. */
interface Protection { trimM: number; zones: Record<string, number> }

/** Private places cannot be moved or resized, only added and deleted. */
async function protectionNow(db: Db, trimM: number): Promise<Protection> {
  const zones = await db.getAllAsync<{ id: string; radius_m: number }>('SELECT id, radius_m FROM zone ORDER BY id');
  return { trimM, zones: Object.fromEntries(zones.map((z) => [z.id, z.radius_m])) };
}
const hidesMore = (now: Protection, before: Protection): boolean =>
  now.trimM > before.trimM || Object.entries(now.zones).some(([id, r]) => r > (before.zones[id] ?? 0));

/**
 * Call before anything else in a sync. When more is hidden now than at the last
 * sync, everything already shared is sent again, so a place added today also
 * disappears from last year's activities. Nothing happens when less is hidden:
 * see showMore().
 *
 * When another account was in use before, nothing that is already on the phone
 * goes online by itself. Those activities wait for answerOlder().
 *
 * Returns true until markReady() was called once for this account.
 */
export async function beginSync(account: string, trimM: number): Promise<boolean> {
  return inTransaction(async (db) => {
    if ((await read(db, ACCOUNT)) !== account) {
      await db.runAsync(`INSERT OR IGNORE INTO shared_copy (account, activity_id, state) SELECT ?, id, 'asking' FROM activity WHERE privacy <> 'private'`, [account]);
      await put(db, ACCOUNT, account);
    }
    const known = await db.getFirstAsync<{ rules: string; ready: number }>('SELECT rules, ready FROM share_account WHERE id = ?', [account]);
    const now = await protectionNow(db, trimM);
    if (known && hidesMore(now, JSON.parse(known.rules) as Protection)) {
      await db.runAsync("UPDATE shared_copy SET state = 'dirty' WHERE account = ? AND state IN ('sending', 'synced')", [account]);
    }
    await db.runAsync('INSERT INTO share_account (id, rules) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET rules = excluded.rules', [account, JSON.stringify(now)]);
    await db.runAsync("DELETE FROM shared_copy WHERE state IN ('asking', 'held', 'removed') AND activity_id NOT IN (SELECT id FROM activity)");
    await db.runAsync('DELETE FROM setting WHERE substr(key, 1, ?) = ? AND substr(key, ?) NOT IN (SELECT id FROM activity)', [NOTES.length, NOTES, NOTES.length + 1]);
    return !known?.ready;
  });
}

/** What had to be fetched once for this account is on the phone now. */
export async function markReady(account: string): Promise<void> {
  await inTransaction((db) => db.runAsync('UPDATE share_account SET ready = 1 WHERE id = ?', [account]));
}

/** Shared copies to delete: the activity is gone from the phone, or private again. */
export async function pendingRemovals(account: string): Promise<string[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ id: string }>(
    `SELECT c.activity_id AS id FROM shared_copy c LEFT JOIN activity a ON a.id = c.activity_id
     WHERE c.account = ? AND c.state IN ${ONLINE} AND (a.id IS NULL OR a.privacy = 'private')`, [account]);
  return rows.map((r) => r.id);
}

export async function markRemoved(account: string, ids: readonly string[]): Promise<void> {
  await inTransaction(async (db) => {
    for (const id of ids) {
      // Unless it was shared again in the meantime. Then it still has to go up.
      const wanted = await db.getFirstAsync("SELECT 1 FROM activity WHERE id = ? AND privacy <> 'private'", [id]);
      const kept = wanted || await db.getFirstAsync('SELECT 1 FROM activity WHERE id = ?', [id]);
      await db.runAsync(wanted ? "UPDATE shared_copy SET state = 'dirty' WHERE account = ? AND activity_id = ?"
        : kept ? "UPDATE shared_copy SET state = 'removed' WHERE account = ? AND activity_id = ?"
        : 'DELETE FROM shared_copy WHERE account = ? AND activity_id = ?', [account, id]);
    }
  });
}

/** Newest first, because those are the ones people are waiting to see. */
export async function pendingUploads(account: string): Promise<string[]> {
  const db = await getDb();
  return (await db.getAllAsync<{ id: string }>(
    `SELECT a.id FROM activity a LEFT JOIN shared_copy c ON c.activity_id = a.id AND c.account = ?
     WHERE a.privacy <> 'private' AND (c.state IS NULL OR c.state IN ('sending', 'dirty', 'removed')) ORDER BY a.started_at DESC`, [account])).map((r) => r.id);
}

/**
 * Notes "the server may have a copy" before the activity is read and sent. If
 * the app is killed halfway, deleting the activity then still removes the shared
 * copy. A change made from here on turns 'sending' into 'dirty'. Returns what was
 * hidden on the copy that is online, if there is one.
 */
export async function markSending(account: string, id: string): Promise<Rules | null> {
  return inTransaction(async (db) => {
    await db.runAsync(`INSERT INTO shared_copy (account, activity_id, state) SELECT ?, id, 'sending' FROM activity WHERE id = ? AND privacy <> 'private'
      ON CONFLICT (account, activity_id) DO UPDATE SET state = 'sending'`, [account, id]);
    const own = readRules((await db.getFirstAsync<{ rules: string | null }>('SELECT rules FROM shared_copy WHERE account = ? AND activity_id = ?', [account, id]))?.rules);
    if (own?.line) return own;
    // Another account on this phone may have put a line of it online. The exact numbers must not meet that one either.
    const other = (await db.getAllAsync<{ rules: string }>('SELECT rules FROM shared_copy WHERE activity_id = ? AND account <> ? AND rules IS NOT NULL', [id, account]))
      .map((r) => readRules(r.rules)).find((r) => r?.line && r.numbers);
    return other ? { ends: own?.ends ?? [], hidden: own?.hidden ?? {}, line: true, numbers: other.numbers } : own;
  });
}

/**
 * What all shared copies of an activity hid, together: the most that any copy hid
 * around each spot, and the numbers that went online with a line. Something else
 * made from the activity, such as a picture, must not show more than that.
 */
export async function sharedRules(id: string): Promise<Rules | null> {
  const db = await getDb();
  const all = (await db.getAllAsync<{ rules: string }>('SELECT rules FROM shared_copy WHERE activity_id = ? AND rules IS NOT NULL', [id]))
    .map((r) => readRules(r.rules)).filter((r): r is Rules => r !== null);
  if (!all.length) return null;
  const hidden: Rules['hidden'] = {};
  for (const r of all) for (const [spot, m] of Object.entries(r.hidden)) hidden[spot] = Math.max(hidden[spot] ?? 0, m);
  const withLine = all.find((r) => r.line && r.numbers);
  return { ends: all.find((r) => r.ends.length)?.ends ?? [], hidden, line: Boolean(withLine), numbers: withLine?.numbers ?? null };
}

/** Call before sending too, because the answer of the server can get lost. */
export async function keepRules(account: string, id: string, rules: Rules): Promise<void> {
  await inTransaction((db) => db.runAsync('UPDATE shared_copy SET rules = ? WHERE account = ? AND activity_id = ?', [JSON.stringify(rules), account, id]));
}

/** An activity that was edited while it was being sent stays 'dirty' and is sent again. */
export async function markSent(account: string, id: string, refused: boolean): Promise<void> {
  await inTransaction((db) => db.runAsync("UPDATE shared_copy SET state = 'synced', refused = ? WHERE account = ? AND activity_id = ? AND state = 'sending'", [refused ? 1 : 0, account, id]));
}

/** After an account is deleted it has no shared copies any more. Those of other accounts stay on the list. */
export async function forgetUploads(account: string): Promise<void> {
  await inTransaction(async (db) => {
    await db.runAsync('DELETE FROM shared_copy WHERE account = ?', [account]);
    await db.runAsync('DELETE FROM share_account WHERE id = ?', [account]);
    await db.runAsync('DELETE FROM setting WHERE key = ? AND value = ?', [ACCOUNT, JSON.stringify(account)]);
  });
}

// ---------------------------------------------------------------- Questions for the person

/**
 * How many activities are set to be shared but were on this phone before the
 * account that is in use now. Zero after answerOlder().
 */
export async function countOlder(): Promise<number> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ n: number }>(
    `SELECT COUNT(*) AS n FROM shared_copy c JOIN activity a ON a.id = c.activity_id WHERE c.account = ? AND c.state = 'asking' AND a.privacy <> 'private'`, [await lastAccount()]);
  return row?.n ?? 0;
}

/** Whether to share the activities of countOlder() from this account too. */
export async function answerOlder(share: boolean): Promise<void> {
  const account = await lastAccount();
  await inTransaction((db) => db.runAsync(
    share ? "DELETE FROM shared_copy WHERE account = ? AND state = 'asking'" : "UPDATE shared_copy SET state = 'held' WHERE account = ? AND state = 'asking'", [account]));
  bump('activity');
}

/** True for an activity that is set to be shared, but is older than the account that is in use and stays offline. */
export async function isHeldBack(activityId: string): Promise<boolean> {
  return (await (await getDb()).getFirstAsync("SELECT 1 FROM shared_copy WHERE account = ? AND activity_id = ? AND state IN ('asking', 'held')", [await lastAccount(), activityId])) != null;
}

export async function shareAfterAll(activityId: string): Promise<void> {
  const account = await lastAccount();
  await inTransaction((db) => db.runAsync("DELETE FROM shared_copy WHERE account = ? AND activity_id = ? AND state IN ('asking', 'held')", [account, activityId]));
  bump('activity');
}

/** Shared copies whose title or notes the server did not accept, newest first. */
export async function listRefused(): Promise<{ id: string; title: string }[]> {
  return (await getDb()).getAllAsync<{ id: string; title: string }>(
    `SELECT a.id, a.title FROM shared_copy c JOIN activity a ON a.id = c.activity_id
     WHERE c.account = ? AND c.refused = 1 AND a.privacy <> 'private' ORDER BY a.started_at DESC`, [await lastAccount()]);
}

/**
 * Shared copies that hide more than the settings ask for now. They stay like
 * that until showMore(). An activity that never showed a line is left out: its
 * numbers are exact, so they must never meet a line.
 */
async function strictCopies(trimM: number): Promise<{ id: string; rules: Rules }[]> {
  const db = await getDb();
  // Also gives a place that was added a moment ago its spot.
  const sizes = await zoneCircles();
  const zones = (await db.getAllAsync<{ id: string; spot_id: string }>('SELECT id, spot_id FROM zone'))
    .map((z) => ({ spot_id: z.spot_id, radiusM: sizes.get(z.id)?.radiusM ?? 0 }));
  const rows = await db.getAllAsync<{ id: string; rules: string }>(
    `SELECT c.activity_id AS id, c.rules FROM shared_copy c JOIN activity a ON a.id = c.activity_id
     WHERE c.account = ? AND c.state IN ${ONLINE} AND c.rules IS NOT NULL AND a.privacy <> 'private'`, [await lastAccount()]);
  return rows.map((r) => ({ id: r.id, rules: readRules(r.rules)! })).filter(({ rules }) => rules.line && Object.entries(rules.hidden).some(([spot, radiusM]) =>
    radiusM > Math.max(rules.ends.includes(spot) ? circleM(trimM) : 0, ...zones.filter((z) => z.spot_id === spot).map((z) => z.radiusM))));
}

/** How many activities that are already shared would show more of their route with these settings. */
export const countStricter = async (trimM: number): Promise<number> => (await strictCopies(trimM)).length;

/** Only after the person said yes to a question with the number from countStricter(). */
export async function showMore(trimM: number): Promise<void> {
  const [account, copies] = [await lastAccount(), await strictCopies(trimM)];
  await inTransaction(async (db) => {
    for (const { id, rules } of copies) {
      await db.runAsync("UPDATE shared_copy SET state = 'dirty', rules = ? WHERE account = ? AND activity_id = ?", [JSON.stringify({ ...rules, hidden: {} } satisfies Rules), account, id]);
    }
  });
}

// ---------------------------------------------------------------- Notes

/** True when the person asked to keep the notes of this activity off the server. */
export async function areNotesPrivate(activityId: string): Promise<boolean> {
  return (await read(await getDb(), NOTES + activityId)) !== null;
}

export async function setNotesPrivate(activityId: string, isPrivate: boolean): Promise<void> {
  await inTransaction(async (db) => {
    if (isPrivate) await put(db, NOTES + activityId, 'yes');
    else await db.runAsync('DELETE FROM setting WHERE key = ?', [NOTES + activityId]);
    await db.runAsync('UPDATE activity SET updated_at = ? WHERE id = ?', [Date.now(), activityId]);
    await db.runAsync(`UPDATE shared_copy SET state = 'dirty' WHERE activity_id = ? AND state IN ${ONLINE}`, [activityId]);
  });
  bump('activity');
}
