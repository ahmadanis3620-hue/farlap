import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import * as Speech from 'expo-speech';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Linking, Platform, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MAX_ACCURACY_M } from '../../core/filter';
import { formatClimb, formatDuration, speedParts } from '../../core/format';
import { boundsOf, decodePolyline } from '../../core/geo';
import { KM, MILE } from '../../core/stats';
import { SPORT_INFO, SPORTS, type LatLon, type Sport, type TrackPoint } from '../../core/types';
import { useQuery } from '../../db/changes';
import { getRoute } from '../../db/library';
import { saveSettings, useSettings } from '../../db/settings';
import { routeProgress } from '../../features/routes';
import { askForNotifications } from '../../recording/permissions';
import * as recorder from '../../recording/recorder';
import { useRecorder } from '../../recording/recorder';
import { activeSeconds } from '../../recording/session';
import type { StartProblem } from '../../recording/source';
import { Button, Card, Choice, Icon, ListRow, Notice, Row, Screen, Stat, T } from '../../ui/kit';
import { LocationNotice } from '../../ui/LocationNotice';
import { MapView } from '../../ui/MapView';
import { radius, space, SPORT_ICON, useTheme } from '../../ui/theme';

/** Metres away from the planned route before warning, and how far back counts as returned. */
const OFF_ROUTE_M = 45;
const BACK_ON_ROUTE_M = 25;

export default function Go() {
  const { route: routeId } = useLocalSearchParams<{ route?: string }>();
  const active = useRecorder((s) => s.session != null);
  const recovered = useRecorder((s) => s.recovered);
  if (active && recovered) return <Recovered />;
  return active ? <Live routeId={routeId} /> : <Ready routeId={routeId} />;
}

function explain(problem: StartProblem): void {
  if (problem === 'permission') {
    Alert.alert('Location is turned off for Farlap', 'Recording needs location access. You can allow it in the phone settings.', [
      { text: 'Not now', style: 'cancel' }, { text: 'Open settings', onPress: () => void Linking.openSettings() },
    ]);
  } else if (problem === 'services_off') {
    Alert.alert('Location is off on this phone', 'Turn on location in the quick settings, then tap Start again.');
  }
}

function Ready({ routeId }: { routeId?: string }) {
  const settings = useSettings();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [here, setHere] = useState<LatLon | null>(null);
  const route = useQuery(`route:${routeId ?? ''}`, ['route'], async () => (routeId ? getRoute(routeId) : null)).data;
  const line = useMemo(() => (route ? decodePolyline(route.line) : null), [route]);

  useEffect(() => {
    let live = true;
    // Only uses permission that was already given. Opening this tab never asks.
    void Location.getForegroundPermissionsAsync().then(async (p) => {
      if (!p.granted) return;
      const l = await Location.getLastKnownPositionAsync();
      if (live && l) setHere({ lat: l.coords.latitude, lon: l.coords.longitude });
    }).catch(() => undefined);
    return () => { live = false; };
  }, []);

  const begin = async () => {
    setAsking(false);
    setBusy(true);
    try {
      await saveSettings({ locationExplained: true });
      await askForNotifications();
      explain(await recorder.start(settings.lastSport));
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
        <Choice<Sport> label="Sport" value={settings.lastSport} onChange={(v) => void saveSettings({ lastSport: v })}
          options={SPORTS.map((s) => ({ value: s, label: SPORT_INFO[s].label, icon: SPORT_ICON[s] }))} />
        <Button title={`Start ${SPORT_INFO[settings.lastSport].label.toLowerCase()}`} kind="go" icon="play" busy={busy}
          onPress={() => (settings.locationExplained ? void begin() : setAsking(true))} style={{ minHeight: 64 }} />
        {Platform.OS === 'web' ? <Notice kind="warn">In a browser, recording only works while this page is open and the screen is on. Browsers can also delete saved activities, so use this version to try Farlap, not to keep your history.</Notice> : null}
        <Card>
          <ListRow icon="pause-circle-outline" title="Auto-pause" detail={settings.autoPause ? 'On. The timer stops when you stop.' : 'Off'} onPress={() => void saveSettings({ autoPause: !settings.autoPause })} />
          <ListRow icon="account-voice" title="Spoken updates" detail={settings.voice ? `On, every ${settings.units === 'metric' ? 'kilometre' : 'mile'}` : 'Off'} onPress={() => void saveSettings({ voice: !settings.voice })} />
          {Platform.OS === 'android' ? <ListRow icon="battery-heart-outline" title="Recording stops by itself?" detail="Some phones close apps to save battery. See how to stop that." onPress={() => router.push('/battery-help' as Href)} /> : null}
          <ListRow icon="shield-account-outline" title="Safety link" detail="Let someone follow this activity live." onPress={() => router.push('/safety' as Href)} />
        </Card>
      </Screen>
      <LocationNotice visible={asking} onAccept={() => void begin()} onCancel={() => setAsking(false)} />
    </>
  );
}

/** Splits points into one line per leg, so pauses are not drawn. */
function legsOf(points: readonly TrackPoint[]): TrackPoint[][] {
  const out: TrackPoint[][] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last && last[0]!.leg === p.leg) last.push(p);
    else out.push([p]);
  }
  return out;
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

