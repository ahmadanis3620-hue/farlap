import { router, Stack, type Href } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useState } from 'react';
import { useSession } from '../backend/auth';
import { BRAND } from '../config/brand';
import { formatClimb } from '../core/format';
import type { Privacy, Units } from '../core/types';
import { bump, useQuery } from '../db/changes';
import { listZones } from '../db/library';
import { saveSettings, useSettings, type Settings, type VoiceEvery } from '../db/settings';
import { exportEverything } from '../features/exporting';
import { healthAvailable, healthWords } from '../features/health';
import { SIZES_M } from '../db/spots';
import { countEverything, LinkStillVisible, wipeEverything } from '../features/wipe';
import { useRecorder } from '../recording/recorder';
import { Button, Card, Choice, Field, ListRow, Notice, Row, Screen, Section, SwitchRow, T } from '../ui/kit';
import { BackupRows } from '../ui/backup';
import { askToShowMore } from '../ui/share';
import { linkLeftOn } from '../ui/social';

const TRIMS = [0, ...SIZES_M];
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function SettingsScreen() {
  const s = useSettings();
  const session = useSession();
  const zones = useQuery('zones', ['zone'], listZones).data;
  const [problem, setProblem] = useState<string | null>(null);

  const save = (patch: Partial<Settings>) => {
    setProblem(null);
    saveSettings(patch).catch((e: unknown) => setProblem(`This setting may be lost when you close the app. Free up some space on the phone, then change it again. (${message(e)})`));
  };

  const hideEnds = async (trimM: number) => {
    setProblem(null);
    try {
      await saveSettings({ trimM });
      // Hiding more also applies to what is already online.
      bump('zone');
      await askToShowMore();
    } catch (e) {
      setProblem(`This setting may be lost when you close the app. Free up some space on the phone, then change it again. (${message(e)})`);
    }
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Settings' }} />
      {problem ? <Notice kind="bad">{problem}</Notice> : null}

      <Section title="Units and dates">
        <Card>
          <T>Screens</T>
          <Choice<Settings['appearance']> label="Screens" value={s.appearance} onChange={(appearance) => save({ appearance })}
            options={[{ value: 'system', label: 'Like the phone' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} />
          <T>Distances in</T>
          <Choice<Units> label="Distances in" value={s.units} onChange={(units) => save({ units })}
            options={[{ value: 'metric', label: 'Kilometres' }, { value: 'imperial', label: 'Miles' }]} />
          <T>Weeks start on</T>
          <Choice<'mon' | 'sun'> label="Weeks start on" value={s.weekStartsMonday ? 'mon' : 'sun'} onChange={(v) => save({ weekStartsMonday: v === 'mon' })}
            options={[{ value: 'mon', label: 'Monday' }, { value: 'sun', label: 'Sunday' }]} />
        </Card>
      </Section>

      <Section title="While recording">
        <Card>
          <SwitchRow title="Auto-pause" detail="Stops the timer when you stop. Changes apply to your next recording." value={s.autoPause} onChange={(autoPause) => save({ autoPause })} />
          <SwitchRow title="Spoken updates" detail="Says your distance, time and pace as you go" value={s.voice} onChange={(voice) => save({ voice })} />
          {s.voice ? (
            <Choice<VoiceEvery> label="Spoken updates come" value={s.voiceEvery} onChange={(voiceEvery) => save({ voiceEvery })}
              options={[
                { value: 'split', label: s.units === 'metric' ? 'Every km' : 'Every mile' },
                { value: 'half', label: s.units === 'metric' ? 'Every ½ km' : 'Every ½ mile' },
                { value: 'min5', label: 'Every 5 min' },
                { value: 'min10', label: 'Every 10 min' },
              ]} />
          ) : null}
          <SwitchRow title="Count down before starting" detail="3, 2, 1, so you can put the phone away first" value={s.countdown} onChange={(countdown) => save({ countdown })} />
          <SwitchRow title="Say each workout step" detail="In a guided workout, says when to run, walk or speed up" value={s.stepVoice} onChange={(stepVoice) => save({ stepVoice })} />
          <SwitchRow title="Keep the screen on" detail="Easier to read, but uses more battery" value={s.keepAwake} onChange={(keepAwake) => save({ keepAwake })} />
          <ListRow icon="battery-heart-outline" title="Keep recording going" detail="If your phone stops recordings by itself" onPress={() => router.push('/battery-help' as Href)} />
        </Card>
      </Section>

      <Section title="Privacy">
        <Card>
          <T>Who can see new activities</T>
          <Choice<Privacy> label="Who can see new activities" value={s.defaultPrivacy} onChange={(defaultPrivacy) => save({ defaultPrivacy })}
            options={[{ value: 'private', label: 'Only you' }, { value: 'followers', label: 'Followers' }, { value: 'public', label: 'Everyone' }]} />
          <T v="small" tone="soft">You can change this for each activity. Without an account, everything stays on this phone.</T>
          <T>Hide the start and end</T>
          <Choice<number> label="Hide the start and end" value={s.trimM} onChange={(trimM) => void hideEnds(trimM)}
            options={TRIMS.map((m) => ({ value: m, label: m ? formatClimb(m, s.units) : 'Off' }))} />
          <T v="small" tone="soft">The first and last part of a shared route are removed on this phone, so nobody sees where you set off or stopped. Others then see a slightly different distance, time, and climb, because the exact numbers would give away the hidden part.</T>
          <T v="small" tone="soft">Hiding more also applies to activities you already shared. Before those show more, we ask you.</T>
          <ListRow icon="shield-home-outline" title="Private places" detail={zones?.length ? (zones.length === 1 ? '1 place' : `${zones.length} places`) : 'Hide routes near home or work'}
            onPress={() => router.push('/private-places' as Href)} />
        </Card>
      </Section>

      <HeartRate onSave={save} />
      <YourData />

      <Section title="More">
        <Card>
          {session.status === 'off' ? null : (
            <ListRow icon="account-circle-outline" title={session.userId ? 'Your profile' : 'Account'} detail={session.email ?? 'Optional. For following people, Crews and Quests.'}
              onPress={() => router.push((session.status === 'signed_out' ? '/sign-in' : '/account') as Href)} />
          )}
          <ListRow icon="message-text-outline" title="Send feedback" detail="What went wrong, or what is missing"
            onPress={() => void WebBrowser.openBrowserAsync(BRAND.feedbackUrl).catch(() => undefined)} />
          <ListRow icon="information-outline" title="About" detail="Version, privacy, terms and credits" onPress={() => router.push('/about' as Href)} />
        </Card>
      </Section>

      <DeleteAll />
    </Screen>
  );
}

/** Empty is allowed and means not known. Anything else must be a believable whole number. */
function readBeats(text: string, min: number, max: number): { value: number | null; error: string | null } {
  if (!text.trim()) return { value: null, error: null };
  const value = Number(text);
  return Number.isInteger(value) && value >= min && value <= max ? { value, error: null } : { value: null, error: `Use a whole number from ${min} to ${max}.` };
}

function HeartRate({ onSave }: { onSave: (patch: Partial<Settings>) => void }) {
  const saved = useSettings();
  const [max, setMax] = useState(saved.maxHr?.toString() ?? '');
  const [rest, setRest] = useState(saved.restHr?.toString() ?? '');
  const [left, setLeft] = useState(false);

  const read = (maxText: string, restText: string) => {
    const m = readBeats(maxText, 100, 240);
    const r = readBeats(restText, 25, 110);
    const close = m.value && r.value && m.value - r.value < 30 ? 'The highest must be at least 30 above the resting value.' : null;
    return { m, r, maxError: m.error ?? close };
  };
  // Saved while typing, because leaving the screen does not always end the edit first.
  const change = (maxText: string, restText: string) => {
    setMax(maxText);
    setRest(restText);
    const next = read(maxText, restText);
    if (!next.maxError && !next.r.error) onSave({ maxHr: next.m.value, restHr: next.r.value });
  };
  const now = read(max, rest);

  return (
    <Section title="Heart rate">
      <Card>
        <T v="small" tone="soft">Used to work out Load for activities with heart rate. Leave these empty if you do not know them.</T>
        <Field label="Highest (beats per minute)" value={max} onChangeText={(v) => change(v, rest)} keyboardType="number-pad" maxLength={3} placeholder="185"
          onFocus={() => setLeft(false)} onBlur={() => setLeft(true)} error={left ? now.maxError : null} />
        <Field label="Resting (beats per minute)" value={rest} onChangeText={(v) => change(max, v)} keyboardType="number-pad" maxLength={3} placeholder="60"
          onFocus={() => setLeft(false)} onBlur={() => setLeft(true)} error={left ? now.r.error : null} />
      </Card>
    </Section>
  );
}

function YourData() {
  const healthSave = useSettings((x) => x.healthSave);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const exportAll = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await exportEverything((done, total) => setProgress(`${done.toLocaleString()} of ${total.toLocaleString()} activities`));
    } catch (e) {
      setProblem(`The export did not finish. ${message(e)}`);
    } finally {
      setBusy(false);
      setProgress('');
    }
  };
  return (
    <Section title="Your data">
      <Card>
        <ListRow icon="file-import-outline" title="Import activities" detail="GPX, TCX and FIT files" onPress={() => router.push('/import' as Href)} />
        {healthAvailable() ? (
          <ListRow icon="heart-pulse" title={healthWords.name} detail={healthSave ? 'Saving your recordings' : 'Save recordings, and bring in workouts'} onPress={() => router.push('/apple-health' as Href)} />
        ) : null}
        <BackupRows />
        <ListRow icon="export-variant" title={busy ? 'Getting your files ready' : 'Export everything'} detail={progress || 'GPX files and a spreadsheet of all your activities, for other apps'}
          onPress={busy ? undefined : () => void exportAll()} />
        {problem ? <Notice kind="bad">{problem}</Notice> : null}
      </Card>
    </Section>
  );
}

