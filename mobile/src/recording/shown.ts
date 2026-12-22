import { AppState } from 'react-native';
import { create } from 'zustand';
import type { TrackPoint } from '../core/types';
import { useRecorder, type RecorderState } from './recorder';
import { trailOf, type Trail } from './trail';

/**
 * What the recording screen shows: a copy of the recorder that follows it only
 * while the app is open.
 *
 * Android does not draw while the app is in the background, but it keeps every
 * screen update in memory until it is opened again, and on the recording screen
 * each update carries part of the route for the map. Over a few hours that is
 * enough for Android to close the app. So nothing changes on screen while nobody
 * can see it, and the latest state is taken as soon as the app is open again.
 */
export interface Shown extends Pick<RecorderState, 'session' | 'recovered' | 'lastFix' | 'lastFixAt' | 'problem' | 'location'> {
  open: boolean;
  /** The route, split so the map is sent only its newest part with each point. */
  trail: Trail;
  /** The newest stored point. */
  last: TrackPoint | undefined;
}

const isOpen = (): boolean => AppState.currentState === 'active';

let points: readonly TrackPoint[] | null = null;
let trail: Trail = trailOf([], null);

function take(): Omit<Shown, 'open'> {
  const r = useRecorder.getState();
  if (r.points !== points) {
    points = r.points;
    trail = trailOf(r.points, trail);
  }
  return {
    session: r.session, recovered: r.recovered, lastFix: r.lastFix, lastFixAt: r.lastFixAt, problem: r.problem,
    location: r.location, trail, last: r.points[r.points.length - 1],
  };
}

export const useShown = create<Shown>(() => ({ open: isOpen(), ...take() }));

useRecorder.subscribe(() => {
  if (isOpen()) useShown.setState(take());
});
AppState.addEventListener('change', () => {
  const open = isOpen();
  useShown.setState(open ? { open, ...take() } : { open });
});
