-- 006: check-in, match deadlines, season titles (Hall of Fame)
-- Run once in the Supabase SQL Editor, after 005. Safe to run again.
--
-- Check-in: an organizer opens check-in during sign-ups. When check-in is open, starting the
--   tournament removes everyone who didn't check in, then seeds the rest.
-- Deadlines: an organizer sets a deadline for the matches that are currently open. Overdue
--   matches are only flagged; the organizer decides the result (no automatic forfeits).
-- Seasons: an admin closes a season once its tournaments are over. Its top finishers by season
--   points get a permanent title, and no new tournament can be added to a closed season.

-- ---------------------------------------------------------------------------
-- Check-in
-- ---------------------------------------------------------------------------

alter table public.tournaments add column if not exists checkin_opened_at timestamptz;
alter table public.participants add column if not exists checked_in_at timestamptz;

-- Open (or close) check-in. Closing clears every check-in, so starting seeds all registered players again.
create or replace function public.set_checkin_open(p_tid bigint, p_open boolean) returns void
language plpgsql security definer set search_path = public as $$
declare t public.tournaments := public.assert_can_manage(p_tid);
begin
  if t.status <> 'registration' then raise exception 'Check-in only works before the tournament starts'; end if;
  update public.tournaments set checkin_opened_at = case when p_open then coalesce(checkin_opened_at, now()) end
   where id = p_tid;
  if not p_open then
    update public.participants set checked_in_at = null where tournament_id = p_tid;
  end if;
end $$;

-- Check yourself in (p_user null), or, as organizer or admin, check a player in or out.
create or replace function public.check_in(p_tid bigint, p_user uuid default null, p_in boolean default true) returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid := public.assert_signed_in(); target uuid := coalesce(p_user, uid); t public.tournaments;
begin
  if target <> uid then
    t := public.assert_can_manage(p_tid);
  else
    select * into t from public.tournaments where id = p_tid for update;
    if not found then raise exception 'Tournament not found'; end if;
  end if;
  if t.status <> 'registration' then raise exception 'The tournament has already started'; end if;
  if t.checkin_opened_at is null then raise exception 'Check-in is not open'; end if;
  update public.participants set checked_in_at = case when p_in then coalesce(checked_in_at, now()) end
   where tournament_id = p_tid and user_id = target;
  if not found then raise exception 'Not registered for this tournament'; end if;
end $$;

-- Same as before, plus: with check-in open, players who didn't check in are removed first.
create or replace function public.start_tournament(p_tid bigint, p_seeding text default 'rating') returns void
language plpgsql security definer set search_path = public as $$
declare t public.tournaments := public.assert_can_manage(p_tid); n int;
begin
  if t.status <> 'registration' then raise exception 'Tournament already started'; end if;
  if t.checkin_opened_at is not null then
    delete from public.participants where tournament_id = p_tid and checked_in_at is null;
  end if;
  select count(*) into n from public.participants where tournament_id = p_tid;
  if n < 2 then raise exception 'Need at least 2 players%', case when t.checkin_opened_at is not null then ' checked in' else '' end; end if;
  if t.format = 'double_elim' and n < 3 then raise exception 'Double elimination needs at least 3 players'; end if;

  with s as (
    select p.user_id, row_number() over (
      order by case when p_seeding = 'random' then random() else 0 end,
               r.rating desc, p.joined_at) as seed
    from public.participants p join public.ratings r on r.user_id = p.user_id
    where p.tournament_id = p_tid
  )
  update public.participants p set seed = s.seed from s
  where p.tournament_id = p_tid and p.user_id = s.user_id;

  update public.tournaments set status = 'in_progress',
    swiss_rounds = case when format = 'swiss'
                        then coalesce(swiss_rounds, greatest(1, ceil(ln(n) / ln(2))::int)) end,
    current_round = case when format = 'swiss' then 0 else 1 end
  where id = p_tid;

  case t.format
    when 'single_elim' then perform public.gen_elimination(p_tid, false);
    when 'double_elim' then perform public.gen_elimination(p_tid, true);
    when 'round_robin' then perform public.gen_round_robin(p_tid);
    when 'swiss'       then perform public.swiss_pair(p_tid);
  end case;
  perform public.check_tournament(p_tid);
end $$;

-- ---------------------------------------------------------------------------
-- Match deadlines
-- ---------------------------------------------------------------------------

