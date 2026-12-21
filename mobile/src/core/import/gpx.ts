import type { Sport } from '../types';
import { finishActivity, newRawPoint, TrackBuilder, type RawPoint } from './build';
import { sportFromName } from './sport';
import { ImportError, PROBLEM, reading, type ImportedActivity } from './types';
import { attribute, scanXml, toNumber, toTime, toTitle } from './xml';

/** Tracks closer together than this are one outing with a break, not two activities. */
const SAME_OUTING_MS = 3 * 3600_000;

/** Every maker uses its own tag for these, so the names are compared without prefix or capitals. */
const SENSOR = new Map<string, 'hr' | 'cad' | 'pwr'>([
  ['hr', 'hr'], ['heartrate', 'hr'], ['heartratebpm', 'hr'], ['cad', 'cad'], ['cadence', 'cad'], ['runcadence', 'cad'],
  ['power', 'pwr'], ['watts', 'pwr'], ['powerinwatts', 'pwr'], ['pwr', 'pwr'],
]);

interface Outing { sport: Sport | null; title: string | null; track: TrackBuilder }

/** GPX 1.0 and 1.1. */
export const parseGpx = (text: string): ImportedActivity[] => reading(() => {
  const outings: Outing[] = [];
  let isGpx = false;
  let hasRoute = false;
  let fileTitle: string | null = null;
  let title: string | null = null;
  let sport: Sport | null = null;
  let track = new TrackBuilder();
  let point: RawPoint | null = null;

  const endTrack = () => {
    if (track.placed) hasRoute = true;
    if (track.firstT === null) return;
    const last = outings[outings.length - 1];
    const wait = last ? track.firstT - last.track.lastT! : Infinity;
    if (last && wait >= 0 && wait < SAME_OUTING_MS && (!sport || !last.sport || sport === last.sport)) {
      last.track.append(track);
      last.sport ??= sport;
      last.title ??= title;
    } else outings.push({ sport, title, track });
  };

  scanXml(text, {
    open(name, tag) {
      if (name === 'trkpt') {
        point = newRawPoint();
        point.lat = toNumber(attribute(tag, 'lat'));
        point.lon = toNumber(attribute(tag, 'lon'));
      } else if (name === 'trkseg') track.startLeg();
      else if (name === 'trk') { title = null; sport = null; track = new TrackBuilder(); }
      else if (name === 'rtept') hasRoute = true;
      else if (name === 'gpx') isGpx = true;
    },
    close(name, value, parent) {
      if (name === 'trkpt') {
        track.add(point!);
        point = null;
      } else if (point) {
        if (parent === 'trkpt') {
          if (name === 'time') point.t = toTime(value);
          else if (name === 'ele') point.ele = toNumber(value);
        }
        const sensor = SENSOR.get(name.toLowerCase());
        if (sensor) point[sensor] ??= toNumber(value);
      } else if (name === 'trk') endTrack();
      else if (parent === 'trk' && name === 'name') title = toTitle(value);
      else if (parent === 'trk' && name === 'type') sport = sportFromName(value);
      else if (name === 'name' && (parent === 'metadata' || parent === 'gpx')) fileTitle = toTitle(value);
    },
  });
  if (!isGpx) throw new ImportError(PROBLEM.unknown);

  const found = outings.flatMap((o) => finishActivity({
    sport: o.sport, title: o.title ?? (outings.length === 1 ? fileTitle : null), points: o.track.points(),
  }) ?? []);
  if (!found.length) throw new ImportError(hasRoute ? PROBLEM.noTimes : PROBLEM.empty);
  return found;
});
