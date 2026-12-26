import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import * as Speech from 'expo-speech';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, Linking, Platform, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MAX_ACCURACY_M } from '../../core/filter';
import { formatClimb, formatDuration, speedParts } from '../../core/format';
import { boundsOf, decodePolyline } from '../../core/geo';
import { KM, MILE } from '../../core/stats';
import { findWorkout } from '../../core/plans';
import { SPORT_INFO, SPORTS, type LatLon, type Sport, type TrackPoint, type Units } from '../../core/types';
import { predictRaces } from '../../core/predict';
import { EFFORT_INFO, isDone, leftInStep, pacesFrom5k, sayDistance, sportForWorkout, stepText, WORKOUT_SPORTS, workoutSummary, type Paces, type WorkoutState } from '../../core/workout';
import { recentBest } from '../../db/activities';
import { isSocialAvailable } from '../../backend/client';
import { useQuery } from '../../db/changes';
import { getRoute } from '../../db/library';
import { saveSettings, useSettings, type VoiceEvery } from '../../db/settings';
import { routeProgress } from '../../features/routes';
import { askForNotifications } from '../../recording/permissions';
import * as recorder from '../../recording/recorder';
import { useRecorder } from '../../recording/recorder';
import { activeSeconds, lapSeconds, type Session } from '../../recording/session';
import { useShown } from '../../recording/shown';
import { hasLocationPermission, type StartProblem } from '../../recording/source';
import { Button, Card, Choice, Icon, ListRow, Notice, Row, Screen, Stat, T } from '../../ui/kit';
import { LocationNotice } from '../../ui/LocationNotice';
import { MapView } from '../../ui/MapView';
import { radius, space, SPORT_ICON, useTheme } from '../../ui/theme';

/** Metres away from the planned route before warning, and how far back counts as returned. */
const OFF_ROUTE_M = 45;
const BACK_ON_ROUTE_M = 25;

export default function Go() {
  const { route: routeId, workout: workoutId } = useLocalSearchParams<{ route?: string; workout?: string }>();
  // Read from the copy that stands still while the app is in the background. See recording/shown.ts.
  const session = useShown((s) => s.session);
  const recovered = useShown((s) => s.recovered);
  if (session && recovered) return <Recovered session={session} />;
  return session ? <Live routeId={routeId} session={session} /> : <Ready routeId={routeId} workoutId={workoutId} />;
}

const openSettings = () => void Linking.openSettings();
/** Notes in the log that a button was touched, so a tap that never becomes a press can be traced. */
const touched = (button: string) => console.info(`Go: ${button} touched`);

function explain(problem: StartProblem): void {
  if (problem === 'permission') {
    Alert.alert('Location is turned off for Farlap', 'Recording needs location access. You can allow it in the phone settings.', [
      { text: 'Not now', style: 'cancel' }, { text: 'Open settings', onPress: openSettings },
    ]);
  } else if (problem === 'approximate') {
    Alert.alert('Precise location is off', 'Farlap can only record a route with precise location. You can turn it on in the phone settings, then try again.', [
      { text: 'Not now', style: 'cancel' }, { text: 'Open settings', onPress: openSettings },
    ]);
  } else if (problem === 'services_off') {
    Alert.alert('Location is off on this phone', 'Turn on location in the quick settings, then tap Start again.');
  }
}

