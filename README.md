# Tamer League

Community tournaments and a ranked ladder for Digimon Alysion players. It's a static website (no build step) on a free Supabase backend, with Discord sign-in.

![Home](docs/home.png)

## Features

- **Discord login.** No passwords. Discord shares the name, avatar and email (Supabase always requests the `email` scope). Only the display name is public; the email and Discord ID stay in Supabase's private auth tables, and profile pictures are shown as initials (Discord picture links contain the Discord ID).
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
- **Check-in.** Organizers can open check-in before the start; only players who check in are seeded, the rest are removed when the tournament starts.
- **Match deadlines.** Organizers set a play-by time for the open matches. Overdue matches are flagged for the organizer, who decides the result (no automatic forfeits).
- **Seasons and Hall of Fame.** An admin closes a season once its tournaments are over: the top players by season points get a permanent title on their profile, and the Hall of Fame lists season champions and every tournament's podium.
- **Decks per tournament.** Players enter their deck when they join. It's hidden from other players (database-enforced) until the event ends, then shown in the placements.
- **Admin analytics** (admins only): activity overview, per-player stats (win %, game %, rating trend, titles, disputes, overruled reports, organizer-decided results, main deck), per-tournament stats, and deck usage and win rates.
- **GDPR.** A privacy notice with legal bases, recipients, retention and rights; **Download my data** (JSON) and self-service **account deletion** on the profile (past results stay, anonymized as "Deleted player"); sign-in logs cleaned after 90 days. Pages load nothing from third parties (self-hosted fonts, no Discord pictures, Content Security Policy). What only the operator can do is in [`docs/gdpr.md`](docs/gdpr.md).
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
   Then run each file in [`supabase/migrations/`](supabase/migrations/) the same way, in number order.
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
   Also fill in `PRIVACY_CONTROLLER`, `PRIVACY_CONTACT` and `DATA_REGION` for the privacy notice, and go through the checklist in [`docs/gdpr.md`](docs/gdpr.md).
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
3. Optional: shortly before the start, the organizer opens **check-in** and players click **Check in**.
4. The organizer clicks **Start**. With check-in open, players who didn't check in are removed first. Sign-ups lock and the bracket (or round 1) is generated.
5. Optional: the organizer sets a **deadline** for the open matches each round.
6. Players play in game, then open **My matches** and report the score. When both reports match, the result is confirmed, the bracket advances and ratings update. Swiss rounds pair themselves once every match in the round is done.
7. When the last match is confirmed, the tournament finishes, placements are calculated and season points are awarded.
8. At the end of a season, an admin closes it under **Admin → Seasons** to award the titles.

## Updating an existing site
Code changes go live as soon as they're pushed to `main`. Database changes come as numbered files in `supabase/migrations/`: when a new one appears, paste it into the Supabase SQL Editor and run it once. Each migration is safe to run again, and the website keeps working in the meantime; features that need the migration show "not set up yet" until it has been run.

| Migration | Adds |
|---|---|
| `002_account_deletion.sql` | "Delete my account", hiding deleted players from the ladders |
| `003_decks_and_analytics.sql` | Decks per tournament, Admin tab analytics (run after 002) |
| `004_private_records.sql` | Win/loss records and rating history visible only to the player and admins (run after 003) |
| `005_delete_cancelled_tournaments.sql` | Admins can delete cancelled tournaments in which no games were played (run after 004) |
| `006_checkin_deadlines_seasons.sql` | Check-in, match deadlines, season titles and the Hall of Fame (run after 005) |
| `007_privacy.sql` | Removes stored Discord picture links, "Download my data", fuller account deletion, 90-day sign-in log clean-up (run after 006; see [`docs/gdpr.md`](docs/gdpr.md)) |

## Design notes and limits
- **Results are self-reported.** The game has no public match API that this site uses, so trust comes from two-sided confirmation plus organizer review. Alt accounts can still farm challenge ratings. If that becomes a problem, make challenges unrated by changing `rated` in `create_challenge`.
- **Glicko-2 per match.** Each match is treated as its own rating period (τ = 0.5). The implementation reproduces Glickman's published example (1464.06 / 151.52 / 0.05999); see `tests/test.sql`.
- **Swiss pairing is greedy** (by points, then rating), which is fine at community scale. With very few players and many rounds, rematches can become unavoidable.
- **Confirmed results can't be edited from the site**, because later matches may already depend on them. Fix mistakes in SQL if needed.
- **Pages refresh every 20 s** while a tournament is live. Supabase Realtime isn't wired up.
- **Content Security Policy.** `index.html` only allows connections to this site and `*.supabase.co`. If the Supabase project moves to a custom domain, add it to `connect-src`.
- **Fan-made project.** Avoid using the game's official logos or art unless you have permission.

## Development and tests
You need Postgres 15+ (with `psql`, `createdb` and `dropdb` on your PATH) and Node 18+. The tests run against a local Postgres; a stub stands in for Supabase's `auth` schema, so no Supabase account is needed.

Point the tools at your Postgres with the standard environment variables, e.g. `export PGHOST=localhost PGUSER=postgres` (add `PGPASSWORD` / `PGPORT` if needed). The scripts create and drop their own databases (`tl_test`, `tl_demo`).

```bash
npm install
npx playwright install chromium   # one-time browser download for the UI tests

npm run test:db                   # SQL suite: permissions, brackets (3–14 players, single/double elim),
                                  # round robin, Swiss, disputes, challenges, Glicko-2
```

**Browser tests and local preview.** The UI tests and the dev server use a demo database of fictional players.
```bash
npm run demo:reset                # create tl_demo with demo tournaments, ladder and results
npm run dev                       # terminal 1: site + a minimal Supabase API stand-in on http://localhost:8787
npm run test:ui                   # terminal 2: resets the demo data, then runs the browser suite
```
- Open <http://localhost:8787> to browse the demo as a signed-out visitor. Discord login doesn't work locally; the UI tests sign in as demo players by themselves and save screenshots to `tests/shots/`.
- `test:ui` resets `tl_demo` before running because the test changes data (it creates a tournament, reports matches, resolves a dispute). Run `npm run demo:reset` again if you've clicked around and want the original demo back.
- GitHub Actions runs both suites on every push to `main` (`.github/workflows/test.yml`); see the repository's **Actions** tab.
- `tests/dev-server.mjs` is a test harness only. It implements just the API calls the site makes and trusts unsigned login tokens. Production uses Supabase's real API.

## Project layout
```
index.html, css/style.css      the site shell and styles (img/og.png: the Discord link preview)
css/fonts.css, fonts/          self-hosted fonts (SIL Open Font License), so no visitor data goes to Google
js/config.js                   your Supabase URL and anon key
js/app.js                      router, auth, navigation
js/api.js                      all data access
js/ui.js                       shared rendering (match cards, dialogs, escaping)
js/views/*.js                  pages
js/vendor/supabase.js          supabase-js 2.45.4 (UMD build, MIT)
supabase/schema.sql            database, security rules, bracket engine, ratings (run first)
supabase/migrations/           later database changes, run in number order
js/views/privacy.js            privacy notice
docs/gdpr.md                   operator's GDPR checklist, processing record, request and breach procedures
tests/                         SQL tests, demo seed, local API stand-in, browser tests
```