const WORD = 'DELETE';

function DeleteAll() {
  const recording = useRecorder((s) => s.session != null);
  const [open, setOpen] = useState(false);
  return (
    <Section title="Start over">
      {open ? <ConfirmDelete onCancel={() => setOpen(false)} /> : (
        <>
          <Button title="Delete everything on this phone" kind="danger" icon="trash-can-outline" disabled={recording} onPress={() => setOpen(true)} />
          {recording ? <T v="small" tone="soft">You are recording an activity. Finish or discard it first.</T> : null}
        </>
      )}
    </Section>
  );
}

function ConfirmDelete({ onCancel }: { onCancel: () => void }) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [list, setList] = useState<string | null>(null);
  /** Until when a Safety link stays visible that could not be ended, and whether another account started it. */
  const [left, setLeft] = useState<{ until: number; others: boolean } | null>(null);
  useEffect(() => {
    const some = (n: number, one: string, many: string) => (n ? [`${n.toLocaleString()} ${n === 1 ? one : many}`] : []);
    countEverything().then((h) => setList([
      ...some(h.activities, 'activity', 'activities'), ...some(h.photos, 'photo', 'photos'), ...some(h.routes, 'route', 'routes'), ...some(h.stretches, 'stretch', 'stretches'),
    ].join(', ')), () => setList(''));
  }, []);

  const wipe = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await wipeEverything({ leaveLink: left != null });
      // The tabs below lead a fresh start to the welcome screen by themselves.
      if (router.canDismiss()) router.dismissAll();
      else router.replace('/welcome');
    } catch (e) {
      if (e instanceof LinkStillVisible) setLeft({ until: e.until, others: e.others });
      else setProblem(message(e));
      setBusy(false);
    }
  };

  return (
    <Card>
      <Notice kind="bad">
        {list ? `This deletes ${list}, and also your goals, gear, private places and settings.` : 'This deletes all activities, routes, goals, gear, private places and settings.'} You cannot get them back.
      </Notice>
      <T v="small" tone="soft">Back up everything first if you want a copy. Activities you shared stay online until you delete them or your account.</T>
      <Field label={`Type ${WORD} to confirm`} value={typed} onChangeText={setTyped} autoCapitalize="characters" autoCorrect={false} autoComplete="off" />
      {problem ? <Notice kind="bad">{problem}</Notice> : null}
      {left ? (
        <Notice kind="warn">
          {`Nothing is deleted yet. ${linkLeftOn(left.until, left.others)} ${left.others ? 'You can sign in with that account first' : 'You can go online first'}, or delete everything now.`}
        </Notice>
      ) : null}
      <Row>
        <Button title="Keep my data" kind="quiet" disabled={busy} onPress={onCancel} style={{ flex: 1 }} />
        <Button title={left ? 'Delete anyway' : 'Delete it all'} kind="danger" busy={busy} disabled={typed.trim().toUpperCase() !== WORD} onPress={() => void wipe()} style={{ flex: 1 }} />
      </Row>
    </Card>
  );
}
