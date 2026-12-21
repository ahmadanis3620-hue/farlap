-- The parts of a Supabase project that the migration relies on, copied from how
-- Supabase sets them up. Includes the generous default grants of older projects,
-- so the tests prove that the migration takes them away.

create role anon nologin noinherit;
create role authenticated nologin noinherit;
create role service_role nologin noinherit bypassrls;
-- Supabase runs migrations as a role that is not a superuser.
create role migrator nologin createrole bypassrls;
grant anon, authenticated, service_role to migrator;

create schema auth;
grant usage on schema auth to anon, authenticated, service_role, migrator;

create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  created_at timestamptz default now()
);
-- Supabase's own tables also hang off auth.users.
create table auth.sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade
);
grant all on auth.users, auth.sessions to migrator;

create function auth.uid() returns uuid language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$$;
grant execute on function auth.uid() to public;

grant usage on schema public to anon, authenticated, service_role;
grant all on schema public to migrator;
grant create on database postgres to migrator;
alter default privileges for role migrator in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges for role migrator in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges for role migrator in schema public grant all on sequences to anon, authenticated, service_role;
