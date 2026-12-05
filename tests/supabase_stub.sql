-- Minimal stand-in for Supabase's auth schema and roles (local testing only)
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
end $$;
create schema auth;
-- the columns the site reads or deletes, shaped like Supabase's own tables
create table auth.users (
  id uuid primary key, email text, phone text, encrypted_password text,
  raw_app_meta_data jsonb, raw_user_meta_data jsonb,
  created_at timestamptz default now(), updated_at timestamptz default now(),
  last_sign_in_at timestamptz, email_confirmed_at timestamptz);
create table auth.identities (
  id uuid primary key default gen_random_uuid(), provider_id text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  identity_data jsonb not null, provider text not null, last_sign_in_at timestamptz,
  created_at timestamptz default now(), updated_at timestamptz default now());
create table auth.sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz default now(), updated_at timestamptz default now(),
  refreshed_at timestamp, not_after timestamptz, user_agent text, ip inet);
create table auth.audit_log_entries (
  instance_id uuid, id uuid primary key default gen_random_uuid(), payload json,
  created_at timestamptz default now(), ip_address varchar(64) not null default '');
create table auth.flow_state (
  id uuid primary key default gen_random_uuid(), user_id uuid, auth_code text,
  provider_type text, provider_access_token text, created_at timestamptz default now());
-- same lookup order as Supabase's auth.uid()
create function auth.uid() returns uuid language sql stable as
$$ select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
                   (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $$;
grant usage on schema auth to anon, authenticated;
grant usage on schema public to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;
