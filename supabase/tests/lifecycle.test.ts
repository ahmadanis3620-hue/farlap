/** Suspension, account deletion, quests, limits, and paging. */
import { randomUUID } from 'node:crypto';
import { connect, openBackend, share, type Backend, type Caller } from './database';
import { beforeAll, describe, expect, it } from './deps';

const DENIED = /^42501 |not_allowed/;
let b: Backend;
beforeAll(async () => { b = await openBackend(); }, 60_000);

const QUEST = `insert into public.quest (title, metric, target, starts_at, ends_at, sport, crew_id)
  values ('A quest', $1, 1000, now() - interval '2 days', now() + interval '2 days', $2, $3) returning id`;
const newQuest = async (p: Caller, metric = 'distance', sport: string | null = null, crew: string | null = null) => (await p.sql(QUEST, [metric, sport, crew]))[0]!.id as string;
const newCrew = async (p: Caller, name: string, open = true) =>
  (await p.sql('insert into public.crew (name, is_open) values ($1, $2) returning id', [name, open]))[0]!.id as string;

/** Every table in the project, so a table added later is checked too. */
const tables = async () => (await b.owner(`select n.nspname || '.' || c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname in ('public', 'private', 'auth') and c.relkind in ('r', 'p') order by 1`)).map((r) => r.name as string);

/** Tables with any row that mentions one of these texts, in any column. */
async function traces(...texts: string[]): Promise<string[]> {
  const found: string[] = [];
  for (const t of await tables()) {
    const [row] = await b.owner(`select count(*)::int as n from ${t} x where exists (select 1 from unnest($1::text[]) w where position(w in x::text) > 0)`, [texts]);
    if ((row!.n as number) > 0) found.push(t);
  }
  return found;
}

