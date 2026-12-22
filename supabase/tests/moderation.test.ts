/** The word list, hiding after several reports, and who can see who runs a Crew. */
import { openBackend, share, type Backend, type Caller } from './database';
import { beforeAll, describe, expect, it } from './deps';

const DENIED = /^42501 /;
const REFUSED = 'PT400 words';
let b: Backend;
beforeAll(async () => { b = await openBackend(); }, 60_000);

const isBad = async (text: string) => (await b.owner('select private.has_banned_word($1) as bad', [text]))[0]!.bad as boolean;

describe('the word list', () => {
  it('finds a listed word however it is written', async () => {
    const written = [
      'fuck', 'FUCK this', 'what a fucking hill', 'f u c k', 'so f.u.c.k off', 'F-U-C-K', 'fu.ck', 'fück', 'f\u0301uck', 'fu\u200bck', 'ＦＵＣＫ', '𝓯𝓾𝓬𝓴',
      'fuсk', 'fuuuuck', 'fuckkkk', 'f_u_c_k', 'cunt', 'Cunt!', 'cunt69', 'you c u n t', 'what a c u n t', 'a55hole', '@sshole', 'assho1e', 'wh0re', 'n1gger', 'n!gger!!', 'f@ggot',
      'f4gg0t.', 'f*ck', 'f***ing', 'you c*nt!', 'a**hole', '**wh*re**', 'motherf**ker', 'niggger', 'Heil  Hitler', 'kill yourself', 'go kill\nyourself', 'killyourself', 'KILL-YOURSELF', 'k1ll yourself',
      // Invisible fillers and tags inside a word, and Greek letters that look like Latin ones.
      'fu\u180eck you', 'fu\u{E0020}ck you', 'kill\u{E0020}yourself', 'fu\u3164ck you', 'fu\uffa0ck', 'f\u03c5ck you', 'wh\u03bfre', 'c\u03c5nt',
    ];
    const missed: string[] = [];
    for (const text of written) if (!await isBad(text)) missed.push(text);
    expect(missed).toEqual([]);
  });

  it('leaves names, places, and ordinary words alone', async () => {
    const fine = [
      'Scunthorpe parkrun', 'Essex and Middlesex', 'Cockpit view', 'Dick Turpin', 'Dick', 'Penistone loop', 'Clitheroe', 'Lightwater', 'Cockermouth 10k', 'Hancock', 'Babcock', 'Dickens', 'Dyke Road',
      'Matsushita', 'Shitterton', 'Wank and back', 'Arsenal', 'Assassin', 'Classic pass', 'Grass', 'Cassette', 'Bass', 'Therapist', 'Grape', 'Drapes', 'Analysis', 'Snigger', 'Sniggered', 'Niger river', 'Nigeria',
      'Nigel', 'Uckfield', 'Half-Uckfield', 'Raccoon', 'Cocoon', 'Tycoon', 'Gobbledygook', 'Goo k', 'Twatt, Orkney', 'Cuntz', 'Slut på turen', 'En retard', 'Kys', 'Sussex', 'Sextet', 'Unisex', 'Hitler documentary',
      'Buttress', 'Shuttlecock', 'Peacock', 'Woodcock', 'Titanic', 'Constitution', 'Specialist', 'Canal towpath', 'Whorehouse', 'Whortleberry', 'I am so tired', 'A B C D E F', 'Did 5k in 25:10!', 'a 1 2 3',
      'M8 to B4', '**Bold** run', 'run*walk*run', '4* hotel', 'f* and g*', 'x*y*z', 'c*', '7 x 400 m', 'Runde um den See', 'Größe', 'Сука', 'جري الصباح', '朝ラン', '🔥🔥🔥', '', ' ', '...', "I'll kill it next time", 'You will kill your personal best', 'kill yours', 'Fukuoka', 'Phuket', 'Buckfast',
      'Καλημέρα, τρέξιμο στην παραλία', 'Αθήνα 10k', 'Ωραία βόλτα',
    ];
    const wrong: string[] = [];
    for (const text of fine) if (await isBad(text)) wrong.push(text);
    expect(wrong).toEqual([]);
  });

  it('covers every text that others can read', async () => {
    const [ana, ben] = [await b.person('wrd_ana', { open: true }), await b.signUp()];
    const post = await share(ana, { audience: 'public' });
    for (const [text, params] of [
      ["select public.create_profile('fuck_you', 'Ben', true)"],
      ["select public.create_profile('wrd_ben', 'F.u.c.k', true)"],
    ] as [string, unknown[]?][]) expect(await ben.fails(text, params), text).toBe(REFUSED);
    for (const [text, params] of [
      ["update public.profile set handle = 'cunt_9'"],
      ["update public.profile set display_name = 'Wh0re'"],
      ["update public.profile set bio = 'Kill yourself'"],
      ["select public.share_post(gen_random_uuid(), 'run', 'Fuck this', '', date_trunc('hour', now()), 1, 1, 1, 1, 'public', '{}')"],
      ["select public.share_post(gen_random_uuid(), 'run', 'Run', 'f u c k', date_trunc('hour', now()), 1, 1, 1, 1, 'public', '{}')"],
      ["update public.post set title = 'Fuck' where id = $1", [post]],
      ["insert into public.comment (post_id, body) values ($1, 'You asshole')", [post]],
      ["insert into public.crew (name) values ('Nigga run crew')"],
      ["insert into public.crew (name, about) values ('Nice crew', 'No faggots')"],
      ["insert into public.quest (title, metric, target, starts_at, ends_at) values ('Fuck a duck', 'count', 1, now(), now() + interval '2 days')"],
    ] as [string, unknown[]?][]) expect(await ana.fails(text, params), text).toBe(REFUSED);
    // Every text column that people can write has to be on that list.
    const checked = (await b.owner(`select c.relname as t, encode(g.tgargs, 'escape') as args from pg_trigger g join pg_class c on c.oid = g.tgrelid where g.tgname = 'check_words'`))
      .flatMap((r) => (r.args as string).split('\\000').filter(Boolean).map((col) => `${r.t}.${col}`));
    const writable = (await b.owner(`select distinct p.table_name || '.' || p.column_name as c from information_schema.column_privileges p
      join information_schema.columns k using (table_schema, table_name, column_name)
      where p.grantee = 'authenticated' and p.table_schema = 'public' and p.privilege_type in ('INSERT', 'UPDATE') and k.data_type = 'text'`)).map((r) => r.c as string);
    const chosenFromList = ['crew.sport', 'crew_member.status', 'follow.status', 'post.audience', 'post.sport', 'quest.metric', 'quest.sport'];
    expect(writable.filter((c) => !chosenFromList.includes(c)).sort()).toEqual(checked.sort());
  });

  it('can be extended by the owner, and never locks someone out of an old post', async () => {
    const ana = await b.person('wrd_old');
    const id = await share(ana, { title: 'Blorptastic hill', audience: 'public' });
    await b.owner("insert into private.banned_word (word, inside) values ('Blorp', true), ('Glüm pet', false)");
    expect(await isBad('BLORPING')).toBe(true);
    expect([await isBad('a glum pet'), await isBad('glumpet'), await isBad('glum petal')]).toEqual([true, true, false]);
    expect(await ana.fails('insert into public.comment (post_id, body) values ($1, $2)', [id, 'blorp'])).toBe(REFUSED);
    // Making it stricter must work with the old title.
    expect(await ana.fails("update public.post set audience = 'followers' where id = $1", [id])).toBeNull();
    expect(await ana.fails("update public.post set title = 'Still blorp' where id = $1", [id])).toBe(REFUSED);
    await b.owner("delete from private.banned_word where word in ('Blorp', 'Glüm pet')");
    expect(await isBad('BLORPING')).toBe(false);
    for (const word of ['88', 'ab', '  a ']) await expect(b.owner('insert into private.banned_word (word) values ($1)', [word])).rejects.toThrow();
  });

  it('cannot be read or changed through the app', async () => {
    const ana = await b.person('wrd_eve');
    for (const who of [ana, b.anon]) {
      for (const text of ['select * from private.banned_word', 'delete from private.banned_word', "insert into private.banned_word values ('hello')", "select private.has_banned_word('x')", "select private.plain('x')"]) {
        expect(await who.fails(text), text).toMatch(DENIED);
      }
    }
  });

  it('is quick for the longest notes', async () => {
    const started = performance.now();
    expect(await isBad('Up the hill and down again, 5 times! '.repeat(108))).toBe(false);
    expect(performance.now() - started).toBeLessThan(1500);
  });
});

