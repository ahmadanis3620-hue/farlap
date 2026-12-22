/**
 * Database versions. Each entry runs once, in order. Never edit an entry that
 * has shipped: add a new one, because phones already ran the old one.
 */
export const MIGRATIONS: readonly string[] = [
  `
  CREATE TABLE activity (
    id TEXT PRIMARY KEY NOT NULL,
    sport TEXT NOT NULL,
    title TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    started_at INTEGER NOT NULL,
    elapsed_s REAL NOT NULL,
    moving_s REAL NOT NULL,
    distance_m REAL NOT NULL,
    climb_m REAL NOT NULL DEFAULT 0,
    avg_hr REAL, max_hr REAL, max_speed REAL, rpe INTEGER, load REAL,
    gear_id TEXT,
    source TEXT NOT NULL,
    privacy TEXT NOT NULL DEFAULT 'private',
    preview TEXT,
    import_key TEXT UNIQUE,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    -- 'local' = never uploaded, 'dirty' = changed since upload, 'synced' = up to date
    sync TEXT NOT NULL DEFAULT 'local'
  );
  CREATE INDEX activity_started ON activity (started_at DESC);

  -- Points are stored packed, because an hour of recording is about 3,600 of them.
  CREATE TABLE track (
    activity_id TEXT PRIMARY KEY NOT NULL REFERENCES activity(id) ON DELETE CASCADE,
    data BLOB NOT NULL,
    laps TEXT NOT NULL DEFAULT '[]'
  );
  CREATE TABLE photo (
    id TEXT PRIMARY KEY NOT NULL,
    activity_id TEXT NOT NULL REFERENCES activity(id) ON DELETE CASCADE,
    uri TEXT NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE TABLE effort (
    activity_id TEXT NOT NULL REFERENCES activity(id) ON DELETE CASCADE,
    key TEXT NOT NULL, seconds REAL NOT NULL, start_t INTEGER NOT NULL,
    PRIMARY KEY (activity_id, key)
  );
  CREATE INDEX effort_best ON effort (key, seconds);

  CREATE TABLE gear (
    id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL,
    start_m REAL NOT NULL DEFAULT 0, retire_at_m REAL,
    retired INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
  );
  CREATE TABLE route (
    id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, line TEXT NOT NULL,
    distance_m REAL NOT NULL, climb_m REAL, created_at INTEGER NOT NULL
  );
  CREATE TABLE stretch (
    id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, sport TEXT NOT NULL,
    line TEXT NOT NULL, distance_m REAL NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE TABLE stretch_effort (
    stretch_id TEXT NOT NULL REFERENCES stretch(id) ON DELETE CASCADE,
    activity_id TEXT NOT NULL REFERENCES activity(id) ON DELETE CASCADE,
    start_t INTEGER NOT NULL, seconds REAL NOT NULL,
    PRIMARY KEY (stretch_id, activity_id, start_t)
  );
  CREATE TABLE goal (
    id TEXT PRIMARY KEY NOT NULL, sport TEXT, metric TEXT NOT NULL,
    period TEXT NOT NULL, target REAL NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE TABLE zone (
    id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL,
    lat REAL NOT NULL, lon REAL NOT NULL, radius_m REAL NOT NULL
  );
  -- Shared activities deleted on this phone but not yet removed from the server.
  CREATE TABLE remote_delete (activity_id TEXT PRIMARY KEY NOT NULL);
  CREATE TABLE setting (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);

  -- The recording in progress. It is written on every fix, so nothing is lost if
  -- the phone kills the app.
  CREATE TABLE live_session (one INTEGER PRIMARY KEY CHECK (one = 1), json TEXT NOT NULL);
  CREATE TABLE live_point (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    t INTEGER NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL,
    ele REAL, acc REAL, hr REAL, cad REAL, pwr REAL, leg INTEGER NOT NULL,
    still INTEGER NOT NULL DEFAULT 0
  );
  `,
  // Sharing: several accounts on one phone, and hidden circles that stay where they are.
  `
  -- What each account may have online. This outlives the activity and the account's
  -- sign-out, so a copy is still removed when that account comes back.
  -- 'asking' = here before the account was, and the person has not answered yet
  -- 'held'   = the person said no. Nothing is online in these first two
  -- 'sending', 'dirty', 'synced' = the server may have a copy, has an old one, is up to date
  CREATE TABLE shared_copy (
    account TEXT NOT NULL,
    activity_id TEXT NOT NULL,
    state TEXT NOT NULL,
    -- What was hidden, see spots.ts.
    rules TEXT,
    -- The server refused the title or notes, so the copy went up without them.
    refused INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (account, activity_id)
  );
  CREATE INDEX shared_copy_activity ON shared_copy (activity_id);
  -- Accounts that have shared from this phone, with the protection at their last sync.
  CREATE TABLE share_account (id TEXT PRIMARY KEY NOT NULL, rules TEXT NOT NULL, ready INTEGER NOT NULL DEFAULT 0);

  -- Places with the middle of their hidden circle, see core/privacy.ts. Never uploaded.
  CREATE TABLE hidden_spot (
    id TEXT PRIMARY KEY NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL,
    centre_lat REAL NOT NULL, centre_lon REAL NOT NULL
  );
  ALTER TABLE zone ADD COLUMN spot_id TEXT;
  -- Where lines shared from an earlier phone stop.
  CREATE TABLE line_end (lat REAL NOT NULL, lon REAL NOT NULL);

  -- This replaces activity.sync and remote_delete. Older copies go up again with the new rules.
  INSERT INTO shared_copy (account, activity_id, state)
    SELECT trim(s.value, '"'), a.id, 'dirty' FROM activity a JOIN setting s ON s.key = 'sync.account' WHERE a.sync <> 'local';
  INSERT OR IGNORE INTO shared_copy (account, activity_id, state)
    SELECT trim(s.value, '"'), r.activity_id, 'dirty' FROM remote_delete r JOIN setting s ON s.key = 'sync.account';
  INSERT INTO share_account (id, rules, ready) SELECT trim(value, '"'), '{"trimM":0,"zones":{}}', 1 FROM setting WHERE key = 'sync.account';
  UPDATE activity SET sync = 'local';
  DELETE FROM remote_delete;
  DELETE FROM setting WHERE key = 'sync.rules';

  -- In the database, so that no screen can forget it.
  CREATE TRIGGER copy_is_old AFTER UPDATE OF sport, title, notes, started_at, elapsed_s, moving_s, distance_m, climb_m, privacy ON activity
  BEGIN
    UPDATE shared_copy SET state = 'dirty', refused = 0
      WHERE activity_id = NEW.id AND state IN ('sending', 'dirty', 'synced');
  END;
  CREATE TRIGGER copy_has_old_line AFTER UPDATE OF data ON track
  BEGIN
    UPDATE shared_copy SET state = 'dirty' WHERE activity_id = NEW.activity_id AND state IN ('sending', 'synced');
  END;
  -- Choosing who can see an activity is a clear yes for the account that is in use.
  CREATE TRIGGER copy_is_wanted AFTER UPDATE OF privacy ON activity WHEN OLD.privacy <> NEW.privacy
  BEGIN
    DELETE FROM shared_copy WHERE activity_id = NEW.id AND state IN ('asking', 'held')
      AND account = (SELECT trim(value, '"') FROM setting WHERE key = 'sync.account');
  END;
  `,
];