describe('suspension', () => {
  let bad: Caller, fan: Caller, post: string, fanPost: string, crew: string, quest: string, token: string, link: string, asked: Caller;
  beforeAll(async () => {
    [bad, fan, asked] = [await b.person('sus_bad'), await b.person('sus_fan', { open: true }), await b.person('sus_ask')];
    await connect(fan, bad);
    await asked.sql('insert into public.follow (target_id) values ($1)', [bad.id]);
    post = await share(bad, { audience: 'public', title: 'Offensive' });
    fanPost = await share(fan, { audience: 'public' });
    await bad.sql("insert into public.comment (post_id, body) values ($1, 'Offensive')", [fanPost]);
    await bad.sql('insert into public.cheer (post_id) values ($1)', [fanPost]);
    crew = await newCrew(bad, 'Bad crew', false);
    await asked.sql('insert into public.crew_member (crew_id) values ($1)', [crew]);
    quest = await newQuest(bad);
    await fan.sql('insert into public.quest_member (quest_id) values ($1)', [quest]);
    const [row] = await bad.sql("select * from public.safety_start('run')");
    [token, link] = [row!.token as string, row!.id as string];
    // Set by hand in the table editor, without the helper that also ends safety links.
    await b.owner('update public.profile set suspended_at = now() where id = $1', [bad.id]);
  });

  it('blocks every kind of write', async () => {
    const writes: [string, unknown[]?][] = [
      ["update public.profile set display_name = 'New' returning id"],
      ["select public.share_post(gen_random_uuid(), 'run', 'T', '', date_trunc('hour', now()), 1, 1, 1, 1, 'public', '{}')"],
      ["insert into public.post (activity_id, sport, title, started_at, elapsed_s, moving_s, distance_m, climb_m, audience) values (gen_random_uuid(), 'run', 'T', date_trunc('hour', now()), 1, 1, 1, 1, 'public')"],
      ["update public.post set title = 'New' returning id"],
      ["insert into public.comment (post_id, body) values ($1, 'x')", [fanPost]],
      ['insert into public.follow (target_id) values ($1)', [fan.id]],
      ["update public.follow set status = 'accepted' returning follower_id"],
      ["insert into public.crew (name) values ('Another')"],
      ["update public.crew set name = 'New name' returning id"],
      ['delete from public.crew returning id'],
      ["update public.crew_member set status = 'accepted' returning person_id"],
      ['insert into public.crew_member (crew_id) values ($1)', [await newCrew(fan, 'Fan crew')]],
      ['select public.set_crew_role($1, $2, $3)', [crew, asked.id, 'admin']],
      [QUEST, ['count', null, null]],
      ['insert into public.quest_member (quest_id) values ($1)', [await newQuest(fan)]],
      ["select public.report_content('person', $1, 'spam')", [fan.id]],
      ["select * from public.safety_start('run')"],
      ["select public.safety_push($1, '[]')", [link]],
    ];
    for (const [text, params] of writes) {
      // Refused outright, or no row that the person may change.
      const result = await bad.sql(text, params).then((rows) => rows.length, (e: { code: string; message: string }) => `${e.code} ${e.message}`);
      if (result !== 0) expect(result, text).toMatch(DENIED);
    }
    await bad.sql('delete from public.cheer where post_id = $1', [fanPost]);
    expect(await bad.fails('insert into public.cheer (post_id) values ($1)', [fanPost])).toMatch(DENIED);
  });

  it('hides everything the person made', async () => {
    for (const q of [
      `select id from public.person_card where id = '${bad.id}'`, `select id from public.post where author_id = '${bad.id}'`,
      'select id from public.feed() where title = \'Offensive\'', "select id from public.comment where body = 'Offensive'",
      `select id from public.quest where id = '${quest}'`, `select * from public.quest_progress('${quest}')`,
      `select id from public.crew where id = '${crew}'`, `select * from public.follow_card where person_id = '${bad.id}'`,
    ]) expect(await fan.sql(q), q).toEqual([]);
    expect(await b.anon.sql('select public.safety_view($1) as v', [token])).toEqual([{ v: null }]);
  });

  it('tells the person, still lets them remove their own things, and can be lifted', async () => {
    expect(await bad.sql('select suspended from public.me()')).toEqual([{ suspended: true }]);
    expect(await bad.sql('delete from public.follow where target_id = $1 or follower_id = $1 returning 1 as one', [bad.id])).not.toEqual([]);
    expect(await b.owner("select private.mod_suspend('SUS_BAD', false) as r")).toEqual([{ r: 'Allowed again' }]);
    expect(await fan.sql(`select id from public.post where id = '${post}'`)).toEqual([{ id: post }]);
    expect(await b.owner("select private.mod_suspend('sus_bad') as r")).toEqual([{ r: 'Suspended' }]);
    expect(await b.owner('select 1 from public.safety_link where owner_id = $1', [bad.id])).toEqual([]);
    expect(await b.owner("select private.mod_suspend('nobody_here') as r")).toEqual([{ r: 'Nobody has that handle' }]);
    expect(await bad.sql('delete from public.post where id = $1 returning id', [post])).toEqual([{ id: post }]);
  });

  it('is separate from hiding one thing, which its author can see but not undo', async () => {
    const [ana, eve] = [await b.person('hid_ana'), await b.person('hid_eve')];
    const id = await share(ana, { audience: 'public', activity: randomUUID() });
    const [comment] = await ana.sql("insert into public.comment (post_id, body) values ($1, 'Mean') returning id", [fanPost]);
    await b.owner("select private.mod_hide('post', $1), private.mod_hide('comment', $2)", [id, comment!.id]);
    expect(await eve.sql('select id from public.post where id = $1', [id])).toEqual([]);
    expect(await eve.sql('select id from public.comment where id = $1', [comment!.id])).toEqual([]);
    expect(await ana.sql('select hidden from public.post_card where id = $1', [id])).toEqual([{ hidden: true }]);
    await ana.sql("update public.post set title = 'Edited' where id = $1", [id]);
    expect(await eve.sql('select id from public.post where id = $1', [id])).toEqual([]);
    await b.owner("select private.mod_hide('post', $1, false)", [id]);
    expect(await eve.sql('select title from public.post where id = $1', [id])).toEqual([{ title: 'Edited' }]);
  });
});

