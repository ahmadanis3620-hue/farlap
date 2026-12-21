import * as SQLite from 'expo-sqlite';
import { MIGRATIONS } from './schema';

let opening: Promise<SQLite.SQLiteDatabase> | null = null;

/** Opens the database once. The background recorder and the screens share it. */
export function getDb(): Promise<SQLite.SQLiteDatabase> {
  opening ??= open().catch((e) => {
    // Let the next call try again instead of failing until restart.
    opening = null;
    throw e;
  });
  return opening;
}

async function open(): Promise<SQLite.SQLiteDatabase> {
  const db = await SQLite.openDatabaseAsync('farlap.db');
  await db.execAsync('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  for (let v = row?.user_version ?? 0; v < MIGRATIONS.length; v++) {
    // One statement batch per version, so a failure leaves the old version intact.
    try {
      await db.execAsync(`BEGIN; ${MIGRATIONS[v]} PRAGMA user_version = ${v + 1}; COMMIT;`);
    } catch (e) {
      await db.execAsync('ROLLBACK').catch(() => undefined);
      throw e;
    }
  }
  return db;
}

let chain: Promise<unknown> = Promise.resolve();

/**
 * Runs a group of writes as one transaction. Groups are queued, because two
 * transactions on one connection would otherwise mix their statements.
 */
export function inTransaction<T>(work: (db: SQLite.SQLiteDatabase) => Promise<T>): Promise<T> {
  const run = chain.then(async () => {
    const db = await getDb();
    await db.execAsync('BEGIN IMMEDIATE');
    try {
      const result = await work(db);
      await db.execAsync('COMMIT');
      return result;
    } catch (e) {
      await db.execAsync('ROLLBACK').catch(() => undefined);
      throw e;
    }
  });
  chain = run.catch(() => undefined);
  return run;
}
