/** The app's own client code against the real tables and policies, through a stand-in for the web API. */
import { createClient } from '@supabase/supabase-js';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { openBackend, type Backend } from '../../../../supabase/tests/database';
import { fakeWebApi } from '../../../../supabase/tests/postgrest';
import * as api from '../api';
import * as safety from '../safety';

const state = vi.hoisted(() => ({ me: null as string | null, fetch: null as typeof fetch | null, forgot: [] as string[] }));
vi.mock('expo-sqlite/kv-store', () => ({ default: { getItem: async () => null, setItem: async () => undefined } }));
vi.mock('../../db/sync', () => ({ forgetUploads: async (account: string) => { state.forgot.push(account); }, forgetLastAccount: async () => undefined }));
vi.mock('../client', () => {
  const supabase = createClient('http://localhost', 'key', { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: (...a) => state.fetch!(...a) } });
  Object.assign(supabase, { auth: {
    getSession: async () => ({ data: { session: state.me ? { user: { id: state.me } } : null }, error: null }),
    signOut: async () => { state.me = null; },
  } });
  return { supabase, isSocialAvailable: () => true };
});

let b: Backend;
const ids: Record<string, string> = {};
const as = (who: string) => { state.me = ids[who]!; };
const problem = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => {
  expect(e).toBeInstanceOf(api.BackendError);
  // Nothing technical may reach the screen.
  expect((e as Error).message).toMatch(/^[A-Z][^_{}"]*\.$/);
  return (e as api.BackendError).problem;
});
async function join(handle: string, isOpen: boolean): Promise<void> {
  ids[handle] = (await b.signUp()).id;
  as(handle);
  await api.createProfile({ handle: ` @${handle.toUpperCase()} `, name: `Name ${handle}`, acceptedTerms: true });
  await api.updateProfile({ isOpen });
}
const share = (o: Partial<api.Share> = {}) => api.sharePost({
  activityId: crypto.randomUUID(), sport: 'run', title: 'Lunch run', notes: 'Windy', startedAt: Math.floor(Date.now() / 900_000) * 900_000 - 3_600_000,
  elapsedS: 1900, movingS: 1800, distanceM: 5000, climbM: 30, audience: 'followers', pieces: ['_p~iF~ps|U_ulLnnqC'], ...o,
});

beforeAll(async () => {
  b = await openBackend();
  state.fetch = fakeWebApi(b, () => state.me);
  for (const [h, open] of [['ana', true], ['ben', false], ['cat', false]] as const) await join(h, open);
}, 60_000);

describe('profile', () => {
  it('is null before it is made, and explains what is missing', async () => {
    ids.newbie = (await b.signUp()).id;
    as('newbie');
    expect(await api.getMe()).toBeNull();
    expect(await problem(share())).toBe('no_profile');
    expect(await problem(api.createProfile({ handle: 'ana', name: 'X', acceptedTerms: true }))).toBe('handle_taken');
    expect(await problem(api.createProfile({ handle: 'no spaces', name: 'X', acceptedTerms: true }))).toBe('invalid');
    state.me = null;
    expect(await problem(api.getMe())).toBe('signed_out');
    expect(await problem(api.getFeed())).toBe('signed_out');
  });

  it('can be read and changed', async () => {
    as('ben');
    await api.updateProfile({ name: 'Benjamin ', bio: 'Hills' });
    expect(await api.getMe()).toMatchObject({ handle: 'ben', name: 'Benjamin', bio: 'Hills', isOpen: false, termsAccepted: true, suspended: false, followers: 0, followRequests: 0 });
    expect((await api.getMe())!.createdAt).toBeGreaterThan(Date.now() - 60_000);
    expect(await problem(api.updateProfile({ handle: 'ANA' }))).toBe('handle_taken');
  });

  it('checks handles before asking the server', () => {
    expect(['ana', '@Ana_1', 'a'.repeat(20)].map(api.handleProblem)).toEqual([null, null, null]);
    expect(['ab', '1ab', 'a b c', 'a'.repeat(21)].map(api.handleProblem)).not.toContain(null);
  });
});

describe('people', () => {
  it('search, follow, approve, and end a follow', async () => {
    as('ben');
    expect((await api.searchPeople('@AN')).items).toMatchObject([{ handle: 'ana', name: 'Name ana', isOpen: true, myFollow: null, isMe: false }]);
    expect((await api.searchPeople('a%_')).items).toEqual([]);
    expect(await api.follow(ids.ana!)).toBe('accepted');
    expect(await api.follow(ids.ana!)).toBe('accepted');
    as('ana');
    expect(await api.follow(ids.ben!)).toBe('pending');
    expect((await api.listFollows('asked')).items).toMatchObject([{ handle: 'ben' }]);
    expect((await api.listFollows('followers')).items).toMatchObject([{ handle: 'ben' }]);
    as('ben');
    expect((await api.getMe())!.followRequests).toBe(1);
    expect((await api.listFollows('requests')).items).toEqual([{ id: ids.ana, handle: 'ana', name: 'Name ana' }]);
    await api.acceptFollower(ids.ana!);
    expect(await problem(api.acceptFollower(ids.ana!))).toBe('unavailable');
    expect(await api.getPerson({ handle: 'Ana' })).toMatchObject({ followers: 1, following: 1, myFollow: 'accepted', followsMe: 'accepted' });
    await api.unfollow(ids.ana!);
    await api.removeFollower(ids.ana!);
    expect(await api.getPerson({ id: ids.ana! })).toMatchObject({ myFollow: null, followsMe: null });
    expect(await problem(api.getPerson({ handle: 'nobody' }))).toBe('unavailable');
  });

  it('block and unblock', async () => {
    as('cat');
    await api.block(ids.ben!);
    await api.block(ids.ben!);
    expect(await problem(api.getPerson({ id: ids.ben! }))).toBe('unavailable');
    expect((await api.listBlocked()).items).toMatchObject([{ handle: 'ben' }]);
    as('ben');
    expect(await problem(api.follow(ids.cat!))).toBe('unavailable');
    as('cat');
    await api.unblock(ids.ben!);
    expect((await api.listBlocked()).items).toEqual([]);
  });
});

describe('activities', () => {
  it('appear in the feed page by page, with cheers and comments', async () => {
    as('ana');
    const activityId = crypto.randomUUID();
    await share({ activityId, startedAt: Date.UTC(2026, 0, 1, 8, 30) });
    // Sent again after an edit: still one post.
    const id = await share({ activityId, title: 'New year run', startedAt: Date.UTC(2026, 0, 1, 8, 30), audience: 'public' });
    for (let i = 0; i < 21; i++) await share({ title: `Run ${i}`, startedAt: Date.UTC(2026, 1, 1, 8, 0) });
    expect(await api.getPostForActivity(activityId)).toMatchObject({ id, title: 'New year run', isMine: true, activityId });
    expect(await api.getPostForActivity(crypto.randomUUID())).toBeNull();

    as('ben');
    expect((await api.getPersonPosts(ids.ana!)).items.map((p) => p.title)).toEqual(['New year run']);
    await api.follow(ids.ana!);
    const first = await api.getFeed();
    expect(first.items).toHaveLength(20);
    const second = await api.getFeed(first.next);
    expect(second.items.map((p) => p.title)).toHaveLength(2);
    expect(second.next).toBeNull();
    expect(new Set([...first.items, ...second.items].map((p) => p.id)).size).toBe(22);

    await api.setCheer(id, true);
    await api.setCheer(id, true);
    const comment = await api.addComment(id, ' Well done ');
    expect(comment).toMatchObject({ body: 'Well done', isMine: true, canDelete: true, author: { handle: 'ben' } });
    expect(await api.getPost(id)).toEqual({
      id, author: { id: ids.ana, handle: 'ana', name: 'Name ana' }, sport: 'run', title: 'New year run', notes: 'Windy', startedAt: Date.UTC(2026, 0, 1, 8, 30),
      elapsedS: 1900, movingS: 1800, distanceM: 5000, climbM: 30, audience: 'public', pieces: ['_p~iF~ps|U_ulLnnqC'], hidden: false,
      cheers: 1, comments: 1, cheered: true, isMine: false, activityId: null,
    });
    expect((await api.listCheers(id)).items).toMatchObject([{ handle: 'ben' }]);
    expect((await api.listComments(id)).items).toEqual([comment]);
    await api.setCheer(id, false);
    await api.deleteComment(comment.id);
    expect(await api.getPost(id)).toMatchObject({ cheers: 0, comments: 0, cheered: false });
    expect(await problem(api.addComment(id, '   '))).toBe('invalid');

    // Someone else's id does nothing, and your own can be removed twice.
    await api.removePosts([activityId]);
    expect(await api.getPost(id)).toMatchObject({ id });
    as('ana');
    expect(await api.listMyLines()).toContainEqual(['_p~iF~ps|U_ulLnnqC']);
    await api.removePosts([activityId]);
    await api.removePosts([activityId, ...Array.from({ length: 60 }, () => crypto.randomUUID())]);
    expect(await problem(api.getPost(id))).toBe('unavailable');
  });
});

describe('crews and quests', () => {
  it('can be run from start to end', async () => {
    as('ana');
    const crew = await api.createCrew({ name: 'Canal crew', about: 'Slow', sport: 'run', isOpen: false });
    expect(await api.getCrew(crew)).toMatchObject({ name: 'Canal crew', members: 1, myRole: 'owner', myStatus: 'accepted', sport: 'run' });
    await api.updateCrew(crew, { about: 'Slow and flat', sport: null });
    as('ben');
    expect((await api.searchCrews('CANAL')).items).toMatchObject([{ id: crew, about: 'Slow and flat', sport: null, myStatus: null, owner: { id: ids.ana, handle: 'ana', name: 'Name ana' } }]);
    expect(await api.joinCrew(crew)).toBe('pending');
    expect(await api.joinCrew(crew)).toBe('pending');
    expect((await api.listCrewMembers(crew, 'accepted')).items).toEqual([]);
    expect(await problem(api.updateCrew(crew, { name: 'Mine now' }))).toBe('unavailable');
    as('ana');
    expect((await api.listCrewMembers(crew, 'pending')).items).toMatchObject([{ person: { handle: 'ben' }, joinedAt: null }]);
    await api.acceptCrewMember(crew, ids.ben!);
    await api.setCrewRole(crew, ids.ben!, 'admin');
    as('ben');
    expect((await api.listMyCrews()).items).toMatchObject([{ id: crew, myRole: 'admin', members: 2 }]);
    expect(await problem(api.setCrewRole(crew, ids.ana!, 'member'))).toBe('unavailable');
    expect(await problem(api.removeCrewMember(crew, ids.ana!))).toBe('unavailable');
    expect((await api.getCrewPosts(crew)).items.length).toBeGreaterThan(0);

    const now = Date.now();
    const quest = await api.createQuest({ title: 'Canal week', metric: 'distance', sport: 'run', target: 20_000, startsAt: now - 86_400_000, endsAt: now + 6 * 86_400_000, crewId: crew });
    as('ana');
    expect((await api.listCrewQuests(crew)).items).toMatchObject([{ id: quest, crew: { id: crew, name: 'Canal crew' }, creator: { handle: 'ben' }, members: 1, joined: false }]);
    expect(await api.getQuestProgress(quest)).toEqual([]);
    await api.joinQuest(quest);
    await api.joinQuest(quest);
    await share({ distanceM: 6000 });
    expect(await api.getQuestProgress(quest)).toMatchObject([{ place: 1, person: { handle: 'ana' }, value: 6000, isMe: true }, { place: 2, person: { handle: 'ben' }, value: 0, isMe: false }]);
    expect((await api.listQuests('mine')).items).toMatchObject([{ id: quest, joined: true, isMine: false }]);
    expect((await api.listQuests('open')).items).toEqual([]);
    expect(await problem(api.createQuest({ title: 'Too short', metric: 'count', sport: null, target: 1, startsAt: now, endsAt: now + 1000 }))).toBe('invalid');
    await api.leaveQuest(quest);
    expect(await api.getQuest(quest)).toMatchObject({ members: 1, joined: false });
    await api.deleteQuest(quest);
    expect(await problem(api.getQuest(quest))).toBe('unavailable');
    as('ben');
    expect(await problem(api.deleteCrew(crew))).toBe('unavailable');
    await api.leaveCrew(crew);
    as('ana');
    await api.deleteCrew(crew);
    expect((await api.listMyCrews()).items).toEqual([]);
  });
});

describe('safety link', () => {
  it('starts, sends, and stops', async () => {
    as('ana');
    const link = await safety.start('ride', 2);
    expect(link.url).toMatch(/\/live\.html#[0-9a-f]{64}$/);
    expect(safety.useSafetyLink.getState().link).toEqual(link);
    const view = async () => (await b.anon.sql('select public.safety_view($1) as v', [link.url.split('#')[1]]))[0]!.v;
    safety.push([{ t: Date.now(), lat: 51.5, lon: -0.1 }]);
    await vi.waitFor(async () => expect(await view()).toMatchObject({ name: 'Name ana', sport: 'ride', points: [[51.5, -0.1]] }));
    expect(await safety.stop()).toBe(true);
    expect(await view()).toBeNull();
    expect(safety.useSafetyLink.getState().link).toBeNull();
  });
});

describe('trouble', () => {
  it('is explained in plain words', async () => {
    as('ben');
    await b.owner("update private.rate_bucket set hits = 1000 where person_id = $1 and kind = 'crew_join'", [ids.ben]);
    expect(await problem(api.createCrew({ name: 'One more', about: '', sport: null, isOpen: true }))).toBe('rate_limited');
    await b.owner("select private.mod_suspend('ben')");
    expect(await problem(share())).toBe('suspended');
    await b.owner("select private.mod_suspend('ben', false)");
    const real = state.fetch;
    state.fetch = () => Promise.reject(new TypeError('Network request failed'));
    expect(await problem(api.createCrew({ name: 'One more', about: '', sport: null, isOpen: true }))).toBe('offline');
    state.fetch = real;
  });

  it('is refused when it contains a word from the list, and says so', async () => {
    as('cat');
    expect(await problem(share({ title: 'Fuck this hill' }))).toBe('words');
    expect(await problem(api.updateProfile({ bio: 'kill yourself' }))).toBe('words');
    expect(await problem(api.createCrew({ name: 'Wh0re crew', about: '', sport: null, isOpen: true }))).toBe('words');
  });

  it('can be reported', async () => {
    as('cat');
    for (const r of api.REPORT_REASONS) {
      await api.report('person', ids.ben!, r.value, 'note');
      expect(await b.owner('select reason, note from public.report where reporter_id = $1', [ids.cat])).toEqual([{ reason: r.value, note: 'note' }]);
      await b.owner('delete from public.report');
    }
  });

  it('ends for good when the account is deleted', async () => {
    as('cat');
    await api.deleteMyAccount();
    expect([state.me, state.forgot]).toEqual([null, [ids.cat]]);
    expect(await b.owner('select 1 from auth.users where id = $1', [ids.cat])).toEqual([]);
  });
});
