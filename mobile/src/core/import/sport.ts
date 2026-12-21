import { distance } from '../geo';
import { SPORTS, type Sport, type TrackPoint } from '../types';

/** The first match wins, so the more specific words come first. */
const WORDS: readonly [RegExp, Sport | null][] = [
  [/motor|horse|swimrun/, null],
  [/\be ?bik|electric/, 'ebike'],
  [/(mountain|downhill) ?(bik|rid|cycl)|\bmtb\b/, 'mountain_ride'],
  [/gravel|cyclo ?cross/, 'gravel_ride'],
  [/trail ?run/, 'trail_run'],
  [/\brun|jog|treadmill/, 'run'],
  [/hik|trek|mountaineer|snow ?shoe/, 'hike'],
  [/walk/, 'walk'],
  [/swim/, 'swim'],
  [/\bski|snowboard|\bnordic\b/, 'ski'],
  [/skat|rollerblad/, 'skate'],
  [/cycl|bik|\brid(e|ing)\b/, 'ride'],
  [/\brow|kayak|canoe|paddl/, 'row'],
];

/** Null when the name is missing, or is not one of the sports the app knows. */
export function sportFromName(name: string | null): Sport | null {
  if (!name) return null;
  const s = name.slice(0, 100).toLowerCase().replace(/[^a-z]+/g, ' ').trim();
  const own = SPORTS.find((x) => x === s.replace(/ /g, '_'));
  return own ?? WORDS.find(([re]) => re.test(s))?.[1] ?? null;
}

/** Seconds between the places used to measure speed. Shorter steps would mostly measure GPS noise. */
const WINDOW_S = 10;

/** Median speed while moving, in m/s. */
export function medianSpeed(points: readonly TrackPoint[]): number {
  const speeds: number[] = [];
  let from = points[0];
  for (const p of points) {
    if (p.leg !== from!.leg) { from = p; continue; }
    const dt = (p.t - from!.t) / 1000;
    if (dt < WINDOW_S) continue;
    const v = distance(from!, p) / dt;
    if (v > 0.3) speeds.push(v);
    from = p;
  }
  return speeds.sort((a, b) => a - b)[speeds.length >> 1] ?? 0;
}

/** Walking, running, and riding speeds overlap a little, so this stays a guess and is marked as one. */
export const guessSport = (speed: number): Sport => (speed < 2.1 ? 'walk' : speed < 4.6 ? 'run' : 'ride');
