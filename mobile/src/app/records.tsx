import { router, Stack } from 'expo-router';
import { useMemo, useState } from 'react';
import { formatClimb, formatDistance, formatDuration } from '../core/format';
import { predictRaces } from '../core/predict';
import { EFFORT_DISTANCES } from '../core/stats';
import { SPORT_INFO, type Sport } from '../core/types';
import { bestEfforts, recentBest } from '../db/activities';
import { useQuery } from '../db/changes';
import { useSettings } from '../db/settings';
import { activitySummaries, biggest } from '../features/editing';
import { dayText, SPORT_OPTIONS } from '../ui/ActivityCard';
import { Button, Card, Choice, Empty, ListRow, Loading, Notice, Screen, Section, T } from '../ui/kit';

/** Efforts older than this do not say much about fitness now. */
const RECENT_MS = 120 * 24 * 3600_000;
const labelOf = (key: string) => EFFORT_DISTANCES.find((d) => d.key === key)?.label ?? key;

const Value = ({ children }: { children: string }) => <T v="figure" style={{ fontSize: 18 }}>{children}</T>;

export default function Records() {
  const { units, weekStartsMonday } = useSettings();
  const [picked, setPicked] = useState<Sport | 'all'>('all');
  const { data, error } = useQuery('records', ['activity'], async () => {
    const [efforts, all, recent] = await Promise.all([bestEfforts(), activitySummaries(), recentBest(Date.now() - RECENT_MS)]);
    return { efforts: new Map(efforts.map((e) => [e.key, e])), all, predictions: predictRaces(recent) };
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
                {data.predictions.length ? (
                  <Section title="Race predictions">
                    <Card style={{ gap: 0 }}>
                      {data.predictions.map((p) => (
                        <ListRow key={p.key} title={labelOf(p.key)} detail={p.from.key === p.key ? 'Your best in the last 4 months' : `From your ${labelOf(p.from.key)} in ${formatDuration(p.from.seconds)}`}
                          right={<Value>{formatDuration(Math.round(p.seconds / 5) * 5)}</Value>} />
                      ))}
                    </Card>
                    <T v="small" tone="faint">A rough guide from your best efforts in the last 4 months, with Riegel’s formula. It assumes you train for the distance. Efforts inside easy runs make it too slow.</T>
                  </Section>
                ) : null}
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
