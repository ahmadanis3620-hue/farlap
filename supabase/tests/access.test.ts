/** Attempts to read or change what a person should not, as their real database role. */
import { SPORTS } from '../../mobile/src/core/types';
import { connect, openBackend, share, type Backend, type Caller } from './database';
import { beforeAll, describe, expect, it } from './deps';

const DENIED = /^42501 /;
let b: Backend;
beforeAll(async () => { b = await openBackend(); }, 60_000);

const titles = async (who: Caller, where = 'true') =>
  (await who.sql(`select title from public.post_card where ${where} order by title`)).map((r) => r.title);

describe('what the web roles can reach at all', () => {
  it('has row level security on every table', async () => {
    const open = await b.owner(`select oid::regclass::text as name from pg_class
      where relnamespace in ('public'::regnamespace, 'private'::regnamespace) and relkind in ('r', 'p') and not relrowsecurity`);
    expect(open).toEqual([]);
  });

  it('refuses every table and view to people who are not signed in', async () => {
    const all = await b.owner(`select n.nspname || '.' || c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname in ('public', 'private') and c.relkind in ('r', 'p', 'v')`);
    expect(all.length).toBeGreaterThan(20);
    for (const { name } of all) {
      expect(await b.anon.fails(`select * from ${name}`), `read ${name}`).toMatch(DENIED);
      const [row] = await b.owner("select has_table_privilege('anon', $1, 'select, insert, update, delete, truncate, references, trigger') as any_right", [name]);
      expect(row, `any right on ${name}`).toEqual({ any_right: false });
    }
    const columns = await b.owner(`select table_name, column_name, privilege_type from information_schema.column_privileges
      where grantee in ('anon', 'PUBLIC') and table_schema in ('public', 'private')`);
    expect(columns).toEqual([]);
  });

  it('lets each role run only the listed functions', async () => {
    const runnable = async (role: string, schema: string) => (await b.owner(`select proname from pg_proc
      where pronamespace = $1::regnamespace and has_function_privilege($2, oid, 'execute') order by proname`, [schema, role])).map((r) => r.proname);
    expect(await runnable('anon', 'public')).toEqual(['safety_view']);
    expect(await runnable('anon', 'private')).toEqual([]);
    expect(await runnable('authenticated', 'public')).toEqual([
      'accept_terms', 'create_profile', 'delete_my_account', 'feed', 'list_crews', 'list_quests', 'me', 'my_blocks', 'quest_progress',
      'report_content', 'safety_push', 'safety_start', 'safety_stop', 'safety_view', 'set_crew_role', 'share_post']);
    expect((await runnable('authenticated', 'private')).filter((f) => /^(mod_|clean_up|limit_rate|require)/.test(f as string))).toEqual([]);
  });

  it('gives the app no way to name an author, role, or date', async () => {
    const rows = await b.owner(`select table_name || '.' || column_name || ' ' || lower(privilege_type) as grant
      from information_schema.column_privileges where grantee = 'authenticated' and table_schema = 'public'
        and privilege_type in ('INSERT', 'UPDATE') order by 1`);
    const forbidden = /\.(id|author_id|person_id|follower_id|blocker_id|creator_id|owner_id|role|created_at|joined_at|hidden_at|suspended_at|terms_accepted_at) /;
    expect(rows.length).toBeGreaterThan(20);
    expect(rows.map((r) => r.grant).filter((g) => forbidden.test(g as string))).toEqual([]);
    expect(rows.map((r) => r.grant).filter((g) => /\.status /.test(g as string))).toEqual(['crew_member.status update', 'follow.status update']);
  });

  it('pins the search path of every function and applies the reader\'s rules in every view', async () => {
    expect(await b.owner(`select proname from pg_proc where pronamespace in ('public'::regnamespace, 'private'::regnamespace)
      and not coalesce(proconfig @> array['search_path=""'], false)`)).toEqual([]);
    expect(await b.owner(`select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'v'
      and not coalesce(reloptions @> array['security_invoker=true'], false)`)).toEqual([]);
  });

  it('keeps future tables and functions closed', async () => {
    await b.db.exec('set role migrator; create table public.later (id int); create function public.later_fn() returns int language sql as $$ select 1 $$; reset role;');
    for (const who of [b.anon, await b.signUp()]) {
      expect(await who.fails('select * from public.later')).toMatch(DENIED);
      expect(await who.fails('select public.later_fn()')).toMatch(DENIED);
    }
    await b.db.exec('drop table public.later; drop function public.later_fn();');
  });

  it('knows the same sports as the app', async () => {
    const [row] = await b.owner(`select pg_get_constraintdef(oid) as def from pg_constraint where contypid = 'private.sport'::regtype`);
    expect([...(row!.def as string).matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).sort()).toEqual([...SPORTS].sort());
  });
});

