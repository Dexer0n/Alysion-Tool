-- Tamer League: community tournaments + Glicko-2 ladder
-- Run this whole file once in the Supabase SQL editor (Dashboard -> SQL Editor -> New query).
-- Re-running it on an existing database is NOT supported (it creates tables); use migrations for changes.
--
-- Security model
--   * Every table is world-readable (anon + authenticated) via RLS select policies.
--   * Clients can never INSERT/UPDATE/DELETE tables directly, with one exception:
--     a user may update their own profile's `username` and `ign` columns.
--   * All state changes go through the SECURITY DEFINER functions below, which check
--     auth.uid() and roles. Results, bracket advancement and ratings are computed here,
--     so a modified client cannot fake them.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  username    text not null check (char_length(username) between 1 and 32),
  ign         text check (ign is null or char_length(ign) <= 32),   -- in-game name
  avatar_url  text,
  role        text not null default 'player' check (role in ('player','organizer','admin')),
  created_at  timestamptz not null default now()
);

create table public.ratings (
  user_id      uuid primary key references public.profiles(id) on delete cascade,
  rating       double precision not null default 1500,
  rd           double precision not null default 350,
  vol          double precision not null default 0.06,
  games        int not null default 0,
  wins         int not null default 0,
  losses       int not null default 0,
  last_played  timestamptz
);

create table public.tournaments (
  id               bigint generated always as identity primary key,
  name             text not null check (char_length(name) between 3 and 80),
  description      text check (description is null or char_length(description) <= 2000),
  format           text not null check (format in ('single_elim','double_elim','round_robin','swiss')),
  best_of          int  not null default 3 check (best_of in (1,3,5,7)),
  max_players      int  check (max_players is null or max_players between 2 and 256),
  rated            boolean not null default true,
  points_win       int not null default 3,
  points_loss      int not null default 0,
  points_bye       int not null default 3,
  placement_points int[] not null default '{}',     -- index 1 = points for 1st place, etc.
  swiss_rounds     int check (swiss_rounds is null or swiss_rounds between 1 and 15),
  current_round    int not null default 0,
  season           text check (season is null or char_length(season) <= 40),
  starts_at        timestamptz,
  status           text not null default 'registration'
                   check (status in ('registration','in_progress','completed','cancelled')),
  organizer_id     uuid not null references public.profiles(id),
  created_at       timestamptz not null default now(),
  completed_at     timestamptz
);

create table public.participants (
  tournament_id  bigint not null references public.tournaments(id) on delete cascade,
  user_id        uuid   not null references public.profiles(id) on delete cascade,
  seed           int,
  placement      int,
  points_awarded int not null default 0,
  joined_at      timestamptz not null default now(),
  primary key (tournament_id, user_id)
);

-- bracket: W = winners, L = losers, GF = grand final, GR = grand final reset,
--          RR = round robin, SW = swiss, CH = challenge (no tournament)
-- p1_src / p2_src: the match whose winner ('W') or loser ('L') fills that slot.
create table public.matches (
  id             bigint generated always as identity primary key,
  tournament_id  bigint references public.tournaments(id) on delete cascade,
  bracket        text not null check (bracket in ('W','L','GF','GR','RR','SW','CH')),
  round          int  not null default 1,
  position       int  not null default 1,
  best_of        int  not null check (best_of in (1,3,5,7)),
  p1             uuid references public.profiles(id),
  p2             uuid references public.profiles(id),
  p1_src         bigint references public.matches(id),
  p1_src_kind    char(1) check (p1_src_kind in ('W','L')),
  p2_src         bigint references public.matches(id),
  p2_src_kind    char(1) check (p2_src_kind in ('W','L')),
  status         text not null default 'pending'
                 check (status in ('pending','ready','disputed','completed','walkover','dead','cancelled')),
  winner         uuid references public.profiles(id),
  loser          uuid references public.profiles(id),
  p1_score       int,
  p2_score       int,
  rated          boolean not null default false,
  created_by     uuid references public.profiles(id),
  created_at     timestamptz not null default now(),
  completed_at   timestamptz
);
create index on public.matches (tournament_id);
create index on public.matches (p1);
create index on public.matches (p2);
create index on public.matches (p1_src);
create index on public.matches (p2_src);

create table public.match_reports (
  match_id    bigint not null references public.matches(id) on delete cascade,
  reporter    uuid   not null references public.profiles(id) on delete cascade,
  p1_score    int not null,
  p2_score    int not null,
  created_at  timestamptz not null default now(),
  primary key (match_id, reporter)
);

create table public.rating_history (
  id             bigint generated always as identity primary key,
  user_id        uuid not null references public.profiles(id) on delete cascade,
  match_id       bigint not null references public.matches(id) on delete cascade,
  rating_before  double precision not null,
  rating_after   double precision not null,
  rd_before      double precision not null,
  rd_after       double precision not null,
  created_at     timestamptz not null default now()
);
create index on public.rating_history (user_id, created_at);

