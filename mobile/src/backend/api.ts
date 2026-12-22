/**
 * Everything the social screens need from the server.
 *
 * - Each function throws only BackendError, whose `message` can be shown as it is.
 * - Times are epoch milliseconds, distances metres, durations seconds.
 * - Lists return a Page. Pass its `next` back to get the following page. Null means the end.
 * - "Not found", "blocked", and "not allowed to see" all look the same, on purpose.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Metric } from '../core/period';
import type { Privacy, Sport } from '../core/types';
import { forgetUploads } from '../db/sync';
import { supabase } from './client';
import { BackendError } from './errors';
import { myId, request } from './request';
import { forget as forgetSafetyLink } from './safety';

export { BackendError, type BackendProblem } from './errors';

export interface Page<T> { items: T[]; next: string | null }
export interface Person { id: string; handle: string; name: string }
export type Status = 'pending' | 'accepted';

const PAGE = 20;

/** Loads one extra row to learn whether another page exists. */
async function byOffset<Row, T>(cursor: string | null | undefined, map: (r: Row) => T, ask: (db: SupabaseClient, from: number, count: number) => PromiseLike<{ data: unknown; error: { code?: string } | null; status?: number }>): Promise<Page<T>> {
  const from = Number(cursor ?? 0);
  const rows = await request<Row[]>((db) => ask(db, from, PAGE + 1));
  return { items: rows.slice(0, PAGE).map(map), next: rows.length > PAGE ? String(from + PAGE) : null };
}

/** An insert that is fine if the row is already there. Says whether it was new. */
async function insertOnce(table: string, row: Record<string, unknown>): Promise<boolean> {
  try {
    await request((db) => db.from(table).insert(row));
    return true;
  } catch (e) {
    if (e instanceof BackendError && (e.cause as { code?: string } | undefined)?.code === '23505') return false;
    throw e;
  }
}

/** For changes that must hit a row. None means it is gone, or not yours to change. */
function mustHit(rows: readonly unknown[]): void {
  if (!rows.length) throw new BackendError('unavailable');
}

interface PersonColumns { handle: string; display_name: string }
const person = (id: string, r: PersonColumns): Person => ({ id, handle: r.handle, name: r.display_name });

// ---------------------------------------------------------------- Your profile

export const LIMITS = {
  handle: 20, name: 40, bio: 300, comment: 1000, crewName: 60, crewAbout: 500, questTitle: 80, reportNote: 1000,
} as const;

export const cleanHandle = (text: string): string => text.trim().replace(/^@/, '').toLowerCase();

/** Says what is wrong with a handle, or null when it can be tried. */
export function handleProblem(text: string): string | null {
  const h = cleanHandle(text);
  if (h.length < 3 || h.length > LIMITS.handle) return 'Use 3 to 20 characters.';
  if (!/^[a-z]/.test(h)) return 'Start with a letter.';
  return /^[a-z0-9_]+$/.test(h) ? null : 'Use only letters, numbers, and underscores.';
}

export interface Me extends Person {
  bio: string;
  /** False means that you approve each follower. */
  isOpen: boolean;
  createdAt: number;
  /** False means the terms changed and must be accepted again, with acceptTerms(). */
  termsAccepted: boolean;
  suspended: boolean;
  followers: number;
  following: number;
  /** People waiting for your approval. */
  followRequests: number;
}

/** Null when signed in without a profile yet. Show the form for createProfile() then. */
export async function getMe(): Promise<Me | null> {
  await myId();
  const [r] = await request<(PersonColumns & {
    id: string; bio: string; is_open: boolean; created_at: string; terms_accepted_at: string | null;
    suspended: boolean; followers: number; following: number; follow_requests: number;
  })[]>((db) => db.rpc('me'));
  return r ? {
    ...person(r.id, r), bio: r.bio, isOpen: r.is_open, createdAt: Date.parse(r.created_at), termsAccepted: r.terms_accepted_at != null,
    suspended: r.suspended, followers: r.followers, following: r.following, followRequests: r.follow_requests,
  } : null;
}