describe('profiles', () => {
  let ana: Caller;
  beforeAll(async () => { ana = await b.person('pro_ana'); });

  it('are made once, with accepted terms, and with a strict handle', async () => {
    const p = await b.signUp();
    const make = 'select public.create_profile($1, $2, $3)';
    expect(await p.fails(make, ['pro_new', 'New', false])).toMatch(/not_allowed/);
    expect(await p.fails(make, ['pro_new', 'New', null])).toMatch(/not_allowed/);
    // Upper case is folded, so this is the handle that already exists.
    expect(await p.fails(make, ['PRO_ANA', 'New', true])).toMatch(/^23505 .*profile_handle_key/);
    for (const bad of ['ab', 'a'.repeat(21), '1abc', 'has space', 'dash-ed', 'admin', 'farlap_team', 'émile', "a'b"]) {
      expect(await p.fails(make, [bad, 'New', true]), bad).toMatch(/^23514 /);
    }
    for (const bad of ['', '   ', 'x'.repeat(41), 'two\nlines', 'a\u202eb']) {
      expect(await p.fails(make, ['pro_new', bad, true]), JSON.stringify(bad)).toMatch(/^23514 /);
    }
    await p.sql(make, ['pro_new', 'New', true]);
    expect(await p.fails(make, ['pro_two', 'New', true])).toMatch(/^23505 .*profile_pkey/);
    expect(await p.fails(`insert into public.profile (id, handle, display_name) values ('${p.id}', 'direct', 'x')`)).toMatch(DENIED);
  });

  it('hide the terms and suspension columns, and cannot be used to undo a suspension', async () => {
    const eve = await b.person('pro_eve');
    expect(await eve.fails('select suspended_at from public.profile')).toMatch(DENIED);
    expect(await eve.fails('select terms_accepted_at from public.profile')).toMatch(DENIED);
    expect(await eve.fails('select * from public.profile')).toMatch(DENIED);
    expect(await eve.fails('update public.profile set suspended_at = null')).toMatch(DENIED);
    expect(await eve.fails(`update public.profile set id = '${ana.id}'`)).toMatch(DENIED);
    expect(await eve.fails('delete from public.profile')).toMatch(DENIED);
    expect(await eve.sql("update public.profile set display_name = 'Hacked' returning id")).toEqual([{ id: eve.id }]);
    expect(await eve.sql(`select display_name from public.profile where id = '${ana.id}'`)).toEqual([{ display_name: 'Name of pro_ana' }]);
  });

  it('never show an email address', async () => {
    expect(await ana.fails('select email from auth.users')).toMatch(DENIED);
  });
});

