-- 003: tournament decks + admin analytics
-- Run once in the Supabase SQL Editor, after 002. Safe to run again.
--
-- Decks: a player names their deck per tournament (while sign-ups are open).
--   Visible to the player and admins while the event runs; public once it has finished.
-- Analytics: admin-only functions for player, tournament and deck statistics.

alter table public.profiles add column if not exists deleted_at timestamptz;   -- from 002, in case it was skipped

-- ---------------------------------------------------------------------------
-- Decks
-- ---------------------------------------------------------------------------

create table if not exists public.decks (
  tournament_id bigint not null,
  user_id       uuid   not null,
  deck          text   not null check (char_length(deck) between 1 and 40),
  updated_at    timestamptz not null default now(),
  primary key (tournament_id, user_id),
  -- leaving a tournament (or account deletion before it starts) removes the deck too
  foreign key (tournament_id, user_id) references public.participants (tournament_id, user_id) on delete cascade
);

alter table public.decks enable row level security;
drop policy if exists "deck visibility" on public.decks;
create policy "deck visibility" on public.decks for select using (
  user_id = auth.uid()
  or public.my_role() = 'admin'
  or exists (select 1 from public.tournaments t where t.id = decks.tournament_id and t.status = 'completed')
);
revoke insert, update, delete, truncate on public.decks from anon, authenticated;
grant select on public.decks to anon, authenticated;

-- Set (or clear, with an empty name) your deck for a tournament that hasn't started
create or replace function public.set_deck(p_tid bigint, p_deck text) returns void
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := public.assert_signed_in();
  d text := nullif(btrim(regexp_replace(coalesce(p_deck, ''), '\s+', ' ', 'g')), '');
  st text;
begin
  select status into st from public.tournaments where id = p_tid;
  if st is null then raise exception 'Tournament not found'; end if;
  if not exists (select 1 from public.participants where tournament_id = p_tid and user_id = uid) then
    raise exception 'Join the tournament first';
  end if;
  if st <> 'registration' then raise exception 'Decks are locked once the tournament starts'; end if;
  if d is null then
    delete from public.decks where tournament_id = p_tid and user_id = uid;
    return;
  end if;
  if char_length(d) > 40 then raise exception 'Deck name can be at most 40 characters'; end if;
  insert into public.decks (tournament_id, user_id, deck) values (p_tid, uid, d)
  on conflict (tournament_id, user_id) do update set deck = excluded.deck, updated_at = now();
end $$;

-- ---------------------------------------------------------------------------
-- Admin analytics
-- ---------------------------------------------------------------------------

create or replace function public.assert_admin() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.assert_signed_in();
  if coalesce(public.my_role(), '') <> 'admin' then raise exception 'Admins only'; end if;
end $$;

-- true when a completed match's result was set by an organizer rather than by two matching reports
create or replace function public.organizer_decided(m public.matches) returns boolean
language sql stable security definer set search_path = public as $$
  select (select count(*) from public.match_reports r
          where r.match_id = m.id and r.p1_score = m.p1_score and r.p2_score = m.p2_score) < 2
$$;

create or replace function public.admin_overview() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare res jsonb;
begin
  perform public.assert_admin();
  with played as (
    select * from public.matches where status = 'completed' and p1 is not null and p2 is not null
  ),
  weeks as (
    select generate_series(date_trunc('week', now()) - interval '11 weeks', date_trunc('week', now()), interval '1 week') as wk
  )
  select jsonb_build_object(
    'players',            (select count(*) from public.profiles where deleted_at is null),
    'new_players_30d',    (select count(*) from public.profiles where deleted_at is null and created_at > now() - interval '30 days'),
    'active_players_30d', (select count(distinct u) from played, unnest(array[p1, p2]) u where completed_at > now() - interval '30 days'),
    'matches_total',      (select count(*) from played),
    'matches_7d',         (select count(*) from played where completed_at > now() - interval '7 days'),
    'matches_30d',        (select count(*) from played where completed_at > now() - interval '30 days'),
    'challenges_total',   (select count(*) from played where bracket = 'CH'),
    'open_disputes',      (select count(*) from public.matches where status = 'disputed'),
    'organizer_decided',  (select count(*) from played m where public.organizer_decided(m)),
    'tournaments',        (select coalesce(jsonb_object_agg(status, n), '{}'::jsonb)
                           from (select status, count(*) n from public.tournaments group by status) s),
    'avg_players',        (select round(avg(n), 1) from (
                             select count(*) n from public.participants pa join public.tournaments t on t.id = pa.tournament_id
                             where t.status in ('in_progress','completed') group by pa.tournament_id) x),
    'weekly',             (select jsonb_agg(jsonb_build_object(
                             'week', to_char(w.wk, 'YYYY-MM-DD'),
                             'matches', (select count(*) from played where completed_at >= w.wk and completed_at < w.wk + interval '1 week'),
                             'new_players', (select count(*) from public.profiles where deleted_at is null
                                             and created_at >= w.wk and created_at < w.wk + interval '1 week'))
                           order by w.wk) from weeks w)
  ) into res;
  return res;
end $$;

