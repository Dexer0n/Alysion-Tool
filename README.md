# Tamer League

Community tournaments and a ranked ladder for Digimon Alysion players. It's a static website (no build step) on a free Supabase backend, with Discord sign-in.

![Home](docs/home.png)

## Features

- **Discord login.** No passwords. Discord shares the name, avatar and email (Supabase always requests the `email` scope). Only the name and avatar are public; the email stays in Supabase's private auth table.
- **Roles.** `player`, `organizer` (creates and runs tournaments), `admin` (manages roles, can step in anywhere).
- **Formats.**
  - Single elimination
  - Double elimination, with a grand-final reset
  - Round robin (league)
  - Swiss: rounds are paired automatically, rematches avoided where possible, byes rotate
- **Best-of set per tournament:** Bo1, Bo3, Bo5 or Bo7. Seeding by ladder rating or at random. Byes are handled automatically.
- **Two-sided result reporting.** Both players report. Matching scores confirm the match. Different scores mark it *disputed* and the organizer settles it. Organizers can also set results for no-shows and forfeits.
- **Glicko-2 ladder.** Updates on every confirmed rated match, from tournaments and from 1v1 **challenges** between players. RD grows during inactivity (one rating period per week). A "?" marks provisional ratings.
- **Season points.** Each tournament has its own placement-points table (e.g. 100/70/50…). Points add up per season tag.
- **Tamper-resistant.** Brackets, results, ratings and permissions are enforced in Postgres: row-level security plus `SECURITY DEFINER` functions. Clients can only read tables and call the allowed functions, so editing the JavaScript can't fake a result.

| Swiss, live | Double elimination, finished |
|---|---|
| ![Swiss](docs/swiss.png) | ![Double elimination](docs/double-elim.png) |

## Cost

Everything runs on free tiers:

| Piece | Service | Free-tier notes |
|---|---|---|
| Database, auth, API | [Supabase](https://supabase.com) Free | 500 MB database. **Projects pause after ~1 week with no activity**; you un-pause them from the dashboard. |
| Website hosting | GitHub Pages (or Netlify, Cloudflare Pages) | Static files only |
| Login | Discord OAuth2 application | Free |

## Setup (about 20 minutes)

### 1. Create the Supabase project
1. Sign up at supabase.com, then create a **New project**. Pick a region near your players and save the database password somewhere.
2. Open **SQL Editor**, then **New query**. Paste all of [`supabase/schema.sql`](supabase/schema.sql) and click **Run**. It should finish with "Success. No rows returned".
3. Open **Project Settings**, then **API**. Copy the **Project URL** and the **anon / public** key. If your dashboard only shows a "Publishable key", use that one.

### 2. Create the Discord application
1. Go to <https://discord.com/developers/applications> and click **New Application**. Name it e.g. "Tamer League".
2. Open **OAuth2**, copy the **Client ID**, then **Reset Secret** and copy the **Client Secret**.
3. Under **Redirects**, add `https://<your-project-ref>.supabase.co/auth/v1/callback` (your Project URL + `/auth/v1/callback`).

### 3. Connect them
1. In Supabase, go to **Authentication**, then **Sign In / Providers**, then **Discord**. Enable it and paste the Client ID and Secret.
2. In **Authentication**, then **URL Configuration**:
   - **Site URL**: the address the site will live at, for this repo `https://dexer0n.github.io/Alysion-Tool/`
   - **Redirect URLs**: add the same URL. For local testing, also add `http://localhost:8000/`.

### 4. Configure and publish the site
1. Edit [`js/config.js`](js/config.js): set `SUPABASE_URL` and `SUPABASE_ANON_KEY`, and optionally `SITE_NAME` and `TAGLINE`.
   The anon key is designed to be public. **Never** put the `service_role` key in the site.
2. Push this folder to a GitHub repository. Then go to **Settings**, then **Pages**, set **Source: Deploy from a branch**, choose `main` and `/ (root)`, and save. The site appears at the URL from step 3.2 after a minute or two.
   To try it locally first, run `python3 -m http.server 8000` in this folder and open <http://localhost:8000/>.

### 5. Make yourself admin
Sign in on the site once with Discord. Then run this in the Supabase SQL Editor:
```sql
update public.profiles set role = 'admin'
where id = (select id from auth.users order by created_at limit 1);   -- first account that signed in
```
After that, use the site's **Admin** page to promote organizers. No more SQL needed.

## How a tournament runs
1. An organizer creates the tournament (format, best-of, points), then shares the link in Discord.
2. Players open the link and click **Join**.
3. The organizer clicks **Start**. Sign-ups lock and the bracket (or round 1) is generated.
4. Players play in game, then open **My matches** and report the score. When both reports match, the result is confirmed, the bracket advances and ratings update. Swiss rounds pair themselves once every match in the round is done.
5. When the last match is confirmed, the tournament finishes, placements are calculated and season points are awarded.

## Design notes and limits
- **Results are self-reported.** The game has no public match API that this site uses, so trust comes from two-sided confirmation plus organizer review. Alt accounts can still farm challenge ratings. If that becomes a problem, make challenges unrated by changing `rated` in `create_challenge`.
- **Glicko-2 per match.** Each match is treated as its own rating period (τ = 0.5). The implementation reproduces Glickman's published example (1464.06 / 151.52 / 0.05999); see `tests/test.sql`.
- **Swiss pairing is greedy** (by points, then rating), which is fine at community scale. With very few players and many rounds, rematches can become unavoidable.
- **Confirmed results can't be edited from the site**, because later matches may already depend on them. Fix mistakes in SQL if needed.
- **Pages refresh every 20 s** while a tournament is live. Supabase Realtime isn't wired up.
- **Fan-made project.** Avoid using the game's official logos or art unless you have permission.

## Development and tests
Requires Postgres 15+ and Node 18+ locally. The tests stub Supabase's `auth` schema.
```bash
npm install
PGHOST=... PGUSER=... npm run test:db        # SQL suite: permissions, brackets (3–14 players, SE/DE), RR, Swiss, disputes, Glicko-2
# UI tests: load demo data into a database called tl_demo, start the local API, run the browser suite
createdb tl_demo && psql -d tl_demo -f tests/supabase_stub.sql -f supabase/schema.sql -f tests/seed_demo.sql
PGDATABASE=tl_demo npm run dev &                # serves the site + a minimal PostgREST stand-in on :8787
node tests/ui.cjs                               # needs Playwright
```
`tests/dev-server.mjs` is a test harness only. Production uses Supabase's real API.

## Project layout
```
index.html, css/style.css      the site shell and styles
js/config.js                   your Supabase URL and anon key
js/app.js                      router, auth, navigation
js/api.js                      all data access
js/ui.js                       shared rendering (match cards, dialogs, escaping)
js/views/*.js                  pages
js/vendor/supabase.js          supabase-js 2.45.4 (UMD build, MIT)
supabase/schema.sql            database, security rules, bracket engine, ratings
tests/                         SQL tests, demo seed, local API stand-in, browser tests
```
