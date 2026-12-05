-- Simulates a database where migration 007 hasn't run yet: a stored Discord picture link.
-- The site must never load it (the UI test checks that no request leaves the site).
update profiles set avatar_url = 'https://cdn.discordapp.com/avatars/000000000000000000/demo.png'
 where username = (select username from profiles order by username limit 1);
