# GDPR record for operators

This file is for whoever runs the site (the **controller** under the GDPR). The code handles what code can.
The items in section 1 can only be done by you. This is a practical record, not legal advice.

## 1. One-time checklist

- [ ] **Name yourself in the privacy notice.** Fill in `PRIVACY_CONTROLLER`, `PRIVACY_CONTACT` and `DATA_REGION` in `js/config.js`.
      Art. 13 requires the notice to say who runs the site and how to reach you. Until you do, admins see a reminder on the Privacy page.
      The file is public, so use a contact you're happy to publish (a Discord handle or a dedicated email).
- [ ] **Run `supabase/migrations/007_privacy.sql`** in the Supabase SQL Editor.
- [ ] **Turn on sign-in log clean-up:** Supabase dashboard → Database → Extensions → enable `pg_cron`, then run `007_privacy.sql` again.
      Check with `select jobname, schedule from cron.job;` (you should see `tl-purge-auth-logs`).
      Until then, the "90 days" retention in the privacy notice isn't enforced.
- [ ] **Check the project's region** in the Supabase dashboard (project settings) and put it in `DATA_REGION`.
      An EU region keeps the database in the EU; otherwise the transfer relies on Supabase's Standard Contractual Clauses.
- [ ] **Data Processing Addendum with Supabase** (Art. 28). Supabase's DPA is at <https://supabase.com/legal/dpa> and includes the
      EU Standard Contractual Clauses. Check in your Supabase organization settings, or ask Supabase, whether your plan needs a signed copy.
- [ ] **Check that the database may read and clean Supabase's sign-in tables.** Run this in the SQL Editor; every column should be `true`:
      ```sql
      select has_table_privilege('auth.audit_log_entries', 'DELETE') as clean_sign_in_log,
             has_table_privilege('auth.audit_log_entries', 'SELECT') as export_sign_in_log,
             has_table_privilege('auth.sessions', 'SELECT')          as export_sessions,
             has_table_privilege('auth.identities', 'SELECT')        as export_linked_accounts;
      ```
      Account deletion and *Download my data* skip a table they aren't allowed to use rather than fail. If a column is `false`, the
      notice promises more than the site does for that table. Handle that part by hand (section 4), or ask Supabase support.
- [ ] **Test your own export:** sign in, open your profile, *Download my data*. The `login`, `linked_accounts`, `signed_in_sessions`
      and `sign_in_log` parts should contain data, not "not available".
- [ ] **Two-factor authentication** on the accounts that can reach the data: your Supabase account, your GitHub account, and the Discord
      accounts of everyone with the admin role (Art. 32).
- [ ] **Link the privacy notice** in your Discord server, e.g. in the rules channel: `https://dexer0n.github.io/Alysion-Tool/#/privacy`.

## 2. Record of processing activities (Art. 30)

| | |
|---|---|
| Controller | As in `PRIVACY_CONTROLLER` / `PRIVACY_CONTACT` |
| Purposes | Accounts and sign-in; running tournaments, challenges, ratings and seasons; publishing results; fair play and moderation; security |
| Data subjects | Players, organizers and admins of the community; site visitors (IP addresses in hosting logs) |
| Personal data | Discord account ID, username, display name, profile picture link, email address (login data, private); display name, in-game name, decks, registrations, check-ins, match results and score reports, ratings and rating history, placements, season points, titles (site data); session and sign-in records with IP address and browser (security data) |
| Special categories | None collected. Free-text fields (names, decks, tournament descriptions) shouldn't be used for them. |
| Recipients | The public (results, ratings, display names); site admins (records, statistics, early decks); processors below |
| Processors | Supabase Inc. (database, sign-in; DPA with SCCs). GitHub Inc. (serves the website files; logs visitor IPs for security). Discord Inc. is an independent controller for the sign-in itself. |
| Transfers outside the EU | To the US: Supabase (SCCs in its DPA; the database itself sits in `DATA_REGION`), GitHub, Discord |
| Retention | See the privacy notice: login data until account deletion; sign-in log 90 days; results kept, anonymized after deletion |
| Security measures | Row-level security and permission-checked database functions; no secret keys in the website; HTTPS; Content Security Policy; nothing loaded from third parties; private records and decks enforced in the database |

## 3. Legal bases and the legitimate-interest balance

- **Art. 6(1)(b), contract:** the account and the tournaments a player signs up for. Brackets, results and ratings are the service itself.
- **Art. 6(1)(f), legitimate interests:**
  - *Public results and ladder.* Interest: an open competition that anyone can check, which also deters fake results.
    Impact: low. Only a display name the player chooses, plus game results; no contact details or pictures.
    Players expect this when they join a public tournament, and they can change their name or delete their account.
  - *Keeping anonymized results after deletion.* Interest: finished brackets and every other player's rating are computed from those
    results; removing them would change other people's data. The name, login, email and Discord ID are deleted.
    Residual risk: people who were there may remember who placed where; that can't be undone by any system.
    Someone who objects (Art. 21) gets an individual answer.
  - *Admin statistics and private records:* fair play, settling disputes, spotting abuse. Visible to admins only.
  - *Security logs:* protecting accounts; kept 90 days.
- **Email address:** Supabase's Discord sign-in always requests it, so it's collected but never used or shown.
  It's disclosed in the notice, included in the export and deleted with the account.
- **Profiling (Art. 21, 22):** the rating evaluates game performance. It's used for seeding and the ladder only,
  with no legal or similarly significant effects, so Art. 22 doesn't apply; players can still object.

## 4. Handling requests (answer within one month, Art. 12(3))

Most requests are self-service: **Download my data** (Art. 15, 20) and **Delete account** (Art. 17) on the player's profile,
and the profile form for corrections (Art. 16). For everything else, run these in the Supabase SQL Editor:

```sql
-- find the person (by email or Discord ID)
select id, email, created_at from auth.users
 where email = 'person@example.com' or raw_user_meta_data ->> 'provider_id' = '123456789012345678';

select public.export_account('<user id>');   -- copy of their data, as JSON: send it to them
select public.erase_account('<user id>');    -- delete the account, same as "Delete account"
```

- **Verify identity first.** Ask the person to message you from the Discord account or email on file. Never send data to anyone else.
- **Wrong results:** a confirmed result can't be edited from the site. Fix it in SQL with care, because later matches and ratings depend on it.
- **Objection to public listing, or to keeping anonymized results:** weigh it against section 3. If you agree, deleting the account is
  usually the remedy. Removing past results would change other players' ratings, so explain if you keep them.
- Keep a short note of each request: date, what was asked, what you did, and when.

## 5. Data breaches (Art. 33, 34)

A breach is any unauthorized access to, change to or loss of personal data, for example a leaked database password,
`service_role` key or admin account.

1. **Contain it:** rotate the Supabase database password and API keys (dashboard → project settings), reset the Discord client secret,
   remove the admin role from compromised accounts, and sign everyone out if needed (`delete from auth.sessions;`).
2. **Assess it:** what data, how many people, and since when.
3. **Within 72 hours** of finding out, notify the data protection authority of your country unless the breach is unlikely to put people at risk.
   For example, a leaked email list counts; a leaked anon key doesn't, because it's public by design.
4. **Tell the affected players** without undue delay if the risk to them is high.
5. **Write it down**, even if you didn't notify anyone (Art. 33(5)).

## 6. Keep this up to date

When you add a feature that stores new personal data, update the privacy notice (`js/views/privacy.js`, including the date at the top),
this file, and the export (`export_account` in the migrations).