describe('shared activities', () => {
  let ana: Caller, fay: Caller, eve: Caller, secret: string, open: string;
  beforeAll(async () => {
    [ana, fay, eve] = [await b.person('post_ana'), await b.person('post_fay'), await b.person('post_eve')];
    secret = await share(ana, { title: 'For followers' });
    open = await share(ana, { title: 'For everyone', audience: 'public' });
  });

  it('show follower-only ones to accepted followers and nobody else', async () => {
    await eve.sql('insert into public.follow (target_id) values ($1)', [ana.id]); // Asked, not accepted.
    expect(await titles(eve, `author_id = '${ana.id}'`)).toEqual(['For everyone']);
    expect(await eve.sql('select id from public.post where id = $1', [secret])).toEqual([]);
    expect(await eve.sql('select id from public.feed(p_person => $1)', [ana.id])).toEqual([{ id: open }]);
    expect(await eve.sql('select id from public.feed()')).toEqual([]);

    await connect(fay, ana);
    expect(await titles(fay, `author_id = '${ana.id}'`)).toEqual(['For everyone', 'For followers']);
    expect(await fay.sql('select title from public.feed()')).toHaveLength(2);
    // Following is one way: Ana does not see Fay's.
    await share(fay, { title: 'Of Fay' });
    expect(await titles(ana, `author_id = '${fay.id}'`)).toEqual([]);

    await ana.sql('delete from public.follow where follower_id = $1', [fay.id]);
    expect(await titles(fay, `author_id = '${ana.id}'`)).toEqual(['For everyone']);
  });

  it('take no cheers or comments from people who cannot see them', async () => {
    expect(await eve.fails('insert into public.cheer (post_id) values ($1)', [secret])).toMatch(DENIED);
    expect(await eve.fails("insert into public.comment (post_id, body) values ($1, 'hi')", [secret])).toMatch(DENIED);
    await ana.sql("insert into public.comment (post_id, body) values ($1, 'my own')", [secret]);
    await ana.sql('insert into public.cheer (post_id) values ($1)', [secret]);
    expect(await eve.sql('select * from public.comment where post_id = $1', [secret])).toEqual([]);
    expect(await eve.sql('select * from public.cheer where post_id = $1', [secret])).toEqual([]);
    expect(await eve.sql('select * from public.comment_card where post_id = $1', [secret])).toEqual([]);
  });

  it('cannot be written in someone else\'s name', async () => {
    const cols = 'author_id, activity_id, sport, title, started_at, elapsed_s, moving_s, distance_m, climb_m, audience';
    const vals = `'${ana.id}', gen_random_uuid(), 'run', 'Forged', date_trunc('hour', now()), 1, 1, 1, 1, 'public'`;
    expect(await eve.fails(`insert into public.post (${cols}) values (${vals})`)).toMatch(DENIED);
    const mine = await share(eve, { title: 'Of Eve' });
    expect(await eve.fails(`update public.post set author_id = '${ana.id}' where id = '${mine}'`)).toMatch(DENIED);
    expect(await eve.fails(`update public.post set hidden_at = null where id = '${mine}'`)).toMatch(DENIED);
    expect(await eve.fails(`insert into public.comment (post_id, body, author_id) values ('${open}', 'x', '${ana.id}')`)).toMatch(DENIED);
    expect(await eve.fails(`insert into public.cheer (post_id, person_id) values ('${open}', '${ana.id}')`)).toMatch(DENIED);
  });

  it('cannot be changed, moved, or deleted by others', async () => {
    expect(await eve.sql("update public.post set title = 'Hacked' where id = $1 returning id", [open])).toEqual([]);
    expect(await eve.sql('delete from public.post where id = $1 returning id', [open])).toEqual([]);
    expect(await eve.fails("update public.comment set body = 'x'")).toMatch(DENIED);
    const [comment] = await ana.sql("insert into public.comment (post_id, body) values ($1, 'Thanks') returning id", [open]);
    expect(await eve.sql('delete from public.comment where id = $1 returning id', [comment!.id])).toEqual([]);
    // Knowing the phone's id for an activity is of no use: Eve gets a post of her own.
    const [row] = await b.owner('select activity_id from public.post where id = $1', [open]);
    const activity = row!.activity_id as string;
    expect(await share(eve, { activity, title: 'Squat' })).not.toBe(open);
    await share(ana, { activity, title: 'For everyone', audience: 'public' });
    expect(await titles(ana, `id = '${open}'`)).toEqual(['For everyone']);
  });

  it('let the author remove comments on their own activity', async () => {
    const [row] = await eve.sql("insert into public.comment (post_id, body) values ($1, 'Rude') returning id", [open]);
    const id = row!.id;
    expect(await fay.sql('select can_delete from public.comment_card where id = $1', [id])).toEqual([{ can_delete: false }]);
    expect(await ana.sql('select can_delete from public.comment_card where id = $1', [id])).toEqual([{ can_delete: true }]);
    expect(await ana.sql('delete from public.comment where id = $1 returning id', [id])).toEqual([{ id }]);
  });

  it('are refused with an exact start time, bad numbers, or bad map data', async () => {
    const post = (o: { at?: string; sport?: string; title?: string; notes?: string; elapsed?: number; moving?: number; m?: number; audience?: string; pieces?: unknown }) =>
      eve.fails('select public.share_post(gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, 0, $8, $9)', [
        o.sport ?? 'run', o.title ?? 'T', o.notes ?? '', o.at ?? '2026-01-02T03:45:00Z', o.elapsed ?? 60, o.moving ?? 60, o.m ?? 100, o.audience ?? 'public',
        'pieces' in o ? o.pieces : ['_p~iF~ps|U']]);
    expect(await post({})).toBeNull();
    for (const bad of [
      { at: '2026-01-02T03:04:00Z' }, { at: '2026-01-02T03:45:05Z' }, { at: '2026-01-02T03:45:00.5Z' }, { at: '2099-01-01T00:00:00Z' }, { at: '1950-01-01T00:00:00Z' },
      { sport: 'golf' }, { title: ' ' }, { title: 'x'.repeat(121) }, { notes: 'x'.repeat(4001) }, { elapsed: -1 }, { moving: 61 }, { m: -1 },
      { m: 5_000_001 }, { audience: 'private' }, { audience: 'crew' }, { pieces: ['<b>nope</b> '] }, { pieces: [null] }, { pieces: null },
      { pieces: Array(101).fill('_p~iF~ps|U') }, { pieces: ['_'.repeat(100_001)] },
    ]) expect(await post(bad), JSON.stringify(bad).slice(0, 80)).toMatch(/^(23514|23502|PT400) /);
  });
});