/**
 * Call only after the person has ticked a box saying that they accept the terms
 * and are at least 13 years old, with links to terms.html and privacy.html.
 */
export async function createProfile(p: { handle: string; name: string; acceptedTerms: true }): Promise<void> {
  await request((db) => db.rpc('create_profile', { p_handle: cleanHandle(p.handle), p_display_name: p.name.trim(), p_accept_terms: p.acceptedTerms }));
}

export async function acceptTerms(): Promise<void> { await request((db) => db.rpc('accept_terms')); }

export async function updateProfile(p: { handle?: string; name?: string; bio?: string; isOpen?: boolean }): Promise<void> {
  const id = await myId();
  const change = {
    ...(p.handle != null && { handle: cleanHandle(p.handle) }), ...(p.name != null && { display_name: p.name.trim() }),
    ...(p.bio != null && { bio: p.bio.trim() }), ...(p.isOpen != null && { is_open: p.isOpen }),
  };
  mustHit(await request<unknown[]>((db) => db.from('profile').update(change).eq('id', id).select('id')));
}

/**
 * Deletes the account and everything on the server, and signs out. Activities
 * on the phone stay. Crews you own pass to an admin, or else to the member who
 * joined first. A crew with no other members is deleted.
 */
export async function deleteMyAccount(): Promise<void> {
  const me = await myId();
  await request((db) => db.rpc('delete_my_account'));
  await forgetSafetyLink(me);
  await forgetUploads(me);
  await supabase?.auth.signOut({ scope: 'local' });
}

// ---------------------------------------------------------------- Other people

export interface PersonCard extends Person {
  bio: string;
  isOpen: boolean;
  createdAt: number;
  followers: number;
  following: number;
  /** Whether you follow them. 'pending' means you asked. */
  myFollow: Status | null;
  /** Whether they follow you. 'pending' means they asked. */
  followsMe: Status | null;
  isMe: boolean;
}

interface PersonRow extends PersonColumns {
  id: string; bio: string; is_open: boolean; created_at: string; followers: number; following: number;
  my_follow: Status | null; follows_me: Status | null; is_me: boolean;
}
const toPersonCard = (r: PersonRow): PersonCard => ({
  ...person(r.id, r), bio: r.bio, isOpen: r.is_open, createdAt: Date.parse(r.created_at), followers: r.followers,
  following: r.following, myFollow: r.my_follow, followsMe: r.follows_me, isMe: r.is_me,
});

export async function getPerson(who: { id: string } | { handle: string }): Promise<PersonCard> {
  const [column, value] = 'id' in who ? ['id', who.id] : ['handle', cleanHandle(who.handle)];
  return toPersonCard(await request<PersonRow>((db) => db.from('person_card').select().eq(column, value).single()));
}

/** People whose handle starts with the text. */
export async function searchPeople(text: string, cursor?: string | null): Promise<Page<PersonCard>> {
  const q = cleanHandle(text);
  // No handle can match other characters, so do not ask.
  if (!/^[a-z0-9_]+$/.test(q)) return { items: [], next: null };
  // "~" sorts after every character that a handle can have.
  return byOffset(cursor, toPersonCard, (db, from, n) =>
    db.from('person_card').select().gte('handle', q).lt('handle', `${q}~`).order('handle').range(from, from + n - 1));
}

/** Returns 'accepted' for an open profile, or 'pending' when they must approve. */
export async function follow(id: string): Promise<Status> {
  await insertOnce('follow', { target_id: id });
  return (await getPerson({ id })).myFollow ?? 'pending';
}

/** Also takes back a request that is still waiting. */
export async function unfollow(id: string): Promise<void> {
  const me = await myId();
  await request((db) => db.from('follow').delete().eq('follower_id', me).eq('target_id', id));
}

/** Also declines a request. */
export async function removeFollower(id: string): Promise<void> {
  const me = await myId();
  await request((db) => db.from('follow').delete().eq('follower_id', id).eq('target_id', me));
}