function Ready({ routeId, workoutId }: { routeId?: string; workoutId?: string }) {
  const settings = useSettings();
  const workout = workoutId ? findWorkout(workoutId) : null;
  // A guided workout is always recorded as a run, whatever was recorded last.
  const sport = workout ? sportForWorkout(settings.lastSport) : settings.lastSport;
  const [asking, setAsking] = useState(false);
  const [counting, setCounting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [here, setHere] = useState<LatLon | null>(null);
  const route = useQuery(`route:${routeId ?? ''}`, ['route'], async () => (routeId ? getRoute(routeId) : null)).data;
  const line = useMemo(() => (route ? decodePolyline(route.line) : null), [route]);

  useEffect(() => {
    let live = true;
    // Only uses permission that was already given. Opening this tab never asks.
    void hasLocationPermission().then(async (ok) => {
      if (!ok) return;
      const l = await Location.getLastKnownPositionAsync();
      if (live && l) setHere({ lat: l.coords.latitude, lon: l.coords.longitude });
    }).catch(() => undefined);
    return () => { live = false; };
  }, []);

  const go = () => {
    setAsking(false);
    if (settings.countdown) setCounting(true);
    else void begin();
  };

  const begin = async () => {
    setAsking(false);
    setBusy(true);
    try {
      await saveSettings({ locationExplained: true });
      await askForNotifications();
      explain(await recorder.start(sport, workout, workout ? await pacesNow(sport) : null));
      if (workout) router.setParams({ workout: undefined });
    } catch (e) {
      Alert.alert('Recording could not start', `Nothing was lost. Try again in a moment. (${e instanceof Error ? e.message : String(e)})`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Screen top>
        <T v="title" accessibilityRole="header">Ready when you are</T>
        <MapView label={route ? `Map of ${route.name}` : 'Map of where you are'} style={{ height: 220, borderRadius: radius.l }}
          fit={line ? boundsOf(line) : null} fitKey={route?.id ?? ''} follow={line ? null : here}
          lines={line ? [{ id: 'plan', pieces: [line], dashed: true }] : []} dots={here ? [{ id: 'me', ...here }] : []} />
        {route ? (
          <ListRow icon="map-marker-path" title={`Following ${route.name}`} detail="You will hear a warning if you leave it."
            right={<Button title="Remove" kind="quiet" onPress={() => router.setParams({ route: undefined })} />} />
        ) : null}
        {workout ? (
          <ListRow icon="timer-outline" title={workout.title} detail={`${workoutSummary(workout.steps, settings.units)}. Each step is said out loud.`}
            right={<Button title="Remove" kind="quiet" onPress={() => router.setParams({ workout: undefined })} />} />
        ) : (
          <ListRow icon="timer-outline" title="Guided workout" detail={settings.plan ? 'Your plan, intervals and more' : 'Run and walk, intervals, training plans'}
            onPress={() => router.push('/workouts' as Href)} />
        )}
        <Choice<Sport> label="Sport" value={sport} onChange={(v) => void saveSettings({ lastSport: v })}
          options={(workout ? WORKOUT_SPORTS : SPORTS).map((s) => ({ value: s, label: SPORT_INFO[s].label, icon: SPORT_ICON[s] }))} />
        <Button title={`Start ${SPORT_INFO[sport].label.toLowerCase()}`} kind="go" icon="play" busy={busy}
          onPress={() => (settings.locationExplained ? go() : setAsking(true))} style={{ minHeight: 64 }} />
        {Platform.OS === 'web' ? <Notice kind="warn">In a browser, recording only works while this page is open and the screen is on. Browsers can also delete saved activities, so use this version to try Farlap, not to keep your history.</Notice> : null}
        <Card>
          <ListRow icon="pause-circle-outline" title="Auto-pause" detail={settings.autoPause ? 'On. The timer stops when you stop.' : 'Off'} onPress={() => void saveSettings({ autoPause: !settings.autoPause })} />
          <ListRow icon="account-voice" title="Spoken updates" detail={settings.voice ? `On, ${VOICE_TEXT[settings.voiceEvery](settings.units)}` : 'Off'} onPress={() => void saveSettings({ voice: !settings.voice })} />
          {Platform.OS === 'android' ? <ListRow icon="battery-heart-outline" title="Recording stops by itself?" detail="Some phones close apps to save battery. See how to stop that." onPress={() => router.push('/battery-help' as Href)} /> : null}
          {isSocialAvailable() ? <ListRow icon="shield-account-outline" title="Safety link" detail="Let someone follow this activity live." onPress={() => router.push('/safety' as Href)} /> : null}
        </Card>
      </Screen>
      <LocationNotice visible={asking} onAccept={go} onCancel={() => setAsking(false)} />
      {counting ? (
        <Countdown speak={settings.voice || settings.stepVoice} onCancel={() => setCounting(false)}
          onDone={() => { setCounting(false); void begin(); }} />
      ) : null}
    </>
  );
}

/** Paces to aim for in a run workout, from the predicted 5 km of the last four months. */
async function pacesNow(sport: Sport): Promise<Paces | null> {
  if (sport !== 'run' && sport !== 'trail_run') return null;
  try {
    const five = predictRaces(await recentBest(Date.now() - 120 * 24 * 3600_000)).find((p) => p.key === '5k');
    return five ? pacesFrom5k(five.seconds) : null;
  } catch {
    return null;
  }
}

const VOICE_TEXT: Record<VoiceEvery, (u: Units) => string> = {
  split: (u) => `every ${u === 'metric' ? 'kilometre' : 'mile'}`,
  half: (u) => `every half ${u === 'metric' ? 'kilometre' : 'mile'}`,
  min5: () => 'every 5 minutes',
  min10: () => 'every 10 minutes',
};

/** Big numbers over the whole screen, one a second, then the recording starts. */
function Countdown({ speak, onDone, onCancel }: { speak: boolean; onDone: () => void; onCancel: () => void }) {
  const { c } = useTheme();
  const [count, setCount] = useState(3);
  const done = useRef(onDone);
  useEffect(() => { done.current = onDone; });
  useEffect(() => {
    if (speak) Speech.speak(String(count), { language: 'en' });
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    const id = setTimeout(() => (count > 1 ? setCount(count - 1) : done.current()), 1000);
    return () => clearTimeout(id);
  }, [count, speak]);
  return (
    <View accessibilityViewIsModal style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: c.bg, alignItems: 'center', justifyContent: 'center', gap: space.l }}>
      <T tone="soft">Starting in</T>
      <T v="hero" accessibilityLiveRegion="assertive" style={{ fontSize: 120, lineHeight: 132, fontVariant: ['tabular-nums'] }}>{String(count)}</T>
      <Button title="Cancel" kind="quiet" onPress={onCancel} />
    </View>
  );
}

function useNow(running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, [running]);
  return now;
}

