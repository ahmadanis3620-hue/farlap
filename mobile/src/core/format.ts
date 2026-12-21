import { SPORT_INFO, type Sport, type Units } from './types';
import { KM, MILE } from './stats';

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

export function formatDistance(m: number, units: Units, digits = 2): string {
  const v = m / (units === 'metric' ? KM : MILE);
  return `${v.toFixed(v >= 100 ? Math.min(1, digits) : digits)} ${units === 'metric' ? 'km' : 'mi'}`;
}

export function formatClimb(m: number, units: Units): string {
  return units === 'metric' ? `${Math.round(m)} m` : `${Math.round(m / 0.3048)} ft`;
}

/** Value and unit are separate so screens can style them differently. */
export function speedParts(mps: number, sport: Sport, units: Units): { value: string; unit: string } {
  const style = SPORT_INFO[sport].speedStyle;
  const metric = units === 'metric';
  if (style === 'speed') {
    return { value: ((mps * 3600) / (metric ? KM : MILE)).toFixed(1), unit: metric ? 'km/h' : 'mph' };
  }
  const per = style === 'swim_pace' ? (metric ? 100 : 91.44) : metric ? KM : MILE;
  const unit = style === 'swim_pace' ? (metric ? '/100 m' : '/100 yd') : metric ? '/km' : '/mi';
  // Slower than an hour per unit is standing still, not a pace.
  if (!(mps > 0) || per / mps >= 3600) return { value: '–', unit };
  return { value: formatDuration(per / mps), unit };
}

export function formatSpeed(mps: number, sport: Sport, units: Units): string {
  const { value, unit } = speedParts(mps, sport, units);
  return `${value} ${unit}`;
}

/** Full sentence for the spoken update, for example "5 kilometres. 27 minutes 30 seconds." */
export function spokenUpdate(distanceM: number, movingS: number, splitS: number, sport: Sport, units: Units): string {
  const n = Math.round(distanceM / (units === 'metric' ? KM : MILE));
  const unit = units === 'metric' ? (n === 1 ? 'kilometre' : 'kilometres') : n === 1 ? 'mile' : 'miles';
  const say = (s: number) => {
    const t = Math.round(s);
    const h = Math.floor(t / 3600);
    const m = Math.floor((t % 3600) / 60);
    const sec = t % 60;
    const part = (v: number, w: string) => (v ? `${v} ${w}${v === 1 ? '' : 's'}` : '');
    return [part(h, 'hour'), part(m, 'minute'), part(sec, 'second')].filter(Boolean).join(' ') || '0 seconds';
  };
  const per = units === 'metric' ? KM : MILE;
  const last = SPORT_INFO[sport].speedStyle === 'speed'
    ? `Last ${units === 'metric' ? 'kilometre' : 'mile'}, ${((per / splitS) * 3600 / per).toFixed(1)} ${units === 'metric' ? 'kilometres' : 'miles'} per hour`
    : `Last ${units === 'metric' ? 'kilometre' : 'mile'}, ${say(splitS)}`;
  return `${n} ${unit}. Time, ${say(movingS)}. ${last}.`;
}

export function defaultTitle(sport: Sport, startedAt: number): string {
  const h = new Date(startedAt).getHours();
  const part = h < 5 ? 'Night' : h < 12 ? 'Morning' : h < 17 ? 'Afternoon' : h < 21 ? 'Evening' : 'Night';
  return `${part} ${SPORT_INFO[sport].label.toLowerCase()}`;
}