export async function acceptFollower(id: string): Promise<void> {
  const me = await myId();
  mustHit(await request<unknown[]>((db) => db.from('follow').update({ status: 'accepted' })
    .eq('follower_id', id).eq('target_id', me).eq('status', 'pending').select('follower_id')));
}

/** 'requests' are people waiting for you. 'asked' are people you are waiting for. */
export type FollowList = 'followers' | 'following' | 'requests' | 'asked';

/** Your own lists, newest first. Nobody can see another person's lists. */
export async function listFollows(which: FollowList, cursor?: string | null): Promise<Page<Person>> {
  const direction = which === 'followers' || which === 'requests' ? 'follower' : 'following';
  const status: Status = which === 'followers' || which === 'following' ? 'accepted' : 'pending';
  return byOffset<PersonColumns & { person_id: string }, Person>(cursor, (r) => person(r.person_id, r), (db, from, n) =>
    db.from('follow_card').select('person_id, handle, display_name').eq('direction', direction).eq('status', status)
      .order('created_at', { ascending: false }).order('person_id').range(from, from + n - 1));
}

/**
 * Hides you and the other person from each other everywhere. It also removes
 * follows both ways, comments and cheers on each other's activities, and
 * membership of crews and quests that the other one runs. Say so before calling.
 */
export async function block(id: string): Promise<void> { await insertOnce('block', { blocked_id: id }); }

/** Follows do not come back. */
export async function unblock(id: string): Promise<void> {
  const me = await myId();
  await request((db) => db.from('block').delete().eq('blocker_id', me).eq('blocked_id', id));
}

export async function listBlocked(cursor?: string | null): Promise<Page<Person>> {
  return byOffset<PersonColumns & { person_id: string }, Person>(cursor, (r) => person(r.person_id, r), (db, from, n) =>
    db.rpc('my_blocks', { p_limit: n, p_offset: from }));
}

// ---------------------------------------------------------------- Shared activities

export type Audience = Exclude<Privacy, 'private'>;

export interface Post {
  id: string;
  author: Person;
  sport: Sport;
  title: string;
  notes: string;
  /** Rounded down to the quarter hour. */
  startedAt: number;
  elapsedS: number;
  movingS: number;
  distanceM: number;
  climbM: number;
  /** 'followers' or 'public'. Public means everyone signed in, not the open web. */
  audience: Audience;
  /** Encoded lines for decodePolyline(). Separate pieces, because hidden places leave gaps. Empty means no map. */
  pieces: string[];
  /** Hidden by a moderator. Only the author still sees it. */
  hidden: boolean;
  cheers: number;
  comments: number;
  /** You cheered it. */
  cheered: boolean;
  isMine: boolean;
  /** The id of the activity on this phone. Only set on your own posts. */
  activityId: string | null;
}

interface PostRow extends PersonColumns {
  id: string; author_id: string; sport: Sport; title: string; notes: string; started_at: string; elapsed_s: number; moving_s: number;
  distance_m: number; climb_m: number; audience: Audience; pieces: string[]; hidden: boolean; cheers: number; comments: number;
  cheered: boolean; is_mine: boolean; activity_id: string | null;
}
const toPost = (r: PostRow): Post => ({
  id: r.id, author: person(r.author_id, r), sport: r.sport, title: r.title, notes: r.notes, startedAt: Date.parse(r.started_at),
  elapsedS: r.elapsed_s, movingS: r.moving_s, distanceM: r.distance_m, climbM: r.climb_m, audience: r.audience, pieces: r.pieces,
  hidden: r.hidden, cheers: r.cheers, comments: r.comments, cheered: r.cheered, isMine: r.is_mine, activityId: r.activity_id,
});