describe('several reports', () => {
  let maker: Caller, people: Caller[];
  const report = (who: Caller, kind: string, id: string) => who.sql('select public.report_content($1, $2, $3)', [kind, id, 'spam']);
  beforeAll(async () => {
    maker = await b.person('hid_maker', { open: true });
    people = await Promise.all(['hid_a', 'hid_b', 'hid_c', 'hid_d', 'hid_e', 'hid_f', 'hid_g'].map((h) => b.person(h)));
  });
  const sees = async (id: string) => (await people[6]!.sql('select id from public.post_card where id = $1', [id])).length === 1;

  it('from different people hide something until the owner has looked at it', async () => {
    const id = await share(maker, { audience: 'public' });
    const [a, c, d, e, f, g] = people as [Caller, Caller, Caller, Caller, Caller, Caller];
    await report(a, 'post', id);
    await report(a, 'post', id);
    await report(c, 'post', id);
    expect(await sees(id)).toBe(true);
    await report(d, 'post', id);
    expect(await sees(id)).toBe(false);
    // Its maker still sees it, marked as hidden.
    expect(await maker.sql('select hidden from public.post_card where id = $1', [id])).toEqual([{ hidden: true }]);
    expect(await b.owner('select distinct hidden, reports_about_this::int as n from private.report_queue where target_id = $1', [id])).toEqual([{ hidden: true, n: 3 }]);

    // Found fine by the owner. The same people cannot hide it again, and it takes as many new ones.
    expect(await b.owner("select private.mod_hide('post', $1, false) as r", [id])).toEqual([{ r: 'Visible again' }]);
    expect(await b.owner('select 1 from private.report_queue where target_id = $1', [id])).toEqual([]);
    for (const p of [a, c, d, e, f]) await report(p, 'post', id);
    expect(await sees(id)).toBe(true);
    await report(g, 'post', id);
    expect(await sees(id)).toBe(false);
  });

  it('keep it hidden when its activity is stopped and shared again', async () => {
    const activity = crypto.randomUUID();
    const id = await share(maker, { audience: 'public', activity });
    for (const p of people.slice(0, 3)) await report(p, 'post', id);
    expect(await sees(id)).toBe(false);
    // Stop sharing, then share the same activity again. That makes a new post.
    await maker.sql('delete from public.post where id = $1', [id]);
    const again = await share(maker, { audience: 'public', activity });
    expect(again).not.toBe(id);
    expect(await sees(again)).toBe(false);
    expect(await maker.sql('select hidden from public.post_card where id = $1', [again])).toEqual([{ hidden: true }]);
    // Its reports came along, so the owner still finds it.
    const queue = 'select distinct hidden, reports_about_this::int as n from private.report_queue where target_id = $1';
    expect(await b.owner(queue, [again])).toEqual([{ hidden: true, n: 3 }]);
    // Changing it while it is there keeps the same post and its reports.
    expect(await share(maker, { audience: 'public', activity, title: 'Another title' })).toBe(again);
    expect(await b.owner(queue, [again])).toEqual([{ hidden: true, n: 3 }]);
    // Hidden by hand counts too.
    const other = crypto.randomUUID();
    const byHand = await share(maker, { audience: 'public', activity: other });
    await b.owner('update public.post set hidden_at = now() where id = $1', [byHand]);
    await maker.sql('delete from public.post where id = $1', [byHand]);
    expect(await sees(await share(maker, { audience: 'public', activity: other }))).toBe(false);
    // Once the owner shows it again, it stays visible when shared again.
    await b.owner("select private.mod_hide('post', $1, false)", [again]);
    await maker.sql('delete from public.post where id = $1', [again]);
    expect(await sees(await share(maker, { audience: 'public', activity }))).toBe(true);
  });

  it('work for comments, Crews, and Quests, and never suspend a person', async () => {
    const post = await share(maker, { audience: 'public' });
    const [comment] = await maker.sql("insert into public.comment (post_id, body) values ($1, 'x') returning id", [post]);
    const [crew] = await maker.sql("insert into public.crew (name) values ('Reported crew') returning id");
    const [quest] = await maker.sql("insert into public.quest (title, metric, target, starts_at, ends_at) values ('Reported quest', 'count', 1, now(), now() + interval '2 days') returning id");
    for (const [kind, id] of [['comment', comment!.id], ['crew', crew!.id], ['quest', quest!.id], ['person', maker.id]] as [string, string][]) {
      for (const p of people.slice(0, 3)) await report(p, kind, id);
    }
    const last = people[6]!;
    for (const [view, id] of [['comment_card', comment!.id], ['crew_card', crew!.id], ['quest_card', quest!.id]]) {
      expect(await last.sql(`select id from public.${view} where id = $1`, [id]), view as string).toEqual([]);
    }
    expect(await b.owner('select suspended_at from public.profile where id = $1', [maker.id])).toEqual([{ suspended_at: null }]);
    // The Crew's own members still see it, with a notice.
    expect(await maker.sql('select hidden from public.crew_card where id = $1', [crew!.id])).toEqual([{ hidden: true }]);
  });

  it('only come from people who can see it', async () => {
    const tries = (who: Caller, kind: string, id: string) => who.fails('select public.report_content($1, $2, $3)', [kind, id, 'spam']);
    // Nobody follows the maker, so nobody else sees this one. It looks the same as an id that does not exist.
    const id = await share(maker, { audience: 'followers' });
    for (const p of people.slice(0, 3)) expect(await tries(p, 'post', id)).toBe('PT404 unavailable');
    expect(await tries(people[0]!, 'post', crypto.randomUUID())).toBe('PT404 unavailable');
    expect(await maker.sql('select hidden from public.post_card where id = $1', [id])).toEqual([{ hidden: false }]);
    // Someone the maker blocked cannot report what the maker shares with everyone, nor the maker.
    const open = await share(maker, { audience: 'public' });
    const blocked = await b.person('hid_blocked');
    await maker.sql('insert into public.block (blocked_id) values ($1)', [blocked.id]);
    expect(await tries(blocked, 'post', open)).toBe('PT404 unavailable');
    expect(await tries(blocked, 'person', maker.id)).toBe('PT404 unavailable');
    expect(await tries(people[0]!, 'thing', open)).toBe('PT400 invalid');
  });

  it('do not count when the reporter is suspended', async () => {
    const id = await share(maker, { audience: 'public' });
    const fake = await b.person('hid_fake');
    await report(fake, 'post', id);
    await b.owner("select private.mod_suspend('hid_fake')");
    for (const p of people.slice(0, 2)) await report(p, 'post', id);
    expect(await sees(id)).toBe(true);
    await report(people[2]!, 'post', id);
    expect(await sees(id)).toBe(false);
  });
});

