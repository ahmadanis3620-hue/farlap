/** Moving a phone from the first version of the database, which test builds have used, to the current one. */
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { MIGRATIONS } from '../schema';

const phone = (version: number) => {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  for (const m of MIGRATIONS.slice(0, version)) db.exec(m);
  return db;
};
const addActivity = (db: DatabaseSync, id: string, privacy: string, sync: string) => {
  const columns = (db.prepare('SELECT name, type, "notnull" AS needed, dflt_value AS preset FROM pragma_table_info(?)').all('activity') as { name: string; type: string; needed: number; preset: string | null }[])
    .filter((c) => c.needed && c.preset === null);
  const values: Record<string, string | number> = Object.fromEntries(columns.map((c) => [c.name, c.type === 'TEXT' ? 'x' : 1]));
  Object.assign(values, { id, privacy, sync });
  db.prepare(`INSERT INTO activity (${Object.keys(values).join(', ')}) VALUES (${Object.keys(values).map(() => '?').join(', ')})`).run(...Object.values(values));
};

it('keeps what was shared, what has to go, and which private places there are', () => {
  const db = phone(1);
  addActivity(db, 'up', 'followers', 'synced');
  addActivity(db, 'edited', 'public', 'dirty');
  addActivity(db, 'mine', 'private', 'local');
  addActivity(db, 'hidden', 'private', 'dirty');
  db.exec(`INSERT INTO remote_delete VALUES ('gone');
    INSERT INTO setting VALUES ('sync.account', '"ana"'), ('sync.rules', '"old"'), ('trimM', '400');
    INSERT INTO zone (id, name, lat, lon, radius_m) VALUES ('z', 'Home', 51.5, -0.1, 400);`);
  for (const m of MIGRATIONS.slice(1)) db.exec(m);
  expect(db.prepare('SELECT account, activity_id, state FROM shared_copy ORDER BY activity_id').all().map((r) => Object.values(r))).toEqual([
    ['ana', 'edited', 'dirty'], ['ana', 'gone', 'dirty'], ['ana', 'hidden', 'dirty'], ['ana', 'up', 'dirty'],
  ]);
  expect(db.prepare('SELECT id, ready FROM share_account').all().map((r) => Object.values(r))).toEqual([['ana', 1]]);
  expect(db.prepare('SELECT key FROM setting ORDER BY key').all().map((r) => r.key)).toEqual(['sync.account', 'trimM']);
  expect({ ...db.prepare('SELECT name, radius_m, spot_id FROM zone').get() }).toEqual({ name: 'Home', radius_m: 400, spot_id: null });
});

it('shares nothing when nobody was signed in before', () => {
  const db = phone(1);
  addActivity(db, 'a', 'followers', 'local');
  for (const m of MIGRATIONS.slice(1)) db.exec(m);
  expect([db.prepare('SELECT * FROM shared_copy').all(), db.prepare('SELECT * FROM share_account').all()]).toEqual([[], []]);
});