async function posts(filter: { p_person?: string; p_crew?: string }, cursor?: string | null): Promise<Page<Post>> {
  const [before, beforeId] = cursor?.split('|') ?? [];
  const rows = await request<PostRow[]>((db) => db.rpc('feed', { ...filter, p_before: before ?? null, p_before_id: beforeId ?? null, p_limit: PAGE + 1 }));
  const items = rows.slice(0, PAGE);
  const last = items[items.length - 1];
  return { items: items.map(toPost), next: rows.length > PAGE && last ? `${last.started_at}|${last.id}` : null };
}

/** Your activities and those of everyone you follow, newest first. */
export const getFeed = (cursor?: string | null): Promise<Page<Post>> => posts({}, cursor);
/** One person's activities, as far as you may see them. */
export const getPersonPosts = (personId: string, cursor?: string | null): Promise<Page<Post>> => posts({ p_person: personId }, cursor);
/** Activities by a crew's members, as far as you may see them. Empty unless you are a member. */
export const getCrewPosts = (crewId: string, cursor?: string | null): Promise<Page<Post>> => posts({ p_crew: crewId }, cursor);

export const getPost = async (id: string): Promise<Post> =>
  toPost(await request<PostRow>((db) => db.from('post_card').select().eq('id', id).single()));

/** The shared copy of an activity on this phone, or null when it is not shared. */
export async function getPostForActivity(activityId: string): Promise<Post | null> {
  const me = await myId();
  const rows = await request<PostRow[]>((db) => db.from('post_card').select().eq('author_id', me).eq('activity_id', activityId));
  return rows[0] ? toPost(rows[0]) : null;
}

/** What is uploaded for one activity. Only buildShare() should make this. */
export interface Share {
  activityId: string; sport: Sport; title: string; notes: string; startedAt: number; elapsedS: number; movingS: number;
  distanceM: number; climbM: number; audience: Audience; pieces: string[];
}

/** Used by syncNow(). Screens change the activity on the phone and let syncNow() send it. */
export const sharePost = (s: Share): Promise<string> => request<string>((db) => db.rpc('share_post', {
  p_activity_id: s.activityId, p_sport: s.sport, p_title: s.title, p_notes: s.notes, p_started_at: new Date(s.startedAt).toISOString(),
  p_elapsed_s: s.elapsedS, p_moving_s: s.movingS, p_distance_m: s.distanceM, p_climb_m: s.climbM, p_audience: s.audience, p_pieces: s.pieces,
}));

/** The lines of your newest shared activities, as anyone who may see them gets them. Used by syncNow() on a new phone. */
export async function listMyLines(): Promise<string[][]> {
  const me = await myId();
  const rows = await request<{ pieces: string[] }[]>((db) => db.from('post').select('pieces').eq('author_id', me).order('started_at', { ascending: false }).limit(100));
  return rows.map((r) => r.pieces);
}

/** Used by syncNow(). Fine to repeat. */
export async function removePosts(activityIds: readonly string[]): Promise<void> {
  // Ids travel in the address, which has a length limit.
  for (let i = 0; i < activityIds.length; i += 50) {
    await request((db) => db.from('post').delete().in('activity_id', activityIds.slice(i, i + 50)));
  }
}

export async function setCheer(postId: string, on: boolean): Promise<void> {
  if (on) { await insertOnce('cheer', { post_id: postId }); return; }
  const me = await myId();
  await request((db) => db.from('cheer').delete().eq('post_id', postId).eq('person_id', me));
}

/** Who cheered, newest first. */
export async function listCheers(postId: string, cursor?: string | null): Promise<Page<Person>> {
  return byOffset<PersonColumns & { person_id: string }, Person>(cursor, (r) => person(r.person_id, r), (db, from, n) =>
    db.from('cheer_card').select('person_id, handle, display_name').eq('post_id', postId)
      .order('created_at', { ascending: false }).order('person_id').range(from, from + n - 1));
}