/** Why no route is being recorded, with a way to fix it. */
function LocationProblem() {
  const location = useShown((s) => s.location);
  if (location !== 'permission' && location !== 'approximate') return null;
  return (
    <View style={{ gap: space.s }}>
      <Notice kind="bad">
        {location === 'permission'
          ? 'Location is turned off for Farlap, so no route is being recorded. The timer is still running.'
          : 'Precise location is off, so no route can be recorded. The timer is still running.'}
      </Notice>
      <Button title="Open settings" kind="quiet" icon="cog-outline" style={{ minHeight: 40 }} onPress={openSettings} />
    </View>
  );
}

function Live({ routeId, session }: { routeId?: string; session: Session }) {
  const { c } = useTheme();
  const inset = useSafeAreaInsets();
  const open = useShown((s) => s.open);
  const trail = useShown((s) => s.trail);
  const last = useShown((s) => s.last);
  const lastFix = useShown((s) => s.lastFix);
  const lastFixAt = useShown((s) => s.lastFixAt);
  const problem = useShown((s) => s.problem);
  const { units, keepAwake } = useSettings();
  // Nothing on this screen changes while the app is in the background.
  const now = useNow(open);
  const route = useQuery(`route:${routeId ?? ''}`, ['route'], async () => (routeId ? getRoute(routeId) : null)).data;
  const plan = useMemo(() => (route ? decodePolyline(route.line) : null), [route]);

  useEffect(() => {
    if (!keepAwake) return;
    void activateKeepAwakeAsync('recording');
    return () => { void deactivateKeepAwake('recording'); };
  }, [keepAwake]);
  useEffect(() => { void recorder.checkLocation().catch(() => undefined); }, []);

  const offRoute = useOffRoute(plan);
  // The older part of the route reaches the map once per hundred points, the newest part with every point.
  const lines = useMemo(() => [
    ...(plan ? [{ id: 'plan', pieces: [plan], dashed: true, opacity: 0.6 }] : []),
    { id: 'track', pieces: trail.head, color: c.go, width: 5 },
  ], [plan, trail.head, c.go]);
  const liveLines = useMemo(() => [{ id: 'track-new', pieces: trail.tail, color: c.go, width: 5 }], [trail.tail, c.go]);
  const follow = useMemo(() => (last ? { lat: last.lat, lon: last.lon } : null), [last]);
  const dots = useMemo(() => (follow ? [{ id: 'me', ...follow, radius: 8 }] : []), [follow]);

  const t = session.totals;
  const per = units === 'metric' ? KM : MILE;
  const speed = speedParts(session.phase === 'recording' ? t.speed : 0, session.sport, units);
  const average = speedParts(t.movingS > 0 ? t.distanceM / t.movingS : 0, session.sport, units);
  const paused = session.phase === 'paused';
  // Judged by when the last fix arrived, so a phone clock that is off does not matter.
  const waiting = lastFixAt == null || now - lastFixAt > 15_000;
  const weak = !waiting && (lastFix?.acc ?? 0) > MAX_ACCURACY_M;
  const status = paused ? 'Paused' : session.phase === 'auto_paused' ? 'Auto-paused. Move to continue.'
    : waiting ? 'Looking for GPS. The timer is running.' : weak ? 'Weak GPS. Distance waits for a better signal.' : 'Recording';
  const lapS = lapSeconds(session, now);

  const act = (work: () => Promise<unknown>) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
    void work().catch((e: unknown) => Alert.alert('That did not work', `Try again in a moment. (${e instanceof Error ? e.message : String(e)})`));
  };

  return (
    <View style={{ flex: 1, backgroundColor: c.bg, paddingTop: inset.top }}>
      <MapView label="Map of your route so far" style={{ flex: 1, minHeight: 140 }} lines={lines} liveLines={liveLines} follow={follow} dots={dots} />
      <View style={{ padding: space.l, gap: space.m, backgroundColor: c.card, borderTopLeftRadius: radius.l, borderTopRightRadius: radius.l, marginTop: -radius.l }}>
        <Row gap={space.s} style={{ justifyContent: 'center' }}>
          <Icon name={paused ? 'pause' : waiting || weak ? 'crosshairs-question' : 'crosshairs-gps'} size={18} tone={paused || waiting || weak ? 'warn' : 'go'} />
          <T v="small" tone="soft" accessibilityLiveRegion="polite">{status}</T>
        </Row>
        {problem ? <Notice kind="bad">The phone could not save the last few points. Free up some storage. Farlap keeps trying.</Notice> : null}
        <LocationProblem />
        {offRoute ? <Notice kind="warn">You are {Math.round(offRoute)} m away from the planned route.</Notice> : null}
        <T v="hero" center accessibilityLabel={`Time ${formatDuration(activeSeconds(session, now))}`} style={{ fontVariant: ['tabular-nums'], fontSize: 52, lineHeight: 60 }}>
          {formatDuration(Math.floor(activeSeconds(session, now)))}
        </T>
        {session.workout ? <WorkoutNow w={session.workout} movingS={t.movingS} distanceM={t.distanceM} /> : null}
        <Row wrap>
          <Stat big label="Distance" value={(t.distanceM / per).toFixed(2)} unit={units === 'metric' ? 'km' : 'mi'} />
          <Stat big label={SPORT_INFO[session.sport].speedStyle === 'speed' ? 'Speed' : 'Pace'} value={speed.value} unit={speed.unit} />
        </Row>
        <Row wrap>
          <Stat label="Average" value={average.value} unit={average.unit} />
          <Stat label="Climb" value={formatClimb(t.climbM, units)} />
          {lapS != null ? <Stat label={`Lap ${session.laps.length + 1}`} value={formatDuration(Math.floor(lapS))} /> : null}
        </Row>
        {paused ? (
          <Row>
            <Button title="Finish" onPressIn={() => touched('Finish')} onPress={() => router.push('/finish' as Href)} style={{ flex: 1, minHeight: 60 }} />
            <Button title="Resume" kind="go" icon="play" style={{ flex: 1, minHeight: 60 }}
              onPress={() => act(async () => explain(await recorder.resume()))} />
          </Row>
        ) : (
          <Row>
            <Button title="Lap" kind="quiet" icon="flag-outline" style={{ flex: 1, minHeight: 60 }} onPress={() => act(recorder.lap)} />
            <Button title="Pause" icon="pause" style={{ flex: 1, minHeight: 60 }} onPressIn={() => touched('Pause')} onPress={() => act(recorder.pause)} />
          </Row>
        )}
        {isSocialAvailable() ? (
          <Button title="Safety link" kind="quiet" icon="shield-account-outline" style={{ minHeight: 40 }} onPress={() => router.push('/safety' as Href)} />
        ) : null}
      </View>
    </View>
  );
}

