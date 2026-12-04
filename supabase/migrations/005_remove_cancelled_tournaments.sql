-- 005: admins can remove cancelled tournaments from the tournament list
-- Run once in the Supabase SQL Editor, after 004. Safe to run again.
--
-- "Remove" hides the tournament rather than deleting it: a cancelled tournament can contain
-- confirmed matches that already changed ratings, and deleting it would erase that history
-- while the ratings stay changed. Hidden tournaments drop out of the list for everyone;
-- direct links still work, and an admin can restore them.

alter table public.tournaments add column if not exists hidden_at timestamptz;

create or replace function public.set_tournament_hidden(p_tid bigint, p_hidden boolean) returns void
language plpgsql security definer set search_path = public as $$
declare st text;
begin
  perform public.assert_admin();
  select status into st from public.tournaments where id = p_tid for update;
  if not found then raise exception 'Tournament not found'; end if;
  if st <> 'cancelled' then raise exception 'Only cancelled tournaments can be removed from the list'; end if;
  update public.tournaments set hidden_at = case when p_hidden then coalesce(hidden_at, now()) end where id = p_tid;
end $$;

revoke execute on function public.set_tournament_hidden(bigint, boolean) from public, anon;
grant execute on function public.set_tournament_hidden(bigint, boolean) to authenticated;