export interface Comment {
  id: string;
  author: Person;
  body: string;
  createdAt: number;
  /** Hidden by a moderator. Only the author still sees it. */
  hidden: boolean;
  isMine: boolean;
  /** True for your own comments and for every comment on your activity. */
  canDelete: boolean;
}
interface CommentRow extends PersonColumns {
  id: string; author_id: string; body: string; created_at: string; hidden: boolean; is_mine: boolean; can_delete: boolean;
}
const toComment = (r: CommentRow): Comment => ({
  id: r.id, author: person(r.author_id, r), body: r.body, createdAt: Date.parse(r.created_at), hidden: r.hidden, isMine: r.is_mine, canDelete: r.can_delete,
});

/** Oldest first. */
export async function listComments(postId: string, cursor?: string | null): Promise<Page<Comment>> {
  return byOffset(cursor, toComment, (db, from, n) =>
    db.from('comment_card').select().eq('post_id', postId).order('created_at').order('id').range(from, from + n - 1));
}

export async function addComment(postId: string, body: string): Promise<Comment> {
  const { id } = await request<{ id: string }>((db) => db.from('comment').insert({ post_id: postId, body: body.trim() }).select('id').single());
  return toComment(await request<CommentRow>((db) => db.from('comment_card').select().eq('id', id).single()));
}

export async function deleteComment(id: string): Promise<void> { await request((db) => db.from('comment').delete().eq('id', id)); }

// ---------------------------------------------------------------- Crews

export type CrewRole = 'owner' | 'admin' | 'member';

export interface CrewCard {
  id: string;
  name: string;
  about: string;
  sport: Sport | null;
  /** False means that the owner or an admin approves each new member. */
  isOpen: boolean;
  createdAt: number;
  members: number;
  /** Everyone can see who runs a Crew, so that anyone can block them. Null when they cannot be shown. */
  owner: Person | null;
  myRole: CrewRole | null;
  /** 'pending' means you asked to join. Null means you are not in it. */
  myStatus: Status | null;
  /** Reports hid it until we have looked at it. Only its members still see it. */
  hidden: boolean;
}
interface CrewRow {
  id: string; name: string; about: string; sport: Sport | null; is_open: boolean; created_at: string; members: number;
  my_role: CrewRole | null; my_status: Status | null; owner_id: string | null; handle: string | null; display_name: string | null; hidden: boolean;
}
const toCrew = (r: CrewRow): CrewCard => ({
  id: r.id, name: r.name, about: r.about, sport: r.sport, isOpen: r.is_open, createdAt: Date.parse(r.created_at), members: r.members,
  owner: r.owner_id && r.handle && r.display_name ? { id: r.owner_id, handle: r.handle, name: r.display_name } : null,
  myRole: r.my_role, myStatus: r.my_status, hidden: r.hidden === true,
});

/** Crews with the text in their name, by name. An empty text lists all of them. */
export const searchCrews = (text: string, cursor?: string | null): Promise<Page<CrewCard>> =>
  byOffset(cursor, toCrew, (db, from, n) => db.rpc('list_crews', { p_mine: false, p_query: text.trim(), p_limit: n, p_offset: from }));

/** Crews you are in or asked to join. */
export const listMyCrews = (cursor?: string | null): Promise<Page<CrewCard>> =>
  byOffset(cursor, toCrew, (db, from, n) => db.rpc('list_crews', { p_mine: true, p_query: '', p_limit: n, p_offset: from }));

export const getCrew = async (id: string): Promise<CrewCard> =>
  toCrew(await request<CrewRow>((db) => db.from('crew_card').select().eq('id', id).single()));

export interface CrewDetails { name: string; about: string; sport: Sport | null; isOpen: boolean }
const crewColumns = (c: Partial<CrewDetails>) => ({
  ...(c.name != null && { name: c.name.trim() }), ...(c.about != null && { about: c.about.trim() }),
  ...(c.sport !== undefined && { sport: c.sport }), ...(c.isOpen != null && { is_open: c.isOpen }),
});

/** Returns the new crew's id. You become its owner. */
export const createCrew = async (c: CrewDetails): Promise<string> =>
  (await request<{ id: string }>((db) => db.from('crew').insert(crewColumns(c)).select('id').single())).id;