create or replace function public.admin_player_stats()
returns table (user_id uuid, joined timestamptz, rating double precision, rd double precision, rating_30d double precision,
               matches int, wins int, losses int, game_wins int, game_losses int,
               tournaments int, finished int, titles int, best_placement int,
               disputes int, overruled int, organizer_decided int, last_active timestamptz, main_deck text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  perform public.assert_admin();
  return query
  with played as (
    select * from public.matches where status = 'completed' and p1 is not null and p2 is not null
  )
  select p.id, p.created_at, r.rating, r.rd,
    r.rating - coalesce((select h.rating_before from public.rating_history h
                         where h.user_id = p.id and h.created_at > now() - interval '30 days'
                         order by h.created_at limit 1), r.rating),
    s.matches, s.wins, s.matches - s.wins, s.gw, s.gl,
    t.joined_n, t.finished_n, t.titles_n, t.best,
    (select count(*)::int from public.matches m where p.id in (m.p1, m.p2) and (m.status = 'disputed'
       or (select count(distinct (x.p1_score, x.p2_score)) from public.match_reports x where x.match_id = m.id) > 1)),
    (select count(*)::int from played m join public.match_reports x on x.match_id = m.id and x.reporter = p.id
       where x.p1_score <> m.p1_score or x.p2_score <> m.p2_score),
    s.org,
    greatest(p.created_at, s.last_match, t.last_join),
    (select mode() within group (order by d.deck) from public.decks d where d.user_id = p.id)
  from public.profiles p
  join public.ratings r on r.user_id = p.id
  cross join lateral (
    select count(m.id)::int as matches,
           count(m.id) filter (where m.winner = p.id)::int as wins,
           coalesce(sum(case when m.p1 = p.id then m.p1_score else m.p2_score end), 0)::int as gw,
           coalesce(sum(case when m.p1 = p.id then m.p2_score else m.p1_score end), 0)::int as gl,
           count(m.id) filter (where public.organizer_decided(m))::int as org,
           max(m.completed_at) as last_match
    from played m where p.id in (m.p1, m.p2)
  ) s
  cross join lateral (
    select count(*)::int as joined_n,
           count(*) filter (where tt.status = 'completed')::int as finished_n,
           count(*) filter (where pa.placement = 1)::int as titles_n,
           min(pa.placement) as best,
           max(pa.joined_at) as last_join
    from public.participants pa join public.tournaments tt on tt.id = pa.tournament_id
    where pa.user_id = p.id
  ) t
  where p.deleted_at is null;
end $$;

create or replace function public.admin_tournament_stats()
returns table (id bigint, name text, format text, status text, season text, organizer_id uuid,
               players int, decks_declared int, matches_played int, byes int, disputes int, organizer_decided int,
               open_matches int, started_at timestamptz, completed_at timestamptz, winner uuid)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  perform public.assert_admin();
  return query
  select t.id, t.name, t.format, t.status, t.season, t.organizer_id,
    (select count(*)::int from public.participants pa where pa.tournament_id = t.id),
    (select count(*)::int from public.decks d where d.tournament_id = t.id),
    (select count(*)::int from public.matches m where m.tournament_id = t.id and m.status = 'completed'),
    (select count(*)::int from public.matches m where m.tournament_id = t.id and m.status = 'walkover'),
    (select count(*)::int from public.matches m where m.tournament_id = t.id and (m.status = 'disputed'
       or (select count(distinct (x.p1_score, x.p2_score)) from public.match_reports x where x.match_id = m.id) > 1)),
    (select count(*)::int from public.matches m where m.tournament_id = t.id and m.status = 'completed'
       and public.organizer_decided(m)),
    (select count(*)::int from public.matches m where m.tournament_id = t.id and m.status in ('ready','disputed')),
    (select min(m.created_at) from public.matches m where m.tournament_id = t.id),
    t.completed_at,
    (select pa.user_id from public.participants pa where pa.tournament_id = t.id and pa.placement = 1 limit 1)
  from public.tournaments t;
end $$;

-- Deck names are grouped case-insensitively. Win/loss counts leave out mirror matches (same deck on both sides).
create or replace function public.admin_deck_stats()
returns table (deck text, players int, entries int, tournaments int, wins int, losses int, mirrors int,
               titles int, best_placement int)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  perform public.assert_admin();
  return query
  with d as (
    select dk.tournament_id, dk.user_id, lower(dk.deck) as k, dk.deck from public.decks dk
  ),
  names as (select d.k, mode() within group (order by d.deck) as label from d group by d.k),
  sides as (
    select d.k, m.id as match_id, m.winner = d.user_id as won,
           d.k = (select o.k from d o where o.tournament_id = m.tournament_id
                  and o.user_id = case when m.p1 = d.user_id then m.p2 else m.p1 end) as mirror
    from public.matches m
    join d on d.tournament_id = m.tournament_id and d.user_id in (m.p1, m.p2)
    where m.status = 'completed' and m.p1 is not null and m.p2 is not null
  ),
  res as (
    select s.k,
      count(*) filter (where s.won and not coalesce(s.mirror, false))::int as w,
      count(*) filter (where not s.won and not coalesce(s.mirror, false))::int as l,
      (count(*) filter (where s.mirror) / 2)::int as mir
    from sides s group by s.k
  ),
  usage as (
    select d.k, count(distinct d.user_id)::int as pl, count(*)::int as en, count(distinct d.tournament_id)::int as tn,
           count(*) filter (where pa.placement = 1)::int as ti, min(pa.placement) as best
    from d join public.participants pa on pa.tournament_id = d.tournament_id and pa.user_id = d.user_id
    group by d.k
  )
  select n.label, u.pl, u.en, u.tn, coalesce(r.w, 0), coalesce(r.l, 0), coalesce(r.mir, 0), u.ti, u.best
  from names n join usage u on u.k = n.k left join res r on r.k = n.k;
end $$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------
revoke execute on function public.set_deck(bigint, text), public.assert_admin(), public.organizer_decided(public.matches),
  public.admin_overview(), public.admin_player_stats(), public.admin_tournament_stats(), public.admin_deck_stats()
  from public, anon;
revoke execute on function public.assert_admin(), public.organizer_decided(public.matches) from authenticated;
grant execute on function public.set_deck(bigint, text), public.admin_overview(), public.admin_player_stats(),
  public.admin_tournament_stats(), public.admin_deck_stats()
  to authenticated;
