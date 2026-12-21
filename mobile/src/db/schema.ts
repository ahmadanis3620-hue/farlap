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
];