describe('terms', () => {
  it('must be accepted again before writing if the owner asks for it', async () => {
    const ana = await b.person('trm_ana');
    await b.owner('update public.profile set terms_accepted_at = null where id = $1', [ana.id]);
    await expect(share(ana)).rejects.toThrow(/row-level security/);
    await ana.sql('select public.accept_terms()');
    await expect(share(ana)).resolves.toBeTruthy();
  });

  it('are needed by someone signed in without a profile, who can write nothing', async () => {
    const p = await b.signUp();
    await expect(share(p)).rejects.toThrow();
    expect(await p.fails("insert into public.crew (name) values ('Ghost crew')")).toMatch(DENIED);
    expect(await p.fails("select * from public.safety_start('run')")).toMatch(DENIED);
    expect(await p.sql('select * from public.me()')).toEqual([]);
  });
});

describe('deleting an account', () => {
  it('leaves nothing behind in any table, and passes crews on', async () => {
    const [gone, pal, heir] = [await b.person('del_gone', { open: true }), await b.person('del_pal', { open: true }), await b.person('del_heir')];
    const words = 'Unusual words 8461';
    const activity = randomUUID();
    await connect(gone, pal);
    await connect(pal, gone);
    await gone.sql('insert into public.block (blocked_id) values ($1)', [(await b.person('del_foe')).id]);
    await (await b.person('del_foe2')).sql('insert into public.block (blocked_id) values ($1)', [gone.id]);
    const mine = await share(gone, { title: words, activity });
    const theirs = await share(pal);
    for (const [p, post] of [[gone, theirs], [pal, mine]] as const) {
      await p.sql('insert into public.cheer (post_id) values ($1)', [post]);
      await p.sql('insert into public.comment (post_id, body) values ($1, $2)', [post, p === gone ? words : 'Nice']);
    }
    const [shared, alone] = [await newCrew(gone, 'Shared crew'), await newCrew(gone, words)];
    for (const p of [pal, heir]) await p.sql('insert into public.crew_member (crew_id) values ($1)', [shared]);
    await gone.sql('select public.set_crew_role($1, $2, $3)', [shared, heir.id, 'admin']);
    // Waiting for approval does not make someone a member who could inherit.
    await gone.sql('update public.crew set is_open = false where id = $1', [alone]);
    await pal.sql('insert into public.crew_member (crew_id) values ($1)', [alone]);
    const quest = await newQuest(gone);
    await pal.sql('insert into public.quest_member (quest_id) values ($1)', [quest]);
    await gone.sql('insert into public.quest_member (quest_id) values ($1)', [await newQuest(pal)]);
    await gone.sql("select public.report_content('person', $1, 'spam', $2)", [pal.id, words]);
    await pal.sql("select public.report_content('post', $1, 'spam')", [mine]);
    // A hidden post is also remembered by its activity.
    await b.owner('update public.post set hidden_at = now() where id = $1', [mine]);
    const [link] = await gone.sql("select * from public.safety_start('run')");
    await gone.sql('select public.safety_push($1, $2)', [link!.id, JSON.stringify([{ t: Date.now(), lat: 1, lon: 1 }])]);

    const needles = [gone.id, 'del_gone', words, activity, link!.id as string];
    // Everything above touched every table, or the check below would prove little.
    // The word list is about nobody.
    expect(await traces(...needles)).toEqual((await tables()).filter((t) => t !== 'private.banned_word'));

    expect(await b.anon.fails('select public.delete_my_account()')).toMatch(DENIED);
    await gone.sql('select public.delete_my_account()');
    expect(await traces(...needles)).toEqual([]);

    expect(await b.owner('select person_id from public.crew_member where crew_id = $1 and role = $2', [shared, 'owner'])).toEqual([{ person_id: heir.id }]);
    expect(await pal.sql('select my_role, members from public.crew_card where id = $1', [shared])).toEqual([{ my_role: 'member', members: 2 }]);
    expect(await b.owner('select 1 from public.crew where id = $1', [alone])).toEqual([]);
    expect(await pal.sql('select handle from public.me()')).toEqual([{ handle: 'del_pal' }]);
    // The phone may keep a valid sign-in for up to an hour. It can do nothing with it.
    expect(await gone.fails('select public.delete_my_account()')).toMatch(DENIED);
    expect(await gone.fails("select public.create_profile('del_again', 'Again', true)")).toMatch(/^23503 /);
  });

  it('does the same when the project owner deletes the person in the dashboard', async () => {
    const [gone, pal] = [await b.person('ded_gone'), await b.person('ded_pal')];
    const crew = await newCrew(gone, 'Dashboard crew');
    await pal.sql('insert into public.crew_member (crew_id) values ($1)', [crew]);
    await share(gone);
    await b.owner('delete from auth.users where id = $1', [gone.id]);
    expect(await traces(gone.id)).toEqual([]);
    expect(await pal.sql('select my_role from public.crew_card where id = $1', [crew])).toEqual([{ my_role: 'owner' }]);
  });
});