/** Owner and admins. */
export async function updateCrew(id: string, c: Partial<CrewDetails>): Promise<void> {
  mustHit(await request<unknown[]>((db) => db.from('crew').update(crewColumns(c)).eq('id', id).select('id')));
}

/** Owner only. Also deletes the crew's quests. */
export async function deleteCrew(id: string): Promise<void> {
  mustHit(await request<unknown[]>((db) => db.from('crew').delete().eq('id', id).select('id')));
}

/** Returns 'accepted' for an open crew, or 'pending' when someone must approve. */
export async function joinCrew(id: string): Promise<Status> {
  await insertOnce('crew_member', { crew_id: id });
  return (await getCrew(id)).myStatus ?? 'pending';
}

/**
 * Leaves, or takes back a request. When the owner leaves, the crew passes to an
 * admin, or else to the member who joined first. An empty crew is deleted.
 */
export async function leaveCrew(id: string): Promise<void> {
  const me = await myId();
  await request((db) => db.from('crew_member').delete().eq('crew_id', id).eq('person_id', me));
}

export interface CrewMember { person: Person; role: CrewRole; status: Status; joinedAt: number | null; isMe: boolean }

/** 'accepted' lists members, for members only. 'pending' lists requests, for the owner and admins only. */
export async function listCrewMembers(crewId: string, status: Status, cursor?: string | null): Promise<Page<CrewMember>> {
  return byOffset<PersonColumns & { person_id: string; role: CrewRole; status: Status; joined_at: string | null; is_me: boolean }, CrewMember>(cursor,
    (r) => ({ person: person(r.person_id, r), role: r.role, status: r.status, joinedAt: r.joined_at ? Date.parse(r.joined_at) : null, isMe: r.is_me }),
    (db, from, n) => db.from('crew_member_card').select().eq('crew_id', crewId).eq('status', status)
      .order('created_at').order('person_id').range(from, from + n - 1));
}

/** Owner and admins. */
export async function acceptCrewMember(crewId: string, personId: string): Promise<void> {
  mustHit(await request<unknown[]>((db) => db.from('crew_member').update({ status: 'accepted' })
    .eq('crew_id', crewId).eq('person_id', personId).eq('status', 'pending').select('person_id')));
}

/** Removes a member or declines a request. Admins can remove members. Only the owner can remove admins. */
export async function removeCrewMember(crewId: string, personId: string): Promise<void> {
  mustHit(await request<unknown[]>((db) => db.from('crew_member').delete().eq('crew_id', crewId).eq('person_id', personId).select('person_id')));
}

/** Owner only. Choosing 'owner' hands the crew over and makes you an admin. */
export async function setCrewRole(crewId: string, personId: string, role: CrewRole): Promise<void> {
  await request((db) => db.rpc('set_crew_role', { p_crew: crewId, p_person: personId, p_role: role }));
}

// ---------------------------------------------------------------- Quests

/** Show this wherever someone joins a quest and above its results. */
export const QUEST_NOTE = 'Only shared activities count, and hidden parts of a route count as an estimate. Everyone in the Quest sees your total, including activities you share with followers only. Private activities stay on your phone and do not count.';

export interface QuestCard {
  id: string;
  title: string;
  metric: Metric;
  /** Null counts every sport. */
  sport: Sport | null;
  /** Metres, seconds, or a count, depending on the metric. */
  target: number;
  startsAt: number;
  endsAt: number;
  /** Set for a quest that only the members of a crew can see. */
  crew: { id: string; name: string } | null;
  creator: Person;
  members: number;
  joined: boolean;
  isMine: boolean;
}
interface QuestRow extends PersonColumns {
  id: string; title: string; metric: Metric; sport: Sport | null; target: number; starts_at: string; ends_at: string; crew_id: string | null;
  crew_name: string | null; creator_id: string; members: number; joined: boolean; is_mine: boolean;
}
const toQuest = (r: QuestRow): QuestCard => ({
  id: r.id, title: r.title, metric: r.metric, sport: r.sport, target: r.target, startsAt: Date.parse(r.starts_at), endsAt: Date.parse(r.ends_at),
  crew: r.crew_id ? { id: r.crew_id, name: r.crew_name ?? '' } : null, creator: person(r.creator_id, r), members: r.members, joined: r.joined, isMine: r.is_mine,
});