describe('follow requests', () => {
  it('cannot be accepted by the person who asked', async () => {
    const [ana, eve] = [await b.person('fol_ana'), await b.person('fol_eve')];
    expect(await eve.fails("insert into public.follow (target_id, status) values ($1, 'accepted')", [ana.id])).toMatch(DENIED);
    expect(await eve.fails('insert into public.follow (target_id, follower_id) values ($1, $2)', [eve.id, ana.id])).toMatch(DENIED);
    expect(await eve.sql('insert into public.follow (target_id) values ($1) returning status', [ana.id])).toEqual([{ status: 'pending' }]);
    expect(await eve.sql("update public.follow set status = 'accepted' returning status")).toEqual([]);
    expect(await eve.fails(`update public.follow set target_id = '${eve.id}'`)).toMatch(DENIED);
    expect(await ana.sql("update public.follow set status = 'accepted' returning follower_id")).toEqual([{ follower_id: eve.id }]);
    // A finished request cannot be turned back into one that looks new.
    expect(await ana.sql("update public.follow set status = 'pending' returning status")).toEqual([]);
  });

  it('are accepted at once by an open profile', async () => {
    const [ana, eve] = [await b.person('fol_open', { open: true }), await b.person('fol_fan')];
    expect(await eve.sql('insert into public.follow (target_id) values ($1) returning status', [ana.id])).toEqual([{ status: 'accepted' }]);
    expect(await eve.fails('insert into public.follow (target_id) values ($1)', [eve.id])).toMatch(/^23514 /);
  });

  it('are visible only to the two people involved', async () => {
    const eve = await b.person('fol_nosy');
    expect((await b.owner('select * from public.follow')).length).toBeGreaterThan(0);
    expect(await eve.sql('select * from public.follow')).toEqual([]);
    expect(await eve.sql('select * from public.follow_card')).toEqual([]);
    expect(await eve.sql("select followers from public.person_card where handle = 'fol_open'")).toEqual([{ followers: 1 }]);
  });
});

describe('blocking', () => {
  let ana: Caller, bob: Caller, cat: Caller;
  let anaPost: string, bobPost: string, catPost: string, crew: string, quest: string;
  beforeAll(async () => {
    [ana, bob, cat] = [await b.person('blk_ana', { open: true }), await b.person('blk_bob', { open: true }), await b.person('blk_cat', { open: true })];
    for (const [x, y] of [[ana, bob], [bob, ana], [cat, ana], [cat, bob]] as const) await connect(x, y);
    [anaPost, bobPost, catPost] = [await share(ana, { title: 'A', audience: 'public' }), await share(bob, { title: 'B', audience: 'public' }), await share(cat, { title: 'C', audience: 'public' })];
    for (const p of [ana, bob]) for (const post of [anaPost, bobPost, catPost]) {
      await p.sql('insert into public.cheer (post_id) values ($1)', [post]);
      await p.sql('insert into public.comment (post_id, body) values ($1, $2)', [post, p === ana ? 'from Ana' : 'from Bob']);
    }
    crew = (await cat.sql("insert into public.crew (name, is_open) values ('Cat crew', true) returning id"))[0]!.id as string;
    quest = (await cat.sql(`insert into public.quest (title, metric, target, starts_at, ends_at)
      values ('Cat quest', 'distance', 1000, now() - interval '2 days', now() + interval '2 days') returning id`))[0]!.id as string;
    for (const p of [ana, bob]) {
      await p.sql('insert into public.crew_member (crew_id) values ($1)', [crew]);
      await p.sql('insert into public.quest_member (quest_id) values ($1)', [quest]);
    }
    await ana.sql('insert into public.block (blocked_id) values ($1)', [bob.id]);
  });

  it('hides each person from the other, everywhere', async () => {
    for (const [me, other, otherPost] of [[ana, bob, bobPost], [bob, ana, anaPost]] as const) {
      const queries = [
        `select id from public.profile where id = '${other.id}'`,
        `select id from public.person_card where id = '${other.id}'`,
        `select id from public.post where author_id = '${other.id}'`,
        `select id from public.feed(p_person => '${other.id}')`,
        `select id from public.feed() where author_id = '${other.id}'`,
        `select id from public.feed(p_crew => '${crew}') where author_id = '${other.id}'`,
        `select * from public.comment where author_id = '${other.id}'`,
        `select * from public.cheer where person_id = '${other.id}'`,
        `select * from public.crew_member where person_id = '${other.id}'`,
        `select * from public.crew_member_card where person_id = '${other.id}'`,
        `select * from public.quest_member where person_id = '${other.id}'`,
        `select * from public.quest_progress('${quest}') where person_id = '${other.id}'`,
        `select * from public.follow where '${other.id}' in (follower_id, target_id)`,
        `select * from public.follow_card where person_id = '${other.id}'`,
      ];
      for (const q of queries) {
        expect(await me.sql(q), q).toEqual([]);
        // The same question from Cat finds something, so the check above means something.
        if (!q.includes('follow')) expect(await cat.sql(q), q).not.toEqual([]);
      }
      // On Cat's activity the two no longer see each other, not even in the counts.
      expect(await me.sql(`select cheers, comments from public.post_card where id = '${catPost}'`)).toEqual([{ cheers: 1, comments: 1 }]);
      expect(await me.fails(`insert into public.cheer (post_id) values ('${otherPost}')`)).toMatch(DENIED);
      expect(await me.fails(`insert into public.comment (post_id, body) values ('${otherPost}', 'x')`)).toMatch(DENIED);
    }
    expect(await cat.sql(`select cheers, comments from public.post_card where id = '${catPost}'`)).toEqual([{ cheers: 2, comments: 2 }]);
  });

  it('removes follows both ways and prevents new ones, without saying why', async () => {
    expect(await b.owner('select 1 from public.follow where $1 in (follower_id, target_id) and $2 in (follower_id, target_id)', [ana.id, bob.id])).toEqual([]);
    const nobody = await bob.fails('insert into public.follow (target_id) values (gen_random_uuid())');
    expect(nobody).toMatch(/unavailable/);
    expect(await bob.fails('insert into public.follow (target_id) values ($1)', [ana.id])).toBe(nobody);
    expect(await ana.fails('insert into public.follow (target_id) values ($1)', [bob.id])).toBe(nobody);
  });

  it('deletes what they left on each other\'s activities', async () => {
    expect(await cat.sql(`select 1 from public.comment where post_id = '${anaPost}' and author_id = '${bob.id}'`)).toEqual([]);
    expect(await cat.sql(`select 1 from public.cheer where post_id = '${bobPost}' and person_id = '${ana.id}'`)).toEqual([]);
    expect(await cat.sql(`select 1 from public.comment where post_id = '${anaPost}' and author_id = '${ana.id}'`)).toHaveLength(1);
  });

  it('is invisible to the blocked person and to everyone else', async () => {
    expect(await bob.sql('select * from public.block')).toEqual([]);
    expect(await cat.sql('select * from public.block')).toEqual([]);
    expect(await bob.sql('select * from public.my_blocks()')).toEqual([]);
    expect(await bob.sql('delete from public.block returning blocker_id')).toEqual([]);
    expect(await bob.fails('insert into public.block (blocked_id, blocker_id) values ($1, $2)', [cat.id, ana.id])).toMatch(DENIED);
    expect(await ana.sql('select handle from public.my_blocks()')).toEqual([{ handle: 'blk_bob' }]);
  });

  it('keeps a blocked person out of crews the other owns, whoever blocked whom', async () => {
    const [own, pest] = [await b.person('blk_own'), await b.person('blk_pest')];
    const [row] = await own.sql("insert into public.crew (name, is_open) values ('Own crew', true) returning id");
    const id = row!.id;
    await pest.sql('insert into public.crew_member (crew_id) values ($1)', [id]);
    // Blocking the owner must not be a way to stay in the crew unseen.
    await pest.sql('insert into public.block (blocked_id) values ($1)', [own.id]);
    expect(await b.owner('select person_id from public.crew_member where crew_id = $1', [id])).toEqual([{ person_id: own.id }]);
    expect(await pest.sql('select id from public.crew where id = $1', [id])).toEqual([]);
    expect(await pest.fails('insert into public.crew_member (crew_id) values ($1)', [id])).toMatch(/unavailable/);
  });

  it('can be undone, but does not bring follows back', async () => {
    await ana.sql('delete from public.block where blocked_id = $1', [bob.id]);
    expect(await bob.sql('select handle, my_follow from public.person_card where id = $1', [ana.id])).toEqual([{ handle: 'blk_ana', my_follow: null }]);
  });
});

