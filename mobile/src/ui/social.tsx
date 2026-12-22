/** Shared parts of the People screens: loading, people, activities, and the menu with Report and Block. */
import { router, useFocusEffect, useNavigation, type Href } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ReactNode, type Ref } from 'react';
import { Alert, FlatList, KeyboardAvoidingView, Modal, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import {
  acceptTerms, block, follow, getMe, LIMITS, removePosts, report, REPORT_REASONS, setCheer, unfollow, type Me, type Page, type Person,
  type PersonCard, type Post, type QuestCard, type ReportReason,
} from '../backend/api';
import { useSession } from '../backend/auth';
import { BackendError, problemOf } from '../backend/errors';
import { syncNow } from '../backend/share';
import { BRAND } from '../config/brand';
import { formatClimb, formatDistance, formatDuration } from '../core/format';
import { SPORT_INFO } from '../core/types';
import { getActivity, updateActivity } from '../db/activities';
import { bump, onChange, useQuery } from '../db/changes';
import { useSettings } from '../db/settings';
import { answerOlder, countOlder, listRefused } from '../db/sync';
import { followStep, initial, messageOf, newPager, plural, questAim, questState, sketch, START, type Pager, type PagerState } from '../features/social';
import { dayText, speedFigure, timeText } from './ActivityCard';
import { Button, Card, Empty, Field, Icon, IconButton, ListRow, Loading, Notice, Row, Screen, Stat, T, type IconName } from './kit';
import { radius, space, SPORT_ICON, useTheme } from './theme';

// ---------------------------------------------------------------- Loading and changing

/** Coming back to a screen after this long loads it again. */
const MAX_AGE_MS = 60_000;

export interface Pages<T> extends PagerState<T> { reload: () => Promise<void>; loadMore: () => void }

/**
 * Loads a list from the server page by page, and again after any change to
 * social data. A screen in the background waits until someone looks at it.
 * `key` must contain every value the request depends on.
 */
export function usePages<T>(key: string, load: (cursor: string | null) => Promise<Page<T>>, idOf: (item: T) => string): Pages<T> {
  const [box, setBox] = useState<{ key: string; state: PagerState<T> } | null>(null);
  const pager = useRef<Pager | null>(null);
  const focused = useRef(true);
  const stale = useRef(false);

  useEffect(() => {
    const p = newPager(load, idOf, (state) => setBox({ key, state }));
    pager.current = p;
    void p.reload();
    const off = onChange(['social'], () => {
      if (focused.current) void p.reload();
      else stale.current = true;
    });
    return () => { off(); p.stop(); };
    // `load` is a new function on every render, so `key` stands in for it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useFocusEffect(useCallback(() => {
    focused.current = true;
    const p = pager.current;
    if (p && (stale.current || (p.loadedAt() > 0 && Date.now() - p.loadedAt() > MAX_AGE_MS))) void p.reload();
    stale.current = false;
    return () => { focused.current = false; };
  }, []));

  const reload = useCallback(async () => { await pager.current?.reload(); }, []);
  const loadMore = useCallback(() => { void pager.current?.more(); }, []);
  return { ...(box?.key === key ? box.state : START), reload, loadMore };
}

/** The same for a single thing. `data` is undefined until it has loaded. */
export function useOne<T>(key: string, load: () => Promise<T>): { data: T | undefined; error: Error | null; reload: () => Promise<void> } {
  const { items, error, reload } = usePages<T>(key, async () => ({ items: [await load()], next: null }), () => '');
  return { data: items?.[0], error, reload };
}

/**
 * Runs one change at a time. Afterwards every open screen loads again. When it
 * fails, `onProblem` gets the words to show. Without it, an alert shows them.
 */
