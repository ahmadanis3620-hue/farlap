import type { Sport } from '../types';
import { finishActivity, isRealTime, newRawPoint, TrackBuilder, type RawPoint } from './build';
import { sportFromName } from './sport';
import { ImportError, PROBLEM, reading, type ImportedActivity } from './types';
import { attribute, scanXml, toNumber, toTime } from './xml';

/** A second <Track> in one lap means the watch was paused. */
const PAUSE_IN_LAP_MS = 3000;
/** A new lap also starts a new <Track>, but the person usually kept moving. */
const PAUSE_AT_LAP_MS = 30_000;

/** Training Center files, version 1 and 2, including multisport sessions. */
export const parseTcx = (text: string): ImportedActivity[] => reading(() => {
  const found: ImportedActivity[] = [];
  let isTcx = false;
  let inActivity = false;
  let hasRoute = false;

  let sport: Sport | null = null;
  let track = new TrackBuilder();
  let startedAt: number | null = null;
  let lastT: number | null = null;
  let distanceM = 0;
  let timerS = 0;
  let hr = { sum: 0, n: 0 };
  let tracksInLap = 0;
  let point: RawPoint | null = null;

  const endActivity = () => {
    if (track.placed) hasRoute = true;
    const a = finishActivity({
      sport, title: null, points: track.points(), startedAt,
      summary: {
        distanceM, movingS: timerS, avgHr: hr.n ? Math.round(hr.sum / hr.n) : undefined,
        elapsedS: startedAt !== null && lastT !== null ? Math.max(timerS, (lastT - startedAt) / 1000) : timerS,
      },
    });
    if (a) found.push(a);
  };

  scanXml(text, {
    open(name, tag) {
      if (name === 'TrainingCenterDatabase') isTcx = true;
      else if (name === 'Course') hasRoute = true;
      else if (name === 'Activity') {
        inActivity = true;
        sport = sportFromName(attribute(tag, 'Sport'));
        track = new TrackBuilder();
        startedAt = null;
        lastT = null;
        distanceM = 0;
        timerS = 0;
        hr = { sum: 0, n: 0 };
      } else if (!inActivity) return;
      else if (name === 'Lap') {
        tracksInLap = 0;
        const t = toTime(attribute(tag, 'StartTime'));
        if (startedAt === null && isRealTime(t)) startedAt = t;
      } else if (name === 'Track') track.startLeg(tracksInLap++ ? PAUSE_IN_LAP_MS : PAUSE_AT_LAP_MS);
      else if (name === 'Trackpoint') point = newRawPoint();
    },
    close(name, value, parent) {
      if (!inActivity) return;
      if (point) {
        switch (name) {
          case 'Time': point.t = toTime(value); break;
          case 'LatitudeDegrees': point.lat = toNumber(value); break;
          case 'LongitudeDegrees': point.lon = toNumber(value); break;
          case 'AltitudeMeters': point.ele = toNumber(value); break;
          case 'Value': if (parent === 'HeartRateBpm') point.hr = toNumber(value); break;
          // Version 1 has the number directly inside the tag.
          case 'HeartRateBpm': point.hr ??= toNumber(value); break;
          case 'Cadence': case 'RunCadence': point.cad ??= toNumber(value); break;
          case 'Watts': point.pwr = toNumber(value); break;
          case 'Trackpoint':
            if (isRealTime(point.t)) { startedAt ??= point.t; lastT = point.t; }
            if (point.hr) { hr.sum += point.hr; hr.n++; }
            track.add(point);
            point = null;
        }
      } else if (name === 'Activity') {
        endActivity();
        inActivity = false;
      } else if (parent === 'Lap') {
        if (name === 'DistanceMeters') distanceM += toNumber(value) ?? 0;
        else if (name === 'TotalTimeSeconds') timerS += toNumber(value) ?? 0;
      }
    },
  });
  if (!isTcx) throw new ImportError(PROBLEM.unknown);
  if (!found.length) throw new ImportError(hasRoute ? PROBLEM.noTimes : PROBLEM.empty);
  return found;
});
