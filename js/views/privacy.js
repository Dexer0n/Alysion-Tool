import { esc } from '../ui.js';
import { isAdmin } from '../app.js';

const UPDATED = '5 December 2026';

export default async function privacy(el, _p, { state }) {
  const cfg = window.TL_CONFIG || {};
  const site = cfg.SITE_NAME || 'Tamer League';
  const controller = (cfg.PRIVACY_CONTROLLER || '').trim();
  const contact = (cfg.PRIVACY_CONTACT || '').trim();
  const region = (cfg.DATA_REGION || '').trim();
  const missing = [!controller && 'PRIVACY_CONTROLLER', !contact && 'PRIVACY_CONTACT', !region && 'DATA_REGION'].filter(Boolean);
  const ask = contact ? esc(contact) : 'the admins in the community\'s Discord server';

  el.innerHTML = `<section class="wrap narrow prose">
    <div class="page-h"><h1>Privacy notice</h1></div>
    <p class="lead-s">What ${esc(site)} stores about you, why, who can see it, how long it's kept, and your rights under the GDPR.</p>
    <p class="small muted">Last updated ${UPDATED}.</p>

    ${isAdmin() && missing.length ? `<div class="panel warn-box"><strong>Admin: this notice is incomplete.</strong>
      Fill in ${missing.map((m) => `<code>${m}</code>`).join(', ')} in <code>js/config.js</code>.
      The GDPR requires the notice to name who runs the site and how to contact them (Art. 13). Only admins see this box.</div>` : ''}

    <h2>Who is responsible</h2>
    <p>${controller ? `${esc(controller)} runs this site and decides how its data is used (the "controller" under the GDPR).`
      : 'The admins of this community run this site and decide how its data is used (the "controller" under the GDPR).'}
      For anything about your data, contact ${ask}.</p>

    <h2>What is stored</h2>
    <ul>
      <li><strong>From Discord, when you sign in:</strong> your Discord account ID, username, display name, profile picture link and email address.
        Our sign-in provider (Supabase) always asks Discord for the email. The site doesn't use it, show it or send you email.
        The profile picture is not shown anywhere on the site.</li>
      <li><strong>What you enter:</strong> your display name (it starts as your Discord display name; you can change it), your in-game name if you add one,
        and the deck you name for a tournament.</li>
      <li><strong>Your activity:</strong> tournaments you join or organize, check-ins, match results and the scores you report, your rating and its history,
        placements, season points and titles.</li>
      <li><strong>Technical data:</strong> for each signed-in device, Supabase keeps the time, IP address and browser of the session, plus a sign-in log
        with times and IP addresses. Supabase and GitHub (which serves the website) also keep short-lived server logs that include IP addresses.</li>
    </ul>

    <h2>Why, and on what legal basis</h2>
    <table class="tbl">
      <thead><tr><th>Purpose</th><th>Legal basis (GDPR)</th></tr></thead>
      <tbody>
        <tr><td>Your account and sign-in</td><td>Art. 6(1)(b): needed to give you the account you ask for. The email comes with Discord sign-in through Supabase.</td></tr>
        <tr><td>Running tournaments, challenges, ratings and season points</td><td>Art. 6(1)(b): the service you sign up for.</td></tr>
        <tr><td>Publishing brackets, standings, the ladder and the Hall of Fame</td><td>Art. 6(1)(f): the legitimate interest of players and the community in an open competition whose results anyone can check.</td></tr>
        <tr><td>Fair play: settling disputes, admin statistics, spotting abuse</td><td>Art. 6(1)(f): keeping results fair and the community safe.</td></tr>
        <tr><td>Security of accounts and the site (sign-in records, server logs)</td><td>Art. 6(1)(f): protecting accounts and the service.</td></tr>
      </tbody>
    </table>
    <p>Nothing is based on consent, sold or used for advertising.</p>

    <h2>Who can see it</h2>
    <table class="tbl">
      <thead><tr><th>Data</th><th>Visible to</th></tr></thead>
      <tbody>
        <tr><td>Display name, in-game name, ratings, brackets, standings, placements, season points and titles</td><td>Everyone, including visitors who aren't signed in. That's how brackets and the ladder work.</td></tr>
        <tr><td>Your overall win/loss record, rating history and match list on your profile</td><td>You and the site admins. Individual results still appear in the public brackets they belong to.</td></tr>
        <tr><td>Your deck in a tournament</td><td>You and the site admins while the tournament runs; everyone once it has finished.</td></tr>
        <tr><td>Activity statistics (win rates, disputes, results set by organizers, last activity)</td><td>Site admins, in the Admin tab.</td></tr>
        <tr><td>Email address, Discord account ID, sign-in records</td><td>Nobody on the site. Only the people who administer the database (the controller above) can see them.</td></tr>
      </tbody>
    </table>
    <p class="small">Organizers manage the tournaments they host (registrations, check-in, results). Admins are community members given that role on this site.</p>

    <h2>Service providers</h2>
    <ul>
      <li><strong>Supabase</strong> (Supabase Inc., USA) hosts the database and the sign-in${region ? `, in ${esc(region)}` : ''}.
        It processes data only on our behalf, under its Data Processing Addendum.</li>
      <li><strong>GitHub Pages</strong> (GitHub Inc., USA) serves the website files. GitHub logs visitors' IP addresses for security, as described in its privacy statement.</li>
      <li><strong>Discord</strong> (Discord Inc., USA) confirms who you are when you sign in. Your Discord account itself is covered by Discord's privacy policy.</li>
    </ul>
    <p>These are US companies, so data can be transferred to the United States. Supabase's Data Processing Addendum uses the European Commission's
      Standard Contractual Clauses for such transfers; GitHub and Discord cover transfers in their own privacy terms.
      The pages load nothing else from other sites: no analytics, ads, trackers, external fonts or images.</p>

    <h2>How long it's kept</h2>
    <table class="tbl">
      <thead><tr><th>Data</th><th>Kept</th></tr></thead>
      <tbody>
        <tr><td>Login data: Discord ID, email, Discord profile data, signed-in sessions</td><td>Until you delete your account (sessions end when you sign out).</td></tr>
        <tr><td>Sign-in log (times, IP addresses)</td><td>90 days, and deleted with your account.</td></tr>
        <tr><td>Display name and in-game name</td><td>Until you change them or delete your account.</td></tr>
        <tr><td>Registrations for tournaments that haven't started, decks of tournaments that didn't finish</td><td>Deleted with your account.</td></tr>
        <tr><td>Results, ratings, rating history, placements, titles, decks of finished tournaments</td><td>As long as the site runs: brackets and other players' ratings depend on them. After you delete your account they're kept without your name.</td></tr>
        <tr><td>Server logs at Supabase and GitHub</td><td>A short time set by those providers (on Supabase's free plan, about a day).</td></tr>
      </tbody>
    </table>

    <h2>Cookies and browser storage</h2>
    <p>The site sets no cookies. It keeps your login session (and, while you sign in, a one-time code) in your browser's local storage, which is
      strictly necessary for signing in, so no consent banner is needed. Signing out removes it. While you sign in, your browser briefly visits
      Supabase and Discord, which may set their own cookies there (for example a short-lived Cloudflare security cookie on Supabase's sign-in page).</p>

    <h2>Your rights</h2>
    <ul>
      <li><strong>Access and portability (Art. 15, 20):</strong> <em>Download my data</em> on your profile gives you a copy of everything stored about you,
        including your login details and sign-in log, as a JSON file.</li>
      <li><strong>Correction (Art. 16):</strong> change your display name and in-game name on your profile. For a wrong result, ask the tournament's organizer or an admin.</li>
      <li><strong>Deletion (Art. 17):</strong> <em>Delete account</em> on your profile (details below).</li>
      <li><strong>Objection and restriction (Art. 21, 18):</strong> you can object to processing based on legitimate interests, including the public listing
        and your rating (which is profiling: it evaluates your game performance), or ask us to restrict processing. Contact ${ask}.</li>
      <li><strong>Complaint (Art. 77):</strong> you can complain to a data protection authority, in particular in the EU or EEA country where you live or work.</li>
    </ul>
    <p>We answer requests within one month. If you can't sign in any more (for example, you lost your Discord account), contact ${ask}:
      we can send you your data or delete your account for you.</p>

    <h2>Deleting your account</h2>
    <p>Open your profile and use <strong>Delete account</strong>. This immediately:</p>
    <ul>
      <li>deletes your login: email address, Discord account ID and profile data, sessions and sign-in log</li>
      <li>removes your display name and in-game name; your profile shows as "Deleted player"</li>
      <li>removes you from tournaments that haven't started, deletes your decks of tournaments that didn't finish, and cancels your open challenges</li>
      <li>hides you from the ladders</li>
    </ul>
    <p>Results of matches you played, your rating history, placements, titles and the decks you played in finished tournaments are kept without your name,
      because finished brackets and other players' ratings depend on them. If you object to that, contact ${ask} and we'll look at your case.
      You can't delete your account while you're playing in a live tournament; do it once the tournament has finished, or ask an admin.</p>
    <p>Signing in again later creates a new, empty account.</p>
    ${state.me ? `<p><a class="btn" href="#/p/${esc(state.me.id)}">Go to my profile</a></p>` : ''}

    <h2>Automated decisions</h2>
    <p>Ratings are calculated automatically (Glicko-2) from confirmed results and are used for the ladder and for seeding. No decision with legal or similarly significant effects
      is made automatically (Art. 22).</p>

    <h2>Other points</h2>
    <ul>
      <li>You need a Discord account to sign in and take part, so you need to be old enough to use Discord where you live. Browsing needs no account.
        Your in-game name and deck are optional.</li>
      <li>Security: the database enforces who can read and change what, the site is served over HTTPS, and no secret keys are in the website code.</li>
      <li>If this notice changes, the date at the top changes too.</li>
    </ul>
  </section>`;
}
