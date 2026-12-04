-- 002: self-service account deletion
-- Run once in the Supabase SQL Editor (after schema.sql). Safe to run on a database that already has data.
--
-- delete_my_account():
--   * deletes the player's login (auth.users, and with it Supabase's copy of their email and Discord identity)
--   * anonymizes their profile: name -> "Deleted player", no avatar, no in-game name
--   * removes them from tournaments that haven't started and cancels their open challenges
--   * keeps past match results and rating history, attached to the anonymous profile,
--     so finished brackets and other players' ratings stay consistent
--   * refuses while they are in a live tournament, or if they are the only admin

alter table public.profiles add column if not exists deleted_at timestamptz;

-- A profile may now outlive its login account (it becomes the anonymous record of past results).
alter table public.profiles drop constraint if exists profiles_id_fkey;

-- Deleted players disappear from the ladders
create or replace view public.leaderboard with (security_invoker = true) as
  select p.id, p.username, p.ign, p.avatar_url, r.rating, r.rd, r.games, r.wins, r.losses, r.last_played
  from public.profiles p join public.ratings r on r.user_id = p.id
  where r.games > 0 and p.deleted_at is null;

create or replace view public.season_points with (security_invoker = true) as
  select coalesce(t.season, 'All-time') as season, pa.user_id, sum(pa.points_awarded)::int as points,
         count(*)::int as events, min(pa.placement) as best_placement
  from public.participants pa
  join public.tournaments t on t.id = pa.tournament_id
  join public.profiles p on p.id = pa.user_id
  where t.status = 'completed' and p.deleted_at is null
  group by coalesce(t.season, 'All-time'), pa.user_id;

-- Deleted players can't be challenged
create or replace function public.create_challenge(p_opponent uuid, p_best_of int default 3) returns bigint
language plpgsql security definer set search_path = public as $$
declare uid uuid := public.assert_signed_in(); new_id bigint;
begin
  if p_opponent = uid then raise exception 'You cannot challenge yourself'; end if;
  if not exists (select 1 from public.profiles where id = p_opponent and deleted_at is null) then
    raise exception 'Player not found';
  end if;
  if p_best_of not in (1,3,5,7) then raise exception 'Best-of must be 1, 3, 5 or 7'; end if;
  if (select count(*) from public.matches where bracket = 'CH' and created_by = uid
      and status in ('ready','disputed')) >= 5 then
    raise exception 'You already have 5 open challenges';
  end if;
  insert into public.matches (bracket, best_of, rated, p1, p2, status, created_by)
  values ('CH', p_best_of, true, uid, p_opponent, 'ready', uid)
  returning id into new_id;
  return new_id;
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

  delete from public.participants p using public.tournaments t
   where t.id = p.tournament_id and p.user_id = uid and t.status = 'registration';
  update public.matches set status = 'cancelled'
   where bracket = 'CH' and status in ('ready','disputed') and uid in (p1, p2);

  update public.profiles
     set username = 'Deleted player', ign = null, avatar_url = null, role = 'player', deleted_at = now()
   where id = uid;

  -- removes the login, email and linked Discord identity (auth.identities cascades)
  delete from auth.users where id = uid;
end $$;

revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
-- create or replace keeps create_challenge's existing grants (authenticated only)
