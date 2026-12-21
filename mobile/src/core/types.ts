/** Shared domain types. Pure data: nothing here may import React Native or Expo. */

export const SPORTS = [
  'run', 'trail_run', 'walk', 'hike', 'ride', 'gravel_ride',
  'mountain_ride', 'ebike', 'swim', 'row', 'ski', 'skate',
] as const;
export type Sport = (typeof SPORTS)[number];

/** How a sport's speed is normally shown. */
export type SpeedStyle = 'pace' | 'speed' | 'swim_pace';

export interface SportInfo {
  label: string;
  speedStyle: SpeedStyle;
  /** Fastest believable speed in m/s. GPS jumps above this are dropped. */
  maxSpeed: number;
  /** Below this speed (m/s) the person counts as stopped. */
  stopSpeed: number;
  /** Best-effort distances apply to foot sports only. */
  onFoot: boolean;
}

export const SPORT_INFO: Record<Sport, SportInfo> = {
  run: { label: 'Run', speedStyle: 'pace', maxSpeed: 12.5, stopSpeed: 0.6, onFoot: true },
  trail_run: { label: 'Trail run', speedStyle: 'pace', maxSpeed: 12.5, stopSpeed: 0.4, onFoot: true },
  walk: { label: 'Walk', speedStyle: 'pace', maxSpeed: 5, stopSpeed: 0.3, onFoot: true },
  hike: { label: 'Hike', speedStyle: 'pace', maxSpeed: 5, stopSpeed: 0.2, onFoot: true },
  ride: { label: 'Ride', speedStyle: 'speed', maxSpeed: 33, stopSpeed: 0.9, onFoot: false },
  gravel_ride: { label: 'Gravel ride', speedStyle: 'speed', maxSpeed: 30, stopSpeed: 0.8, onFoot: false },
  mountain_ride: { label: 'Mountain ride', speedStyle: 'speed', maxSpeed: 27, stopSpeed: 0.6, onFoot: false },
  ebike: { label: 'E-bike ride', speedStyle: 'speed', maxSpeed: 33, stopSpeed: 0.9, onFoot: false },
  swim: { label: 'Open-water swim', speedStyle: 'swim_pace', maxSpeed: 3, stopSpeed: 0.1, onFoot: false },
  row: { label: 'Row', speedStyle: 'speed', maxSpeed: 8, stopSpeed: 0.3, onFoot: false },
  ski: { label: 'Ski', speedStyle: 'speed', maxSpeed: 45, stopSpeed: 0.5, onFoot: false },
  skate: { label: 'Skate', speedStyle: 'speed', maxSpeed: 20, stopSpeed: 0.6, onFoot: false },
};

export interface LatLon { lat: number; lon: number }

export interface TrackPoint extends LatLon {
  /** Epoch milliseconds. */
  t: number;
  /** Metres above sea level, when known. */
  ele?: number | null;
  /** Horizontal accuracy in metres, when known. */
  acc?: number | null;
  hr?: number | null;
  cad?: number | null;
  pwr?: number | null;
  /**
   * Leg number. It goes up by one after every pause, so the gap between two
   * legs never counts as distance or moving time.
   */
  leg: number;
  /** Set by the recorder when the person had not moved since the previous point. */
  still?: boolean | null;
}

export type Privacy = 'private' | 'followers' | 'public';
export type ActivitySource = 'recorded' | 'imported' | 'manual';

export interface Activity {
  id: string;
  sport: Sport;
  title: string;
  notes: string;
  /** Epoch milliseconds. */
  startedAt: number;
  elapsedS: number;
  movingS: number;
  distanceM: number;
  climbM: number;
  avgHr: number | null;
  maxHr: number | null;
  maxSpeed: number | null;
  /** Perceived effort 1 to 10, entered by the person. */
  rpe: number | null;
  /** Training load score, see load.ts. */
  load: number | null;
  gearId: string | null;
  source: ActivitySource;
  privacy: Privacy;
  /** Encoded, simplified line for list thumbnails. Null when there is no track. */
  preview: string | null;
  /** Fingerprint used to skip files that were already imported. */
  importKey: string | null;
  createdAt: number;
  updatedAt: number;
}

export type Units = 'metric' | 'imperial';