export function useAction(onProblem?: (message: string | null) => void): [boolean, (work: () => Promise<unknown>) => Promise<boolean>] {
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const act = async (work: () => Promise<unknown>): Promise<boolean> => {
    if (running.current) return false;
    running.current = true;
    setBusy(true);
    onProblem?.(null);
    try {
      await work();
      bump('social');
      return true;
    } catch (e) {
      // A refusal often means that this screen is out of date.
      if (problemOf(e) !== 'offline') bump('social');
      if (onProblem) onProblem(messageOf(e));
      else Alert.alert('That did not work', messageOf(e));
      return false;
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  return [busy, act];
}

export function Problem({ error, onRetry }: { error: Error; onRetry: () => void }) {
  const problem = error instanceof BackendError ? error.problem : 'unknown';
  if (problem === 'unavailable') {
    return <Empty icon="eye-off-outline" title="Nothing to see here" body={error.message}
      action={router.canGoBack() ? <Button title="Go back" kind="quiet" onPress={() => router.back()} /> : undefined} />;
  }
  if (problem === 'signed_out') return <SignInFirst />;
  return <Empty icon={problem === 'offline' ? 'cloud-off-outline' : 'alert-circle-outline'} title={problem === 'offline' ? 'No connection' : 'This did not load'} body={error.message}
    action={<Button title="Try again" kind="quiet" icon="refresh" onPress={onRetry} />} />;
}

/** A long list with loading, empty, and error states, pull to refresh, and further pages. */
export function PagedList<T>({ pages, idOf, render, header, empty, top, lined, footer, listRef, onContentSizeChange }: {
  pages: Pages<T>; idOf: (item: T) => string; render: (item: T) => ReactElement; header?: ReactNode; empty?: ReactNode;
  /** Add space for the status bar. */ top?: boolean;
  /** Rows with lines between them, instead of cards. */ lined?: boolean;
  /** Something fixed lies below the list. */ footer?: boolean;
  listRef?: Ref<FlatList<T>>; onContentSizeChange?: () => void;
}) {
  const { c } = useTheme();
  const inset = useSafeAreaInsets();
  const [pulled, setPulled] = useState(false);
  const { items, error, moreError, busy, more, reload, loadMore } = pages;
  return (
    <FlatList<T>
      ref={listRef} data={items ?? []} keyExtractor={idOf} onContentSizeChange={onContentSizeChange}
      style={{ flex: 1, backgroundColor: c.bg }} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets={!footer}
      contentContainerStyle={{
        padding: space.l, paddingTop: space.l + (top ? inset.top : 0), paddingBottom: space.xxl + (footer ? 0 : inset.bottom),
        width: '100%', maxWidth: 720, alignSelf: 'center',
      }}
      refreshControl={(
        <RefreshControl refreshing={pulled} colors={[c.brand]} tintColor={c.brand} progressViewOffset={top ? inset.top : 0}
          onRefresh={() => { setPulled(true); void reload().finally(() => setPulled(false)); }} />
      )}
      initialNumToRender={8} windowSize={9} onEndReachedThreshold={1}
      onEndReached={() => { if (more && !moreError) loadMore(); }}
      ListHeaderComponent={(
        <View style={{ gap: space.l, paddingBottom: header ? space.l : 0 }}>
          {header}
          {items && error ? <Notice kind="warn">{`This is an older copy. ${error.message}`}</Notice> : null}
        </View>
      )}
      renderItem={({ item }) => (
        <View style={lined ? { borderBottomWidth: StyleSheet.hairlineWidth, borderColor: c.line, paddingVertical: space.xs } : { paddingBottom: space.m }}>{render(item)}</View>
      )}
      ListEmptyComponent={<View>{items ? empty : error ? <Problem error={error} onRetry={() => void reload()} /> : <Loading />}</View>}
      ListFooterComponent={busy === 'more' ? <Loading /> : more ? (
        <View style={{ gap: space.m, paddingTop: space.m }}>
          {moreError ? <Notice kind="bad">{moreError.message}</Notice> : null}
          <Button title={moreError ? 'Try again' : 'Show more'} kind="quiet" onPress={loadMore} />
        </View>
      ) : undefined}
    />
  );
}

/** The text, once the person has stopped typing for a moment. */
export function useSettled(text: string, ms = 350): string {
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(text), ms);
    return () => clearTimeout(timer);
  }, [text, ms]);
  return settled;
}

