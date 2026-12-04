-- 004: private win/loss records
-- Run once in the Supabase SQL Editor, after 003. Safe to run again.
--
-- A player's win/loss record and rating history are visible only to that player and admins.
-- Ratings, brackets, standings and tournament placements stay public (the ladder and events need them),
-- so this hides the summaries, not the individual public results.

-- W/L counts: no longer readable directly. Everything else in ratings stays public.
revoke select on public.ratings from anon, authenticated;
grant select (user_id, rating, rd, vol, games, last_played) on public.ratings to anon, authenticated;

-- The ladder view used to expose wins/losses; recreate it without them.
drop view if exists public.leaderboard;
create view public.leaderboard with (security_invoker = true) as
  select p.id, p.username, p.ign, p.avatar_url, r.rating, r.rd, r.games, r.last_played
  from public.profiles p join public.ratings r on r.user_id = p.id
  where r.games > 0 and p.deleted_at is null;
grant select on public.leaderboard to anon, authenticated;

-- Rating history reveals each win (+) and loss (-): own rows and admins only.
drop policy if exists "public read" on public.rating_history;
drop policy if exists "own or admin" on public.rating_history;
create policy "own or admin" on public.rating_history for select
  using (user_id = auth.uid() or public.my_role() = 'admin');

-- A player's record, for themselves or an admin
create or replace function public.player_record(p_user uuid)
returns table (wins int, losses int, games int)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if auth.uid() is null or (auth.uid() <> p_user and coalesce(public.my_role(), '') <> 'admin') then
    raise exception 'Only the player and admins can see this record';
  end if;
  return query select r.wins, r.losses, r.games from public.ratings r where r.user_id = p_user;
end $$;

revoke execute on function public.player_record(uuid) from public, anon;
grant execute on function public.player_record(uuid) to authenticated;