describe('crews', () => {
  let own: Caller, adm: Caller, mem: Caller, eve: Caller, crew: string;
  const role = async (p: Caller) => (await b.owner('select role, status from public.crew_member where crew_id = $1 and person_id = $2', [crew, p.id]))[0];
  beforeAll(async () => {
    [own, adm, mem, eve] = [await b.person('crw_own'), await b.person('crw_adm'), await b.person('crw_mem'), await b.person('crw_eve')];
    crew = (await own.sql("insert into public.crew (name) values ('Hill crew') returning id"))[0]!.id as string;
    for (const p of [adm, mem, eve]) await p.sql('insert into public.crew_member (crew_id) values ($1)', [crew]);
    await own.sql("update public.crew_member set status = 'accepted' where person_id in ($1, $2)", [adm.id, mem.id]);
    await own.sql('select public.set_crew_role($1, $2, $3)', [crew, adm.id, 'admin']);
  });

  it('give a new member no way to choose a role or skip approval', async () => {
    expect(await role(own)).toEqual({ role: 'owner', status: 'accepted' });
    expect(await role(eve)).toEqual({ role: 'member', status: 'pending' });
    const fresh = await b.person('crw_new');
    expect(await fresh.fails("insert into public.crew_member (crew_id, role) values ($1, 'admin')", [crew])).toMatch(DENIED);
    expect(await fresh.fails("insert into public.crew_member (crew_id, status) values ($1, 'accepted')", [crew])).toMatch(DENIED);
    expect(await fresh.fails('insert into public.crew_member (crew_id, person_id) values ($1, $2)', [crew, own.id])).toMatch(DENIED);
    expect(await eve.sql("update public.crew_member set status = 'accepted' returning person_id")).toEqual([]);
    expect(await mem.sql("update public.crew_member set status = 'accepted' returning person_id")).toEqual([]);
  });

  it('do not let anyone but the owner change roles', async () => {
    for (const p of [adm, mem, eve]) {
      expect(await p.fails("update public.crew_member set role = 'owner'")).toMatch(DENIED);
      for (const who of [own, adm, mem, eve]) {
        expect(await p.fails('select public.set_crew_role($1, $2, $3)', [crew, who.id, 'admin'])).toMatch(/not_allowed/);
      }
    }
    // Someone who has not been accepted cannot be promoted either.
    expect(await own.fails('select public.set_crew_role($1, $2, $3)', [crew, eve.id, 'admin'])).toMatch(/not_allowed/);
    expect(await own.fails('select public.set_crew_role($1, $2, $3)', [crew, own.id, 'member'])).toMatch(/not_allowed/);
  });

  it('show members to members only, and requests to admins only', async () => {
    const seen = async (p: Caller) => (await p.sql('select handle from public.crew_member_card where crew_id = $1 order by handle', [crew])).map((r) => r.handle);
    expect(await seen(own)).toEqual(['crw_adm', 'crw_eve', 'crw_mem', 'crw_own']);
    expect(await seen(adm)).toEqual(['crw_adm', 'crw_eve', 'crw_mem', 'crw_own']);
    expect(await seen(mem)).toEqual(['crw_adm', 'crw_mem', 'crw_own']);
    expect(await seen(eve)).toEqual(['crw_eve']);
    expect(await eve.sql('select members, my_role, my_status from public.crew_card where id = $1', [crew])).toEqual([{ members: 3, my_role: 'member', my_status: 'pending' }]);
  });

  it('can be edited and emptied only by the right people', async () => {
    for (const p of [mem, eve]) {
      expect(await p.sql("update public.crew set name = 'Hacked' returning id")).toEqual([]);
      expect(await p.sql('delete from public.crew returning id')).toEqual([]);
      expect(await p.sql('delete from public.crew_member where person_id <> $1 returning person_id', [p.id])).toEqual([]);
    }
    expect(await adm.sql('delete from public.crew where id = $1 returning id', [crew])).toEqual([]);
    expect(await adm.sql('delete from public.crew_member where person_id = $1 returning person_id', [own.id])).toEqual([]);
    expect(await adm.sql("update public.crew set about = 'Hills' returning id")).toEqual([{ id: crew }]);
    expect(await adm.sql('delete from public.crew_member where person_id = $1 returning person_id', [eve.id])).toEqual([{ person_id: eve.id }]);
  });

  it('pass to the admin, then the longest-standing member, when the owner leaves', async () => {
    const late = await b.person('crw_late');
    await late.sql('insert into public.crew_member (crew_id) values ($1)', [crew]);
    await adm.sql("update public.crew_member set status = 'accepted' where person_id = $1", [late.id]);
    await own.sql('delete from public.crew_member where crew_id = $1 and person_id = $2', [crew, own.id]);
    expect(await role(adm)).toEqual({ role: 'owner', status: 'accepted' });
    await adm.sql('delete from public.crew_member where crew_id = $1 and person_id = $2', [crew, adm.id]);
    expect(await role(mem)).toEqual({ role: 'owner', status: 'accepted' });
    // Handing over on purpose leaves the old owner as an admin.
    await mem.sql('select public.set_crew_role($1, $2, $3)', [crew, late.id, 'owner']);
    expect([await role(mem), await role(late)]).toEqual([{ role: 'admin', status: 'accepted' }, { role: 'owner', status: 'accepted' }]);
    await mem.sql('delete from public.crew_member where crew_id = $1 and person_id = $2', [crew, mem.id]);
    await late.sql('delete from public.crew_member where crew_id = $1 and person_id = $2', [crew, late.id]);
    expect(await b.owner('select id from public.crew where id = $1', [crew])).toEqual([]);
  });
});

