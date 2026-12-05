-- 007: privacy (GDPR) improvements
-- Run once in the Supabase SQL Editor, after 006. Safe to run again.
--
-- 1. No Discord profile pictures. The picture links contain the player's Discord account ID and made
--    every visitor's browser contact Discord. Existing links are removed and new sign-ups don't copy them.
-- 2. Deleted accounts can't keep using a still-valid login token.
-- 3. "Download my data" (right of access and data portability, GDPR Art. 15 and 20).
-- 4. Account deletion also removes sign-in log entries (they hold the email and IP addresses) and the
--    decks of tournaments that never finished.
-- 5. Sign-in log entries older than 90 days are deleted daily, if the pg_cron extension is enabled.
--
-- Functions only the database owner can run (Supabase SQL Editor), for requests from people who can't sign in:
--   select public.export_account('<user uuid>');   -- copy of their data
--   select public.erase_account('<user uuid>');    -- delete their account
--   select public.purge_old_auth_logs(90);         -- clean up sign-in logs by hand
-- Find someone's user id by email or Discord ID:
--   select id from auth.users where email = '...' or raw_user_meta_data ->> 'provider_id' = '<discord id>';

-- ---------------------------------------------------------------------------
-- 1. No Discord profile pictures
-- ---------------------------------------------------------------------------

update public.profiles set avatar_url = null where avatar_url is not null;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  uname text;
begin
  uname := coalesce(nullif(meta #>> '{custom_claims,global_name}', ''),
                    nullif(meta ->> 'full_name', ''),
                    nullif(meta ->> 'name', ''),
                    'Tamer');
  -- the Discord avatar link is not copied: it contains the Discord account ID
  insert into public.profiles (id, username) values (new.id, left(uname, 32));
  insert into public.ratings (user_id) values (new.id);
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Deleted accounts are signed out everywhere
-- ---------------------------------------------------------------------------
-- A login token stays valid for up to an hour after the account is deleted on another device.

create or replace function public.assert_signed_in() returns uuid
language plpgsql stable as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'You must be signed in'; end if;
  if exists (select 1 from public.profiles where id = uid and deleted_at is not null) then
    raise exception 'This account has been deleted';
  end if;
  return uid;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Data export
-- ---------------------------------------------------------------------------

create or replace function public.export_account(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare out jsonb; part jsonb;
begin
  out := jsonb_build_object(
    'generated_at', now(),
    'user_id', p_user,
    'profile', (select to_jsonb(p) from public.profiles p where p.id = p_user),
    'rating', (select to_jsonb(r) from public.ratings r where r.user_id = p_user),
    'rating_history', coalesce((select jsonb_agg(to_jsonb(h) order by h.created_at)
                                  from public.rating_history h where h.user_id = p_user), '[]'::jsonb),
    'tournaments_joined', coalesce((select jsonb_agg(to_jsonb(pa) || jsonb_build_object(
                                      'tournament_name', t.name, 'tournament_status', t.status, 'season', t.season)
                                      order by pa.joined_at)
                                      from public.participants pa join public.tournaments t on t.id = pa.tournament_id
                                     where pa.user_id = p_user), '[]'::jsonb),
    'decks', coalesce((select jsonb_agg(to_jsonb(d) order by d.tournament_id)
                         from public.decks d where d.user_id = p_user), '[]'::jsonb),
    'matches', coalesce((select jsonb_agg(to_jsonb(m) || jsonb_build_object('opponent_name',
                           (select o.username from public.profiles o
                             where o.id = case when m.p1 = p_user then m.p2 else m.p1 end)) order by m.id)
                           from public.matches m where p_user in (m.p1, m.p2)), '[]'::jsonb),
    'score_reports', coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at)
                                 from public.match_reports r where r.reporter = p_user), '[]'::jsonb),
    'season_titles', coalesce((select jsonb_agg(to_jsonb(a) order by a.season)
                                 from public.season_awards a where a.user_id = p_user), '[]'::jsonb),
    'tournaments_organized', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name,
                                         'status', t.status, 'created_at', t.created_at) order by t.created_at)
                                         from public.tournaments t where t.organizer_id = p_user), '[]'::jsonb)
  );

  -- Login data kept by Supabase Auth. Read defensively: these tables belong to Supabase and can change.
  begin
    select jsonb_build_object('email', j -> 'email', 'phone', j -> 'phone', 'created_at', j -> 'created_at',
             'updated_at', j -> 'updated_at', 'last_sign_in_at', j -> 'last_sign_in_at',
             'email_confirmed_at', j -> 'email_confirmed_at', 'app_metadata', j -> 'raw_app_meta_data',
             'discord_profile', j -> 'raw_user_meta_data')
      into part from (select to_jsonb(u) as j from auth.users u where u.id = p_user) s;
    out := out || jsonb_build_object('login', part);
  exception when undefined_table or undefined_column or insufficient_privilege then
    out := out || jsonb_build_object('login', 'not available here: ask the site operator for this part');
  end;
  begin
    select coalesce(jsonb_agg(jsonb_build_object('provider', j -> 'provider', 'provider_id', j -> 'provider_id',
             'identity_data', j -> 'identity_data', 'created_at', j -> 'created_at', 'updated_at', j -> 'updated_at',
             'last_sign_in_at', j -> 'last_sign_in_at')), '[]'::jsonb)
      into part from (select to_jsonb(i) as j from auth.identities i where i.user_id = p_user) s;
    out := out || jsonb_build_object('linked_accounts', part);
  exception when undefined_table or undefined_column or insufficient_privilege then
    out := out || jsonb_build_object('linked_accounts', 'not available here: ask the site operator for this part');
  end;
  begin
    select coalesce(jsonb_agg(jsonb_build_object('created_at', j -> 'created_at', 'updated_at', j -> 'updated_at',
             'refreshed_at', j -> 'refreshed_at', 'not_after', j -> 'not_after',
             'user_agent', j -> 'user_agent', 'ip', j -> 'ip')), '[]'::jsonb)
      into part from (select to_jsonb(x) as j from auth.sessions x where x.user_id = p_user) s;
    out := out || jsonb_build_object('signed_in_sessions', part);
  exception when undefined_table or undefined_column or insufficient_privilege then
    out := out || jsonb_build_object('signed_in_sessions', 'not available here: ask the site operator for this part');
  end;
  begin
    select coalesce(jsonb_agg(jsonb_build_object('at', a.created_at, 'action', a.payload ->> 'action',
             'ip_address', a.ip_address) order by a.created_at), '[]'::jsonb)
      into part from auth.audit_log_entries a where a.payload ->> 'actor_id' = p_user::text;
    out := out || jsonb_build_object('sign_in_log', part);
  exception when undefined_table or undefined_column or insufficient_privilege then
    out := out || jsonb_build_object('sign_in_log', 'not available here: ask the site operator for this part');
  end;
  return out;