describe('quests', () => {
  const totals = async (p: Caller, quest: string) =>
    Object.fromEntries((await p.sql('select handle, value from public.quest_progress($1)', [quest])).map((r) => [r.handle, r.value]));

  it('add up what members shared in the period, and only show totals to members', async () => {
    const [ana, ben, eve] = [await b.person('qst_ana', { open: true }), await b.person('qst_ben'), await b.person('qst_eve')];
    const ago = (days: number) => new Date(Date.now() - days * 86_400_000);
    await share(ana, { distance: 3000 });
    await share(ana, { distance: 4000, audience: 'public' });
    await share(ana, { distance: 900, sport: 'ride' });
    await share(ana, { distance: 50_000, at: ago(5) }); // Before the quest.
    await share(ben, { distance: 5000 });
    const [any, runs, times, count] = [await newQuest(ana), await newQuest(ana, 'distance', 'run'), await newQuest(ana, 'time'), await newQuest(ana, 'count')];
    await ben.sql('insert into public.quest_member (quest_id) values ($1), ($2)', [any, runs]);
    expect(await totals(ana, any)).toEqual({ qst_ana: 7900, qst_ben: 5000 });
    expect(await totals(ben, runs)).toEqual({ qst_ana: 7000, qst_ben: 5000 });
    expect(await totals(ana, times)).toEqual({ qst_ana: 5100 });
    expect(await totals(ana, count)).toEqual({ qst_ana: 3 });
    // Eve can see that the quest exists, but not who is in it or how they do.
    expect(await eve.sql('select members, joined from public.quest_card where id = $1', [any])).toEqual([{ members: 2, joined: false }]);
    expect(await totals(eve, any)).toEqual({});
    expect(await eve.sql('select * from public.quest_member where quest_id = $1', [any])).toEqual([]);
    // Totals never open the activities behind them.
    expect(await ben.sql(`select title from public.post where author_id = '${ana.id}' and audience = 'followers'`)).toEqual([]);
    // Unsharing takes it out of the total.
    await ben.sql('delete from public.post');
    expect(await totals(ana, any)).toEqual({ qst_ana: 7900, qst_ben: 0 });
  });

  it('of a closed profile are hidden from strangers, and only the creator deletes them', async () => {
    const [ana, eve] = [await b.person('qcl_ana'), await b.person('qcl_eve')];
    const quest = await newQuest(ana);
    expect(await eve.sql('select id from public.quest where id = $1', [quest])).toEqual([]);
    expect(await eve.fails('insert into public.quest_member (quest_id) values ($1)', [quest])).toMatch(DENIED);
    await connect(eve, ana);
    await eve.sql('insert into public.quest_member (quest_id) values ($1)', [quest]);
    expect(await eve.sql('delete from public.quest where id = $1 returning id', [quest])).toEqual([]);
    expect(await eve.fails('insert into public.quest_member (quest_id, person_id) values ($1, $2)', [quest, ana.id])).toMatch(DENIED);
    expect(await ana.sql('delete from public.quest where id = $1 returning id', [quest])).toEqual([{ id: quest }]);
  });

  it('of a crew are for current members only, even if the creator leaves', async () => {
    const [own, mem, eve] = [await b.person('qcr_own'), await b.person('qcr_mem', { open: true }), await b.person('qcr_eve')];
    const crew = await newCrew(own, 'Quest crew');
    await mem.sql('insert into public.crew_member (crew_id) values ($1)', [crew]);
    expect(await eve.fails(QUEST, ['count', null, crew])).toMatch(DENIED);
    const quest = await newQuest(mem, 'count', null, crew);
    await own.sql('insert into public.quest_member (quest_id) values ($1)', [quest]);
    expect(await eve.sql('select id from public.quest where id = $1', [quest])).toEqual([]);
    expect(Object.keys(await totals(own, quest)).sort()).toEqual(['qcr_mem', 'qcr_own']);
    await own.sql('delete from public.crew_member where crew_id = $1 and person_id = $2', [crew, mem.id]);
    expect(await mem.sql('select id from public.quest where id = $1', [quest])).toEqual([]);
    expect(await totals(mem, quest)).toEqual({});
    expect(await mem.fails('insert into public.quest_member (quest_id) values ($1)', [quest])).toMatch(DENIED);
    expect(Object.keys(await totals(own, quest))).toEqual(['qcr_own']);
    expect(await own.sql('delete from public.quest where id = $1 returning id', [quest])).toEqual([{ id: quest }]);
  });

  it('have sensible dates and targets, and close when they end', async () => {
    const ana = await b.person('qdt_ana', { open: true });
    const make = (from: string, to: string, target = 10) => ana.fails(`insert into public.quest (title, metric, target, starts_at, ends_at)
      values ('Dates', 'count', $1, now() + $2::interval, now() + $3::interval)`, [target, from, to]);
    expect(await make('0', '7 days')).toBeNull();
    for (const [from, to, target] of [['0', '-1 day'], ['0', '1 hour'], ['0', '400 days'], ['-60 days', '1 day'], ['-3 days', '-1 day'], ['400 days', '410 days'], ['0', '7 days', 0], ['0', '7 days', Infinity]] as const) {
      expect(await make(from, to, target), `${from} to ${to}`).toMatch(/^(PT400|23514) /);
    }
    const quest = await newQuest(ana);
    await b.owner("update public.quest set starts_at = now() - interval '3 days', ends_at = now() - interval '1 hour' where id = $1", [quest]);
    const late = await b.person('qdt_late');
    expect(await late.fails('insert into public.quest_member (quest_id) values ($1)', [quest])).toMatch(DENIED);
  });
});