function Live({ routeId }: { routeId?: string }) {
  const { c } = useTheme();
  const inset = useSafeAreaInsets();
  const session = useRecorder((s) => s.session)!;
  const points = useRecorder((s) => s.points);
  const lastFix = useRecorder((s) => s.lastFix);
  const problem = useRecorder((s) => s.problem);
  const { units, keepAwake, voice } = useSettings();
  const now = useNow(true);
  const route = useQuery(`route:${routeId ?? ''}`, ['route'], async () => (routeId ? getRoute(routeId) : null)).data;
  const plan = useMemo(() => (route ? decodePolyline(route.line) : null), [route]);

  useEffect(() => {
    if (!keepAwake) return;
    void activateKeepAwakeAsync('recording');
    return () => { void deactivateKeepAwake('recording'); };
  }, [keepAwake]);

  const last = points[points.length - 1];
  const offRoute = useOffRoute(plan, last, voice);
  const lines = useMemo(() => [
    ...(plan ? [{ id: 'plan', pieces: [plan], dashed: true, opacity: 0.6 }] : []),
    { id: 'track', pieces: legsOf(points), color: c.go, width: 5 },
  ], [plan, points, c.go]);
  const follow = useMemo(() => (last ? { lat: last.lat, lon: last.lon } : null), [last]);

  const t = session.totals;
  const per = units === 'metric' ? KM : MILE;
  const speed = speedParts(session.phase === 'recording' ? t.speed : 0, session.sport, units);
  const average = speedParts(t.movingS > 0 ? t.distanceM / t.movingS : 0, session.sport, units);
  const paused = session.phase === 'paused';
  const waiting = !lastFix || now - lastFix.t > 15_000;
  const weak = !waiting && (lastFix.acc ?? 0) > MAX_ACCURACY_M;
  const status = paused ? 'Paused' : session.phase === 'auto_paused' ? 'Auto-paused. Move to continue.'
    : waiting ? 'Looking for GPS. The timer is running.' : weak ? 'Weak GPS. Distance waits for a better signal.' : 'Recording';
  const lapS = session.laps.length ? (now - session.laps[session.laps.length - 1]!) / 1000 : null;

  const act = (work: () => Promise<unknown>) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
    void work();
  };

  return (
    <View style={{ flex: 1, backgroundColor: c.bg, paddingTop: inset.top }}>
      <MapView label="Map of your route so far" style={{ flex: 1, minHeight: 140 }} lines={lines} follow={follow} dots={follow ? [{ id: 'me', ...follow, radius: 8 }] : []} />
      <View style={{ padding: space.l, gap: space.m, backgroundColor: c.card, borderTopLeftRadius: radius.l, borderTopRightRadius: radius.l, marginTop: -radius.l }}>
        <Row gap={space.s} style={{ justifyContent: 'center' }}>
          <Icon name={paused ? 'pause' : waiting || weak ? 'crosshairs-question' : 'crosshairs-gps'} size={18} tone={paused || waiting || weak ? 'warn' : 'go'} />
          <T v="small" tone="soft" accessibilityLiveRegion="polite">{status}</T>
        </Row>
        {problem ? <Notice kind="bad">The phone could not save the last few points. Free up some storage. Farlap keeps trying.</Notice> : null}
        {offRoute ? <Notice kind="warn">You are {Math.round(offRoute)} m away from the planned route.</Notice> : null}
        <T v="hero" center accessibilityLabel={`Time ${formatDuration(activeSeconds(session, now))}`} style={{ fontVariant: ['tabular-nums'], fontSize: 52, lineHeight: 60 }}>
          {formatDuration(Math.floor(activeSeconds(session, now)))}
        </T>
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
            <Button title="Finish" onPress={() => router.push('/finish' as Href)} style={{ flex: 1, minHeight: 60 }} />
            <Button title="Resume" kind="go" icon="play" style={{ flex: 1, minHeight: 60 }}
              onPress={() => act(async () => explain(await recorder.resume()))} />
          </Row>
        ) : (
          <Row>
            <Button title="Lap" kind="quiet" icon="flag-outline" style={{ flex: 1, minHeight: 60 }} onPress={() => act(recorder.lap)} />
            <Button title="Pause" icon="pause" style={{ flex: 1, minHeight: 60 }} onPress={() => act(recorder.pause)} />
          </Row>
        )}
      </View>
    </View>
  );
}

/** Returns the distance from the planned route while the person is off it, or null. */
function useOffRoute(plan: LatLon[] | null, last: TrackPoint | undefined, voice: boolean): number | null {
  const [away, setAway] = useState<number | null>(null);
  const state = useRef<{ off: boolean; count: number; doneM: number | undefined }>({ off: false, count: 0, doneM: undefined });
  useEffect(() => { state.current = { off: false, count: 0, doneM: undefined }; }, [plan]);
  useEffect(() => {
    if (!plan || plan.length < 2 || !last) return;
    const s = state.current;
    const p = routeProgress(plan, last, s.doneM);
    s.doneM = p.doneM;
    const limit = s.off ? BACK_ON_ROUTE_M : OFF_ROUTE_M;
    // Three points in a row, so one bad GPS reading does not cause a warning.
    s.count = p.offRouteM > limit ? s.count + 1 : 0;
    const off = s.off ? p.offRouteM > BACK_ON_ROUTE_M : s.count >= 3;
    if (off !== s.off) {
      s.off = off;
      if (voice) Speech.speak(off ? 'You have left the route.' : 'Back on the route.', { language: 'en' });
      void Haptics.notificationAsync(off ? Haptics.NotificationFeedbackType.Warning : Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    }
    setAway(off ? p.offRouteM : null);
  }, [plan, last, voice]);
  return plan ? away : null;
}

/** Shown when the app was closed in the middle of a recording. */
function Recovered() {
  const session = useRecorder((s) => s.session)!;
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