end $$;

create or replace function public.export_my_data() returns jsonb
language sql stable security definer set search_path = public as $$
  select public.export_account(public.assert_signed_in())
$$;

-- ---------------------------------------------------------------------------
-- 4. Account deletion
-- ---------------------------------------------------------------------------

create or replace function public.erase_account(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.participants p join public.tournaments t on t.id = p.tournament_id
             where p.user_id = p_user and t.status = 'in_progress') then
    raise exception 'This player is in a live tournament. Delete the account once it has finished.';
  end if;
  if (select role from public.profiles where id = p_user) = 'admin'
     and not exists (select 1 from public.profiles where role = 'admin' and id <> p_user and deleted_at is null) then
    raise exception 'This is the only admin. Make someone else an admin first.';
  end if;

  delete from public.participants p using public.tournaments t
   where t.id = p.tournament_id and p.user_id = p_user and t.status = 'registration';
  -- decks only stay for finished tournaments, where they're part of the public result
  delete from public.decks d using public.tournaments t
   where t.id = d.tournament_id and d.user_id = p_user and t.status <> 'completed';
  update public.matches set status = 'cancelled'
   where bracket = 'CH' and status in ('ready', 'disputed') and p_user in (p1, p2);

  update public.profiles
     set username = 'Deleted player', ign = null, avatar_url = null, role = 'player',
         deleted_at = coalesce(deleted_at, now())
   where id = p_user;

  -- sign-in log entries hold the email and IP addresses; they aren't linked to the login row, so remove them here
  begin
    delete from auth.audit_log_entries
     where payload ->> 'actor_id' = p_user::text or payload -> 'traits' ->> 'user_id' = p_user::text;
  exception when undefined_table or undefined_column or insufficient_privilege then null;
  end;
  begin
    delete from auth.flow_state where user_id = p_user;
  exception when undefined_table or undefined_column or insufficient_privilege then null;
  end;

  -- removes the login, email and linked Discord identity (identities and sessions cascade)
  delete from auth.users where id = p_user;
end $$;

create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid := public.assert_signed_in();
begin
  if exists (select 1 from public.participants p join public.tournaments t on t.id = p.tournament_id
             where p.user_id = uid and t.status = 'in_progress') then
    raise exception 'You are playing in a live tournament. You can delete your account once it has finished.';
  end if;
  if (select role from public.profiles where id = uid) = 'admin'
     and not exists (select 1 from public.profiles where role = 'admin' and id <> uid and deleted_at is null) then
    raise exception 'You are the only admin. Make someone else an admin first.';
  end if;
  perform public.erase_account(uid);
end $$;

-- ---------------------------------------------------------------------------
-- 5. Sign-in log retention
-- ---------------------------------------------------------------------------

create or replace function public.purge_old_auth_logs(p_days int default 90) returns bigint
language plpgsql security definer set search_path = public as $$
declare n bigint;
begin
  if p_days is null or p_days < 1 then raise exception 'Keep at least 1 day'; end if;
  delete from auth.audit_log_entries where created_at < now() - make_interval(days => p_days);
  get diagnostics n = row_count;
  return n;
end $$;

-- Daily at 03:17 UTC, when pg_cron is enabled (Supabase: Database > Extensions > pg_cron, then run this file again)
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('tl-purge-auth-logs', '17 3 * * *', 'select public.purge_old_auth_logs(90)');
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------

revoke execute on function public.export_account(uuid), public.erase_account(uuid), public.purge_old_auth_logs(int)
  from public, anon, authenticated;
revoke execute on function public.export_my_data(), public.delete_my_account() from public, anon;
grant execute on function public.export_my_data(), public.delete_my_account() to authenticated;