-- ---------------------------------------------------------------------------
-- Read access (RLS) and write lockdown
-- ---------------------------------------------------------------------------

alter table public.profiles       enable row level security;
alter table public.ratings        enable row level security;
alter table public.tournaments    enable row level security;
alter table public.participants   enable row level security;
alter table public.matches        enable row level security;
alter table public.match_reports  enable row level security;
alter table public.rating_history enable row level security;

create policy "public read" on public.profiles       for select using (true);
create policy "public read" on public.ratings        for select using (true);
create policy "public read" on public.tournaments    for select using (true);
create policy "public read" on public.participants   for select using (true);
create policy "public read" on public.matches        for select using (true);
create policy "public read" on public.match_reports  for select using (true);
create policy "public read" on public.rating_history for select using (true);

create policy "edit own profile" on public.profiles for update
  using (id = auth.uid()) with check (id = auth.uid());

revoke insert, update, delete, truncate on
  public.profiles, public.ratings, public.tournaments, public.participants,
  public.matches, public.match_reports, public.rating_history
  from anon, authenticated;
grant select on
  public.profiles, public.ratings, public.tournaments, public.participants,
  public.matches, public.match_reports, public.rating_history
  to anon, authenticated;
-- the only direct write: own display name and in-game name
grant update (username, ign) on public.profiles to authenticated;

-- ---------------------------------------------------------------------------
-- Sign-up hook: create profile + rating row for each new Discord login
-- ---------------------------------------------------------------------------