const paceText = (secPerKm: number, units: Units) => `${formatDuration(units === 'metric' ? secPerKm : secPerKm * 1.609344)} /${units === 'metric' ? 'km' : 'mi'}`;

/** The step of the guided workout now, what is left of it, and what comes next. */
function WorkoutNow({ w, movingS, distanceM }: { w: WorkoutState; movingS: number; distanceM: number }) {
  const { c } = useTheme();
  const { units } = useSettings();
  const steps = w.workout.steps;
  if (isDone(w)) {
    return (
      <Row gap={space.s} style={{ justifyContent: 'center' }}>
        <Icon name="check-circle" size={20} tone="go" />
        <T v="heading">Workout done. Keep going or finish.</T>
      </Row>
    );
  }
  const step = steps[w.index]!;
  const left = leftInStep(w, movingS, distanceM);
  const leftText = left.seconds != null ? formatDuration(Math.ceil(left.seconds)) : sayDistance(left.metres ?? 0, units).replace(/kilometres?/, 'km').replace(/metres?/, 'm').replace(/miles?/, 'mi').replace(/yards?/, 'yd');
  const next = steps[w.index + 1];
  const what = step.part === 'warmup' ? `Warm-up, ${EFFORT_INFO[step.effort].label.toLowerCase()}` : step.part === 'cooldown' ? `Cool-down, ${EFFORT_INFO[step.effort].label.toLowerCase()}` : EFFORT_INFO[step.effort].label;
  const share = step.seconds != null ? 1 - (left.seconds ?? 0) / step.seconds : 1 - (left.metres ?? 0) / (step.metres ?? 1);
  return (
    <View accessible accessibilityLabel={`Step ${w.index + 1} of ${steps.length}. ${what}. ${leftText} left.`} style={{ gap: space.xs, padding: space.m, borderRadius: radius.m, backgroundColor: c.sunken }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <T v="small" tone="soft">{`Step ${w.index + 1} of ${steps.length}`}</T>
        <T v="small" tone="soft">{w.paces?.[step.effort] ? `Aim for ${paceText(w.paces[step.effort]!, units)}` : EFFORT_INFO[step.effort].hint}</T>
      </Row>
      <Row style={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
        <T v="heading">{what}</T>
        <T v="heading" style={{ fontVariant: ['tabular-nums'] }}>{`${leftText} left`}</T>
      </Row>
      <View style={{ height: 6, borderRadius: radius.full, backgroundColor: c.line, overflow: 'hidden' }}>
        <View style={{ width: `${Math.min(100, Math.max(0, share * 100))}%`, height: '100%', backgroundColor: step.effort === 'walk' ? c.brand : c.go }} />
      </View>
      {next ? <T v="small" tone="soft">{`Then: ${stepText(next, units).replace(/\.$/, '')}`}</T> : <T v="small" tone="soft">Last step</T>}
    </View>
  );
}

/**
 * Returns the distance from the planned route while the person is off it, or null.
 * It follows the recorder directly, so the spoken warning also comes with the
 * screen off, but it only changes the screen while the app is open.
 */
function useOffRoute(plan: LatLon[] | null): number | null {
  const [away, setAway] = useState<number | null>(null);
  useEffect(() => {
    if (!plan || plan.length < 2) return;
    const s = { off: false, count: 0, doneM: undefined as number | undefined, away: null as number | null };
    const before = useRecorder.getState().points;
    let seen: TrackPoint | undefined = before[before.length - 1];
    const show = () => { if (AppState.currentState === 'active') setAway(s.away); };
    const check = (last: TrackPoint) => {
      const p = routeProgress(plan, last, s.doneM);
      s.doneM = p.doneM;
      const limit = s.off ? BACK_ON_ROUTE_M : OFF_ROUTE_M;
      // Three points in a row, so one bad GPS reading does not cause a warning.
      s.count = p.offRouteM > limit ? s.count + 1 : 0;
      const off = s.off ? p.offRouteM > BACK_ON_ROUTE_M : s.count >= 3;
      if (off !== s.off) {
        s.off = off;
        if (useSettings.getState().voice) Speech.speak(off ? 'You have left the route.' : 'Back on the route.', { language: 'en' });
        void Haptics.notificationAsync(off ? Haptics.NotificationFeedbackType.Warning : Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      }
      s.away = off ? p.offRouteM : null;
      show();
    };
    const stopPoints = useRecorder.subscribe((r) => {
      const last = r.points[r.points.length - 1];
      if (!last || last === seen) return;
      seen = last;
      check(last);
    });
    const stopApp = AppState.addEventListener('change', show);
    return () => {
      stopPoints();
      stopApp.remove();
    };
  }, [plan]);
  return plan ? away : null;
}

/** Shown when the app was closed in the middle of a recording. */
function Recovered({ session }: { session: Session }) {
  const { units } = useSettings();
  const per = units === 'metric' ? KM : MILE;
  return (
    <Screen top>
      <T v="title" accessibilityRole="header">Your recording was interrupted</T>
      <T tone="soft">The phone closed Farlap while you were recording. Everything up to that moment is safe.</T>
      <Card>
        <T v="heading">{SPORT_INFO[session.sport].label}</T>
        <Row wrap>
          <Stat label="Distance" value={(session.totals.distanceM / per).toFixed(2)} unit={units === 'metric' ? 'km' : 'mi'} />
          <Stat label="Moving time" value={formatDuration(session.totals.movingS)} />
        </Row>
      </Card>
      <Button title="Continue recording" kind="go" icon="play" onPress={() => void recorder.resume().then(explain)} />
      <Button title="Finish and save" onPress={() => router.push('/finish' as Href)} />
      {Platform.OS === 'android' ? <ListRow icon="battery-heart-outline" title="Stop this from happening again" detail="Change one battery setting" onPress={() => router.push('/battery-help' as Href)} /> : null}
    </Screen>
  );
}