describe('limits per hour', () => {
  it('count writes, so deleting and trying again does not help', async () => {
    const [ana, pal] = [await b.person('lim_ana'), await b.person('lim_pal', { open: true })];
    const post = await share(pal, { audience: 'public' });
    const tries = {
      comment: { n: 60, text: 'insert into public.comment (post_id, body) values ($1, $$x$$)', params: [post], undo: 'delete from public.comment' },
      follow: { n: 60, text: 'insert into public.follow (target_id) values ($1)', params: [pal.id], undo: 'delete from public.follow' },
      crew: { n: 5, text: "insert into public.crew (name) values ('Spam crew')", params: [], undo: 'delete from public.crew' },
      report: { n: 20, text: "select public.report_content('person', $1, 'spam')", params: [pal.id], undo: null },
      post: { n: 200, text: "select public.share_post(gen_random_uuid(), 'run', 'T', '', date_trunc('hour', now()), 1, 1, 1, 1, 'public', '{}')", params: [], undo: 'delete from public.post' },
    };
    for (const [kind, t] of Object.entries(tries)) {
      // Jump close to the limit instead of making hundreds of requests.
      await ana.sql(t.text, t.params);
      if (t.undo) await ana.sql(t.undo);
      await b.owner('update private.rate_bucket set hits = $1 where person_id = $2 and kind = $3', [t.n - 1, ana.id, kind]);
      if (!t.undo) await b.owner('delete from public.report where reporter_id = $1', [ana.id]);
      expect(await ana.fails(t.text, t.params), `last allowed ${kind}`).toBeNull();
      if (t.undo) await ana.sql(t.undo); else await b.owner('delete from public.report where reporter_id = $1', [ana.id]);
      expect(await ana.fails(t.text, t.params), `one ${kind} too many`).toBe('PT429 rate_limited');
    }
    // Other people are not affected, and the next hour starts again.
    await expect(share(pal)).resolves.toBeTruthy();
    await b.owner("update private.rate_bucket set hour = hour - interval '1 hour' where person_id = $1", [ana.id]);
    await expect(share(ana)).resolves.toBeTruthy();
    expect(await ana.fails('delete from private.rate_bucket')).toMatch(DENIED);
  });

  it('do not count editing an activity that is already shared', async () => {
    const ana = await b.person('lim_edit');
    const activity = randomUUID();
    const first = await share(ana, { activity, title: 'One' });
    expect(await share(ana, { activity, title: 'Two', audience: 'public' })).toBe(first);
    expect(await ana.sql('select title, audience, activity_id from public.post_card where is_mine')).toEqual([{ title: 'Two', audience: 'public', activity_id: activity }]);
    expect(await b.owner("select hits from private.rate_bucket where person_id = $1 and kind = 'post'", [ana.id])).toEqual([{ hits: 1 }]);
  });
});

