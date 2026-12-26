/** Reading the backup file: every version, missing parts, and damaged rows. */
import { describe, expect, it } from 'vitest';
import { BACKUP_PROBLEM, BACKUP_VERSION, backupDue, lastBackupText, readBackup, REMIND_AFTER } from '../backup';
import { T0 } from './helpers';

const file = (o: Record<string, unknown>) => JSON.stringify({ format: 'farlap-backup', version: 1, ...o });
const activity = (o: Record<string, unknown> = {}) => ({ id: 'a1', sport: 'run', startedAt: T0, ...o });

describe('reading a backup', () => {
  it('reads the smallest backup an early version could write, and fills in the rest', () => {
    const { backup, skipped } = readBackup(file({ activities: [activity()] }));
    expect(skipped).toBe(0);
    expect(backup.version).toBe(BACKUP_VERSION);
    expect(backup).toMatchObject({ gear: [], goals: [], routes: [], stretches: [], places: [], spots: [], settings: {}, app: null, createdAt: 0 });
    expect(backup.activities).toEqual([{
      id: 'a1', sport: 'run', title: '', notes: '', startedAt: T0, elapsedS: 0, movingS: 0, distanceM: 0, climbM: 0,
      avgHr: null, maxHr: null, maxSpeed: null, rpe: null, load: null, gearId: null, source: 'imported', privacy: 'private',
      preview: null, importKey: null, createdAt: T0, updatedAt: T0, laps: [], track: null, efforts: [], photos: [],
    }]);
  });

  it('ignores fields it does not know, as a later version of format 1 may add some', () => {
    const { backup } = readBackup(file({ shoesOfTheMonth: 'blue', activities: [activity({ mood: 'happy', title: 'Run' })] }));
    expect(backup.activities[0]).not.toHaveProperty('mood');
    expect(backup.activities[0]!.title).toBe('Run');
    expect(backup).not.toHaveProperty('shoesOfTheMonth');
  });

  it('refuses a backup from a newer version rather than guess', () => {
    expect(() => readBackup(file({ version: BACKUP_VERSION + 1 }))).toThrow(BACKUP_PROBLEM.newer);
  });

  it('says clearly when a file is not a backup or is damaged', () => {
    expect(() => readBackup('{"type":"FeatureCollection"}')).toThrow(BACKUP_PROBLEM.notBackup);
    expect(() => readBackup('[1, 2]')).toThrow(BACKUP_PROBLEM.notBackup);
    expect(() => readBackup('{"format":"farlap-backup","version":1,"activities":[')).toThrow(BACKUP_PROBLEM.damaged);
    expect(() => readBackup(file({ version: 0 }))).toThrow(BACKUP_PROBLEM.damaged);
    expect(() => readBackup(file({ version: '1' }))).toThrow(BACKUP_PROBLEM.damaged);
  });

  it('leaves out rows it cannot use, and counts them, without stopping the rest', () => {
    const { backup, skipped } = readBackup(file({
      activities: [activity(), activity({ id: 'a2', sport: 'pogo' }), activity({ id: 'a3', startedAt: 'yesterday' }), { sport: 'run' }, activity()],
      gear: [{ id: 'g1', name: 'Shoes', kind: 'shoes' }, { id: 'g2' }],
      goals: [{ id: 'o1', metric: 'distance', period: 'week', target: 20000 }, { id: 'o2', metric: 'joy', period: 'week', target: 1 }, { id: 'o3', metric: 'time', period: 'week', target: 0 }],
      places: [{ id: 'p1', name: 'Home', lat: 51.5, lon: -0.1, radiusM: 400 }, { id: 'p2', lat: 95, lon: 0, radiusM: 200 }],
      settings: 'none',
    }));
    expect(backup.activities.map((a) => a.id)).toEqual(['a1']);
    expect(backup.gear.map((g) => g.id)).toEqual(['g1']);
    expect(backup.goals.map((g) => g.id)).toEqual(['o1']);
    expect(backup.places.map((p) => p.id)).toEqual(['p1']);
    expect(backup.settings).toEqual({});
    // Two bad sports or times, one without an id, one repeated id, a gear without a name, two goals, a place off the map.
    expect(skipped).toBe(8);
  });

  it('keeps numbers sensible: moving time is never longer than elapsed time, and nothing is negative', () => {
    const [a] = readBackup(file({ activities: [activity({ movingS: 600, elapsedS: 300, distanceM: -5, source: 'teleport', privacy: 'secret' })] })).backup.activities;
    expect(a).toMatchObject({ movingS: 600, elapsedS: 600, distanceM: 0, source: 'imported', privacy: 'private' });
  });
});

describe('backup reminders', () => {
  it('reminds once after every few new activities, and not again right after "Not now"', () => {
    expect(backupDue(REMIND_AFTER - 1, 0, 0)).toBe(false);
    expect(backupDue(REMIND_AFTER, 0, 0)).toBe(true);
    expect(backupDue(25, 20, 0)).toBe(false);
    expect(backupDue(30, 20, 0)).toBe(true);
    expect(backupDue(30, 20, 30)).toBe(false);
    expect(backupDue(40, 20, 30)).toBe(true);
    // Deleting activities after a backup is no reason to remind.
    expect(backupDue(5, 20, 0)).toBe(false);
  });

  it('says when the last backup was made', () => {
    const now = new Date(2026, 11, 25, 9, 0).getTime();
    expect(lastBackupText(null, now)).toBe('No backup yet');
    expect(lastBackupText(new Date(2026, 11, 25, 0, 5).getTime(), now)).toBe('Last backup: today');
    expect(lastBackupText(new Date(2026, 11, 24, 23, 0).getTime(), now)).toBe('Last backup: yesterday');
    expect(lastBackupText(new Date(2026, 11, 15, 12, 0).getTime(), now)).toBe('Last backup: 10 days ago');
    expect(lastBackupText(new Date(2026, 5, 1, 12, 0).getTime(), now)).toMatch(/^Last backup: .*2026/);
  });
});