describe('who runs a Crew', () => {
  it('is shown to everyone signed in, so they can block that person, and nobody else in it is', async () => {
    const [own, mem, eve] = [await b.person('run_own'), await b.person('run_mem'), await b.person('run_eve')];
    const [crew] = await own.sql("insert into public.crew (name, is_open) values ('Owner crew', true) returning id");
    await mem.sql('insert into public.crew_member (crew_id) values ($1)', [crew!.id]);
    const card = (who: Caller) => who.sql('select owner_id, handle, display_name from public.crew_card where id = $1', [crew!.id]);
    expect(await card(eve)).toEqual([{ owner_id: own.id, handle: 'run_own', display_name: 'Name of run_own' }]);
    expect(await eve.sql('select person_id from public.crew_member_card where crew_id = $1', [crew!.id])).toEqual([]);
    expect(await b.anon.fails('select * from public.crew_card')).toMatch(DENIED);
    await eve.sql('insert into public.block (blocked_id) values ($1)', [own.id]);
    expect(await card(eve)).toEqual([]);
    // Joined first and the owner was suspended later: the Crew stays, without a name.
    await b.owner("select private.mod_suspend('run_own')");
    expect(await card(mem)).toEqual([{ owner_id: null, handle: null, display_name: null }]);
  });
});

describe('the time of sharing', () => {
  it('is only stored as a day, because it would tell how long an activity took', async () => {
    const id = await share(await b.person('tim_ana'));
    const [row] = await b.owner('select created_at from public.post where id = $1', [id]);
    expect((row!.created_at as Date).toISOString()).toMatch(/T00:00:00\.000Z$/);
  });
});