describe('reports', () => {
  it('can be sent but never read, and moderation tools are out of reach', async () => {
    const [ana, eve] = [await b.person('rep_ana'), await b.person('rep_eve')];
    const post = await share(eve, { title: 'Bad words', audience: 'public' });
    await ana.sql("select public.report_content('post', $1, 'hate', 'Please look')", [post]);
    await ana.sql("select public.report_content('post', $1, 'spam')", [post]);
    for (const p of [ana, eve]) {
      expect(await p.fails('select * from public.report')).toMatch(DENIED);
      expect(await p.fails('delete from public.report')).toMatch(DENIED);
      expect(await p.fails('update public.report set closed_at = now()')).toMatch(DENIED);
      expect(await p.fails("insert into public.report (reporter_id, target_kind, target_id, reason) values (gen_random_uuid(), 'post', gen_random_uuid(), 'spam')")).toMatch(DENIED);
      expect(await p.fails('select * from private.report_queue')).toMatch(DENIED);
      expect(await p.fails("select private.mod_suspend('rep_ana')")).toMatch(DENIED);
      expect(await p.fails("select private.mod_hide('post', gen_random_uuid())")).toMatch(DENIED);
      expect(await p.fails('select private.clean_up()')).toMatch(DENIED);
    }
    await eve.sql('delete from public.post where id = $1', [post]);
    expect(await b.owner('select reason, note, snapshot, made_by, reported_by from private.report_queue where target_id = $1', [post])).toEqual([
      { reason: 'hate', note: 'Please look', snapshot: 'Bad words\nFelt good', made_by: 'rep_eve', reported_by: 'rep_ana' }]);
    expect(await ana.fails("select public.report_content('post', gen_random_uuid(), 'spam')")).toMatch(/unavailable/);
    expect(await ana.fails("select public.report_content('person', $1, 'spam')", [ana.id])).toMatch(/invalid/);
    expect(await ana.fails("select public.report_content('person', $1, 'boring')", [eve.id])).toMatch(/^23514 /);
  });
});