/** 'mine' are quests you joined, with finished ones last. 'open' are running quests you could join. */
export const listQuests = (which: 'mine' | 'open', cursor?: string | null): Promise<Page<QuestCard>> =>
  byOffset(cursor, toQuest, (db, from, n) => db.rpc('list_quests', { p_scope: which, p_limit: n, p_offset: from }));

export const listCrewQuests = (crewId: string, cursor?: string | null): Promise<Page<QuestCard>> =>
  byOffset(cursor, toQuest, (db, from, n) => db.rpc('list_quests', { p_scope: 'crew', p_crew: crewId, p_limit: n, p_offset: from }));

export const getQuest = async (id: string): Promise<QuestCard> =>
  toQuest(await request<QuestRow>((db) => db.from('quest_card').select().eq('id', id).single()));

/**
 * Returns the new quest's id. You join it at once. It must last from 1 to 375
 * days, end in the future, and start no more than 31 days ago. It cannot be
 * edited later, because people joined it as it was.
 */
export const createQuest = async (q: { title: string; metric: Metric; sport: Sport | null; target: number; startsAt: number; endsAt: number; crewId?: string | null }): Promise<string> =>
  (await request<{ id: string }>((db) => db.from('quest').insert({
    title: q.title.trim(), metric: q.metric, sport: q.sport, target: q.target, crew_id: q.crewId ?? null,
    starts_at: new Date(q.startsAt).toISOString(), ends_at: new Date(q.endsAt).toISOString(),
  }).select('id').single())).id;

export async function joinQuest(id: string): Promise<void> { await insertOnce('quest_member', { quest_id: id }); }

export async function leaveQuest(id: string): Promise<void> {
  const me = await myId();
  await request((db) => db.from('quest_member').delete().eq('quest_id', id).eq('person_id', me));
}

/** The creator, or the owner and admins of the quest's crew. */
export async function deleteQuest(id: string): Promise<void> {
  mustHit(await request<unknown[]>((db) => db.from('quest').delete().eq('id', id).select('id')));
}

export interface QuestResult { place: number; person: Person; /** Same unit as the quest's target. */ value: number; isMe: boolean }

/** The best 200 results, and always yours. Empty unless you joined. Equal totals share a place. Show QUEST_NOTE with it. */
export async function getQuestProgress(id: string): Promise<QuestResult[]> {
  const rows = await request<(PersonColumns & { place: number; person_id: string; value: number; is_me: boolean })[]>((db) => db.rpc('quest_progress', { p_quest: id }));
  return rows.map((r) => ({ place: r.place, person: person(r.person_id, r), value: r.value, isMe: r.is_me }));
}

// ---------------------------------------------------------------- Reports

export const REPORT_REASONS = [
  { value: 'spam', label: 'Spam or a scam' },
  { value: 'harassment', label: 'Bullying or harassment' },
  { value: 'hate', label: 'Hate' },
  { value: 'sexual', label: 'Sexual content' },
  { value: 'violence', label: 'Violence or threats' },
  { value: 'self_harm', label: 'Self-harm' },
  { value: 'impersonation', label: 'Pretending to be someone else' },
  { value: 'privacy', label: 'Shares private information' },
  { value: 'dangerous', label: 'Encourages something dangerous' },
  { value: 'other', label: 'Something else' },
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number]['value'];

/** Offer block() afterwards for a person. Reporting the same thing twice counts once. */
export async function report(kind: 'person' | 'post' | 'comment' | 'crew' | 'quest', id: string, reason: ReportReason, note = ''): Promise<void> {
  await request((db) => db.rpc('report_content', { p_kind: kind, p_target: id, p_reason: reason, p_note: note.trim() }));
}