describe('lists', () => {
  it('page through a feed without gaps or repeats, even when start times are equal', async () => {
    const [ana, ben, me] = [await b.person('pag_ana', { open: true }), await b.person('pag_ben', { open: true }), await b.person('pag_me')];
    const at = new Date('2026-05-01T06:00:00Z');
    for (let i = 0; i < 7; i++) await share(i % 2 ? ana : ben, { at, title: `Same ${i}` });
    await share(me, { at: new Date('2026-05-02T06:00:00Z'), title: 'Mine' });
    await connect(me, ana);
    await connect(me, ben);
    const seen: string[] = [];
    let from: [unknown, unknown] = [null, null];
    for (let page = 0; page < 10; page++) {
      const rows = await me.sql('select id, title, started_at from public.feed($1, $2, 3)', from);
      if (!rows.length) break;
      seen.push(...rows.map((r) => r.title as string));
      const last = rows[rows.length - 1]!;
      from = [last.started_at, last.id];
    }
    expect(seen[0]).toBe('Mine');
    expect([...seen].sort()).toEqual(['Mine', ...Array.from({ length: 7 }, (_, i) => `Same ${i}`)].sort());
    expect(await me.sql('select id from public.feed(p_limit => 1000000)')).toHaveLength(8);
    expect(await me.sql('select id from public.feed(p_limit => -5)')).toHaveLength(1);
  });

  it('find crews by part of the name and quests by scope', async () => {
    const [ana, eve] = [await b.person('lst_ana', { open: true }), await b.person('lst_eve')];
    const crew = await newCrew(ana, 'Leeds 100% Joggers_1');
    const names = async (p: Caller, q: string, mine = false) => (await p.sql('select name from public.list_crews($1, $2)', [mine, q])).map((r) => r.name);
    expect(await names(eve, 'jogg')).toEqual(['Leeds 100% Joggers_1']);
    expect(await names(eve, '0% J')).toEqual(['Leeds 100% Joggers_1']);
    expect(await names(eve, '%zz')).toEqual([]);
    expect(await names(eve, '', true)).toEqual([]);
    expect(await names(ana, '', true)).toEqual(['Leeds 100% Joggers_1']);
    const [open, inCrew] = [await newQuest(ana), await newQuest(ana, 'count', null, crew)];
    const ids = async (p: Caller, scope: string, c: string | null = null) => (await p.sql('select id from public.list_quests($1, $2, 50)', [scope, c])).map((r) => r.id);
    expect(await ids(eve, 'open')).toContain(open);
    expect(await ids(eve, 'open')).not.toContain(inCrew);
    expect((await ids(ana, 'mine')).sort()).toEqual([open, inCrew].sort());
    expect(await ids(ana, 'open')).not.toContain(open);
    expect(await ids(ana, 'crew', crew)).toEqual([inCrew]);
    expect(await ids(eve, 'crew', crew)).toEqual([]);
    expect(await ids(ana, 'nonsense')).toEqual([]);
  });
});