describe('safety links', () => {
  const points = (...mins: number[]) => JSON.stringify(mins.map((m) => ({ t: Date.now() - m * 60_000, lat: 51.5 + m / 1000, lon: -0.1234567 })));
  const view = async (who: Caller, token: string) => (await who.sql('select public.safety_view($1) as v', [token]))[0]!.v as Record<string, unknown> | null;
  const start = async (who: Caller, hours = 6) => (await who.sql('select * from public.safety_start($1, $2)', ['run', hours]))[0] as { id: string; token: string; expires_at: Date };
  const expire = (id: string) => b.owner("update public.safety_link set created_at = now() - interval '3 hours', expires_at = now() - interval '1 second' where id = $1", [id]);

  it('show a name, a sport, and points to anyone with the secret, and nothing more', async () => {
    const ana = await b.person('saf_ana');
    const link = await start(ana);
    expect(link.token).toMatch(/^[0-9a-f]{64}$/);
    expect(await view(b.anon, link.token)).toEqual({ name: 'Name of saf_ana', sport: 'run', updated_at: null, points: [] });
    expect(await ana.sql('select public.safety_push($1, $2) as ok', [link.id, points(2, 1)])).toEqual([{ ok: true }]);
    const seen = await view(b.anon, link.token);
    expect(Object.keys(seen!).sort()).toEqual(['name', 'points', 'sport', 'updated_at']);
    expect(seen!.points).toEqual([[51.502, -0.12346], [51.501, -0.12346]]);
  });

  it('give one same empty answer for wrong, ended, and expired secrets', async () => {
    const ana = await b.person('saf_end');
    const link = await start(ana);
    await ana.sql('select public.safety_push($1, $2)', [link.id, points(1)]);
    for (const guess of ['', 'x', link.id, link.token.slice(1), link.token.toUpperCase(), `${link.token} `, '0'.repeat(64), '%']) {
      expect(await view(b.anon, guess), guess).toBeNull();
    }
    expect((await b.anon.sql('select public.safety_view(null) as v'))[0]!.v).toBeNull();

    await expire(link.id);
    expect(await view(b.anon, link.token)).toBeNull();
    // The phone hears that it is over, and its points go at the same moment.
    expect(await ana.sql('select public.safety_push($1, $2) as ok', [link.id, points(0)])).toEqual([{ ok: false }]);
    expect(await b.owner('select 1 from public.safety_point where link_id = $1', [link.id])).toEqual([]);

    const second = await start(ana);
    await ana.sql('select public.safety_push($1, $2)', [second.id, points(1)]);
    await ana.sql('select public.safety_stop($1)', [second.id]);
    expect(await view(b.anon, second.token)).toBeNull();
    expect(await b.owner('select 1 from public.safety_link where owner_id = $1', [ana.id])).toEqual([]);
    expect(await b.owner('select 1 from public.safety_point where link_id = $1', [second.id])).toEqual([]);
  });

  it('keep secrets, hashes, and points out of every table read', async () => {
    const [ana, eve] = [await b.person('saf_own'), await b.person('saf_eve')];
    const link = await start(ana);
    for (const who of [ana, eve, b.anon]) {
      expect(await who.fails('select token_hash from public.safety_link')).toMatch(DENIED);
      expect(await who.fails('select * from public.safety_point')).toMatch(DENIED);
    }
    const [row] = await b.owner('select *, encode(token_hash, $2) as hex from public.safety_link where id = $1', [link.id, 'hex']);
    expect(JSON.stringify(row)).not.toContain(link.token);
    // Knowing the link's id is not enough to add false positions or end it.
    expect(await eve.sql('select public.safety_push($1, $2) as ok', [link.id, points(1)])).toEqual([{ ok: false }]);
    await eve.sql('select public.safety_stop($1)', [link.id]);
    expect(await view(b.anon, link.token)).toMatchObject({ points: [] });
    expect(await b.anon.fails('select * from public.safety_start($1, 6)', ['run'])).toMatch(DENIED);
  });

  it('last a day at most, exist one at a time, and are cleaned up', async () => {
    const ana = await b.person('saf_max');
    for (const hours of [0, -1, 24.1, 1000, null, Number.NaN]) {
      expect(await ana.fails('select * from public.safety_start($1, $2)', ['run', hours]), String(hours)).toMatch(/invalid/);
    }
    const [byDefault] = await ana.sql("select extract(epoch from expires_at - now())::int as s from public.safety_start('ride')");
    expect(byDefault).toEqual({ s: 6 * 3600 });
    const first = await start(ana, 24);
    const second = await start(ana, 1);
    expect([await view(b.anon, first.token), await view(b.anon, second.token)].map((v) => v !== null)).toEqual([false, true]);
    await expire(second.id);
    await b.owner('select private.clean_up()');
    expect(await b.owner('select 1 from public.safety_link where id = $1', [second.id])).toEqual([]);
  });

  it('refuse broken points and thin out long tracks without losing the newest', async () => {
    const ana = await b.person('saf_long');
    const link = await start(ana);
    for (const bad of ['{}', '5', JSON.stringify(Array(121).fill({ t: Date.now(), lat: 1, lon: 1 })), JSON.stringify([{ t: Date.now(), lat: 91, lon: 0 }]), JSON.stringify([{ t: Date.now() }])]) {
      expect(await ana.fails('select public.safety_push($1, $2)', [link.id, bad]), bad.slice(0, 40)).toMatch(/^(PT400|23514|23502) /);
    }
    await b.owner(`insert into public.safety_point select $1::uuid, now() - i * interval '10 seconds', 10 + i / 10000.0, 20 from generate_series(0, 7000) i`, [link.id]);
    await ana.sql('select public.safety_push($1, $2)', [link.id, '[]']);
    expect(await b.owner('select count(*)::int as n from public.safety_point where link_id = $1', [link.id])).toEqual([{ n: 6000 }]);
    const seen = (await view(b.anon, link.token))!.points as number[][];
    expect(seen.length).toBeLessThanOrEqual(1000);
    expect(seen.length).toBeGreaterThan(400);
    expect(seen[seen.length - 1]).toEqual([10, 20]);
  });
});