create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  uname text;
begin
  uname := coalesce(nullif(meta #>> '{custom_claims,global_name}', ''),
                    nullif(meta ->> 'full_name', ''),
                    nullif(meta ->> 'name', ''),
                    'Tamer');
  insert into public.profiles (id, username, avatar_url)
  values (new.id, left(uname, 32), meta ->> 'avatar_url');
  insert into public.ratings (user_id) values (new.id);
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid()
$$;

create function public.assert_signed_in() returns uuid
language plpgsql stable as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'You must be signed in'; end if;
  return uid;
end $$;

-- caller is the tournament's organizer or an admin
create function public.assert_can_manage(p_tid bigint) returns public.tournaments
language plpgsql security definer set search_path = public as $$
declare t public.tournaments; uid uuid := public.assert_signed_in();
begin
  select * into t from public.tournaments where id = p_tid for update;
  if not found then raise exception 'Tournament not found'; end if;
  if t.organizer_id <> uid and coalesce(public.my_role(), '') <> 'admin' then
    raise exception 'Only the organizer or an admin can do that';
  end if;
  return t;
end $$;

create function public.valid_score(p_best_of int, s1 int, s2 int) returns boolean
language sql immutable as $$
  select s1 >= 0 and s2 >= 0 and
         ((s1 = p_best_of / 2 + 1 and s2 < s1) or (s2 = p_best_of / 2 + 1 and s1 < s2))
$$;

-- ---------------------------------------------------------------------------
-- Glicko-2 (Glickman 2012, "Example of the Glicko-2 system")
-- One match = one rating period. Inactivity inflates RD by one period per week.
-- ---------------------------------------------------------------------------

create function public.glicko2(
  r double precision, rd double precision, vol double precision,
  opp_r double precision[], opp_rd double precision[], scores double precision[],
  tau double precision default 0.5,
  out new_r double precision, out new_rd double precision, out new_vol double precision)
language plpgsql immutable as $$
declare
  k constant double precision := 173.7178;
  mu double precision := (r - 1500) / k;
  phi double precision := rd / k;
  v_inv double precision := 0;
  dsum double precision := 0;
  g double precision; e double precision; muj double precision;
  v double precision; delta double precision;
  a double precision; aa double precision; bb double precision; cc double precision;
  fa double precision; fb double precision; fc double precision;
  phi_star double precision; phi_new double precision;
  i int; iter int := 0;
begin
  for i in 1 .. coalesce(array_length(opp_r, 1), 0) loop
    muj := (opp_r[i] - 1500) / k;
    g := 1 / sqrt(1 + 3 * (opp_rd[i] / k) ^ 2 / pi() ^ 2);
    e := 1 / (1 + exp(-g * (mu - muj)));
    v_inv := v_inv + g ^ 2 * e * (1 - e);
    dsum := dsum + g * (scores[i] - e);
  end loop;

  if v_inv = 0 then  -- no games: only RD grows
    new_r := r; new_vol := vol;
    new_rd := least(350, sqrt(phi ^ 2 + vol ^ 2) * k);
    return;
  end if;

  v := 1 / v_inv;
  delta := v * dsum;

  -- volatility: Illinois algorithm on f(x)
  a := ln(vol ^ 2);
  aa := a;
  if delta ^ 2 > phi ^ 2 + v then
    bb := ln(delta ^ 2 - phi ^ 2 - v);
  else
    i := 1;
    while (exp(a - i * tau) * (delta ^ 2 - phi ^ 2 - v - exp(a - i * tau))
           / (2 * (phi ^ 2 + v + exp(a - i * tau)) ^ 2) - (a - i * tau - a) / tau ^ 2) < 0 loop
      i := i + 1;
    end loop;
    bb := a - i * tau;
  end if;
  fa := exp(aa) * (delta ^ 2 - phi ^ 2 - v - exp(aa)) / (2 * (phi ^ 2 + v + exp(aa)) ^ 2) - (aa - a) / tau ^ 2;
  fb := exp(bb) * (delta ^ 2 - phi ^ 2 - v - exp(bb)) / (2 * (phi ^ 2 + v + exp(bb)) ^ 2) - (bb - a) / tau ^ 2;
  while abs(bb - aa) > 0.000001 and iter < 100 loop
    cc := aa + (aa - bb) * fa / (fb - fa);
    fc := exp(cc) * (delta ^ 2 - phi ^ 2 - v - exp(cc)) / (2 * (phi ^ 2 + v + exp(cc)) ^ 2) - (cc - a) / tau ^ 2;
    if fc * fb <= 0 then aa := bb; fa := fb; else fa := fa / 2; end if;
    bb := cc; fb := fc;
    iter := iter + 1;
  end loop;
  new_vol := exp(aa / 2);

  phi_star := sqrt(phi ^ 2 + new_vol ^ 2);
  phi_new := 1 / sqrt(1 / phi_star ^ 2 + 1 / v);
  new_r := 1500 + k * (mu + phi_new ^ 2 * dsum);
  new_rd := least(350, phi_new * k);
end $$;

-- RD after `last_played` inactivity (one Glicko-2 period per full week)
create function public.inflated_rd(rd double precision, vol double precision, last_played timestamptz)
returns double precision language sql stable as $$
  select case when last_played is null then rd
         else least(350, 173.7178 * sqrt((rd / 173.7178) ^ 2
                + floor(extract(epoch from now() - last_played) / 604800) * vol ^ 2))
         end
$$;

create function public.apply_rating(p_match bigint) returns void
language plpgsql security definer set search_path = public as $$
declare
  m public.matches;
  w public.ratings; l public.ratings;
  w_rd double precision; l_rd double precision;
  nw record; nl record;
begin
  select * into m from public.matches where id = p_match;
  select * into w from public.ratings where user_id = m.winner for update;
  select * into l from public.ratings where user_id = m.loser for update;
  w_rd := public.inflated_rd(w.rd, w.vol, w.last_played);
  l_rd := public.inflated_rd(l.rd, l.vol, l.last_played);

  select * into nw from public.glicko2(w.rating, w_rd, w.vol, array[l.rating], array[l_rd], array[1.0::double precision]);
  select * into nl from public.glicko2(l.rating, l_rd, l.vol, array[w.rating], array[w_rd], array[0.0::double precision]);

  update public.ratings set rating = nw.new_r, rd = nw.new_rd, vol = nw.new_vol,
    games = games + 1, wins = wins + 1, last_played = now() where user_id = m.winner;
  update public.ratings set rating = nl.new_r, rd = nl.new_rd, vol = nl.new_vol,
    games = games + 1, losses = losses + 1, last_played = now() where user_id = m.loser;

  insert into public.rating_history (user_id, match_id, rating_before, rating_after, rd_before, rd_after)
  values (m.winner, m.id, w.rating, nw.new_r, w_rd, nw.new_rd),
         (m.loser,  m.id, l.rating, nl.new_r, l_rd, nl.new_rd);
end $$;

-- ---------------------------------------------------------------------------
-- Bracket engine: settle/advance work for any graph of W/L sources,
-- so single elimination, double elimination and byes share one code path.
-- ---------------------------------------------------------------------------

-- Try to resolve a pending match from its sources. Byes become walkovers,
-- empty matches become 'dead'; both propagate downstream.
create function public.settle(p_match bigint) returns void
language plpgsql security definer set search_path = public as $$
declare
  m public.matches; s public.matches;
  ok1 boolean := true; ok2 boolean := true;
  v1 uuid; v2 uuid;
begin
  select * into m from public.matches where id = p_match for update;
  if m.status <> 'pending' then return; end if;

  v1 := m.p1; v2 := m.p2;
  if m.p1_src is not null then
    select * into s from public.matches where id = m.p1_src;
    ok1 := s.status in ('completed','walkover','dead');
    if ok1 then v1 := case m.p1_src_kind when 'W' then s.winner else s.loser end; end if;
  end if;
  if m.p2_src is not null then
    select * into s from public.matches where id = m.p2_src;
    ok2 := s.status in ('completed','walkover','dead');
    if ok2 then v2 := case m.p2_src_kind when 'W' then s.winner else s.loser end; end if;
  end if;

  update public.matches set p1 = v1, p2 = v2 where id = m.id;
  if not (ok1 and ok2) then return; end if;

  -- grand final reset is only played if the losers-bracket champion won the grand final
  if m.bracket = 'GR' then
    select * into s from public.matches where id = m.p1_src;
    if s.winner is not distinct from s.p1 then
      update public.matches set status = 'dead', p1 = null, p2 = null where id = m.id;
      return;
    end if;
  end if;

  if v1 is not null and v2 is not null then
    update public.matches set status = 'ready' where id = m.id;
  elsif v1 is not null or v2 is not null then
    update public.matches set status = 'walkover', winner = coalesce(v1, v2), completed_at = now() where id = m.id;
    perform public.advance(m.id);
  else
    update public.matches set status = 'dead' where id = m.id;
    perform public.advance(m.id);
  end if;
end $$;

create function public.advance(p_match bigint) returns void
language plpgsql security definer set search_path = public as $$
declare d bigint;
begin
  for d in select id from public.matches where p1_src = p_match or p2_src = p_match order by id loop
    perform public.settle(d);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Bracket generation
-- ---------------------------------------------------------------------------

-- Standard seed order for a bracket of size 2^k: 1,8,4,5,2,7,3,6 for k=3
create function public.seed_order(p_size int) returns int[]
language plpgsql immutable as $$
declare o int[] := array[1]; n int := 1; nxt int[]; s int;
begin
  while n < p_size loop
    n := n * 2; nxt := '{}';
    foreach s in array o loop nxt := nxt || s || (n + 1 - s); end loop;
    o := nxt;
  end loop;
  return o;
end $$;

create function public.mid(p_tid bigint, p_bracket text, p_round int, p_pos int) returns bigint
language sql stable as $$
  select id from public.matches
  where tournament_id = p_tid and bracket = p_bracket and round = p_round and position = p_pos
$$;

create function public.gen_elimination(p_tid bigint, p_double boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  t public.tournaments;
  players uuid[];
  n int; k int := 0; size int := 1;
  ord int[];
  r int; p int; j int; cnt int; lr int;
  wb_final bigint; lb_final bigint; gf bigint;
begin
  select * into t from public.tournaments where id = p_tid;
  select array_agg(user_id order by seed) into players from public.participants where tournament_id = p_tid;
  n := array_length(players, 1);
  while size < n loop size := size * 2; k := k + 1; end loop;
  ord := public.seed_order(size);

  -- winners bracket
  for p in 1 .. size / 2 loop
    insert into public.matches (tournament_id, bracket, round, position, best_of, rated, p1, p2)
    values (p_tid, 'W', 1, p, t.best_of, t.rated,
            case when ord[2*p-1] <= n then players[ord[2*p-1]] end,
            case when ord[2*p]   <= n then players[ord[2*p]]   end);
  end loop;
  for r in 2 .. k loop
    for p in 1 .. size / (2 ^ r)::int loop
      insert into public.matches (tournament_id, bracket, round, position, best_of, rated,
                                  p1_src, p1_src_kind, p2_src, p2_src_kind)
      values (p_tid, 'W', r, p, t.best_of, t.rated,
              public.mid(p_tid,'W',r-1,2*p-1), 'W', public.mid(p_tid,'W',r-1,2*p), 'W');
    end loop;
  end loop;

  if p_double then
    -- losers bracket, 2(k-1) rounds
    for p in 1 .. size / 4 loop
      insert into public.matches (tournament_id, bracket, round, position, best_of, rated,
                                  p1_src, p1_src_kind, p2_src, p2_src_kind)
      values (p_tid, 'L', 1, p, t.best_of, t.rated,
              public.mid(p_tid,'W',1,2*p-1), 'L', public.mid(p_tid,'W',1,2*p), 'L');
    end loop;
    for j in 1 .. k - 1 loop
      -- drop-in round: survivors vs losers of WB round j+1 (order flipped on odd j to limit rematches)
      lr := 2 * j;
      cnt := size / (2 ^ (j + 1))::int;
      for p in 1 .. cnt loop
        insert into public.matches (tournament_id, bracket, round, position, best_of, rated,
                                    p1_src, p1_src_kind, p2_src, p2_src_kind)
        values (p_tid, 'L', lr, p, t.best_of, t.rated,
                public.mid(p_tid,'L',lr-1,p), 'W',
                public.mid(p_tid,'W',j+1, case when j % 2 = 1 then cnt + 1 - p else p end), 'L');
      end loop;
      -- consolidation round
      if j < k - 1 then
        for p in 1 .. cnt / 2 loop
          insert into public.matches (tournament_id, bracket, round, position, best_of, rated,
                                      p1_src, p1_src_kind, p2_src, p2_src_kind)
          values (p_tid, 'L', lr + 1, p, t.best_of, t.rated,
                  public.mid(p_tid,'L',lr,2*p-1), 'W', public.mid(p_tid,'L',lr,2*p), 'W');
        end loop;
      end if;
    end loop;

    wb_final := public.mid(p_tid,'W',k,1);
    lb_final := public.mid(p_tid,'L',2*(k-1),1);
    insert into public.matches (tournament_id, bracket, round, position, best_of, rated,
                                p1_src, p1_src_kind, p2_src, p2_src_kind)
    values (p_tid, 'GF', 1, 1, t.best_of, t.rated, wb_final, 'W', lb_final, 'W')
    returning id into gf;
    insert into public.matches (tournament_id, bracket, round, position, best_of, rated,
                                p1_src, p1_src_kind, p2_src, p2_src_kind)
    values (p_tid, 'GR', 1, 1, t.best_of, t.rated, gf, 'W', gf, 'L');
  end if;

  -- resolve round 1 (byes cascade through the graph)
  for p in 1 .. size / 2 loop
    perform public.settle(public.mid(p_tid,'W',1,p));
  end loop;
end $$;

-- Round robin, circle method; all rounds created up front and playable in any order
create function public.gen_round_robin(p_tid bigint) returns void
language plpgsql security definer set search_path = public as $$
declare
  t public.tournaments;
  pl uuid[]; n int; r int; i int; a uuid; b uuid; rot uuid[]; pos int;
begin
  select * into t from public.tournaments where id = p_tid;
  select array_agg(user_id order by seed) into pl from public.participants where tournament_id = p_tid;
  if array_length(pl, 1) % 2 = 1 then pl := pl || null::uuid; end if;
  n := array_length(pl, 1);
  for r in 1 .. n - 1 loop
    -- fix pl[1], rotate the rest by r-1
    rot := array[pl[1]];
    for i in 0 .. n - 2 loop
      rot := rot || pl[2 + ((i + r - 1) % (n - 1))];
    end loop;
    pos := 0;
    for i in 1 .. n / 2 loop
      a := rot[i]; b := rot[n + 1 - i];
      if a is not null and b is not null then
        pos := pos + 1;
        insert into public.matches (tournament_id, bracket, round, position, best_of, rated, p1, p2, status)
        values (p_tid, 'RR', r, pos, t.best_of, t.rated, a, b, 'ready');
      end if;
    end loop;
  end loop;
end $$;

-- Standings for round robin / swiss
create function public.standings(p_tid bigint)
returns table (rank int, user_id uuid, played int, wins int, losses int, byes int,
               game_wins int, game_losses int, points int, buchholz int, rating double precision)
language sql stable security definer set search_path = public as $$
  with t as (select * from public.tournaments where id = p_tid),
  res as (
    select m.p1 as uid, m.p2 as opp, m.winner, coalesce(m.p1_score,0) gw, coalesce(m.p2_score,0) gl
      from public.matches m where m.tournament_id = p_tid and m.bracket in ('RR','SW')
       and m.status in ('completed','walkover') and m.p1 is not null
    union all
    select m.p2, m.p1, m.winner, coalesce(m.p2_score,0), coalesce(m.p1_score,0)
      from public.matches m where m.tournament_id = p_tid and m.bracket in ('RR','SW')
       and m.status in ('completed','walkover') and m.p2 is not null and m.p1 is not null
  ),
  agg as (
    select p.user_id, p.seed,
      count(r.uid) filter (where r.opp is not null)::int as played,
      count(r.uid) filter (where r.opp is not null and r.winner = p.user_id)::int as wins,
      count(r.uid) filter (where r.opp is not null and r.winner <> p.user_id)::int as losses,
      count(r.uid) filter (where r.opp is null)::int as byes,
      coalesce(sum(r.gw),0)::int as gw, coalesce(sum(r.gl),0)::int as gl
    from public.participants p left join res r on r.uid = p.user_id
    where p.tournament_id = p_tid
    group by p.user_id, p.seed
  ),
  pts as (
    select a.*, (a.wins * t.points_win + a.losses * t.points_loss + a.byes * t.points_bye)::int as points
    from agg a cross join t
  ),
  bh as (
    select p.user_id, coalesce(sum(o.points),0)::int as buchholz
    from pts p left join res r on r.uid = p.user_id and r.opp is not null
               left join pts o on o.user_id = r.opp
    group by p.user_id
  )
  select (row_number() over (order by p.points desc,
                               case when (select format from t) = 'swiss' then b.buchholz else 0 end desc,
                               p.gw - p.gl desc, p.gw desc, rt.rating desc, p.seed))::int,
         p.user_id, p.played, p.wins, p.losses, p.byes, p.gw, p.gl, p.points, b.buchholz, rt.rating
  from pts p join bh b using (user_id) join public.ratings rt on rt.user_id = p.user_id
  order by 1
$$;

-- Swiss: pair next round. Round 1 = top half vs bottom half by seed;
-- later rounds = greedy by standings avoiding rematches where possible.
create function public.swiss_pair(p_tid bigint) returns void
language plpgsql security definer set search_path = public as $$
declare
  t public.tournaments;
  pl uuid[]; used boolean[]; n int; r int; i int; j int; c int; half int; pos int := 0;
  bye uuid;
begin
  select * into t from public.tournaments where id = p_tid for update;
  r := t.current_round + 1;
  if r = 1 then
    select array_agg(user_id order by seed) into pl from public.participants where tournament_id = p_tid;
  else
    select array_agg(s.user_id order by s.rank) into pl from public.standings(p_tid) s;
  end if;
  n := array_length(pl, 1);

  if n % 2 = 1 then
    -- bye to the lowest-ranked player who has not had one yet
    for i in reverse n .. 1 loop
      if not exists (select 1 from public.matches where tournament_id = p_tid and bracket = 'SW'
                     and p1 = pl[i] and p2 is null) then
        bye := pl[i]; exit;
      end if;
    end loop;
    if bye is null then bye := pl[n]; end if;
    pl := array_remove(pl, bye);
    n := n - 1;
    insert into public.matches (tournament_id, bracket, round, position, best_of, rated, p1, status, winner, completed_at)
    values (p_tid, 'SW', r, n / 2 + 1, t.best_of, false, bye, 'walkover', bye, now());
  end if;

  if r = 1 then
    half := n / 2;
    for i in 1 .. half loop
      insert into public.matches (tournament_id, bracket, round, position, best_of, rated, p1, p2, status)
      values (p_tid, 'SW', r, i, t.best_of, t.rated, pl[i], pl[i + half], 'ready');
    end loop;
  else
    used := array_fill(false, array[n]);
    for i in 1 .. n loop
      continue when used[i];
      used[i] := true; j := null;
      for c in i + 1 .. n loop
        if not used[c] and not exists (
             select 1 from public.matches where tournament_id = p_tid and bracket = 'SW'
               and ((p1 = pl[i] and p2 = pl[c]) or (p1 = pl[c] and p2 = pl[i]))) then
          j := c; exit;
        end if;
      end loop;
      if j is null then  -- everyone left is a rematch: take the next available
        for c in i + 1 .. n loop
          if not used[c] then j := c; exit; end if;
        end loop;
      end if;
      used[j] := true; pos := pos + 1;
      insert into public.matches (tournament_id, bracket, round, position, best_of, rated, p1, p2, status)
      values (p_tid, 'SW', r, pos, t.best_of, t.rated, pl[i], pl[j], 'ready');
    end loop;
  end if;

  update public.tournaments set current_round = r where id = p_tid;
end $$;

-- ---------------------------------------------------------------------------
-- Tournament completion and placements
-- ---------------------------------------------------------------------------

create function public.finish_tournament(p_tid bigint) returns void
language plpgsql security definer set search_path = public as $$
declare t public.tournaments;
begin
  select * into t from public.tournaments where id = p_tid;

  if t.format in ('round_robin','swiss') then
    update public.participants p set placement = s.rank
    from public.standings(p_tid) s
    where p.tournament_id = p_tid and p.user_id = s.user_id;
  else
    -- elimination "depth": later elimination = better placement; never eliminated = champion.
    -- Single elim: eliminated by a W loss. Double elim: by an L loss, or losing the final GF/GR.
    with depth as (
      select p.user_id,
        coalesce((
          select max(case
                   when t.format = 'single_elim' and m.bracket = 'W' then m.round
                   when m.bracket = 'L' then m.round
                   when m.bracket = 'GR' then 1000
                   when m.bracket = 'GF' and exists (select 1 from public.matches g
                        where g.tournament_id = p_tid and g.bracket = 'GR' and g.status = 'dead') then 1000
                 end)
          from public.matches m
          where m.tournament_id = p_tid and m.loser = p.user_id and m.status = 'completed'
        ), 2000) as d
      from public.participants p where p.tournament_id = p_tid
    )
    update public.participants p
       set placement = 1 + (select count(*) from depth o where o.d > depth.d)
      from depth
     where p.tournament_id = p_tid and p.user_id = depth.user_id;
  end if;

  update public.participants
     set points_awarded = coalesce(t.placement_points[placement], 0)
   where tournament_id = p_tid;
  update public.tournaments set status = 'completed', completed_at = now() where id = p_tid;
end $$;

create function public.check_tournament(p_tid bigint) returns void
language plpgsql security definer set search_path = public as $$
declare t public.tournaments;
begin
  select * into t from public.tournaments where id = p_tid for update;
  if t.status <> 'in_progress' then return; end if;
  if exists (select 1 from public.matches where tournament_id = p_tid
             and status in ('pending','ready','disputed')) then
    return;
  end if;
  if t.format = 'swiss' and t.current_round < t.swiss_rounds then
    perform public.swiss_pair(p_tid);
    return;
  end if;
  perform public.finish_tournament(p_tid);
end $$;

create function public.finalize_match(p_match bigint, s1 int, s2 int) returns void
language plpgsql security definer set search_path = public as $$
declare m public.matches;
begin
  update public.matches
     set p1_score = s1, p2_score = s2,
         winner = case when s1 > s2 then p1 else p2 end,
         loser  = case when s1 > s2 then p2 else p1 end,
         status = 'completed', completed_at = now()
   where id = p_match
  returning * into m;
  if m.rated then perform public.apply_rating(m.id); end if;
  perform public.advance(m.id);
  if m.tournament_id is not null then perform public.check_tournament(m.tournament_id); end if;
end $$;

-- ---------------------------------------------------------------------------
-- Public API (called from the site with supabase.rpc)
-- ---------------------------------------------------------------------------

create function public.create_tournament(
  p_name text, p_description text, p_format text, p_best_of int,
  p_max_players int default null, p_rated boolean default true,
  p_points_win int default 3, p_points_loss int default 0, p_points_bye int default 3,
  p_placement_points int[] default '{}', p_swiss_rounds int default null,
  p_season text default null, p_starts_at timestamptz default null)
returns bigint
language plpgsql security definer set search_path = public as $$
declare uid uuid := public.assert_signed_in(); new_id bigint;
begin
  if coalesce(public.my_role(), 'player') not in ('organizer','admin') then
    raise exception 'Only organizers can create tournaments';
  end if;
  insert into public.tournaments (name, description, format, best_of, max_players, rated,
    points_win, points_loss, points_bye, placement_points, swiss_rounds, season, starts_at, organizer_id)
  values (trim(p_name), nullif(trim(p_description), ''), p_format, p_best_of, p_max_players, p_rated,
    p_points_win, p_points_loss, p_points_bye, coalesce(p_placement_points, '{}'), p_swiss_rounds,
    nullif(trim(p_season), ''), p_starts_at, uid)
  returning id into new_id;
  return new_id;
end $$;

create function public.join_tournament(p_tid bigint) returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid := public.assert_signed_in(); t public.tournaments;
begin
  select * into t from public.tournaments where id = p_tid for update;
  if not found then raise exception 'Tournament not found'; end if;
  if t.status <> 'registration' then raise exception 'Registration is closed'; end if;
  if t.max_players is not null and
     (select count(*) from public.participants where tournament_id = p_tid) >= t.max_players then
    raise exception 'Tournament is full';
  end if;
  insert into public.participants (tournament_id, user_id) values (p_tid, uid)
  on conflict do nothing;
end $$;

create function public.leave_tournament(p_tid bigint) returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid := public.assert_signed_in();
begin
  if (select status from public.tournaments where id = p_tid) <> 'registration' then
    raise exception 'You can only leave before the tournament starts';
  end if;
  delete from public.participants where tournament_id = p_tid and user_id = uid;
end $$;

create function public.remove_participant(p_tid bigint, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare t public.tournaments := public.assert_can_manage(p_tid);
begin
  if t.status <> 'registration' then raise exception 'Players can only be removed before the start'; end if;
  delete from public.participants where tournament_id = p_tid and user_id = p_user;
end $$;

-- p_seeding: 'rating' (highest rating = seed 1) or 'random'
create function public.start_tournament(p_tid bigint, p_seeding text default 'rating') returns void
language plpgsql security definer set search_path = public as $$
declare t public.tournaments := public.assert_can_manage(p_tid); n int;
begin
  if t.status <> 'registration' then raise exception 'Tournament already started'; end if;
  select count(*) into n from public.participants where tournament_id = p_tid;
  if n < 2 then raise exception 'Need at least 2 players'; end if;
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

create function public.cancel_tournament(p_tid bigint) returns void
language plpgsql security definer set search_path = public as $$
declare t public.tournaments := public.assert_can_manage(p_tid);
begin
  if t.status in ('completed','cancelled') then raise exception 'Tournament is already %', t.status; end if;
  update public.matches set status = 'cancelled'
   where tournament_id = p_tid and status in ('pending','ready','disputed');
  update public.tournaments set status = 'cancelled' where id = p_tid;
end $$;

-- A player reports a score (from p1's perspective: p1_score - p2_score).
-- Both players agree -> confirmed. They disagree -> disputed, an organizer resolves it.
create function public.report_match(p_match bigint, p_p1_score int, p_p2_score int) returns text
language plpgsql security definer set search_path = public as $$
declare uid uuid := public.assert_signed_in(); m public.matches; other public.match_reports;
begin
  select * into m from public.matches where id = p_match for update;
  if not found then raise exception 'Match not found'; end if;
  if uid is distinct from m.p1 and uid is distinct from m.p2 then
    raise exception 'Only the two players can report this match';
  end if;
  if m.status not in ('ready','disputed') then raise exception 'This match is not open for reporting'; end if;
  if not public.valid_score(m.best_of, p_p1_score, p_p2_score) then
    raise exception 'Invalid score for a best-of-%', m.best_of;
  end if;

  insert into public.match_reports (match_id, reporter, p1_score, p2_score)
  values (p_match, uid, p_p1_score, p_p2_score)
  on conflict (match_id, reporter) do update
    set p1_score = excluded.p1_score, p2_score = excluded.p2_score, created_at = now();

  select * into other from public.match_reports where match_id = p_match and reporter <> uid;
  if not found then
    return 'awaiting_opponent';
  elsif other.p1_score = p_p1_score and other.p2_score = p_p2_score then
    perform public.finalize_match(p_match, p_p1_score, p_p2_score);
    return 'confirmed';
  else
    update public.matches set status = 'disputed' where id = p_match;
    return 'disputed';
  end if;
end $$;

-- Organizer (or admin) sets the result directly: disputes, no-shows, forfeits.
create function public.resolve_match(p_match bigint, p_p1_score int, p_p2_score int) returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid := public.assert_signed_in(); m public.matches;
begin
  select * into m from public.matches where id = p_match for update;
  if not found then raise exception 'Match not found'; end if;
  if m.tournament_id is not null then
    perform public.assert_can_manage(m.tournament_id);
  elsif coalesce(public.my_role(), '') <> 'admin' then
    raise exception 'Only an admin can resolve challenge matches';
  end if;
  if m.status not in ('ready','disputed') then raise exception 'This match is not open'; end if;
  if not public.valid_score(m.best_of, p_p1_score, p_p2_score) then
    raise exception 'Invalid score for a best-of-%', m.best_of;
  end if;
  perform public.finalize_match(p_match, p_p1_score, p_p2_score);
end $$;

-- Ranked 1v1 outside tournaments
create function public.create_challenge(p_opponent uuid, p_best_of int default 3) returns bigint
language plpgsql security definer set search_path = public as $$
declare uid uuid := public.assert_signed_in(); new_id bigint;
begin
  if p_opponent = uid then raise exception 'You cannot challenge yourself'; end if;
  if not exists (select 1 from public.profiles where id = p_opponent) then raise exception 'Player not found'; end if;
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

-- Either player may cancel an open challenge, unless the *opponent* already reported
-- (stops someone cancelling after reporting a loss... or after the opponent reported one).
create function public.cancel_challenge(p_match bigint) returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid := public.assert_signed_in(); m public.matches;
begin
  select * into m from public.matches where id = p_match and bracket = 'CH' for update;
  if not found then raise exception 'Challenge not found'; end if;
  if uid is distinct from m.p1 and uid is distinct from m.p2 then raise exception 'Not your challenge'; end if;
  if m.status <> 'ready' then raise exception 'Only open challenges can be cancelled'; end if;
  if exists (select 1 from public.match_reports where match_id = p_match and reporter <> uid) then
    raise exception 'Your opponent already reported a result; report yours or ask an admin';
  end if;
  update public.matches set status = 'cancelled' where id = p_match;
end $$;

create function public.set_role(p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid := public.assert_signed_in();
begin
  if coalesce(public.my_role(), '') <> 'admin' then raise exception 'Admins only'; end if;
  if p_role not in ('player','organizer','admin') then raise exception 'Unknown role'; end if;
  if p_user = uid and p_role <> 'admin' then raise exception 'You cannot demote yourself'; end if;
  update public.profiles set role = p_role where id = p_user;
end $$;

-- ---------------------------------------------------------------------------
-- Read-only views
-- ---------------------------------------------------------------------------

create view public.leaderboard with (security_invoker = true) as
  select p.id, p.username, p.ign, p.avatar_url, r.rating, r.rd, r.games, r.wins, r.losses, r.last_played
  from public.profiles p join public.ratings r on r.user_id = p.id
  where r.games > 0;

create view public.season_points with (security_invoker = true) as
  select coalesce(t.season, 'All-time') as season, pa.user_id, sum(pa.points_awarded)::int as points,
         count(*)::int as events, min(pa.placement) as best_placement
  from public.participants pa join public.tournaments t on t.id = pa.tournament_id
  where t.status = 'completed'
  group by coalesce(t.season, 'All-time'), pa.user_id;

grant select on public.leaderboard, public.season_points to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Function privileges: internals are not callable from the API
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.create_tournament(text,text,text,int,int,boolean,int,int,int,int[],int,text,timestamptz),
  public.join_tournament(bigint), public.leave_tournament(bigint),
  public.remove_participant(bigint,uuid), public.start_tournament(bigint,text),
  public.cancel_tournament(bigint), public.report_match(bigint,int,int),
  public.resolve_match(bigint,int,int), public.create_challenge(uuid,int),
  public.cancel_challenge(bigint), public.set_role(uuid,text)
  to authenticated;
grant execute on function public.standings(bigint) to anon, authenticated;
-- used by RLS policies / views invoked as the caller
grant execute on function public.my_role(), public.valid_score(int,int,int), public.inflated_rd(double precision,double precision,timestamptz)
  to anon, authenticated;