// ---------------------------------------------------------------- Who may see a screen

export function NotSwitchedOn() {
  return (
    <Card>
      <Empty icon="account-group-outline" title="Not in this version yet"
        body={`Friends, Crews, Quests and Safety links are not switched on in this version of ${BRAND.name}. Everything else works: recording, your journal, records, goals, routes and maps. Your activities stay on this phone.`} />
    </Card>
  );
}

function SignInFirst() {
  return <Empty icon="account-circle-outline" title="Sign in first" body="This part needs a free account. All you need is an email address."
    action={<Button title="Sign in" onPress={() => router.push('/sign-in' as Href)} />} />;
}

interface GateProps {
  /** Shown at the top of a tab, which has no header of its own. */ title?: string;
  /** What to show to someone who is not signed in. */ offer?: ReactNode;
}

/** Shows the children to someone who is signed in, and explains what to do otherwise. */
export function SignedIn({ title, offer, children }: GateProps & { children: ReactNode }) {
  const { status } = useSession();
  if (status === 'signed_in') return <>{children}</>;
  return (
    <Screen top={!!title}>
      {title ? <T v="title" accessibilityRole="header">{title}</T> : null}
      {status === 'loading' ? <Loading /> : status === 'off' ? <NotSwitchedOn /> : offer ?? <SignInFirst />}
    </Screen>
  );
}

/** The same, for screens that also need a finished profile. */
export function WithMe({ children, ...gate }: GateProps & { children: (me: Me) => ReactNode }) {
  return <SignedIn {...gate}><Mine title={gate.title}>{children}</Mine></SignedIn>;
}

function Mine({ title, children }: { title?: string; children: (me: Me) => ReactNode }) {
  const { userId } = useSession();
  const { data, error, reload } = useOne(`me:${userId}`, getMe);
  if (data) return <>{children(data)}</>;
  return (
    <Screen top={!!title}>
      {title ? <T v="title" accessibilityRole="header">{title}</T> : null}
      {data === null ? (
        <Empty icon="account-edit-outline" title="One more step" body="Choose your name and handle, so that people can find you."
          action={<Button title="Finish your profile" onPress={() => router.push('/profile/setup' as Href)} />} />
      ) : error ? <Problem error={error} onRetry={() => void reload()} /> : <Loading />}
    </Screen>
  );
}

/** Things that stop someone from posting. Shows nothing when all is well. */
export function AccountNotices({ me }: { me: Me }) {
  const [busy, act] = useAction();
  return (
    <>
      {me.suspended ? (
        <>
          <Notice kind="bad">Your account is suspended, so others cannot see what you shared and you cannot post. If you think this is a mistake, write to us.</Notice>
          <Button title="Contact us" kind="quiet" icon="email-outline" onPress={() => openSite('terms', '#contact')} />
        </>
      ) : null}
      {me.termsAccepted ? null : (
        <Card>
          <T v="heading">The terms have changed</T>
          <T>Read them and accept them to go on posting. You can keep looking around without that.</T>
          <SiteLinks />
          <Button title="I accept the new terms" busy={busy} onPress={() => void act(acceptTerms)} />
        </Card>
      )}
    </>
  );
}

