-- Demo data for local UI testing (fictional players). Loads after schema.sql.
set client_min_messages = warning;
create function u(i int) returns uuid language sql immutable as
$$ select ('00000000-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid $$;
create function login(i int) returns void language sql as
$$ select set_config('request.jwt.claim.sub', u(i)::text, false) $$;

insert into auth.users (id, raw_user_meta_data)
select u(i::int), jsonb_build_object('full_name', n)
from unnest(array['Kaito','Mirelle','ByteFang','Sora_88','Rennick','Lumi','DataDrake','Hex','Yori','Tamsin',
                  'Quill','Nyx','Orbit','Vexa']) with ordinality as t(n, i);
update profiles set role = 'admin', ign = 'KaitoTamer' where id = u(1);
update profiles set role = 'organizer', ign = 'Mire' where id = u(2);
update profiles set ign = 'ByteFang' where id = u(3);

-- play n ready matches (n = null: all). favour lower seed, with deterministic upsets
create function play(p_tid bigint, n int default null) returns void language plpgsql as $$
declare m record; k int := 0; need int; s1 int; s2 int; seed1 int; seed2 int; begin
  loop
    exit when n is not null and k >= n;
    select * into m from matches where tournament_id = p_tid and status = 'ready' order by id limit 1;
    exit when not found;
    select seed into seed1 from participants where tournament_id = p_tid and user_id = m.p1;
    select seed into seed2 from participants where tournament_id = p_tid and user_id = m.p2;
    need := m.best_of / 2 + 1;
    if (seed1 < seed2) <> (m.id % 4 = 0) then s1 := need; s2 := least(m.id % 2, need - 1); else s1 := least(m.id % 2, need - 1); s2 := need; end if;
    perform set_config('request.jwt.claim.sub', m.p1::text, false); perform report_match(m.id, s1, s2);
    perform set_config('request.jwt.claim.sub', m.p2::text, false); perform report_match(m.id, s1, s2);
    k := k + 1;
  end loop;
end $$;

do $$ declare t bigint; i int; begin
  -- finished double elimination
  perform login(2);
  t := create_tournament('Winter Cup', 'Double elimination, Bo3. Check in 15 minutes before start in #tournament-lobby.',
       'double_elim', 3, 16, true, 3, 0, 3, array[100,70,50,40,30,30,20,20], null, 'Season 1', now() - interval '20 days');
  for i in 1 .. 10 loop perform login(i); perform join_tournament(t); end loop;
  perform login(2); perform start_tournament(t, 'rating'); perform play(t);

  -- finished round robin
  perform login(1);
  t := create_tournament('Rookie League', 'Everyone plays everyone. Play your matches any time this week.',
       'round_robin', 1, 8, true, 3, 0, 3, array[60,40,25,10], null, 'Season 1', now() - interval '9 days');
  for i in 6 .. 11 loop perform login(i); perform join_tournament(t); end loop;
  perform login(1); perform start_tournament(t); perform play(t);

  -- live swiss, round 2 partly played, one dispute
  perform login(2);
  t := create_tournament('Alysion Open: Swiss Weekend', 'Four rounds of Swiss. Report scores right after each match.',
       'swiss', 3, 32, true, 3, 0, 3, array[120,80,60,60,40,40,40,40], 4, 'Season 1', now() - interval '1 day');
  for i in 1 .. 13 loop perform login(i); perform join_tournament(t); end loop;
  perform login(2); perform start_tournament(t); perform play(t, 6); perform play(t, 2);
  -- one half-reported match (waiting for the opponent)
  declare m matches; begin
    select * into m from matches where tournament_id = t and status = 'ready' order by id limit 1;
    perform set_config('request.jwt.claim.sub', m.p1::text, false); perform report_match(m.id, 2, 1);
  end;

  -- live single elim with a disputed match
  perform login(2);
  t := create_tournament('Thursday Brawl #12', 'Single elimination, Bo3. Finals are Bo3 too.', 'single_elim', 3, 8, true,
       3, 0, 3, array[50,30,20,20], null, null, now());
  for i in 3 .. 9 loop perform login(i); perform join_tournament(t); end loop;
  perform login(2); perform start_tournament(t); perform play(t, 2);
  declare m matches; begin
    select * into m from matches where tournament_id = t and status = 'ready' order by id limit 1;
    perform set_config('request.jwt.claim.sub', m.p1::text, false); perform report_match(m.id, 2, 1);
    perform set_config('request.jwt.claim.sub', m.p2::text, false); perform report_match(m.id, 1, 2);
  end;

  -- open registration
  perform login(2);
  t := create_tournament('Spring Showdown', 'Sign-ups open. Bracket seeded by ladder rating.', 'single_elim', 3, 16, true,
       3, 0, 3, array[100,70,50,50], null, 'Season 2', now() + interval '3 days');
  for i in 4 .. 9 loop perform login(i); perform join_tournament(t); end loop;

  -- challenges
  perform login(1); perform create_challenge(u(3), 3);
  perform login(12); perform create_challenge(u(1), 1);
  perform login(1); perform report_match(currval(pg_get_serial_sequence('matches','id')), 0, 1);
end $$;
