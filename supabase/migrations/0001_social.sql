-- Farlap's optional social backend, for Supabase Postgres 15 or newer.
--
-- How access is decided, in this order:
--   1. Nothing is granted by default. Every grant is at the bottom of this file.
--   2. Grants name columns. The app cannot send an author, role, or status at
--      all, so those can never be forged: the database fills them in.
--   3. Row level security decides which rows a person may see or change.
--   4. Changes that need more than one step are functions that check first.
--
-- Helpers live in the schema "private", which the web API does not expose.
-- Helpers that must look past row level security (to avoid policies calling
-- each other in circles) are "security definer" with an empty search_path.

create schema private;
revoke all on schema private from public;

-- Supabase projects may grant every new object to the web roles. Undo that for
-- anything created from here on, so a forgotten grant means "no access".
alter default privileges revoke execute on functions from public;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated;

-- Must match SPORTS in mobile/src/core/types.ts. A test compares them.
create domain private.sport as text check (value in (
  'run', 'trail_run', 'walk', 'hike', 'ride', 'gravel_ride',
  'mountain_ride', 'ebike', 'swim', 'row', 'ski', 'skate'));

------------------------------------------------------------------------------
-- Tables
------------------------------------------------------------------------------

create table public.profile (
  id uuid primary key references auth.users (id) on delete cascade,
  -- Lower case only, so two handles can never differ by case alone.
  -- Collation "C" lets the index answer "starts with" searches.
  handle text collate "C" not null unique check (
    handle ~ '^[a-z][a-z0-9_]{2,19}$'
    and handle !~ '(farlap|moderator)'
    and handle not in ('admin', 'administrator', 'help', 'official', 'security', 'staff', 'support', 'system')),
  -- No line breaks, and no characters that reverse the direction of text.
  display_name text not null check (
    char_length(display_name) <= 40 and display_name ~ '\S'
    and display_name !~ '[\u0001-\u001f\u007f\u202a-\u202e\u2066-\u2069]'),
  bio text not null default '' check (char_length(bio) <= 300),
  -- Off means that new followers need approval.
  is_open boolean not null default false,
  terms_accepted_at timestamptz,
  -- Set by a moderator. Blocks writing and hides everything the person made.
  suspended_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.follow (
  follower_id uuid not null default auth.uid() references public.profile (id) on delete cascade,
  target_id uuid not null references public.profile (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted')),
  created_at timestamptz not null default now(),
  primary key (follower_id, target_id),
  check (follower_id <> target_id)
);
create index follow_target on public.follow (target_id, status, created_at desc);

create table public.block (
  blocker_id uuid not null default auth.uid() references public.profile (id) on delete cascade,
  blocked_id uuid not null references public.profile (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
create index block_blocked on public.block (blocked_id);

-- A shared activity. It has its own id, and the phone finds it again by
-- (author_id, activity_id). If the phone's id were the primary key, someone who
-- had seen it could claim it after an activity was unshared, and the owner could
-- then never share that activity again.
create table public.post (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null default auth.uid() references public.profile (id) on delete cascade,
  activity_id uuid not null,
  sport private.sport not null,
  title text not null check (char_length(title) <= 120 and title ~ '\S'),
  notes text not null default '' check (char_length(notes) <= 4000),
  -- Whole quarter hours only. A post appears right after the activity ends, so an
  -- exact start would tell the real total time, and from that how long the hidden parts are.
  started_at timestamptz not null check (
    started_at >= '1970-01-01 00:00:00+00' and mod(extract(epoch from started_at)::numeric, 900) = 0),
  elapsed_s integer not null check (elapsed_s between 0 and 2678400),
  moving_s integer not null check (moving_s between 0 and elapsed_s),
  distance_m integer not null check (distance_m between 0 and 5000000),
  climb_m integer not null check (climb_m between 0 and 100000),
  audience text not null check (audience in ('followers', 'public')),
  -- Encoded polylines, already trimmed on the phone. Empty means "no map".
  pieces text[] not null default '{}',
  hidden_at timestamptz,
  -- The day only. Most activities are shared as soon as they end, so the exact
  -- time would tell how long one took, and from that where it began.
  created_at timestamptz not null default date_trunc('day', now(), 'UTC'),
  unique (author_id, activity_id)
);
create index post_by_author on public.post (author_id, started_at desc, id desc);

create table public.cheer (
  post_id uuid not null references public.post (id) on delete cascade,
  person_id uuid not null default auth.uid() references public.profile (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, person_id)
);
create index cheer_person on public.cheer (person_id);

create table public.comment (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.post (id) on delete cascade,
  author_id uuid not null default auth.uid() references public.profile (id) on delete cascade,
  body text not null check (char_length(body) <= 1000 and body ~ '\S'),
  hidden_at timestamptz,
  created_at timestamptz not null default now()
);
create index comment_post on public.comment (post_id, created_at, id);
create index comment_author on public.comment (author_id);

create table public.crew (
  id uuid primary key default gen_random_uuid(),
  name text not null check (
    char_length(name) between 3 and 60 and name ~ '\S'
    and name !~ '[\u0001-\u001f\u007f\u202a-\u202e\u2066-\u2069]'),
  about text not null default '' check (char_length(about) <= 500),
  sport private.sport,
  -- Off means that joining needs approval from the owner or an admin.
  is_open boolean not null default false,
  hidden_at timestamptz,
  created_at timestamptz not null default now()
);
create index crew_name on public.crew (lower(name), id);

create table public.crew_member (
  crew_id uuid not null references public.crew (id) on delete cascade,
  person_id uuid not null default auth.uid() references public.profile (id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'admin', 'member')),
  status text not null default 'pending' check (status in ('pending', 'accepted')),
  created_at timestamptz not null default now(),
  joined_at timestamptz,
  primary key (crew_id, person_id),
  check (role = 'member' or status = 'accepted')
);
create unique index crew_one_owner on public.crew_member (crew_id) where role = 'owner';
create index crew_member_person on public.crew_member (person_id);

create table public.quest (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null default auth.uid() references public.profile (id) on delete cascade,
  crew_id uuid references public.crew (id) on delete cascade,
  title text not null check (
    char_length(title) between 3 and 80 and title ~ '\S'
    and title !~ '[\u0001-\u001f\u007f\u202a-\u202e\u2066-\u2069]'),
  metric text not null check (metric in ('distance', 'time', 'climb', 'count')),
  sport private.sport,
  -- Metres, seconds, or a count, depending on the metric.
  target double precision not null check (target > 0 and target <= 1e9),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  hidden_at timestamptz,
  created_at timestamptz not null default now(),
  -- At least a day, so a total cannot be narrowed down to one activity.
  check (ends_at >= starts_at + interval '24 hours' and ends_at <= starts_at + interval '9000 hours')
);
create index quest_ends on public.quest (ends_at);
create index quest_crew on public.quest (crew_id, ends_at);
create index quest_creator on public.quest (creator_id);

create table public.quest_member (
  quest_id uuid not null references public.quest (id) on delete cascade,
  person_id uuid not null default auth.uid() references public.profile (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (quest_id, person_id)
);
create index quest_member_person on public.quest_member (person_id);

create table public.report (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profile (id) on delete cascade,
  target_kind text not null check (target_kind in ('person', 'post', 'comment', 'crew', 'quest')),
  target_id uuid not null,
  -- Whoever made the reported thing.
  owner_id uuid references public.profile (id) on delete cascade,
  reason text not null check (reason in (
    'spam', 'harassment', 'hate', 'sexual', 'violence', 'self_harm', 'impersonation', 'privacy', 'dangerous', 'other')),
  note text not null default '' check (char_length(note) <= 1000),
  -- The words as they were when reported, in case they are edited or deleted.
  snapshot text not null default '',
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  unique (reporter_id, target_kind, target_id)
);
create index report_open on public.report (created_at) where closed_at is null;
create index report_owner on public.report (owner_id);

-- Only a hash of the link's secret is stored, so a leaked database copy cannot
-- be used to follow anyone.
create table public.safety_link (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profile (id) on delete cascade,
  token_hash bytea not null unique,
  sport private.sport not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  check (expires_at <= created_at + interval '24 hours')
);
create index safety_link_owner on public.safety_link (owner_id);
create index safety_link_expires on public.safety_link (expires_at);

create table public.safety_point (
  link_id uuid not null references public.safety_link (id) on delete cascade,
  at timestamptz not null,
  lat double precision not null check (lat between -90 and 90),
  lon double precision not null check (lon between -180 and 180),
  primary key (link_id, at)
);

-- Counts writes per person, kind, and hour. Counting rows in the real tables
-- would let someone post, delete, and post again without limit.
create table private.rate_bucket (
  person_id uuid not null references auth.users (id) on delete cascade,
  kind text not null,
  hour timestamptz not null,
  hits integer not null,
  primary key (person_id, kind, hour)
);
create index rate_bucket_hour on private.rate_bucket (hour);

-- Activities whose post is hidden, so that stopping sharing and sharing again,
-- which makes a new post, cannot show it again.
create table private.hidden_activity (
  author_id uuid not null references public.profile (id) on delete cascade,
  activity_id uuid not null,
  post_id uuid not null,
  hidden_at timestamptz not null,
  primary key (author_id, activity_id)
);

-- Words that nobody can write where others read them. The list is at the end of
-- the triggers below. See supabase/README.md for how to change it.
create table private.banned_word (
  -- Letters only: numbers in a text are read as the letters they look like.
  word text primary key check (char_length(btrim(word)) >= 3 and word !~ '[0-9]'),
  -- True also finds it inside longer words, which is only safe for a word that
  -- no ordinary word, name, or place contains.
  inside boolean not null default false
);

------------------------------------------------------------------------------
-- Helpers for policies. Each one answers only for the person who is asking.
------------------------------------------------------------------------------

-- The app reads `message` to choose its own wording. "PT" plus a number is how
-- Supabase's web API lets a function choose the HTTP status.
create function private.fail(p_code text, p_status text) returns void
language plpgsql set search_path = '' as $$
begin
  raise exception using errcode = 'PT' || p_status, message = p_code;
end $$;

create function private.can_write() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profile
    where id = (select auth.uid()) and suspended_at is null and terms_accepted_at is not null)
$$;

-- People who must be invisible to the caller: blocked in either direction, or suspended.
create function private.unseen() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select blocked_id from public.block where blocker_id = (select auth.uid())
  union
  select blocker_id from public.block where blocked_id = (select auth.uid())
  union
  select id from public.profile where suspended_at is not null and id is distinct from (select auth.uid())
$$;

create function private.following() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select target_id from public.follow where follower_id = (select auth.uid()) and status = 'accepted'
$$;

-- Crews the caller is an accepted member of, with one of these roles.
create function private.my_crews(p_roles text[] default array['owner', 'admin', 'member']) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select crew_id from public.crew_member
  where person_id = (select auth.uid()) and status = 'accepted' and role = any (p_roles)
$$;

-- Includes crews where the caller is still waiting for approval.
create function private.crews_joined_or_asked() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select crew_id from public.crew_member where person_id = (select auth.uid())
$$;

create function private.unseen_crews() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select crew_id from public.crew_member where role = 'owner' and person_id in (select private.unseen())
$$;

create function private.my_quests() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select quest_id from public.quest_member where person_id = (select auth.uid())
$$;

-- Counts are public to signed-in people. The names behind them are not.
create function private.count_followers(p_person uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select count(*) from public.follow where target_id = p_person and status = 'accepted'
$$;
create function private.count_following(p_person uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select count(*) from public.follow where follower_id = p_person and status = 'accepted'
$$;
create function private.count_crew(p_crew uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select count(*) from public.crew_member where crew_id = p_crew and status = 'accepted'
$$;
create function private.count_quest(p_quest uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select count(*) from public.quest_member where quest_id = p_quest
$$;

create function private.crew_owner(p_crew uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select person_id from public.crew_member where crew_id = p_crew and role = 'owner'
$$;

-- For functions that change data and so cannot rely on a policy.
create function private.require_writer() returns uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.can_write() then perform private.fail('not_allowed', '403'); end if;
  return auth.uid();
end $$;

------------------------------------------------------------------------------
-- Triggers
------------------------------------------------------------------------------

-- Arguments: kind, most writes per hour. Runs after the insert, so an insert
-- that a policy refuses, or one that becomes an update, is not counted.
create function private.limit_rate() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  n integer;
begin
  -- No signed-in person means the project owner is working in the SQL editor.
  if me is null then return null; end if;
  insert into private.rate_bucket as b (person_id, kind, hour, hits)
    values (me, tg_argv[0], date_trunc('hour', now()), 1)
    on conflict (person_id, kind, hour) do update set hits = b.hits + 1
    returning b.hits into n;
  if n > tg_argv[1]::integer then perform private.fail('rate_limited', '429'); end if;
  return null;
end $$;

create trigger rate after update on public.profile for each row execute function private.limit_rate('profile', '30');
create trigger rate after insert on public.follow for each row execute function private.limit_rate('follow', '60');
create trigger rate after insert on public.block for each row execute function private.limit_rate('block', '100');
create trigger rate after insert on public.post for each row execute function private.limit_rate('post', '200');
create trigger rate after insert on public.cheer for each row execute function private.limit_rate('cheer', '300');
create trigger rate after insert on public.comment for each row execute function private.limit_rate('comment', '60');
create trigger rate after insert on public.crew for each row execute function private.limit_rate('crew', '5');
create trigger rate after insert on public.crew_member for each row execute function private.limit_rate('crew_join', '30');
create trigger rate after insert on public.quest for each row execute function private.limit_rate('quest', '10');
create trigger rate after insert on public.quest_member for each row execute function private.limit_rate('quest_join', '60');
create trigger rate after insert on public.report for each row execute function private.limit_rate('report', '20');
create trigger rate after insert on public.safety_link for each row execute function private.limit_rate('safety', '20');

-- The server decides whether a follow needs approval. A blocked person gets the
-- same answer as for someone who does not exist.
create function private.open_follow() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  select case when p.is_open then 'accepted' else 'pending' end into new.status
    from public.profile p where p.id = new.target_id and p.id not in (select private.unseen());
  if not found then perform private.fail('unavailable', '404'); end if;
  return new;
end $$;
create trigger open_follow before insert on public.follow for each row execute function private.open_follow();

-- Blocking also undoes what already connects two people. Comments and cheers
-- on each other's activities are deleted, because once hidden neither person
-- could remove them, while everyone else would still see them.
create function private.apply_block() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  pair uuid[] := array[new.blocker_id, new.blocked_id];
begin
  delete from public.follow where follower_id = any (pair) and target_id = any (pair);
  delete from public.cheer c using public.post p
    where p.id = c.post_id and p.author_id = any (pair) and c.person_id = any (pair) and p.author_id <> c.person_id;
  delete from public.comment c using public.post p
    where p.id = c.post_id and p.author_id = any (pair) and c.author_id = any (pair) and p.author_id <> c.author_id;
  delete from public.crew_member m using public.crew_member o
    where o.crew_id = m.crew_id and o.role = 'owner' and o.person_id = any (pair)
      and m.person_id = any (pair) and m.person_id <> o.person_id;
  delete from public.quest_member m using public.quest q
    where q.id = m.quest_id and q.creator_id = any (pair) and m.person_id = any (pair) and q.creator_id <> m.person_id;
  return null;
end $$;
create trigger apply_block after insert on public.block for each row execute function private.apply_block();

create function private.check_post() returns trigger
language plpgsql set search_path = '' as $$
begin
  -- A date far ahead would keep a post at the top of every feed.
  if new.started_at > now() + interval '24 hours'
    or cardinality(new.pieces) > 100
    or exists (select 1 from unnest(new.pieces) p where p is null or p !~ '^[\x3f-\x7e]{4,}$')
    or (select coalesce(sum(length(p)), 0) from unnest(new.pieces) p) > 100000
  then perform private.fail('invalid', '400'); end if;
  return new;
end $$;
create trigger check_post before insert or update on public.post for each row execute function private.check_post();

-- A hidden post stays hidden when its activity is shared again. Its reports move
-- to the new post, so the owner still finds them. Sharing again while the post
-- is there only changes it, and then nothing moves.
create function private.keep_hidden() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  was private.hidden_activity;
begin
  select * into was from private.hidden_activity h where h.author_id = new.author_id and h.activity_id = new.activity_id;
  if found and not exists (select 1 from public.post t where t.id = was.post_id) then
    new.hidden_at := was.hidden_at;
    update public.report set target_id = new.id where target_kind = 'post' and target_id = was.post_id;
    update private.hidden_activity set post_id = new.id where author_id = new.author_id and activity_id = new.activity_id;
  end if;
  return new;
end $$;
create trigger keep_hidden before insert on public.post for each row execute function private.keep_hidden();

-- However a post is hidden or shown again: by reports, by the owner, or by hand.
create function private.note_hidden() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.hidden_at is null then
    delete from private.hidden_activity where author_id = new.author_id and activity_id = new.activity_id;
  else
    insert into private.hidden_activity (author_id, activity_id, post_id, hidden_at)
      values (new.author_id, new.activity_id, new.id, new.hidden_at)
      on conflict (author_id, activity_id) do update set post_id = excluded.post_id, hidden_at = excluded.hidden_at;
  end if;
  return null;
end $$;
create trigger note_hidden after update of hidden_at on public.post for each row
  when (old.hidden_at is distinct from new.hidden_at) execute function private.note_hidden();

create function private.check_quest() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.ends_at <= now() or new.starts_at < now() - interval '31 days' or new.starts_at > now() + interval '366 days'
  then perform private.fail('invalid', '400'); end if;
  return new;
end $$;
create trigger check_quest before insert on public.quest for each row execute function private.check_quest();

create function private.join_own_quest() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.quest_member (quest_id, person_id) values (new.id, new.creator_id);
  return null;
end $$;
create trigger join_own_quest after insert on public.quest for each row execute function private.join_own_quest();

create function private.own_new_crew() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.crew_member (crew_id, role) values (new.id, 'owner');
  return null;
end $$;
create trigger own_new_crew after insert on public.crew for each row execute function private.own_new_crew();

-- The app may only name the crew. The server decides the rest.
create function private.open_membership() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    -- Only own_new_crew can set a role, because the app has no grant on that column.
    if new.role = 'owner' then
      new.status := 'accepted';
    else
      select case when c.is_open then 'accepted' else 'pending' end into new.status
        from public.crew c
        where c.id = new.crew_id and c.hidden_at is null and c.id not in (select private.unseen_crews());
      if not found then perform private.fail('unavailable', '404'); end if;
    end if;
  end if;
  if new.status = 'accepted' and new.joined_at is null then new.joined_at := now(); end if;
  return new;
end $$;
create trigger open_membership before insert or update on public.crew_member
  for each row execute function private.open_membership();

-- Runs whenever someone leaves, is removed, or deletes their account. If they
-- owned the crew it passes to the admin, or else the member, who joined first.
-- A crew with nobody left is deleted.
create function private.after_leaving_crew() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.quest_member m using public.quest q
    where q.id = m.quest_id and q.crew_id = old.crew_id and m.person_id = old.person_id;
  if old.role = 'owner' then
    update public.crew_member set role = 'owner'
      where crew_id = old.crew_id and person_id = (
        select m.person_id from public.crew_member m
          join public.profile p on p.id = m.person_id and p.suspended_at is null
        where m.crew_id = old.crew_id and m.status = 'accepted'
        order by (m.role = 'admin') desc, m.joined_at, m.person_id
        limit 1);
    if not found then delete from public.crew where id = old.crew_id; end if;
  end if;
  return null;
end $$;
create trigger after_leaving_crew after delete on public.crew_member
  for each row execute function private.after_leaving_crew();

-- One way to write a text: small letters without accents or invisible
-- characters, and with letters of other alphabets that look Latin made Latin.
create function private.plain(p_text text) returns text
language sql immutable set search_path = '' as $$
  -- Marks and invisible characters go, including fillers and tags that some fonts draw as nothing.
  -- Cyrillic and Greek letters that look like Latin ones become those.
  select translate(
    regexp_replace(lower(normalize(p_text, NFKD)),
      '[\u0300-\u036f\u0640\u064b-\u065f\u00ad\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0000-\U000e0fff]', '', 'g'),
    'аеорсухікмтøłđıαβεηικνορτυχω', 'aeopcyxikmtoldiabenikvoptuxw')
$$;

-- Finds a listed word as a whole word, spelled out ("w o r d", "w.o.r.d"),
-- written with look-alikes ("w0rd", "w*rd"), or drawn out ("woooord"). It does not look
-- inside longer words unless the list says so, because names such as Scunthorpe
-- contain bad words by accident.
create function private.has_banned_word(p_text text) returns boolean
language sql stable set search_path = '' as $$
  with form as (
    -- Several readings of the same text. A "1" can stand for i or l, or be a number.
    select
      ' ' || btrim(regexp_replace(string_agg(x.token, ' ' order by x.n), '[\x01-\x60\x7b-\xbf\u2000-\u2bff\u3000-\u303f\U0001f000-\U0001faff]+', ' ', 'g')) || ' ' as words,
      ' ' || string_agg(regexp_replace(x.token, '[\x01-\x60\x7b-\xbf\u2000-\u2bff\u3000-\u303f\U0001f000-\U0001faff]+', '', 'g'), ' ' order by x.n) || ' ' as glued
    from (values ('', ''), ('013457!|@$+', 'oieastiiast'), ('013457!|@$+', 'oleastllast')) as swap (these, those)
      cross join (values ('\1'), ('\1\1')) as run (kept)
      cross join lateral (
        select n, regexp_replace(
          case when t ~ '[a-z]' then translate(btrim(t, '!|+?.,:;"()'), swap.these, swap.those) else t end,
          '(.)\1{2,}', run.kept, 'g') as token
        from regexp_split_to_table(private.plain(p_text), '\s+') with ordinality as s (t, n)) x
    group by swap.those, run.kept
  ), starred as (
    select btrim(regexp_replace(t, '[^a-z*]', '', 'g'), '*') as token
    from regexp_split_to_table(private.plain(p_text), '\s+') t where t ~ '[a-z][*]+[a-z]'
  )
  select exists (
    select 1 from form
      cross join lateral (
        select string_agg(replace(m[1], ' ', ''), ' ') as letters
        from regexp_matches(form.words, '((?: [^ ]){3,})(?= )', 'g') m) spelled
      cross join (select private.plain(btrim(word)) as word, inside from private.banned_word) w
    where position(case when w.inside then w.word else ' ' || w.word || ' ' end in form.words) > 0
      or position(' ' || replace(w.word, ' ', '') || ' ' in form.glued) > 0
      or position(replace(w.word, ' ', '') in spelled.letters) > 0
      or exists (
        select 1 from starred
          cross join generate_series(1, case when w.inside then length(token) - length(w.word) + 1 when length(token) = length(w.word) then 1 else 0 end) i
          cross join substr(token, i, length(w.word)) part
        where part ~ '^[a-z].*[*]' and w.word like replace(part, '*', '_')))
$$;

-- Arguments: the columns that others can read. Words that were there before are
-- left alone, so a longer list never stops someone from hiding an old activity.
create function private.check_words() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  col text;
begin
  foreach col in array tg_argv loop
    if to_jsonb(new) ->> col is distinct from to_jsonb(old) ->> col and private.has_banned_word(to_jsonb(new) ->> col)
    then perform private.fail('words', '400'); end if;
  end loop;
  return new;
end $$;
create trigger check_words before insert or update on public.profile
  for each row execute function private.check_words('handle', 'display_name', 'bio');
create trigger check_words before insert or update on public.post
  for each row execute function private.check_words('title', 'notes');
create trigger check_words before insert or update on public.comment
  for each row execute function private.check_words('body');
create trigger check_words before insert or update on public.crew
  for each row execute function private.check_words('name', 'about');
create trigger check_words before insert or update on public.quest
  for each row execute function private.check_words('title');

-- A short list to start with. Left out on purpose are words that are also a
-- name, a place, or an ordinary word somewhere, such as Dick, Wank (a mountain),
-- "slut" (Swedish for end), "retard" (French for late) and "kys" (Danish for kiss).
insert into private.banned_word (word, inside) values
  ('fuck', true), ('cocksuck', true), ('blowjob', true), ('cumshot', true),
  ('cunt', false), ('cunts', false), ('twat', false), ('wanker', false), ('wankers', false),
  ('asshole', false), ('assholes', false), ('arsehole', false), ('arseholes', false),
  ('whore', false), ('whores', false),
  ('nigger', false), ('niggers', false), ('nigga', false), ('niggas', false),
  ('faggot', false), ('faggots', false), ('tranny', false), ('trannies', false),
  ('gook', false), ('gooks', false), ('wetback', false), ('wetbacks', false), ('towelhead', false), ('raghead', false),
  ('kill yourself', false), ('kill your self', false), ('kill urself', false), ('hang yourself', false),
  ('heil hitler', false), ('sieg heil', false), ('gas the jews', false), ('child porn', false);

------------------------------------------------------------------------------
-- Row level security. A table without a policy for an action refuses it.
-- "(select ...)" makes Postgres work a value out once per query, not per row.
------------------------------------------------------------------------------

alter table public.profile enable row level security;
alter table public.follow enable row level security;
alter table public.block enable row level security;
alter table public.post enable row level security;
alter table public.cheer enable row level security;
alter table public.comment enable row level security;
alter table public.crew enable row level security;
alter table public.crew_member enable row level security;
alter table public.quest enable row level security;
alter table public.quest_member enable row level security;
-- No policies on the next five: only functions touch them.
alter table public.report enable row level security;
alter table public.safety_link enable row level security;
alter table public.safety_point enable row level security;
alter table private.rate_bucket enable row level security;
alter table private.hidden_activity enable row level security;
alter table private.banned_word enable row level security;

create policy see on public.profile for select to authenticated
  using (id = (select auth.uid()) or id not in (select private.unseen()));
create policy edit_own on public.profile for update to authenticated
  using (id = (select auth.uid()) and (select private.can_write()))
  with check (id = (select auth.uid()));

-- Only the two people involved can see a follow.
create policy see_own on public.follow for select to authenticated
  using ((follower_id = (select auth.uid()) and target_id not in (select private.unseen()))
    or (target_id = (select auth.uid()) and follower_id not in (select private.unseen())));
create policy ask on public.follow for insert to authenticated
  with check (follower_id = (select auth.uid()) and (select private.can_write()));
create policy accept on public.follow for update to authenticated
  using (target_id = (select auth.uid()) and status = 'pending' and (select private.can_write()))
  with check (target_id = (select auth.uid()) and status = 'accepted');
create policy end_own on public.follow for delete to authenticated
  using (follower_id = (select auth.uid()) or target_id = (select auth.uid()));

-- The blocked person never learns about it. Anyone may block, even while suspended.
create policy see_own on public.block for select to authenticated using (blocker_id = (select auth.uid()));
create policy add_own on public.block for insert to authenticated with check (blocker_id = (select auth.uid()));
create policy end_own on public.block for delete to authenticated using (blocker_id = (select auth.uid()));

create policy see on public.post for select to authenticated using (
  author_id = (select auth.uid())
  or (hidden_at is null
    and author_id not in (select private.unseen())
    and (audience = 'public' or author_id in (select private.following()))));
create policy add_own on public.post for insert to authenticated
  with check (author_id = (select auth.uid()) and (select private.can_write()));
create policy edit_own on public.post for update to authenticated
  using (author_id = (select auth.uid()) and (select private.can_write()))
  with check (author_id = (select auth.uid()));
create policy delete_own on public.post for delete to authenticated using (author_id = (select auth.uid()));

-- "exists (... public.post ...)" applies the rules for posts to the caller, so
-- whoever cannot see a post cannot see or add its cheers and comments either.
create policy see on public.cheer for select to authenticated using (
  person_id not in (select private.unseen())
  and exists (select 1 from public.post p where p.id = post_id));
create policy add_own on public.cheer for insert to authenticated with check (
  person_id = (select auth.uid()) and (select private.can_write())
  and exists (select 1 from public.post p where p.id = post_id));
create policy delete_own on public.cheer for delete to authenticated using (person_id = (select auth.uid()));

create policy see on public.comment for select to authenticated using (
  (hidden_at is null or author_id = (select auth.uid()))
  and author_id not in (select private.unseen())
  and exists (select 1 from public.post p where p.id = post_id));
create policy add_own on public.comment for insert to authenticated with check (
  author_id = (select auth.uid()) and (select private.can_write())
  and exists (select 1 from public.post p where p.id = post_id));
create policy delete_own_or_on_own_post on public.comment for delete to authenticated using (
  author_id = (select auth.uid())
  or exists (select 1 from public.post p where p.id = post_id and p.author_id = (select auth.uid())));

-- Any signed-in person can find a crew by name and see who runs it. Only members see who else is in it.
-- Its members still see a hidden Crew, with a notice, as authors still see a hidden post.
create policy see on public.crew for select to authenticated using (
  (hidden_at is null
    and (id in (select private.crews_joined_or_asked()) or id not in (select private.unseen_crews())))
  or id in (select private.my_crews()));
create policy add on public.crew for insert to authenticated with check ((select private.can_write()));
create policy edit_as_admin on public.crew for update to authenticated
  using (id in (select private.my_crews(array['owner', 'admin'])) and (select private.can_write()))
  with check (true);
create policy delete_as_owner on public.crew for delete to authenticated
  using (id in (select private.my_crews(array['owner'])) and (select private.can_write()));

create policy see on public.crew_member for select to authenticated using (
  person_id = (select auth.uid())
  or (person_id not in (select private.unseen())
    and ((status = 'accepted' and crew_id in (select private.my_crews()))
      or (status = 'pending' and crew_id in (select private.my_crews(array['owner', 'admin']))))));
create policy ask on public.crew_member for insert to authenticated
  with check (person_id = (select auth.uid()) and (select private.can_write()));
create policy accept on public.crew_member for update to authenticated
  using (status = 'pending' and crew_id in (select private.my_crews(array['owner', 'admin'])) and (select private.can_write()))
  with check (status = 'accepted');
-- Admins remove members. Only the owner removes admins. Nobody removes the owner.
create policy leave_or_remove on public.crew_member for delete to authenticated using (
  person_id = (select auth.uid())
  or ((select private.can_write())
    and ((role = 'member' and crew_id in (select private.my_crews(array['owner', 'admin'])))
      or (role = 'admin' and crew_id in (select private.my_crews(array['owner']))))));

-- A crew's quest is for its current members. Any other quest can be seen by
-- the people in it, the creator's followers, or everyone if the profile is open.
create policy see on public.quest for select to authenticated using (
  hidden_at is null
  and creator_id not in (select private.unseen())
  and case when crew_id is not null then crew_id in (select private.my_crews())
    else creator_id = (select auth.uid())
      or id in (select private.my_quests())
      or creator_id in (select private.following())
      or exists (select 1 from public.profile p where p.id = creator_id and p.is_open) end);
create policy add_own on public.quest for insert to authenticated with check (
  creator_id = (select auth.uid()) and (select private.can_write())
  and (crew_id is null or crew_id in (select private.my_crews())));
create policy delete_own_or_as_admin on public.quest for delete to authenticated using (
  creator_id = (select auth.uid())
  or (crew_id in (select private.my_crews(array['owner', 'admin'])) and (select private.can_write())));

create policy see on public.quest_member for select to authenticated using (
  person_id = (select auth.uid())
  or (quest_id in (select private.my_quests())
    and person_id not in (select private.unseen())
    and exists (select 1 from public.quest q where q.id = quest_id)));
create policy join_own on public.quest_member for insert to authenticated with check (
  person_id = (select auth.uid()) and (select private.can_write())
  and exists (select 1 from public.quest q where q.id = quest_id and q.ends_at > now()));
create policy leave_own on public.quest_member for delete to authenticated using (person_id = (select auth.uid()));

------------------------------------------------------------------------------
-- What the app reads. "security_invoker" applies the reader's own policies.
------------------------------------------------------------------------------

create view public.person_card with (security_invoker = true) as
  select p.id, p.handle, p.display_name, p.bio, p.is_open, p.created_at,
    private.count_followers(p.id) as followers,
    private.count_following(p.id) as following,
    (select f.status from public.follow f where f.follower_id = (select auth.uid()) and f.target_id = p.id) as my_follow,
    (select f.status from public.follow f where f.follower_id = p.id and f.target_id = (select auth.uid())) as follows_me,
    p.id = (select auth.uid()) as is_me
  from public.profile p;

-- One row per follow that involves the reader, showing the other person.
create view public.follow_card with (security_invoker = true) as
  select 'following' as direction, f.status, f.created_at, p.id as person_id, p.handle, p.display_name
    from public.follow f join public.profile p on p.id = f.target_id where f.follower_id = (select auth.uid())
  union all
  select 'follower', f.status, f.created_at, p.id, p.handle, p.display_name
    from public.follow f join public.profile p on p.id = f.follower_id where f.target_id = (select auth.uid());

create view public.post_card with (security_invoker = true) as
  select p.id, p.author_id, a.handle, a.display_name, p.sport, p.title, p.notes, p.started_at,
    p.elapsed_s, p.moving_s, p.distance_m, p.climb_m, p.audience, p.pieces, p.created_at,
    p.hidden_at is not null as hidden,
    (select count(*) from public.cheer c where c.post_id = p.id) as cheers,
    (select count(*) from public.comment c where c.post_id = p.id) as comments,
    exists (select 1 from public.cheer c where c.post_id = p.id and c.person_id = (select auth.uid())) as cheered,
    p.author_id = (select auth.uid()) as is_mine,
    -- Lets the app open its own copy. Of no use to anyone else.
    case when p.author_id = (select auth.uid()) then p.activity_id end as activity_id
  from public.post p join public.profile a on a.id = p.author_id;

create view public.cheer_card with (security_invoker = true) as
  select c.post_id, c.created_at, p.id as person_id, p.handle, p.display_name
  from public.cheer c join public.profile p on p.id = c.person_id;

create view public.comment_card with (security_invoker = true) as
  select c.id, c.post_id, c.body, c.created_at, c.author_id, a.handle, a.display_name,
    c.hidden_at is not null as hidden,
    c.author_id = (select auth.uid()) as is_mine,
    (c.author_id = (select auth.uid()) or p.author_id = (select auth.uid())) as can_delete
  from public.comment c
    join public.profile a on a.id = c.author_id
    join public.post p on p.id = c.post_id;

-- Shows who runs the crew, so that anyone who can see it can also block that person.
create view public.crew_card with (security_invoker = true) as
  select c.id, c.name, c.about, c.sport, c.is_open, c.created_at,
    private.count_crew(c.id) as members, m.role as my_role, m.status as my_status,
    o.id as owner_id, o.handle, o.display_name, c.hidden_at is not null as hidden
  from public.crew c
    left join public.profile o on o.id = private.crew_owner(c.id)
    left join public.crew_member m on m.crew_id = c.id and m.person_id = (select auth.uid());

create view public.crew_member_card with (security_invoker = true) as
  select m.crew_id, m.role, m.status, m.created_at, m.joined_at, p.id as person_id, p.handle, p.display_name,
    p.id = (select auth.uid()) as is_me
  from public.crew_member m join public.profile p on p.id = m.person_id;

create view public.quest_card with (security_invoker = true) as
  select q.id, q.title, q.metric, q.sport, q.target, q.starts_at, q.ends_at, q.created_at,
    q.crew_id, c.name as crew_name, q.creator_id, p.handle, p.display_name,
    private.count_quest(q.id) as members,
    q.id in (select private.my_quests()) as joined,
    q.creator_id = (select auth.uid()) as is_mine
  from public.quest q
    join public.profile p on p.id = q.creator_id
    left join public.crew c on c.id = q.crew_id;

-- Newest first. With no person or crew: the reader and everyone they follow.
-- With a crew: its members' activities, but still only those the reader may see.
-- To get the next page, pass started_at and id from the last row.
create function public.feed(
  p_before timestamptz default null, p_before_id uuid default null, p_limit integer default 20,
  p_person uuid default null, p_crew uuid default null)
returns setof public.post_card
language sql stable set search_path = '' as $$
  with who as (
    select p_person as id where p_person is not null
    union
    select m.person_id from public.crew_member m
      where p_person is null and m.crew_id = p_crew and m.status = 'accepted'
    union
    select auth.uid() where p_person is null and p_crew is null
    union
    select f from private.following() f where p_person is null and p_crew is null
  ), page as (
    -- Taking one page per person first keeps this fast for people who follow many.
    select x.id, x.started_at from who cross join lateral (
      select p.id, p.started_at from public.post p
      where p.author_id = who.id and (p_before is null or (p.started_at, p.id) < (p_before, p_before_id))
      order by p.started_at desc, p.id desc
      limit least(greatest(coalesce(p_limit, 20), 1), 50)) x
    order by x.started_at desc, x.id desc
    limit least(greatest(coalesce(p_limit, 20), 1), 50)
  )
  select c.* from page join public.post_card c on c.id = page.id
  order by c.started_at desc, c.id desc
$$;

create function public.list_crews(
  p_mine boolean default false, p_query text default '', p_limit integer default 20, p_offset integer default 0)
returns setof public.crew_card
language sql stable set search_path = '' as $$
  select c.* from public.crew_card c
  where (not p_mine or c.id in (select private.crews_joined_or_asked()))
    and position(lower(coalesce(p_query, '')) in lower(c.name)) > 0
  order by lower(c.name), c.id
  limit least(greatest(coalesce(p_limit, 20), 1), 50) offset greatest(coalesce(p_offset, 0), 0)
$$;

-- Scope is 'mine' (joined), 'open' (running and not joined), or 'crew'.
-- Running quests come first, the ones that end soonest at the top.
create function public.list_quests(
  p_scope text, p_crew uuid default null, p_limit integer default 20, p_offset integer default 0)
returns setof public.quest_card
language sql stable set search_path = '' as $$
  select q.* from public.quest_card q
  where case p_scope
      when 'mine' then q.id in (select private.my_quests())
      when 'open' then q.ends_at > now() and q.id not in (select private.my_quests())
      when 'crew' then q.crew_id = p_crew
      else false end
  order by q.ends_at <= now(), case when q.ends_at > now() then q.ends_at end, q.ends_at desc, q.id
  limit least(greatest(coalesce(p_limit, 20), 1), 50) offset greatest(coalesce(p_offset, 0), 0)
$$;

------------------------------------------------------------------------------
-- What the app calls
------------------------------------------------------------------------------

-- The caller's own profile, with the fields that nobody else may read.
create function public.me() returns table (
  id uuid, handle text, display_name text, bio text, is_open boolean, created_at timestamptz,
  terms_accepted_at timestamptz, suspended boolean, followers bigint, following bigint, follow_requests bigint)
language sql stable security definer set search_path = '' as $$
  select p.id, p.handle, p.display_name, p.bio, p.is_open, p.created_at, p.terms_accepted_at,
    p.suspended_at is not null, private.count_followers(p.id), private.count_following(p.id),
    (select count(*) from public.follow f where f.target_id = p.id and f.status = 'pending'
      and f.follower_id not in (select private.unseen()))
  from public.profile p where p.id = auth.uid()
$$;

-- The only way to make a profile, so none exists without accepted terms.
create function public.create_profile(p_handle text, p_display_name text, p_accept_terms boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or p_accept_terms is not true then perform private.fail('not_allowed', '403'); end if;
  insert into public.profile (id, handle, display_name, terms_accepted_at)
    values (auth.uid(), lower(btrim(p_handle)), btrim(p_display_name), now());
end $$;

-- For asking again after the terms change: the owner clears terms_accepted_at.
create function public.accept_terms() returns void
language sql security definer set search_path = '' as $$
  update public.profile set terms_accepted_at = now() where id = auth.uid() and terms_accepted_at is null
$$;

-- Adds a shared activity or replaces it. Safe to repeat. Runs with the
-- caller's own rights, so grants and policies apply as for any other write.
create function public.share_post(
  p_activity_id uuid, p_sport text, p_title text, p_notes text, p_started_at timestamptz, p_elapsed_s integer,
  p_moving_s integer, p_distance_m integer, p_climb_m integer, p_audience text, p_pieces text[])
returns uuid
language sql set search_path = '' as $$
  insert into public.post as t
    (activity_id, sport, title, notes, started_at, elapsed_s, moving_s, distance_m, climb_m, audience, pieces)
  values (p_activity_id, p_sport, p_title, p_notes, p_started_at, p_elapsed_s, p_moving_s, p_distance_m,
    p_climb_m, p_audience, p_pieces)
  on conflict (author_id, activity_id) do update set
    sport = excluded.sport, title = excluded.title, notes = excluded.notes, started_at = excluded.started_at,
    elapsed_s = excluded.elapsed_s, moving_s = excluded.moving_s, distance_m = excluded.distance_m,
    climb_m = excluded.climb_m, audience = excluded.audience, pieces = excluded.pieces
  returning t.id
$$;

-- People the caller has blocked. Their profiles are hidden, so names come from here.
create function public.my_blocks(p_limit integer default 50, p_offset integer default 0)
returns table (person_id uuid, handle text, display_name text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select p.id, p.handle, p.display_name, b.created_at
  from public.block b join public.profile p on p.id = b.blocked_id
  where b.blocker_id = auth.uid()
  order by b.created_at desc, p.id
  limit least(greatest(coalesce(p_limit, 50), 1), 100) offset greatest(coalesce(p_offset, 0), 0)
$$;

-- Owner only. Making someone else the owner turns the caller into an admin.
create function public.set_crew_role(p_crew uuid, p_person uuid, p_role text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.require_writer();
begin
  if p_role is null or p_role not in ('owner', 'admin', 'member') then perform private.fail('invalid', '400'); end if;
  if not exists (select 1 from public.crew_member where crew_id = p_crew and person_id = me and role = 'owner')
    or not exists (select 1 from public.crew_member where crew_id = p_crew and person_id = p_person
      and person_id <> me and status = 'accepted' and person_id not in (select private.unseen()))
  then perform private.fail('not_allowed', '403'); end if;
  if p_role = 'owner' then
    update public.crew_member set role = 'admin' where crew_id = p_crew and person_id = me;
  end if;
  update public.crew_member set role = p_role where crew_id = p_crew and person_id = p_person;
end $$;

-- Totals for a quest, for its members only. It adds up every activity a member
-- has shared, including those shared only with followers. Joining a quest means
-- agreeing to show that total to the other members, and the app says so.
-- Private activities never reach the server, so they cannot count.
create function public.quest_progress(p_quest uuid)
returns table (place bigint, person_id uuid, handle text, display_name text, value double precision, is_me boolean)
language sql stable security definer set search_path = '' as $$
  select r.* from (
    select rank() over (order by s.value desc) as place, p.id, p.handle, p.display_name, s.value, p.id = auth.uid() as is_me
    from public.quest q
      join public.quest_member m on m.quest_id = q.id
      join public.profile p on p.id = m.person_id
      cross join lateral (
        select coalesce(sum(case q.metric when 'distance' then t.distance_m when 'time' then t.moving_s
          when 'climb' then t.climb_m else 1 end), 0)::double precision as value
        from public.post t
        where t.author_id = p.id and t.hidden_at is null and t.started_at >= q.starts_at and t.started_at < q.ends_at
          and (q.sport is null or t.sport = q.sport)) s
    where q.id = p_quest and q.hidden_at is null
      and q.id in (select private.my_quests())
      and (q.crew_id is null or q.crew_id in (select private.my_crews()))
      and q.creator_id not in (select private.unseen())
      and p.id not in (select private.unseen())) r
  where r.place <= 200 or r.is_me
  order by r.place, r.handle
$$;

-- How many people must report something before it is hidden until you have
-- looked at it. To change it, run this again with "create or replace".
create function private.reports_to_hide() returns bigint
language sql stable set search_path = '' as $$ select 3::bigint $$;

-- Nobody can read reports back through the app. Reporting twice counts once.
-- Runs with the caller's own rights, so only what the caller can see can be
-- reported. Otherwise someone who was blocked, or never had access, could help
-- hide a post by its id, and learn whether it still exists.
create function public.report_content(p_kind text, p_target uuid, p_reason text, p_note text default '') returns void
language plpgsql set search_path = '' as $$
begin
  if p_kind is null or p_kind not in ('person', 'post', 'comment', 'crew', 'quest') then perform private.fail('invalid', '400'); end if;
  if not (case p_kind
    when 'person' then exists (select 1 from public.profile x where x.id = p_target)
    when 'post' then exists (select 1 from public.post x where x.id = p_target)
    when 'comment' then exists (select 1 from public.comment x where x.id = p_target)
    when 'crew' then exists (select 1 from public.crew x where x.id = p_target)
    else exists (select 1 from public.quest x where x.id = p_target) end)
  then perform private.fail('unavailable', '404'); end if;
  perform private.file_report(p_kind, p_target, p_reason, p_note);
end $$;

-- Only through report_content(), which checks that the caller can see the target.
create function private.file_report(p_kind text, p_target uuid, p_reason text, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.require_writer();
  maker uuid;
  words text;
begin
  case p_kind
    when 'person' then
      select p.id, concat_ws(E'\n', p.handle, p.display_name, p.bio) into maker, words from public.profile p where p.id = p_target;
    when 'post' then
      select t.author_id, concat_ws(E'\n', t.title, t.notes) into maker, words from public.post t where t.id = p_target;
    when 'comment' then
      select c.author_id, c.body into maker, words from public.comment c where c.id = p_target;
    when 'crew' then
      select m.person_id, concat_ws(E'\n', c.name, c.about) into maker, words
        from public.crew c join public.crew_member m on m.crew_id = c.id and m.role = 'owner' where c.id = p_target;
    when 'quest' then
      select q.creator_id, q.title into maker, words from public.quest q where q.id = p_target;
    else perform private.fail('invalid', '400');
  end case;
  if maker is null then perform private.fail('unavailable', '404'); end if;
  if maker = me then perform private.fail('invalid', '400'); end if;
  insert into public.report (reporter_id, target_kind, target_id, owner_id, reason, note, snapshot)
    values (me, p_kind, p_target, maker, p_reason, coalesce(p_note, ''), words)
    on conflict (reporter_id, target_kind, target_id) do nothing;
  -- A person is never suspended by reports alone.
  if p_kind <> 'person' and private.reports_to_hide() <= (
    select count(*) from public.report r join public.profile p on p.id = r.reporter_id
    where r.target_kind = p_kind and r.target_id = p_target and r.closed_at is null and p.suspended_at is null)
  then perform private.mod_hide(p_kind, p_target); end if;
end $$;

-- Starts sharing a live position and returns the secret for the link, this one
-- time only. A person has one link at a time, so an older one ends here.
create function public.safety_start(p_sport text, p_hours double precision default 6)
returns table (id uuid, token text, expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  me uuid := private.require_writer();
  -- 244 random bits from the server's secure generator.
  secret text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if p_hours is null or not (p_hours > 0 and p_hours <= 24) then perform private.fail('invalid', '400'); end if;
  delete from public.safety_link l where l.owner_id = me or l.expires_at <= now();
  return query
    insert into public.safety_link as l (owner_id, token_hash, sport, expires_at)
    values (me, sha256(convert_to(secret, 'UTF8')), p_sport, now() + p_hours * interval '1 hour')
    returning l.id, secret, l.expires_at;
end $$;

-- Points are [{"t": epoch milliseconds, "lat": ..., "lon": ...}]. Returns false
-- when the link has ended, so the phone knows to stop sending.
create function public.safety_push(p_link uuid, p_points jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := private.require_writer();
begin
  -- The lock stops two updates from both passing the size limit below.
  perform 1 from public.safety_link l
    where l.id = p_link and l.owner_id = me and l.expires_at > now() for update;
  if not found then
    delete from public.safety_link l where l.id = p_link and l.owner_id = me;
    return false;
  end if;
  if p_points is null or jsonb_typeof(p_points) <> 'array' or jsonb_array_length(p_points) > 120
  then perform private.fail('invalid', '400'); end if;
  insert into public.safety_point (link_id, at, lat, lon)
    select p_link, least(to_timestamp(x.t / 1000.0), now()), round(x.lat::numeric, 5), round(x.lon::numeric, 5)
    from jsonb_to_recordset(p_points) as x (t double precision, lat double precision, lon double precision)
    where x.t > extract(epoch from now() - interval '24 hours') * 1000
    on conflict (link_id, at) do nothing;
  delete from public.safety_point p where p.link_id = p_link and p.at < (
    select o.at from public.safety_point o where o.link_id = p_link order by o.at desc offset 5999 limit 1);
  return true;
end $$;

-- Deleting the link deletes its points. Works even for a suspended person.
create function public.safety_stop(p_link uuid) returns void
language sql security definer set search_path = '' as $$
  delete from public.safety_link where id = p_link and owner_id = auth.uid()
$$;

-- The only thing that works without signing in. A wrong, expired, or ended
-- token all give null, so nobody can tell which it was. Long tracks are thinned
-- to 1,000 points at most, counted from the newest so the last one is always kept.
create function public.safety_view(p_token text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'name', p.display_name,
    'sport', l.sport,
    'updated_at', (select max(s.at) from public.safety_point s where s.link_id = l.id),
    'points', (
      select coalesce(jsonb_agg(jsonb_build_array(s.lat, s.lon) order by s.at), '[]'::jsonb)
      from (select o.*, row_number() over (order by o.at desc) as n, count(*) over () as total
        from public.safety_point o where o.link_id = l.id) s
      where (s.n - 1) % (1 + s.total / 1000) = 0))
  from public.safety_link l join public.profile p on p.id = l.owner_id and p.suspended_at is null
  where l.token_hash = sha256(convert_to(p_token, 'UTF8')) and l.expires_at > now()
$$;

-- Every table hangs off auth.users with "on delete cascade". Crews are passed on
-- by after_leaving_crew, so deleting a person in the dashboard does the same.
create function public.delete_my_account() returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from auth.users where id = auth.uid();
  if not found then perform private.fail('not_allowed', '403'); end if;
end $$;

------------------------------------------------------------------------------
-- For the project owner. No web role can run these. See supabase/README.md.
------------------------------------------------------------------------------

create view private.report_queue as
  select r.id, r.created_at,
    coalesce((select t.hidden_at from public.post t where t.id = r.target_id),
      (select t.hidden_at from public.comment t where t.id = r.target_id),
      (select t.hidden_at from public.crew t where t.id = r.target_id),
      (select t.hidden_at from public.quest t where t.id = r.target_id)) is not null as hidden, r.target_kind, r.reason, r.note, r.snapshot, r.target_id,
    maker.handle as made_by, maker.suspended_at is not null as already_suspended,
    (select count(*) from public.report o where o.target_id = r.target_id) as reports_about_this,
    who.handle as reported_by
  from public.report r
    join public.profile who on who.id = r.reporter_id
    left join public.profile maker on maker.id = r.owner_id
  where r.closed_at is null
  order by reports_about_this desc, r.target_id, r.created_at;

-- Showing something again also closes its reports, so it takes new reports from
-- other people to hide it once more.
create function private.mod_hide(p_kind text, p_id uuid, p_hide boolean default true) returns text
language plpgsql set search_path = '' as $$
declare
  stamp timestamptz := case when p_hide then now() end;
begin
  case p_kind
    when 'post' then update public.post set hidden_at = stamp where id = p_id;
    when 'comment' then update public.comment set hidden_at = stamp where id = p_id;
    when 'crew' then update public.crew set hidden_at = stamp where id = p_id;
    when 'quest' then update public.quest set hidden_at = stamp where id = p_id;
    else raise exception 'Use post, comment, crew, or quest. For a person, use private.mod_suspend.';
  end case;
  if not found then return 'Nothing has that id'; end if;
  if p_hide then return 'Hidden'; end if;
  update public.report set closed_at = now() where target_kind = p_kind and target_id = p_id and closed_at is null;
  return 'Visible again';
end $$;

create function private.mod_suspend(p_handle text, p_suspend boolean default true) returns text
language plpgsql set search_path = '' as $$
declare
  who uuid;
begin
  update public.profile set suspended_at = case when p_suspend then now() end where handle = lower(p_handle) returning id into who;
  if who is null then return 'Nobody has that handle'; end if;
  if p_suspend then delete from public.safety_link where owner_id = who; end if;
  return case when p_suspend then 'Suspended' else 'Allowed again' end;
end $$;

create function private.mod_close(p_report uuid) returns void
language sql set search_path = '' as $$
  update public.report set closed_at = now() where id = p_report
$$;

-- safety_start also removes expired links, so this is a second safety net.
create function private.clean_up() returns void
language sql set search_path = '' as $$
  delete from public.safety_link where expires_at <= now();
  delete from private.rate_bucket where hour < now() - interval '2 hours';
$$;

-- Optional for the app to work, but the privacy policy counts on it: run the
-- clean-up every 10 minutes. Turn on "Cron" under Integrations in the Supabase
-- dashboard, then run this line in the SQL editor:
--
--   select cron.schedule('farlap-clean-up', '*/10 * * * *', 'select private.clean_up()');

------------------------------------------------------------------------------
-- Grants. This is the full list of what the web roles can do.
------------------------------------------------------------------------------

revoke all on public.profile, public.follow, public.block, public.post, public.cheer, public.comment, public.crew,
  public.crew_member, public.quest, public.quest_member, public.report, public.safety_link, public.safety_point,
  public.person_card, public.follow_card, public.post_card, public.cheer_card, public.comment_card,
  public.crew_card, public.crew_member_card, public.quest_card
  from public, anon, authenticated;
revoke all on all tables in schema private from public, anon, authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;
revoke execute on function
  public.feed, public.list_crews, public.list_quests, public.me, public.create_profile, public.accept_terms,
  public.share_post, public.my_blocks, public.set_crew_role, public.quest_progress, public.report_content,
  public.safety_start, public.safety_push, public.safety_stop, public.safety_view, public.delete_my_account
  from public, anon, authenticated;

grant select on public.person_card, public.follow_card, public.post_card, public.cheer_card, public.comment_card,
  public.crew_card, public.crew_member_card, public.quest_card to authenticated;

-- terms_accepted_at and suspended_at are left out: only me() shows them.
grant select (id, handle, display_name, bio, is_open, created_at) on public.profile to authenticated;
grant update (handle, display_name, bio, is_open) on public.profile to authenticated;

grant select, delete, insert (target_id), update (status) on public.follow to authenticated;
grant select, delete, insert (blocked_id) on public.block to authenticated;

grant select, delete on public.post to authenticated;
grant insert (activity_id, sport, title, notes, started_at, elapsed_s, moving_s, distance_m, climb_m, audience, pieces),
  update (sport, title, notes, started_at, elapsed_s, moving_s, distance_m, climb_m, audience, pieces)
  on public.post to authenticated;

grant select, delete, insert (post_id) on public.cheer to authenticated;
grant select, delete, insert (post_id, body) on public.comment to authenticated;

grant select, delete, insert (name, about, sport, is_open), update (name, about, sport, is_open) on public.crew to authenticated;
grant select, delete, insert (crew_id), update (status) on public.crew_member to authenticated;

grant select, delete, insert (crew_id, title, metric, sport, target, starts_at, ends_at) on public.quest to authenticated;
grant select, delete, insert (quest_id) on public.quest_member to authenticated;

grant execute on function
  public.feed, public.list_crews, public.list_quests, public.me, public.create_profile, public.accept_terms,
  public.share_post, public.my_blocks, public.set_crew_role, public.quest_progress, public.report_content,
  public.safety_start, public.safety_push, public.safety_stop, public.safety_view, public.delete_my_account
  to authenticated;
grant execute on function public.safety_view to anon;

-- Policies and views run these as the person who asks. The schema itself is
-- not reachable through the web API.
grant usage on schema private to authenticated;
grant execute on function
  private.fail, private.can_write, private.unseen, private.following, private.my_crews, private.crews_joined_or_asked,
  private.unseen_crews, private.my_quests, private.count_followers, private.count_following, private.count_crew,
  private.count_quest, private.crew_owner, private.file_report
  to authenticated;