/** What needs an answer about sharing from this phone. Shows nothing when all is well. */
export function SharingNotices() {
  const { data } = useQuery('sharing', ['activity', 'social'], async () => ({ older: await countOlder(), refused: await listRefused() }));
  const [busy, act] = useAction();
  if (!data) return null;
  const { older: n, refused } = data;
  return (
    <>
      {n ? (
        <Card>
          <T v="heading">Share older activities too?</T>
          <T>{`${plural(n, 'activity', 'activities')} on this phone ${n === 1 ? 'is' : 'are'} set to Followers or Everyone, from before you signed in to this account. ${n === 1 ? 'It is' : 'They are'} not online.`}</T>
          <Button title="No, leave them" busy={busy} onPress={() => void act(() => answerOlder(false))} />
          <Button title={n === 1 ? 'Share this activity' : `Share ${n.toLocaleString()} activities`} kind="quiet" busy={busy} onPress={() => void act(() => answerOlder(true))} />
        </Card>
      ) : null}
      {refused.length ? (
        <Card>
          <T v="heading">Some words are not allowed</T>
          <T>Others see these activities without your title and notes. Change the words to show them.</T>
          {refused.slice(0, 3).map((a) => <ListRow key={a.id} icon="pencil-outline" title={a.title} onPress={() => router.push(`/activity/edit/${a.id}`)} />)}
        </Card>
      ) : null}
    </>
  );
}

/** For a Safety link that could not be ended because the server was not reached. */
/** `others`: the link belongs to an account that is not signed in now. Only that account can end it early. */
export function linkLeftOn(until: number, others = false): string {
  const when = `${timeText(until)}${new Date(until).toDateString() === new Date().toDateString() ? '' : ' tomorrow'}`;
  return others
    ? `A Safety link could not be ended, because the account that started it is not signed in. People who have the link can see the last positions until ${when}, unless that account signs in on this phone again first.`
    : `Your Safety link could not be ended, because your phone is offline. People who have it can see your last positions until ${when}.`;
}

export function openSite(page: 'terms' | 'privacy' | 'delete-account', part = ''): void {
  const url = `${BRAND.siteUrl}/${page}.html${part}`;
  WebBrowser.openBrowserAsync(url).catch(() => Alert.alert('The page did not open', `You can type this address in a browser: ${url}`));
}

export function SiteLinks() {
  return (
    <View>
      <ListRow icon="file-document-outline" title="Read the terms and community rules" right={<Icon name="open-in-new" tone="faint" size={18} />} onPress={() => openSite('terms')} />
      <ListRow icon="shield-check-outline" title="Read the privacy policy" right={<Icon name="open-in-new" tone="faint" size={18} />} onPress={() => openSite('privacy')} />
    </View>
  );
}

export function Tick({ title, value, onChange }: { title: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: value }} accessibilityLabel={title} onPress={() => onChange(!value)}
      style={({ pressed }) => ({ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: space.m, opacity: pressed ? 0.6 : 1 })}>
      <Icon name={value ? 'checkbox-marked' : 'checkbox-blank-outline'} size={26} tone={value ? 'brand' : 'soft'} />
      <T style={{ flex: 1 }}>{title}</T>
    </Pressable>
  );
}

// ---------------------------------------------------------------- People

export const openPerson = (p: Pick<Person, 'id'>): void => router.push(`/person/${p.id}` as Href);

export function Avatar({ name, size = 44 }: { name: string; size?: number }) {
  const { c } = useTheme();
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size, borderRadius: radius.full, backgroundColor: c.brandSoft, alignItems: 'center', justifyContent: 'center' }}>
      <T v="heading" tone="brand" allowFontScaling={false} style={{ fontSize: size * 0.42, lineHeight: size * 0.56 }}>{initial(name)}</T>
    </View>
  );
}