alter table public.matches add column if not exists deadline timestamptz;

-- Set (or clear, with null) the deadline of every match that can be played right now.
-- Returns how many matches it applied to. Matches that open later get no deadline until set again.
create or replace function public.set_deadline(p_tid bigint, p_deadline timestamptz) returns int
language plpgsql security definer set search_path = public as $$
declare t public.tournaments := public.assert_can_manage(p_tid); n int;
begin
  if t.status <> 'in_progress' then raise exception 'The tournament is not running'; end if;
  if p_deadline is not null and p_deadline <= now() then raise exception 'The deadline must be in the future'; end if;
  update public.matches set deadline = p_deadline
   where tournament_id = p_tid and status in ('ready', 'disputed');
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------------------------------------------------------------------------
-- Seasons and titles
-- ---------------------------------------------------------------------------

create table if not exists public.seasons (
  name       text primary key,
  closed_at  timestamptz not null default now(),
  closed_by  uuid references public.profiles(id) on delete set null,
  top        int  not null
);

create table if not exists public.season_awards (
  season   text not null references public.seasons(name) on delete cascade,
  user_id  uuid not null references public.profiles(id) on delete cascade,
  place    int  not null,
  points   int  not null,
  primary key (season, user_id)
);

alter table public.seasons enable row level security;
alter table public.season_awards enable row level security;
drop policy if exists "public read" on public.seasons;
drop policy if exists "public read" on public.season_awards;
create policy "public read" on public.seasons for select using (true);
create policy "public read" on public.season_awards for select using (true);
revoke insert, update, delete, truncate on public.seasons, public.season_awards from anon, authenticated;
grant select on public.seasons, public.season_awards to anon, authenticated;

-- Close a season: the top p_top players by season points (ties share a place) get a title.
create or replace function public.close_season(p_season text, p_top int default 3) returns int
language plpgsql security definer set search_path = public as $$
declare s text := btrim(p_season); n int;
begin
  perform public.assert_admin();
  if s is null or s = '' or s = 'All-time' then raise exception 'Pick a named season'; end if;
  if p_top is null or p_top not between 1 and 16 then raise exception 'Titles go to the top 1 to 16 players'; end if;
  if exists (select 1 from public.seasons where name = s) then raise exception 'Season % is already closed', s; end if;
  if exists (select 1 from public.tournaments where season = s and status in ('registration', 'in_progress')) then
    raise exception 'Finish or cancel every tournament in season % first', s;
  end if;
  if not exists (select 1 from public.tournaments where season = s and status = 'completed') then
    raise exception 'Season % has no finished tournaments', s;
  end if;
  insert into public.seasons (name, closed_by, top) values (s, auth.uid(), p_top);
  insert into public.season_awards (season, user_id, place, points)
  select s, user_id, place, points from (
    select sp.user_id, sp.points,
           rank() over (order by sp.points desc, sp.best_placement asc nulls last)::int as place
    from public.season_points sp where sp.season = s
  ) x where place <= p_top;
  get diagnostics n = row_count;
  return n;
end $$;

-- Undo a close (removes its titles), e.g. to fix a mistake.
create or replace function public.reopen_season(p_season text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.assert_admin();
  delete from public.seasons where name = btrim(p_season);
  if not found then raise exception 'Season % is not closed', p_season; end if;
end $$;

-- No new tournaments in a closed season
create or replace function public.guard_closed_season() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.season is not null and new.season is distinct from (case when tg_op = 'UPDATE' then old.season end)
     and exists (select 1 from public.seasons where name = new.season) then
    raise exception 'Season % is closed. Use a new season name.', new.season;
  end if;
  return new;
end $$;
drop trigger if exists guard_closed_season on public.tournaments;
create trigger guard_closed_season before insert or update of season on public.tournaments
  for each row execute function public.guard_closed_season();

-- ---------------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------------

revoke execute on function public.set_checkin_open(bigint, boolean), public.check_in(bigint, uuid, boolean),
  public.set_deadline(bigint, timestamptz), public.close_season(text, int), public.reopen_season(text),
  public.guard_closed_season()
  from public, anon;
revoke execute on function public.guard_closed_season() from authenticated;
grant execute on function public.set_checkin_open(bigint, boolean), public.check_in(bigint, uuid, boolean),
  public.set_deadline(bigint, timestamptz), public.close_season(text, int), public.reopen_season(text)
  to authenticated;
