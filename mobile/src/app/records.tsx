import { router, Stack } from 'expo-router';
import { useMemo, useState } from 'react';
import { formatClimb, formatDistance, formatDuration } from '../core/format';
import { EFFORT_DISTANCES } from '../core/stats';
import { SPORT_INFO, type Sport } from '../core/types';
import { bestEfforts } from '../db/activities';
import { useQuery } from '../db/changes';
import { useSettings } from '../db/settings';
import { activitySummaries, biggest } from '../features/editing';
import { dayText, SPORT_OPTIONS } from '../ui/ActivityCard';
import { Button, Card, Choice, Empty, ListRow, Loading, Notice, Screen, Section, T } from '../ui/kit';

const Value = ({ children }: { children: string }) => <T v="figure" style={{ fontSize: 18 }}>{children}</T>;

export default function Records() {
  const { units, weekStartsMonday } = useSettings();
  const [picked, setPicked] = useState<Sport | 'all'>('all');
  const { data, error } = useQuery('records', ['activity'], async () => {
    const [efforts, all] = await Promise.all([bestEfforts(), activitySummaries()]);
    return { efforts: new Map(efforts.map((e) => [e.key, e])), all };
  });
  const present = useMemo(() => {
    const used = new Set(data?.all.map((a) => a.sport));
    return SPORT_OPTIONS.filter((o) => used.has(o.value));
  }, [data]);
  // The last activity of the chosen sport may have been deleted meanwhile.
  const sport = present.some((o) => o.value === picked) ? picked : 'all';
  const top = useMemo(
    () => biggest((data?.all ?? []).filter((a) => sport === 'all' || a.sport === sport), weekStartsMonday),
    [data, sport, weekStartsMonday],
  );

  return (
    <>
      <Stack.Screen options={{ title: 'Records' }} />
      <Screen>
        {error ? <Notice kind="bad">Your records could not be read. Close the app and open it again.</Notice>
          : !data ? <Loading />
            : !data.all.length ? (
              <Empty icon="trophy-outline" title="No records yet" body="Your best times and biggest days show up here after your first activity."
                action={<Button title="Record an activity" onPress={() => router.navigate('/go')} />} />
            ) : (
              <>
                <Section title="Fastest on foot">
                  <Card style={{ gap: 0 }}>
                    {EFFORT_DISTANCES.map(({ key, label }) => {
                      const e = data.efforts.get(key);
                      return e ? (
                        <ListRow key={key} title={label} detail={`${dayText(e.startedAt)}, ${e.title}`} right={<Value>{formatDuration(e.seconds)}</Value>} onPress={() => router.push(`/activity/${e.activityId}`)} />
                      ) : <ListRow key={key} title={label} detail="Not yet" />;
                    })}
                  </Card>
                  <T v="small" tone="faint">Measured by GPS anywhere inside a run, walk, or hike. Clock time counts, pauses included.</T>
                </Section>
                <Section title="Biggest">
                  {present.length > 1 ? <Choice<Sport | 'all'> label="Sport" value={sport} onChange={setPicked} options={[{ value: 'all', label: 'All sports' }, ...present]} /> : null}
                  <Card style={{ gap: 0 }}>
                    {top.longest ? <ListRow icon="map-marker-distance" title="Longest" detail={`${dayText(top.longest.startedAt)}, ${SPORT_INFO[top.longest.sport].label.toLowerCase()}`} right={<Value>{formatDistance(top.longest.distanceM, units)}</Value>} onPress={() => router.push(`/activity/${top.longest!.id}`)} />
                      : <ListRow icon="map-marker-distance" title="Longest" detail="No distance recorded yet" />}
                    {top.climb ? <ListRow icon="image-filter-hdr" title="Biggest climb" detail={`${dayText(top.climb.startedAt)}, ${SPORT_INFO[top.climb.sport].label.toLowerCase()}`} right={<Value>{formatClimb(top.climb.climbM, units)}</Value>} onPress={() => router.push(`/activity/${top.climb!.id}`)} />
                      : <ListRow icon="image-filter-hdr" title="Biggest climb" detail="No climb recorded yet" />}
                    {top.week ? <ListRow icon="calendar-range" title="Most in a week" detail={`Week of ${dayText(top.week.start)}`} right={<Value>{formatDistance(top.week.distanceM, units)}</Value>} /> : null}
                  </Card>
                </Section>
              </>
            )}
      </Screen>
    </>
  );
}