/** A person in a list. `right` stays outside the part that opens the profile, so screen readers find both. */
export function PersonRow({ person: p, detail, brief, right, onPress }: {
  person: Person; detail?: string; right?: ReactNode; onPress?: () => void;
  /** Shows the detail without the handle, where there is room for one of them. */
  brief?: boolean;
}) {
  return (
    <Row gap={space.s}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${p.name}, @${p.handle}${detail ? `, ${detail}` : ''}`} onPress={onPress ?? (() => openPerson(p))}
        style={({ pressed }) => ({ flex: 1, minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: space.m, opacity: pressed ? 0.6 : 1 })}>
        <Avatar name={p.name} />
        <View style={{ flex: 1 }}>
          <T v="strong" numberOfLines={1}>{p.name}</T>
          <T v="small" tone="soft" numberOfLines={1}>{detail ? brief ? detail : `@${p.handle}, ${detail}` : `@${p.handle}`}</T>
        </View>
      </Pressable>
      {right}
    </Row>
  );
}

export function FollowButton({ person: p }: { person: PersonCard }) {
  const [busy, act] = useAction();
  if (p.isMe) return null;
  const { step, label } = followStep(p);
  const go = () => void act(() => (step === 'follow' ? follow(p.id) : unfollow(p.id)));
  const press = () => {
    // With an open profile, following again takes one tap.
    if (step !== 'unfollow' || p.isOpen) { go(); return; }
    Alert.alert(`Unfollow ${p.name}?`, 'To follow again you need their approval.', [{ text: 'Keep following', style: 'cancel' }, { text: 'Unfollow', style: 'destructive', onPress: go }]);
  };
  return <Button title={label} kind={step === 'follow' ? 'primary' : 'quiet'} busy={busy} onPress={press} style={{ minHeight: 44 }} />;
}

// ---------------------------------------------------------------- Menu with Report and Block

export interface Option { icon: IconName; title: string; detail?: string; onPress: () => void }

/** What Report and Block act on. */
export interface Subject {
  kind: Parameters<typeof report>[0];
  id: string;
  /** Who made it. Null when the server does not say, and then only Report is offered. */
  by: Person | null;
}
const KIND_NAME: Record<Subject['kind'], string> = { person: 'person', post: 'activity', comment: 'comment', crew: 'Crew', quest: 'Quest' };

interface MenuProps { options?: readonly Option[]; /** Leave out for the person's own things. */ about?: Subject; onBlocked?: () => void }

export function OptionsSheet({ open, onClose, ...menu }: MenuProps & { open: boolean; onClose: () => void }) {
  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      {open ? <Sheet onClose={onClose} {...menu} /> : null}
    </Modal>
  );
}

/** One sheet for all steps, because iOS cannot open a second one while the first is closing. */
function Sheet({ onClose, options = [], about, onBlocked }: MenuProps & { onClose: () => void }) {
  const { c } = useTheme();
  const inset = useSafeAreaInsets();
  const [step, setStep] = useState<'menu' | 'report' | 'sent'>('menu');
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, act] = useAction(setProblem);
  const by = about?.by;
  const what = about ? KIND_NAME[about.kind] : '';

  const askToBlock = () => { if (by) { onClose(); confirmBlock(by, onBlocked); } };
  const send = async () => {
    if (about && reason && await act(() => report(about.kind, about.id, reason, note))) setStep('sent');
  };

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: c.scrim }}>
      <Pressable style={{ flex: 1, minHeight: 60 + inset.top }} accessibilityRole="button" accessibilityLabel="Close menu" onPress={onClose} />
      <View accessibilityViewIsModal style={{ flexShrink: 1, backgroundColor: c.card, borderTopLeftRadius: radius.l, borderTopRightRadius: radius.l, overflow: 'hidden' }}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: space.l, paddingBottom: space.l + inset.bottom, gap: step === 'menu' ? 0 : space.m }}>
          {step === 'menu' ? (
            <>
              {options.map((o) => <ListRow key={o.title} icon={o.icon} title={o.title} detail={o.detail} onPress={() => { onClose(); o.onPress(); }} />)}
              {about ? <ListRow icon="flag-outline" title={`Report this ${what}`} detail="Tell us when it breaks the community rules." onPress={() => setStep('report')} /> : null}
              {by ? <ListRow icon="account-cancel-outline" title={`Block ${by.name}`} detail="You no longer see each other." onPress={askToBlock} /> : null}
              <Button title="Cancel" kind="quiet" onPress={onClose} style={{ marginTop: space.s }} />
            </>
          ) : step === 'report' ? (
            <>
              <T v="heading" accessibilityRole="header">{`What is wrong with this ${what}?`}</T>
              <View accessibilityRole="radiogroup" accessibilityLabel="Reason">
                {REPORT_REASONS.map((r) => (
                  <Pressable key={r.value} accessibilityRole="radio" accessibilityState={{ checked: reason === r.value }} onPress={() => setReason(r.value)}
                    style={({ pressed }) => ({ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: space.m, opacity: pressed ? 0.6 : 1 })}>
                    <Icon name={reason === r.value ? 'radiobox-marked' : 'radiobox-blank'} tone={reason === r.value ? 'brand' : 'soft'} />
                    <T style={{ flex: 1 }}>{r.label}</T>
                  </Pressable>
                ))}
              </View>
              <Field label="Anything we should know (optional)" value={note} onChangeText={setNote} multiline maxLength={LIMITS.reportNote} />
              <T v="small" tone="soft">If someone is in danger right now, call the police first.</T>
              {problem ? <Notice kind="bad">{problem}</Notice> : null}
              <Row>
                <Button title="Cancel" kind="quiet" onPress={onClose} style={{ flex: 1 }} />
                <Button title="Send report" busy={busy} disabled={!reason} onPress={() => void send()} style={{ flex: 1 }} />
              </Row>
            </>
          ) : (
            <>
              <Empty icon="check-circle-outline" title="Thank you, we got your report" body="We will look at it. Nobody is told that it came from you. You can also write to us, under Settings, About." />
              {by ? <Button title={`Also block ${by.name}`} kind="quiet" icon="account-cancel-outline" onPress={askToBlock} /> : null}
              <Button title="Done" onPress={onClose} />
            </>
          )}
        </ScrollView>
      </View>
    </KeyboardAvoidingView>
  );
}

function confirmBlock(p: Person, onBlocked?: () => void): void {
  const go = async () => {
    try {
      await block(p.id);
      bump('social');
      onBlocked?.();
    } catch (e) {
      Alert.alert('Not blocked', messageOf(e));
    }
  };
  Alert.alert(`Block ${p.name}?`,
    `You no longer see each other anywhere in ${BRAND.name}, and they are not told. Follows, and comments and Cheers on each other’s activities, are deleted. You each leave the Crews and Quests that the other one runs. Unblocking does not bring these back.`,
    [{ text: 'Cancel', style: 'cancel' }, { text: 'Block', style: 'destructive', onPress: () => void go() }]);
}

/** Three dots in a list row or card. */
export function More({ label, ...menu }: MenuProps & { label: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton name="dots-vertical" label={label} tone="soft" onPress={() => setOpen(true)} />
      <OptionsSheet open={open} onClose={() => setOpen(false)} {...menu} />
    </>
  );
}

/** Three dots in the header. The menu itself sits in the page, because iOS cannot open it from a header. */
export function HeaderMenu(menu: MenuProps) {
  const navigation = useNavigation();
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    navigation.setOptions({ headerRight: () => <IconButton name="dots-vertical" label="More options" onPress={() => setOpen(true)} /> });
    // Otherwise the dots stay after this has gone, for example when a Crew was deleted.
    return () => navigation.setOptions({ headerRight: undefined });
  }, [navigation]);
  return <OptionsSheet open={open} onClose={() => setOpen(false)} {...menu} />;
}

// ---------------------------------------------------------------- Shared activities

/** Draws the route without map tiles, so a long feed stays light. */
export function RouteSketch({ pieces, height = 150 }: { pieces: readonly string[]; height?: number }) {
  const { c } = useTheme();
  const [width, setWidth] = useState(0);
  const d = useMemo(() => (width ? sketch(pieces, width, height, 14) : ''), [pieces, width, height]);
  return (
    <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={{ height, borderRadius: radius.m, backgroundColor: c.sunken, overflow: 'hidden' }}>
      {d ? <Svg width={width} height={height}><Path d={d} stroke={c.route} strokeWidth={3} fill="none" strokeLinejoin="round" strokeLinecap="round" /></Svg> : null}
    </View>
  );
}

function usePostFigures(p: Post): { label: string; value: string; unit?: string }[] {
  const units = useSettings((s) => s.units);
  const split = (label: string, text: string) => { const [value, unit] = text.split(' '); return { label, value: value!, unit }; };
  const flat = p.sport === 'swim' || p.sport === 'row';
  return [
    ...(p.distanceM > 0 ? [split('Distance', formatDistance(p.distanceM, units))] : []),
    { label: 'Time', value: formatDuration(p.movingS) },
    ...(p.distanceM > 0 ? [speedFigure(p, units)] : []),
    ...(p.climbM > 0 && !flat ? [split('Climb', formatClimb(p.climbM, units))] : []),
  ];
}

export function PostNumbers({ post }: { post: Post }) {
  const figures = usePostFigures(post);
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: space.m }}>
      {figures.map((f) => <View key={f.label} style={{ width: figures.length % 2 ? '33.33%' : '50%' }}><Stat {...f} /></View>)}
    </View>
  );
}

export function CheerButton({ post: p }: { post: Post }) {
  const { c } = useTheme();
  // What was just tapped counts until a newer copy of the activity arrives.
  const [tapped, setTapped] = useState<{ post: Post; on: boolean } | null>(null);
  const [busy, act] = useAction();
  const on = tapped?.post === p ? tapped.on : p.cheered;
  const count = p.cheers + Number(on) - Number(p.cheered);
  const press = async () => {
    if (busy) return;
    setTapped({ post: p, on: !on });
    if (!(await act(() => setCheer(p.id, !on)))) setTapped(null);
  };
  // Your own activity shows what it got.
  if (p.isMine) {
    return (
      <Row gap={space.s} style={{ minHeight: 44 }}>
        <Icon name="party-popper" size={20} tone="soft" />
        <T v="small" style={{ fontWeight: '600' }}>{p.cheers ? plural(p.cheers, 'Cheer') : 'No Cheers yet'}</T>
      </Row>
    );
  }
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`${on ? 'Take back your Cheer' : 'Cheer'}, ${plural(count, 'Cheer')} so far`}
      onPress={() => void press()}
      style={({ pressed }) => ({ minHeight: 44, paddingHorizontal: space.m, borderRadius: radius.full, flexDirection: 'row', alignItems: 'center', gap: space.s, backgroundColor: on ? c.goSoft : c.sunken, opacity: pressed ? 0.7 : 1 })}>
      <Icon name="party-popper" size={20} tone={on ? 'go' : 'soft'} />
      <T v="small" style={{ fontWeight: '600' }}>{`${on ? 'Cheered' : 'Cheer'}${count ? `  ${count.toLocaleString()}` : ''}`}</T>
    </Pressable>
  );
}

/**
 * Makes the activity private on this phone and removes the shared copy. An
 * activity that is no longer on this phone only has the shared copy.
 * False means that the phone is offline and the copy goes later.
 */
async function stopSharing(activityId: string): Promise<boolean> {
  if (!(await getActivity(activityId))) { await removePosts([activityId]); return true; }
  await updateActivity(activityId, { privacy: 'private' });
  return !(await syncNow()).stopped;
}

/** The menu for an activity: Report and Block, or what you can do with your own. */
export function postMenu(p: Post, onGone?: () => void): MenuProps {
  if (!p.isMine) return { about: { kind: 'post', id: p.id, by: p.author }, onBlocked: onGone };
  const id = p.activityId;
  if (!id) return {};
  const stop = async () => {
    try {
      const gone = await stopSharing(id);
      bump('social');
      if (gone) onGone?.();
      else Alert.alert('Private again', 'The activity is private now. The shared copy is removed the next time your phone is online.');
    } catch (e) {
      Alert.alert('Still shared', messageOf(e));
    }
  };
  const openOwn = async () => {
    if (await getActivity(id).catch(() => null)) router.push(`/activity/${id}`);
    else Alert.alert('Not on this phone', 'You recorded this on another phone, or deleted it from this one. Only the shared copy is left.');
  };
  return {
    options: [
      { icon: 'notebook-outline', title: 'Open in your Journal', detail: 'With all details, and Edit to change who can see it.', onPress: () => void openOwn() },
      {
        icon: 'eye-off-outline', title: 'Stop sharing', detail: 'The activity itself stays on your phone.',
        onPress: () => Alert.alert('Stop sharing this activity?', 'The shared copy is deleted, together with its comments and Cheers.', [
          { text: 'Keep sharing', style: 'cancel' }, { text: 'Stop sharing', style: 'destructive', onPress: () => void stop() },
        ]),
      },
    ],
  };
}

export const postWhen = (p: Pick<Post, 'startedAt'>): string => `${dayText(p.startedAt)}, ${timeText(p.startedAt)}`;

export function HiddenNotice() {
  return <Notice kind="warn">Only you can see this. We hid it because it seems to break the community rules.</Notice>;
}

export const PostCard = memo(function PostCard({ post: p }: { post: Post }) {
  // The activity's own screen has the rest.
  const figures = usePostFigures(p).slice(0, 3);
  const openPost = () => router.push(`/post/${p.id}` as Href);
  return (
    <Card>
      <PersonRow person={p.author} detail={postWhen(p)} brief right={<More label={`More options for ${p.title}`} {...postMenu(p)} />} />
      {p.hidden ? <HiddenNotice /> : null}
      <Pressable accessibilityRole="button" onPress={openPost} style={({ pressed }) => ({ gap: space.m, opacity: pressed ? 0.75 : 1 })}
        accessibilityLabel={[p.title, SPORT_INFO[p.sport].label, ...figures.map((f) => `${f.label} ${f.value} ${f.unit ?? ''}`), p.notes].join(', ')}>
        <Row gap={space.s} style={{ alignItems: 'flex-start' }}>
          <Icon name={SPORT_ICON[p.sport]} tone="brand" />
          <T v="heading" style={{ flex: 1 }}>{p.title}</T>
        </Row>
        {p.pieces.length ? <RouteSketch pieces={p.pieces} /> : null}
        <Row wrap>{figures.map((f) => <Stat key={f.label} {...f} />)}</Row>
        {p.notes ? <T numberOfLines={3}>{p.notes}</T> : null}
      </Pressable>
      <Row gap={space.s}>
        <CheerButton post={p} />
        <Pressable accessibilityRole="button" accessibilityLabel={`${plural(p.comments, 'comment')}. Open`} onPress={openPost}
          style={({ pressed }) => ({ minHeight: 44, paddingHorizontal: space.m, flexDirection: 'row', alignItems: 'center', gap: space.s, opacity: pressed ? 0.6 : 1 })}>
          <Icon name="comment-outline" size={20} tone="soft" />
          <T v="small" style={{ fontWeight: '600' }}>{p.comments ? plural(p.comments, 'comment') : 'Comment'}</T>
        </Pressable>
      </Row>
    </Card>
  );
});

// ---------------------------------------------------------------- Quests

export function QuestRow({ quest: q, now }: { quest: QuestCard; now: number }) {
  const units = useSettings((s) => s.units);
  const state = questState(q, now);
  const about = [questAim(q, units), q.sport ? SPORT_INFO[q.sport].label.toLowerCase() : 'every sport', plural(q.members, 'person', 'people'), ...(q.crew ? [q.crew.name] : [])].join(', ');
  return (
    <Card onPress={() => router.push(`/quest/${q.id}` as Href)} label={`${q.title}. ${about}. ${state.text}`} style={{ padding: space.m }}>
      <Row>
        <Icon name={state.phase === 'over' ? 'flag-checkered' : q.sport ? SPORT_ICON[q.sport] : 'target'} tone={state.phase === 'over' ? 'faint' : 'brand'} size={28} />
        <View style={{ flex: 1 }}>
          <T v="strong" numberOfLines={2}>{q.title}</T>
          <T v="small" tone="soft">{about}</T>
          <T v="small" tone={state.phase === 'on' ? 'go' : 'soft'}>{state.text}</T>
        </View>
        <Icon name="chevron-right" tone="faint" />
      </Row>
    </Card>
  );
}
