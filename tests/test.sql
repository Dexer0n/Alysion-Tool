-- End-to-end tests for supabase/schema.sql. Run via tests/run.sh.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- 16 users: u(1) .. u(16)
create function u(i int) returns uuid language sql immutable as
$$ select ('00000000-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid $$;
insert into auth.users (id, raw_user_meta_data)
select u(i), jsonb_build_object('full_name', 'Player' || i, 'custom_claims', jsonb_build_object('global_name', 'Tamer' || i))
from generate_series(1, 16) i;

create function login(i int) returns void language sql as
$$ select set_config('request.jwt.claim.sub', u(i)::text, false) $$;

-- Play every open match of a tournament until it completes.
-- mode 'seed': lower seed wins. 'upset': higher seed wins. Both players report the same score.
create function play_all(p_tid bigint, mode text) returns int language plpgsql as $$
declare m record; s1 int; s2 int; n int := 0; seed1 int; seed2 int; need int;
begin
  loop
    select * into m from matches where tournament_id = p_tid and status = 'ready' order by id limit 1;
    exit when not found;
    select seed into seed1 from participants where tournament_id = p_tid and user_id = m.p1;
    select seed into seed2 from participants where tournament_id = p_tid and user_id = m.p2;
    need := m.best_of / 2 + 1;
    if mode = 'reset' and m.bracket = 'GF' then s1 := 0; s2 := need;          -- losers-bracket champ wins GF
    elsif (mode in ('seed','reset')) = (seed1 < seed2) then s1 := need; s2 := need - 1;
    else s1 := 0; s2 := need; end if;
    perform set_config('request.jwt.claim.sub', m.p1::text, false);
    perform report_match(m.id, s1, s2);
    perform set_config('request.jwt.claim.sub', m.p2::text, false);
    perform report_match(m.id, s1, s2);
    n := n + 1;
    if n > 500 then raise exception 'runaway'; end if;
  end loop;
  return n;
end $$;

create function placements(p_tid bigint) returns text language sql as $$
  select string_agg(seed || ':' || placement, ' ' order by seed) from participants where tournament_id = p_tid
$$;

\echo '== Profiles created from Discord metadata'
do $$ begin
  assert (select count(*) from profiles) = 16;
  assert (select username from profiles where id = u(1)) = 'Tamer1';
  assert (select count(*) from ratings where rating = 1500 and rd = 350) = 16;
end $$;

\echo '== Glicko-2 matches Glickman paper example (1464.06 / 151.52 / 0.05999)'
do $$ declare g record; begin
  select * into g from glicko2(1500, 200, 0.06, array[1400,1550,1700], array[30,100,300], array[1,0,0]);
  raise notice '% % %', g.new_r, g.new_rd, g.new_vol;
  assert abs(g.new_r - 1464.06) < 0.05, 'rating ' || g.new_r;
  assert abs(g.new_rd - 151.52) < 0.05, 'rd ' || g.new_rd;
  assert abs(g.new_vol - 0.05999) < 0.00001, 'vol ' || g.new_vol;
end $$;

\echo '== Permissions'
update profiles set role = 'admin' where id = u(1);
update profiles set role = 'organizer' where id = u(2);
set role authenticated;
select login(3);
do $$ begin
  begin perform create_tournament('Nope', null, 'swiss', 3); assert false, 'player created tournament';
  exception when raise_exception then null; end;
  begin insert into matches (bracket, best_of) values ('CH', 1); assert false, 'direct insert allowed';
  exception when insufficient_privilege then null; end;
  begin update profiles set role = 'admin' where id = u(3); assert false, 'role escalation';
  exception when insufficient_privilege then null; end;
  begin perform set_role(u(3), 'admin'); assert false, 'set_role as player';
  exception when raise_exception then null; end;
  begin perform finalize_match(1, 2, 0); assert false, 'internal fn callable';
  exception when insufficient_privilege then null; end;
  begin perform apply_rating(1); assert false, 'internal fn callable';
  exception when insufficient_privilege then null; end;
end $$;
update profiles set username = 'Renamed3', ign = 'Agumon3' where id = u(3);
update profiles set username = 'Hacked' where id = u(4);   -- RLS: affects 0 rows
do $$ begin
  assert (select username from profiles where id = u(3)) = 'Renamed3';
  assert (select username from profiles where id = u(4)) = 'Tamer4';
end $$;
reset role;

-- helper: organizer u2 creates a tournament, players 3..(2+n) join, starts it
create function setup_t(p_format text, p_n int, p_bo int default 3, p_rated boolean default true) returns bigint
language plpgsql as $$
declare tid bigint; i int;
begin
  perform login(2);
  tid := create_tournament('Test ' || p_format, 'desc', p_format, p_bo, null, p_rated, 3, 0, 3,
                           array[100,70,50,40,30,20,10,5], null, 'S1', null);
  for i in 3 .. 2 + p_n loop perform login(i); perform join_tournament(tid); end loop;
  perform login(2);
  perform start_tournament(tid, 'rating');
  return tid;
end $$;

\echo '== Single elimination, 5 players (3 byes)'
set role authenticated;
do $$ declare tid bigint := setup_t('single_elim', 5); played int; begin
  assert (select count(*) from matches where tournament_id = tid) = 7;
  assert (select count(*) from matches where tournament_id = tid and status = 'walkover') = 3;
  played := play_all(tid, 'seed');
  assert played = 4, 'played ' || played;
  assert (select status from tournaments where id = tid) = 'completed';
  raise notice 'SE placements (seed:place) %', placements(tid);
  assert placements(tid) = '1:1 2:2 3:3 4:3 5:5', placements(tid);
  assert (select points_awarded from participants where tournament_id = tid and seed = 1) = 100;
  assert (select points_awarded from participants where tournament_id = tid and seed = 3) = 50;
  -- 4 rated matches -> 8 history rows; walkovers unrated
  -- (counted via games: rating_history is private to each player since migration 004)
  assert (select sum(games) from ratings r join participants p on p.user_id = r.user_id where p.tournament_id = tid) = 8;
end $$;

\echo '== Double elimination, 6 players, favourites win (no reset)'
do $$ declare tid bigint := setup_t('double_elim', 6); begin
  perform play_all(tid, 'seed');
  assert (select status from tournaments where id = tid) = 'completed';
  assert (select status from matches where tournament_id = tid and bracket = 'GR') = 'dead';
  raise notice 'DE placements %', placements(tid);
  assert placements(tid) = '1:1 2:2 3:3 4:4 5:5 6:5', placements(tid);
end $$;

\echo '== Double elimination, 8 players, upsets'
do $$ declare tid bigint := setup_t('double_elim', 8); gr matches; begin
  perform play_all(tid, 'upset');
  assert (select status from tournaments where id = tid) = 'completed';
  select * into gr from matches where tournament_id = tid and bracket = 'GR';
  raise notice 'DE upset placements %, GR status %', placements(tid), gr.status;
  -- every player appears with a placement, exactly one champion and one runner-up
  assert (select count(*) from participants where tournament_id = tid and placement = 1) = 1;
  assert (select count(*) from participants where tournament_id = tid and placement = 2) = 1;
  assert (select count(*) from participants where tournament_id = tid and placement is null) = 0;
  -- each player loses at most twice, champion at most once
  assert not exists (select 1 from participants p where tournament_id = tid and
    (select count(*) from matches where tournament_id = tid and loser = p.user_id) > 2);
end $$;

\echo '== Double elimination, 8 players: losers-bracket champion wins GF -> reset played'
do $$ declare tid bigint := setup_t('double_elim', 8); gf matches; gr matches; begin
  perform play_all(tid, 'reset');
  select * into gf from matches where tournament_id = tid and bracket = 'GF';
  select * into gr from matches where tournament_id = tid and bracket = 'GR';
  assert gr.status = 'completed', 'GR ' || gr.status;
  assert gr.p1 = gf.winner and gr.p2 = gf.loser;
  -- seed 1 (WB champ) lost GF, then won the reset -> champion; seed 2 runner-up
  raise notice 'DE reset placements %', placements(tid);
  assert placements(tid) = '1:1 2:2 3:3 4:4 5:5 6:5 7:7 8:7', placements(tid);
end $$;

\echo '== Single + double elimination, sizes 3..14 x 3 result patterns, always complete with sane placements'
do $$ declare n int; tid bigint; mode text; begin
  foreach mode in array array['seed','upset','reset'] loop
    for n in 3 .. 14 loop
      tid := setup_t('double_elim', n, 1, false);
      perform play_all(tid, mode);
      assert (select status from tournaments where id = tid) = 'completed', 'DE n=' || n || ' ' || mode;
      assert (select count(*) from participants where tournament_id = tid and placement = 1) = 1;
      assert not exists (select 1 from participants p where tournament_id = tid and
        (select count(*) from matches where tournament_id = tid and loser = p.user_id) > 2), 'triple loss n=' || n;
      assert not exists (select 1 from participants p where tournament_id = tid and p.placement > 1 and
        (select count(*) from matches where tournament_id = tid and loser = p.user_id) < 2
        and not (p.placement = 2)), 'eliminated with <2 losses n=' || n;
      tid := setup_t('single_elim', n, 1, false);
      perform play_all(tid, mode);
      assert (select status from tournaments where id = tid) = 'completed', 'SE n=' || n;
    end loop;
  end loop;
end $$;

\echo '== Round robin, 5 players'
do $$ declare tid bigint := setup_t('round_robin', 5); s record; begin
  assert (select count(*) from matches where tournament_id = tid) = 10;
  -- every pair exactly once
  assert (select count(distinct (least(p1::text,p2::text), greatest(p1::text,p2::text))) from matches where tournament_id = tid) = 10;
  perform play_all(tid, 'seed');
  assert (select status from tournaments where id = tid) = 'completed';
  raise notice 'RR placements %', placements(tid);
  assert placements(tid) = '1:1 2:2 3:3 4:4 5:5';
  select * into s from standings(tid) where rank = 1;
  assert s.wins = 4 and s.points = 12, 'standings ' || s::text;
end $$;

\echo '== Swiss, 7 players (byes, auto rounds)'
do $$ declare tid bigint := setup_t('swiss', 7); begin
  assert (select swiss_rounds from tournaments where id = tid) = 3;
  perform play_all(tid, 'seed');
  assert (select status from tournaments where id = tid) = 'completed';
  assert (select count(*) from matches where tournament_id = tid and p2 is null) = 3, 'one bye per round';
  assert (select count(distinct p1) from matches where tournament_id = tid and p2 is null) = 3, 'no double bye';
  -- no rematches in a 7-player, 3-round swiss
  assert (select count(*) from matches where tournament_id = tid and p2 is not null)
       = (select count(distinct (least(p1::text,p2::text), greatest(p1::text,p2::text))) from matches where tournament_id = tid and p2 is not null);
  raise notice 'Swiss placements %', placements(tid);
  assert (select placement from participants where tournament_id = tid and seed = 1) = 1;
end $$;

\echo '== Reporting rules, disputes, resolution'
do $$ declare tid bigint; m matches; r text; begin
  perform login(2);
  tid := create_tournament('Dispute cup', null, 'single_elim', 3);
  perform login(3); perform join_tournament(tid);
  perform login(4); perform join_tournament(tid);
  perform login(5);
  begin perform start_tournament(tid); assert false, 'non-TO started';
  exception when raise_exception then null; end;
  perform login(2); perform start_tournament(tid, 'random');
  select * into m from matches where tournament_id = tid;
  assert m.status = 'ready';

  perform login(5);
  begin perform report_match(m.id, 2, 0); assert false, 'outsider reported';
  exception when raise_exception then null; end;

  perform set_config('request.jwt.claim.sub', m.p1::text, false);
  begin perform report_match(m.id, 3, 0); assert false, 'bad score accepted';
  exception when raise_exception then null; end;
  begin perform report_match(m.id, 2, 2); assert false, 'bad score accepted';
  exception when raise_exception then null; end;
  r := report_match(m.id, 2, 1); assert r = 'awaiting_opponent', r;
  perform set_config('request.jwt.claim.sub', m.p2::text, false);
  r := report_match(m.id, 1, 2); assert r = 'disputed', r;
  assert (select status from matches where id = m.id) = 'disputed';

  perform set_config('request.jwt.claim.sub', m.p1::text, false);
  begin perform resolve_match(m.id, 2, 0); assert false, 'player resolved';
  exception when raise_exception then null; end;

  perform login(2);
  perform resolve_match(m.id, 0, 2);
  assert (select winner from matches where id = m.id) = m.p2;
  assert (select status from tournaments where id = tid) = 'completed';
  begin perform report_match(m.id, 2, 0); assert false, 'reported closed match';
  exception when raise_exception then null; end;
end $$;

\echo '== Challenges'
do $$ declare c bigint; r_before double precision; begin
  perform login(10);
  begin perform create_challenge(u(10)); assert false, 'self challenge';
  exception when raise_exception then null; end;
  c := create_challenge(u(11), 1);
  perform login(11);
  perform report_match(c, 0, 1);              -- 11 reports own win
  perform login(10);
  begin perform cancel_challenge(c); assert false, 'cancel after opponent report';
  exception when raise_exception then null; end;
  select rating into r_before from ratings where user_id = u(11);
  perform report_match(c, 0, 1);
  assert (select status from matches where id = c) = 'completed';
  assert (select rating from ratings where user_id = u(11)) > r_before;

  c := create_challenge(u(12), 3);
  perform cancel_challenge(c);
  assert (select status from matches where id = c) = 'cancelled';
end $$;

\echo '== Admin role management'
do $$ begin
  perform login(1);
  perform set_role(u(5), 'organizer');
  assert (select role from profiles where id = u(5)) = 'organizer';
  begin perform set_role(u(1), 'player'); assert false, 'self demote';
  exception when raise_exception then null; end;
end $$;

\echo '== Anonymous visitors can read but not write'
reset role;
set role anon;
select set_config('request.jwt.claim.sub', '', false);
do $$ begin
  assert (select count(*) from leaderboard) > 0;
  assert (select count(*) from season_points) > 0;
  begin perform join_tournament(1); assert false, 'anon joined';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

\echo '== Inactivity inflates RD'
do $$ begin
  assert abs(inflated_rd(50, 0.06, now() - interval '70 days') - 173.7178 * sqrt((50/173.7178)^2 + 10*0.0036)) < 1e-9;
  assert inflated_rd(50, 0.06, now() - interval '3 days') = 50;
end $$;

\echo '== Account deletion (migration 002)'
do $$ declare reg bigint; live bigint; ch bigint; n_matches int; begin
  -- u9 has played rated matches earlier in this suite
  select count(*) into n_matches from matches where u(9) in (p1, p2);
  assert n_matches > 0 and (select games from ratings where user_id = u(9)) > 0;
  assert exists (select 1 from leaderboard where id = u(9));

  -- u9 signs up for an upcoming event and has an open challenge
  perform login(2);
  reg := create_tournament('Upcoming', null, 'single_elim', 1);
  perform login(9); perform join_tournament(reg);
  ch := create_challenge(u(4), 1);

  -- u16 is in a live tournament: deletion refused
  perform login(2);
  live := create_tournament('Live one', null, 'single_elim', 1);
  perform login(16); perform join_tournament(live);
  perform login(14); perform join_tournament(live);
  perform login(2); perform start_tournament(live);
  perform login(16);
  begin perform delete_my_account(); assert false, 'deleted during live tournament';
  exception when raise_exception then null; end;
  assert exists (select 1 from auth.users where id = u(16));

  -- the only admin can't delete themselves
  perform login(1);
  begin perform delete_my_account(); assert false, 'only admin deleted';
  exception when raise_exception then null; end;

  -- u9 deletes their account
  perform login(9);
  perform delete_my_account();
  assert not exists (select 1 from auth.users where id = u(9)), 'login row still there';
  assert (select username from profiles where id = u(9)) = 'Deleted player';
  assert (select avatar_url is null and ign is null and deleted_at is not null from profiles where id = u(9));
  assert not exists (select 1 from participants where tournament_id = reg and user_id = u(9)), 'still registered';
  assert (select status from matches where id = ch) = 'cancelled';
  assert (select count(*) from matches where u(9) in (p1, p2)) = n_matches + 1, 'past matches changed';
  assert exists (select 1 from participants p join tournaments t on t.id = p.tournament_id
                 where p.user_id = u(9) and t.status = 'completed'), 'finished placements removed';
  assert not exists (select 1 from leaderboard where id = u(9)), 'still on ladder';
  assert not exists (select 1 from season_points where user_id = u(9)), 'still on season ladder';

  perform login(4);
  begin perform create_challenge(u(9), 1); assert false, 'challenged deleted player';
  exception when raise_exception then null; end;

  -- same Discord account signing up again gets a fresh profile
  insert into auth.users (id, raw_user_meta_data) values ('10000000-0000-0000-0000-000000000015', '{"full_name":"Back again"}');
  assert (select username from profiles where id = '10000000-0000-0000-0000-000000000015') = 'Back again';
end $$;

\echo '== Account deletion is not callable anonymously'
set role anon;
select set_config('request.jwt.claim.sub', '', false);
do $$ begin
  begin perform delete_my_account(); assert false, 'anon deleted';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

\echo '== Decks: entry rules and visibility (migration 003)'
create temp table t3 (tid bigint);
grant all on t3 to public;
do $$ declare tid bigint; n int; m matches; begin
  perform login(2);
  tid := create_tournament('Deck Cup', null, 'single_elim', 3);
  insert into t3 values (tid);
  for n in 10 .. 13 loop perform login(n); perform join_tournament(tid); end loop;
  perform login(10); perform set_deck(tid, '  Dragon   Rush ');
  perform login(11); perform set_deck(tid, 'dragon rush');
  perform login(12); perform set_deck(tid, 'Aqua Control');
  perform login(13); perform set_deck(tid, 'Temp'); perform set_deck(tid, '');   -- cleared
  assert (select deck from decks where tournament_id = tid and user_id = u(10)) = 'Dragon Rush', 'whitespace normalized';
  assert not exists (select 1 from decks where tournament_id = tid and user_id = u(13)), 'empty name clears';
  perform login(14);
  begin perform set_deck(tid, 'X'); assert false, 'non-participant set deck';
  exception when raise_exception then null; end;
  perform login(10);
  begin perform set_deck(tid, repeat('x', 41)); assert false, 'long deck name';
  exception when raise_exception then null; end;
end $$;

-- visibility while sign-ups are open: own deck only / admins all / anon none
set role authenticated;
select login(11);
do $$ begin assert (select count(*) from decks where tournament_id = (select tid from t3)) = 1, 'player sees only own deck'; end $$;
select login(1);
do $$ begin assert (select count(*) from decks where tournament_id = (select tid from t3)) = 3, 'admin sees all decks'; end $$;
select login(2);   -- organizer of this event, not admin
do $$ begin assert (select count(*) from decks where tournament_id = (select tid from t3)) = 0, 'organizer sees none'; end $$;
reset role;
set role anon; select set_config('request.jwt.claim.sub', '', false);
do $$ begin assert (select count(*) from decks where tournament_id = (select tid from t3)) = 0, 'anon sees none'; end $$;
reset role;

\echo '== Decks locked after start; dispute + organizer decision; reveal after finish'
do $$ declare tid bigint := (select tid from t3); m matches; begin
  perform login(2); perform start_tournament(tid, 'rating');
  perform login(10);
  begin perform set_deck(tid, 'Late change'); assert false, 'deck changed after start';
  exception when raise_exception then null; end;
  -- first match: players disagree, organizer decides 2-1
  select * into m from matches where tournament_id = tid and status = 'ready' order by id limit 1;
  perform set_config('request.jwt.claim.sub', m.p1::text, false); perform report_match(m.id, 2, 0);
  perform set_config('request.jwt.claim.sub', m.p2::text, false); perform report_match(m.id, 0, 2);
  perform login(2); perform resolve_match(m.id, 2, 1);
  perform play_all(tid, 'seed');
  assert (select status from tournaments where id = tid) = 'completed';
end $$;
set role anon; select set_config('request.jwt.claim.sub', '', false);
do $$ begin assert (select count(*) from decks where tournament_id = (select tid from t3)) = 3, 'decks public after finish'; end $$;
reset role;

\echo '== Admin analytics'
set role authenticated;
select login(3);
do $$ begin
  begin perform admin_overview(); assert false, 'player read analytics';
  exception when raise_exception then null; end;
  begin perform * from admin_player_stats(); assert false, 'player read player stats';
  exception when raise_exception then null; end;
  begin perform set_deck(1, 'x'); exception when raise_exception then null; end;   -- callable, refused by rules
end $$;
select login(1);
do $$ declare o jsonb; tid bigint := (select tid from t3); ts record; dk record; first_m matches; ps record; begin
  o := admin_overview();
  assert jsonb_array_length(o->'weekly') = 12, 'weekly has 12 weeks';
  assert (o->>'players')::int = (select count(*) from profiles where deleted_at is null);
  assert (o->>'organizer_decided')::int >= 1;

  select * into ts from admin_tournament_stats() where id = tid;
  assert ts.players = 4 and ts.decks_declared = 3 and ts.matches_played = 3, 'tournament counts ' || ts::text;
  assert ts.disputes = 1 and ts.organizer_decided = 1 and ts.open_matches = 0, 'tournament disputes ' || ts::text;
  assert ts.winner is not null;

  select * into first_m from matches where tournament_id = tid order by id limit 1;
  for ps in select * from admin_player_stats() where user_id in (first_m.p1, first_m.p2) loop
    assert ps.disputes >= 1 and ps.overruled >= 1 and ps.organizer_decided >= 1, 'player dispute stats ' || ps::text;
  end loop;
  assert not exists (select 1 from admin_player_stats() where wins + losses <> matches), 'wins+losses=matches';
  assert not exists (select 1 from admin_player_stats() s join profiles p on p.id = s.user_id where p.deleted_at is not null), 'deleted players excluded';
  assert (select main_deck from admin_player_stats() where user_id = u(12)) = 'Aqua Control';

  select * into dk from admin_deck_stats() where lower(deck) = 'dragon rush';
  assert dk.players = 2 and dk.entries = 2 and dk.tournaments = 1, 'case-insensitive grouping ' || dk::text;
  -- every completed match side played with Dragon Rush is either a win, a loss, or half of a mirror
  assert dk.wins + dk.losses + 2 * dk.mirrors = (select count(*) from matches m join decks d
         on d.tournament_id = m.tournament_id and d.user_id in (m.p1, m.p2)
         where m.tournament_id = tid and m.status = 'completed' and lower(d.deck) = 'dragon rush'), 'deck W/L accounting ' || dk::text;
end $$;
reset role;
set role anon; select set_config('request.jwt.claim.sub', '', false);
do $$ begin
  begin perform admin_overview(); assert false, 'anon analytics';
  exception when insufficient_privilege then null; end;
  begin perform set_deck(1, 'x'); assert false, 'anon set deck';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

\echo '== Private records (migration 004)'
set role authenticated;
select login(4);
do $$ declare r record; begin
  -- other players' W/L can't be read
  begin perform wins from ratings where user_id = u(3); assert false, 'read wins column';
  exception when insufficient_privilege then null; end;
  begin perform * from ratings; assert false, 'select * on ratings';
  exception when insufficient_privilege then null; end;
  -- ratings themselves stay public
  assert (select rating from ratings where user_id = u(3)) is not null;
  assert (select count(*) from leaderboard) > 0;
  -- rating history: own only
  assert (select count(*) from rating_history where user_id = u(3)) = 0, 'saw another player''s history';
  assert (select count(*) from rating_history where user_id = u(4)) > 0, 'own history hidden';
  -- record: own yes, others no
  select * into r from player_record(u(4));
  assert r.wins + r.losses = r.games, 'own record ' || r::text;
  begin perform * from player_record(u(3)); assert false, 'read another player''s record';
  exception when raise_exception then null; end;
end $$;
select login(1);
do $$ begin
  assert (select count(*) from rating_history where user_id = u(3)) > 0, 'admin sees history';
  assert (select games from player_record(u(3))) > 0, 'admin reads records';
end $$;
reset role;
set role anon; select set_config('request.jwt.claim.sub', '', false);
do $$ begin
  assert (select count(*) from rating_history) = 0, 'anon sees history';
  begin perform * from player_record('00000000-0000-0000-0000-000000000003'); assert false, 'anon record';
  exception when insufficient_privilege then null; end;
  begin perform wins from ratings; assert false, 'anon wins';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

\echo '== Deleting cancelled tournaments (migration 005)'
set role authenticated;
select login(2);
do $$ declare tid bigint; t2 bigint; m bigint; begin
  -- cancelled during registration, with players and a deck
  tid := create_tournament('Deletable', null, 'single_elim', 1);
  perform login(5); perform join_tournament(tid); perform set_deck(tid, 'Test deck');
  perform login(2);
  begin perform delete_tournament(tid); assert false, 'organizer deleted a tournament';
  exception when raise_exception then null; end;
  perform login(1);
  begin perform delete_tournament(tid); assert false, 'deleted a tournament that is not cancelled';
  exception when raise_exception then null; end;
  perform cancel_tournament(tid);
  perform delete_tournament(tid);
  assert not exists (select 1 from tournaments where id = tid), 'not deleted';
  -- started with a bye (walkover) but nothing played: deletable, bracket goes with it
  t2 := create_tournament('Started, unplayed', null, 'single_elim', 1);
  perform login(5); perform join_tournament(t2);
  perform login(6); perform join_tournament(t2);
  perform login(7); perform join_tournament(t2);
  perform login(1); perform start_tournament(t2, 'random');
  assert exists (select 1 from matches where tournament_id = t2 and status = 'walkover'), 'expected a bye';
  perform cancel_tournament(t2);
  perform delete_tournament(t2);
  assert not exists (select 1 from matches where tournament_id = t2), 'bracket left behind';
  -- a tournament with a played game can't be deleted
  t2 := create_tournament('Played', null, 'single_elim', 1);
  perform login(5); perform join_tournament(t2);
  perform login(6); perform join_tournament(t2);
  perform login(7); perform join_tournament(t2);
  perform login(8); perform join_tournament(t2);
  perform login(1); perform start_tournament(t2, 'random');
  select id into m from matches where tournament_id = t2 and status = 'ready' limit 1;
  perform resolve_match(m, 1, 0);
  perform cancel_tournament(t2);
  begin perform delete_tournament(t2); assert false, 'deleted a tournament with games';
  exception when raise_exception then null; end;
  begin delete from tournaments where id = t2; assert false, 'direct delete';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

\echo '== Check-in (migration 006)'
set role authenticated;
select login(2);
do $$ declare tid bigint; ok boolean; begin
  tid := create_tournament('Check-in cup', null, 'single_elim', 1);
  perform login(5); perform join_tournament(tid);
  perform login(6); perform join_tournament(tid);
  perform login(7); perform join_tournament(tid);
  perform login(8); perform join_tournament(tid);
  -- can't check in before it opens
  perform login(5);
  begin perform check_in(tid); assert false, 'checked in before opening'; exception when raise_exception then null; end;
  begin perform set_checkin_open(tid, true); assert false, 'player opened check-in'; exception when raise_exception then null; end;
  perform login(2); perform set_checkin_open(tid, true);
  -- self check-in, undo, organizer checks a player in, players can't check others in
  perform login(5); perform check_in(tid);
  perform login(6); perform check_in(tid); perform check_in(tid, null, false);
  perform login(8);
  begin perform check_in(tid, u(7)); assert false, 'player checked in someone else'; exception when raise_exception then null; end;
  begin perform check_in(tid, u(3)); assert false, 'organizer path for non-member'; exception when raise_exception then null; end;
  -- only one checked in: start refused and nobody is removed
  perform login(2);
  begin perform start_tournament(tid, 'rating'); assert false, 'started with one checked in';
  exception when raise_exception then null; end;
  assert (select count(*) from participants where tournament_id = tid) = 4, 'players removed by failed start';
  perform check_in(tid, u(7));
  -- closing clears check-ins, reopening starts fresh
  perform set_checkin_open(tid, false);
  assert not exists (select 1 from participants where tournament_id = tid and checked_in_at is not null), 'close kept check-ins';
  perform set_checkin_open(tid, true);
  perform login(5); perform check_in(tid);
  perform login(2); perform check_in(tid, u(7));
  perform start_tournament(tid, 'rating');
  assert (select array_agg(user_id order by user_id) from participants where tournament_id = tid) = array[u(5), u(7)], 'only checked-in players kept';
  assert (select count(*) from matches where tournament_id = tid and status = 'ready') = 1;
  perform login(5);
  begin perform check_in(tid); assert false, 'check-in after start'; exception when raise_exception then null; end;
  -- without check-in, start works as before
  perform login(2);
  tid := create_tournament('No check-in', null, 'single_elim', 1);
  perform login(5); perform join_tournament(tid);
  perform login(6); perform join_tournament(tid);
  perform login(2); perform start_tournament(tid, 'rating');
  assert (select count(*) from participants where tournament_id = tid) = 2;
end $$;
reset role;

\echo '== Match deadlines (migration 006)'
set role authenticated;
select login(2);
do $$ declare tid bigint; n int; begin
  tid := create_tournament('Deadline cup', null, 'single_elim', 1);
  perform login(5); perform join_tournament(tid);
  perform login(6); perform join_tournament(tid);
  perform login(7); perform join_tournament(tid);
  perform login(8); perform join_tournament(tid);
  perform login(2);
  begin perform set_deadline(tid, now() + interval '1 day'); assert false, 'deadline before start'; exception when raise_exception then null; end;
  perform start_tournament(tid, 'rating');
  begin perform set_deadline(tid, now() - interval '1 hour'); assert false, 'deadline in the past'; exception when raise_exception then null; end;
  n := set_deadline(tid, now() + interval '2 days');
  assert n = 2, 'deadline applied to ' || n;
  assert (select count(*) from matches where tournament_id = tid and deadline is not null) = 2, 'pending final got a deadline';
  perform login(5);
  begin perform set_deadline(tid, null); assert false, 'player set a deadline'; exception when raise_exception then null; end;
  perform login(2);
  assert set_deadline(tid, null) = 2;
  assert not exists (select 1 from matches where tournament_id = tid and deadline is not null), 'not cleared';
  begin update matches set deadline = now() where tournament_id = tid; assert false, 'direct update';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

\echo '== Seasons and titles (migration 006)'
set role authenticated;
select login(2);
do $$ declare t1 bigint; t2 bigint; i int; n int; begin
  t1 := create_tournament('Season cup A', null, 'single_elim', 1, null, true, 3, 0, 3, array[10,6,4,4], null, 'Test S9', null);
  t2 := create_tournament('Season cup B', null, 'single_elim', 1, null, true, 3, 0, 3, array[10,6,4,4], null, 'Test S9', null);
  for i in 3..6 loop perform login(i); perform join_tournament(t1); perform join_tournament(t2); end loop;
  perform login(2); perform start_tournament(t1, 'rating');
  perform play_all(t1, 'seed');
  -- not every tournament is finished yet
  perform login(1);
  begin perform close_season('Test S9'); assert false, 'closed with a live tournament'; exception when raise_exception then null; end;
  perform login(2); perform start_tournament(t2, 'rating');
  perform play_all(t2, 'seed');
  -- organizers can't close seasons, nor close unnamed ones
  begin perform close_season('Test S9'); assert false, 'organizer closed a season'; exception when raise_exception then null; end;
  perform login(1);
  begin perform close_season('All-time'); assert false, 'closed All-time'; exception when raise_exception then null; end;
  begin perform close_season('Nope', 3); assert false, 'closed an empty season'; exception when raise_exception then null; end;
  n := close_season(' Test S9 ', 2);
  assert n >= 2, 'awards ' || n;
  assert (select place from season_awards where season = 'Test S9' order by place, points desc limit 1) = 1;
  assert (select count(*) from season_awards where season = 'Test S9' and place = 1) >= 1;
  assert not exists (select 1 from season_awards where season = 'Test S9' and place > 2), 'too many titles';
  -- the top finisher matches the season points table
  assert (select user_id from season_awards where season = 'Test S9' and place = 1 limit 1)
       = (select user_id from season_points where season = 'Test S9' order by points desc, best_placement limit 1), 'wrong champion';
  begin perform close_season('Test S9'); assert false, 'closed twice'; exception when raise_exception then null; end;
  -- closed seasons take no new tournaments
  perform login(2);
  begin perform create_tournament('Late', null, 'single_elim', 1, null, true, 3, 0, 3, '{}', null, 'Test S9', null);
    assert false, 'tournament added to closed season'; exception when raise_exception then null; end;
  -- direct writes are blocked; reopening removes titles
  begin insert into season_awards values ('Test S9', u(2), 1, 999); assert false, 'direct award';
  exception when insufficient_privilege then null; end;
  begin perform reopen_season('Test S9'); assert false, 'organizer reopened'; exception when raise_exception then null; end;
  perform login(1); perform reopen_season('Test S9');
  assert not exists (select 1 from season_awards where season = 'Test S9'), 'titles kept after reopen';
  perform close_season('Test S9', 3);
end $$;
reset role;
set role anon; select set_config('request.jwt.claim.sub', '', false);
do $$ begin
  assert (select count(*) from season_awards) > 0, 'anon cannot read titles';
  begin perform close_season('Test S9'); assert false, 'anon close'; exception when insufficient_privilege then null; end;
  begin perform check_in(1); assert false, 'anon check-in'; exception when insufficient_privilege then null; end;
end $$;
reset role;

\echo '== Privacy: no Discord avatars, data export, deletion clean-up, log retention (migration 007)'
-- fixtures in the Supabase-owned auth tables
reset role;
update auth.users set email = 'player4@example.test', encrypted_password = 'secret-hash',
  raw_user_meta_data = raw_user_meta_data || '{"provider_id":"111","avatar_url":"https://cdn.discordapp.com/avatars/111/abc.png"}'
 where id = u(4);
insert into auth.identities (provider_id, user_id, identity_data, provider) values
  ('111', u(4), '{"email":"player4@example.test"}', 'discord'), ('115', u(15), '{}', 'discord');
insert into auth.sessions (user_id, user_agent, ip) values (u(4), 'Test browser', '192.0.2.4'), (u(15), 'Other browser', '192.0.2.15');
insert into auth.audit_log_entries (payload, ip_address, created_at) values
  (json_build_object('actor_id', u(4), 'action', 'login'), '192.0.2.4', now()),
  (json_build_object('actor_id', u(15), 'action', 'login'), '192.0.2.15', now()),
  (json_build_object('actor_id', u(15), 'action', 'token_refreshed'), '192.0.2.15', now() - interval '120 days');
insert into auth.flow_state (user_id, auth_code) values (u(15), 'x');
-- running the migration again clears avatar links that exist, and new sign-ups don't copy them
update profiles set avatar_url = 'https://cdn.discordapp.com/avatars/111/abc.png' where id = u(3);
\i supabase/migrations/007_privacy.sql
insert into auth.users (id, raw_user_meta_data)
values ('20000000-0000-0000-0000-000000000001', '{"full_name":"Fresh","avatar_url":"https://cdn.discordapp.com/avatars/222/def.png"}');
do $$ begin
  assert not exists (select 1 from profiles where avatar_url is not null), 'Discord avatar links still stored';
  assert (select username from profiles where id = '20000000-0000-0000-0000-000000000001') = 'Fresh';
end $$;

set role authenticated;
select login(4);
do $$ declare d jsonb; begin
  d := export_my_data();
  assert d ->> 'user_id' = u(4)::text;
  assert d -> 'profile' ->> 'username' is not null;
  assert d -> 'login' ->> 'email' = 'player4@example.test', 'login part: ' || coalesce(d ->> 'login', 'null');
  assert d -> 'login' -> 'discord_profile' ->> 'provider_id' = '111';
  assert jsonb_array_length(d -> 'linked_accounts') = 1;
  assert jsonb_array_length(d -> 'signed_in_sessions') = 1 and d -> 'signed_in_sessions' -> 0 ->> 'user_agent' = 'Test browser';
  assert jsonb_array_length(d -> 'sign_in_log') = 1;
  assert jsonb_array_length(d -> 'rating_history') > 0 and jsonb_array_length(d -> 'matches') > 0;
  assert jsonb_array_length(d -> 'tournaments_joined') > 0 and jsonb_array_length(d -> 'score_reports') > 0;
  assert d -> 'matches' -> 0 ? 'opponent_name', 'opponent names missing';
  assert position('secret-hash' in d::text) = 0, 'password hash exported';
  assert position('192.0.2.15' in d::text) = 0 and position('Other browser' in d::text) = 0, 'another user''s data exported';
  -- owner-only functions can't be called through the API
  begin perform export_account(u(5)); assert false, 'export_account callable'; exception when insufficient_privilege then null; end;
  begin perform erase_account(u(5)); assert false, 'erase_account callable'; exception when insufficient_privilege then null; end;
  begin perform purge_old_auth_logs(1); assert false, 'purge callable'; exception when insufficient_privilege then null; end;
end $$;

-- deletion removes sign-in logs, sessions, linked accounts and decks of unfinished tournaments
select login(2);
do $$ declare tid bigint; begin
  tid := create_tournament('Cancelled with a deck', null, 'single_elim', 1);
  perform login(15); perform join_tournament(tid); perform set_deck(tid, 'Gone deck');
  perform login(2); perform cancel_tournament(tid);
  perform login(15); perform delete_my_account();
  assert not exists (select 1 from decks where user_id = u(15)), 'deck of an unfinished tournament kept';
  -- a login token that is still valid can't be used after deletion
  begin perform create_challenge(u(4), 1); assert false, 'deleted account still active';
  exception when raise_exception then assert sqlerrm = 'This account has been deleted', sqlerrm; end;
  begin perform export_my_data(); assert false, 'export after deletion'; exception when raise_exception then null; end;
end $$;
reset role;
do $$ begin
  assert not exists (select 1 from auth.audit_log_entries where payload ->> 'actor_id' = u(15)::text), 'sign-in log kept';
  assert not exists (select 1 from auth.sessions where user_id = u(15)), 'sessions kept';
  assert not exists (select 1 from auth.identities where user_id = u(15)), 'linked account kept';
  assert not exists (select 1 from auth.flow_state where user_id = u(15)), 'sign-in flow state kept';
  assert exists (select 1 from auth.audit_log_entries where payload ->> 'actor_id' = u(4)::text), 'other players'' log removed';
  -- retention: entries older than 90 days are purged, newer ones stay
  insert into auth.audit_log_entries (payload, created_at)
  values (json_build_object('actor_id', u(4), 'action', 'login'), now() - interval '100 days');
  assert purge_old_auth_logs(90) = 1, 'purge count';
  assert (select count(*) from auth.audit_log_entries where payload ->> 'actor_id' = u(4)::text) = 1;
end $$;
set role anon; select set_config('request.jwt.claim.sub', '', false);
do $$ begin
  begin perform export_my_data(); assert false, 'anon export'; exception when insufficient_privilege then null; end;
end $$;
reset role;

\echo 'ALL TESTS PASSED'
