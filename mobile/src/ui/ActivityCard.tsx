import { router } from 'expo-router';
import { memo } from 'react';
import { View } from 'react-native';
import { formatClimb, formatDistance, formatDuration, speedParts } from '../core/format';
import { SPORT_INFO, SPORTS, type Activity, type Sport, type Units } from '../core/types';
import { useSettings } from '../db/settings';
import { Card, Icon, Row, Stat, T } from './kit';
import { RouteThumb } from './RouteThumb';
import { radius, space, SPORT_ICON, useTheme } from './theme';

/** Every sport, for a Choice. */
export const SPORT_OPTIONS = SPORTS.map((s) => ({ value: s, label: SPORT_INFO[s].label, icon: SPORT_ICON[s] }));

/** Day in the phone's own style. The year is left out when it is this year. */
export function dayText(t: number): string {
  const d = new Date(t);
  return d.toLocaleDateString(undefined, {
    weekday: 'short', day: 'numeric', month: 'short', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }),
  });
}
export const timeText = (t: number): string => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

interface Figure { label: string; value: string; unit?: string }

const split = (text: string): { value: string; unit?: string } => {
  const [value, unit] = text.split(' ');
  return { value: value!, unit };
};

/** Pace or speed, named the way the sport is normally talked about. */
export function speedFigure(a: Pick<Activity, 'sport' | 'distanceM' | 'movingS'>, units: Units): Figure {
  const mps = a.movingS > 0 ? a.distanceM / a.movingS : 0;
  return { label: SPORT_INFO[a.sport].speedStyle === 'speed' ? 'Speed' : 'Pace', ...speedParts(mps, a.sport, units) };
}

/** Sports where the climb says more than the speed. */
const HILLY: ReadonlySet<Sport> = new Set(['trail_run', 'hike', 'mountain_ride', 'ski']);

function figures(a: Activity, units: Units): Figure[] {
  const time = { label: 'Time', value: formatDuration(a.movingS) };
  if (a.distanceM < 1) {
    return [time, ...(a.rpe ? [{ label: 'Effort', value: String(a.rpe), unit: 'of 10' }] : []), ...(a.load != null ? [{ label: 'Load', value: String(Math.round(a.load)) }] : [])];
  }
  const third = HILLY.has(a.sport) && a.climbM > 0 ? { label: 'Climb', ...split(formatClimb(a.climbM, units)) } : speedFigure(a, units);
  return [{ label: 'Distance', ...split(formatDistance(a.distanceM, units)) }, time, third];
}

/** One activity in a list. Memoised, because lists can hold thousands. */
export const ActivityCard = memo(function ActivityCard({ activity: a, onPress }: { activity: Activity; onPress?: () => void }) {
  const { c } = useTheme();
  const units = useSettings((s) => s.units);
  const shown = figures(a, units);
  const when = `${dayText(a.startedAt)}, ${timeText(a.startedAt)}`;
  const spoken = [a.title, SPORT_INFO[a.sport].label, when, ...shown.map((f) => `${f.label} ${f.value} ${f.unit ?? ''}`)].join(', ');
  return (
    <Card onPress={onPress ?? (() => router.push(`/activity/${a.id}`))} label={spoken}>
      <Row>
        <View style={{ width: 64, height: 64, borderRadius: radius.m, backgroundColor: c.sunken, alignItems: 'center', justifyContent: 'center' }}>
          {a.preview ? <RouteThumb line={a.preview} size={60} /> : <Icon name={SPORT_ICON[a.sport]} size={28} tone="brand" />}
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <T v="heading" numberOfLines={2}>{a.title}</T>
          <Row gap={space.xs}>
            <Icon name={SPORT_ICON[a.sport]} size={16} tone="soft" />
            <T v="small" tone="soft" numberOfLines={1} style={{ flex: 1 }}>{when}</T>
          </Row>
        </View>
      </Row>
      <Row wrap>{shown.map((f) => <Stat key={f.label} {...f} />)}</Row>
    </Card>
  );
});
