-- 005: admins can permanently delete cancelled tournaments in which no games were played
-- Run once in the Supabase SQL Editor, after 004. Safe to run again.
--
-- "No games played" means no match with a reported or organizer-set score (status 'completed').
-- Byes, walkovers and cancelled matches don't count. That rule is what makes deletion safe:
-- such a tournament has no rating changes, placements or points to leave behind.
-- Deleting removes the tournament with its registrations, decks and unplayed bracket.

-- Clean up an earlier version of this migration (hide instead of delete), if it was run.
drop function if exists public.set_tournament_hidden(bigint, boolean);
alter table public.tournaments drop column if exists hidden_at;

create or replace function public.delete_tournament(p_tid bigint) returns void
language plpgsql security definer set search_path = public as $$
declare st text;
begin
  perform public.assert_admin();
  select status into st from public.tournaments where id = p_tid for update;
  if not found then raise exception 'Tournament not found'; end if;
  if st <> 'cancelled' then raise exception 'Only cancelled tournaments can be deleted'; end if;
  if exists (select 1 from public.matches where tournament_id = p_tid and status = 'completed') then
    raise exception 'Games were played in this tournament, so it can''t be deleted';
  end if;
  delete from public.tournaments where id = p_tid;   -- cascades to participants, decks, matches, reports
end $$;

revoke execute on function public.delete_tournament(bigint) from public, anon;
grant execute on function public.delete_tournament(bigint) to authenticated;
