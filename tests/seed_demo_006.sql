-- Demo extras for migration 006 (fictional data). Loads after the migrations.
-- A finished, closable season: Rookie League becomes the only "Preseason" event.
update tournaments set season = 'Preseason' where name = 'Rookie League';
-- One overdue and one upcoming match deadline in the live single-elimination event
update matches set deadline = now() - interval '3 hours'
 where id = (select min(m.id) from matches m join tournaments t on t.id = m.tournament_id
             where t.name = 'Thursday Brawl #12' and m.status = 'ready');
update matches set deadline = now() + interval '1 day'
 where tournament_id = (select id from tournaments where name = 'Thursday Brawl #12')
   and status = 'ready' and deadline is null;