describe('writing without reading', () => {
  // "returning" and "where" also apply the rules for reading, which can hide a
  // weak rule for writing. These attacks use neither.
  it('changes nothing that belongs to someone else, in any table', async () => {
    const [own, wait, eve] = [await b.person('bln_own', { open: true }), await b.person('bln_wait'), await b.person('bln_eve')];
    const [crew] = await own.sql("insert into public.crew (name, is_open) values ('Blind crew', true) returning id");
    await eve.sql('insert into public.crew_member (crew_id) values ($1)', [crew!.id]);
    await own.sql('update public.crew set is_open = false where id = $1', [crew!.id]);
    await wait.sql('insert into public.crew_member (crew_id) values ($1)', [crew!.id]);
    await own.sql('insert into public.follow (target_id) values ($1)', [wait.id]);
    const post = await share(own, { audience: 'public' });
    await own.sql("insert into public.comment (post_id, body) values ($1, 'x')", [post]);
    await own.sql('insert into public.cheer (post_id) values ($1)', [post]);
    await own.sql('insert into public.block (blocked_id) values ($1)', [(await b.person('bln_foe')).id]);
    await own.sql("insert into public.quest (title, metric, target, starts_at, ends_at) values ('Blind quest', 'count', 1, now(), now() + interval '2 days')");
    await eve.sql('insert into public.follow (target_id) values ($1)', [own.id]);

    const tables = (await b.owner("select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' order by 1")).map((r) => r.relname as string);
    /** Every row that does not mention Eve. */
    const others = async () => Object.fromEntries(await Promise.all(tables.map(async (t) =>
      [t, (await b.owner(`select x::text as row from public.${t} x where position($1 in x::text) = 0 order by 1`, [eve.id])).map((r) => r.row)] as const)));
    const before = await others();
    expect(tables.filter((t) => !before[t]!.length && !['report', 'safety_link', 'safety_point'].includes(t))).toEqual([]);

    for (const text of [
      "update public.follow set status = 'accepted'", "update public.crew_member set status = 'accepted'",
      "update public.post set title = 'Hacked'", "update public.crew set name = 'Hacked'", 'update public.profile set is_open = not is_open',
    ]) await eve.sql(text);
    for (const t of tables) await eve.fails(`delete from public.${t}`);
    expect(await others()).toEqual(before);
  });
});
