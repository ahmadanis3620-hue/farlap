/**
 * Small rules about what the phone reports, shared by the phone and browser
 * sources. Pure, so they can be tested without a phone.
 */

/**
 * Height above sea level, or null when the fix has none.
 * Android reports a missing altitude as 0 m with an altitude accuracy of 0. Android 7
 * and older have no altitude accuracy at all, so there a height of exactly 0 is taken
 * as missing. iOS marks an invalid altitude with a negative accuracy. Without this,
 * one such fix would add the full height above sea level to the climb.
 */
export function heightOf(altitude: number | null | undefined, altitudeAccuracy: number | null | undefined): number | null {
  if (altitude == null || !Number.isFinite(altitude)) return null;
  if (altitudeAccuracy == null) return altitude === 0 ? null : altitude;
  return Number.isFinite(altitudeAccuracy) && altitudeAccuracy > 0 ? altitude : null;
}

/** What the phone says about how precise a location the app may have. */
export interface AccuracyGrant {
  android?: { accuracy?: string };
  ios?: { accuracy?: string };
}

/** Approximate location only: fixes are a kilometre or more off, so no route can be recorded. */
export const isApproximate = (p: AccuracyGrant): boolean =>
  p.android?.accuracy === 'coarse' || p.ios?.accuracy === 'reduced';
