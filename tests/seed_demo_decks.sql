-- Demo decks (fictional deck names). Loads after migration 003.
insert into decks (tournament_id, user_id, deck)
select pa.tournament_id, pa.user_id,
       (array['Dragon Rush','Aqua Control','Insect Swarm','Holy Knights','Machine Burn','Shadow Lords'])
       [1 + (abs(hashtext(pa.user_id::text || pa.tournament_id)) % 6)]
from participants pa
join tournaments t on t.id = pa.tournament_id
where t.name in ('Winter Cup', 'Rookie League', 'Alysion Open: Swiss Weekend', 'Spring Showdown')
  and right(pa.user_id::text, 1) <> '7';   -- a few players never enter a deck
