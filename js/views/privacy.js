import { esc } from '../ui.js';

export default async function privacy(el, _p, { state }) {
  const site = window.TL_CONFIG?.SITE_NAME || 'Tamer League';
  el.innerHTML = `<section class="wrap narrow prose">
    <div class="page-h"><h1>Privacy</h1></div>
    <p class="lead-s">What ${esc(site)} stores about you, who can see it, and how to delete it.</p>

    <h2>What is stored</h2>
    <ul>
      <li><strong>From Discord, when you sign in:</strong> your display name, a link to your avatar, your Discord account ID and your email address.
        Discord login through our provider (Supabase) always asks Discord for the email; this site does not use it for anything else.</li>
      <li><strong>What you add:</strong> your in-game name, if you enter one, and the deck you play in each tournament.</li>
      <li><strong>Your activity:</strong> tournaments you join, match results and score reports, your ladder rating and its history.</li>
      <li><strong>In your browser:</strong> your login session is kept in your browser's local storage so you stay signed in. There are no ads and no third-party tracking or analytics scripts.</li>
    </ul>

    <h2>Who can see it</h2>
    <table class="tbl">
      <thead><tr><th>Data</th><th>Visible to</th></tr></thead>
      <tbody>
        <tr><td>Display name, avatar, in-game name, ratings, tournament brackets, standings and placements</td><td>Everyone, including visitors who aren't signed in. That's how brackets and the ladder work.</td></tr>
        <tr><td>Your overall win/loss record, rating history and match list on your profile</td><td>You and the site admins. Individual results still appear in the public brackets they belong to.</td></tr>
        <tr><td>Your deck in a tournament</td><td>You and the site admins while the tournament runs; everyone once it has finished.</td></tr>
        <tr><td>Activity statistics (win rates, disputes, results set by organizers, last activity)</td><td>Site admins, in the Admin tab. The underlying results are public; admins see them summed up per player.</td></tr>
        <tr><td>Email address, Discord account ID</td><td>Not shown on the site and not available through its public data. Only the people who administer the site's database can see them.</td></tr>
      </tbody>
    </table>
    <p>Nothing is sold or shared. The site runs on these services, which process data on its behalf:
      <strong>Supabase</strong> (database and login), <strong>GitHub Pages</strong> (serves the website),
      <strong>Discord</strong> (sign-in) and <strong>Google Fonts</strong> (loads the fonts, so Google sees your IP address).</p>

    <h2>Deleting your account</h2>
    <p>Open your profile and use <strong>Delete account</strong>. This immediately:</p>
    <ul>
      <li>deletes your login, including your email address and the link to your Discord account</li>
      <li>removes your name, avatar and in-game name; your profile shows as "Deleted player"</li>
      <li>removes you from tournaments that haven't started and cancels your open challenges</li>
      <li>hides you from the ladders</li>
    </ul>
    <p>Past match results, rating history and the decks you played in finished tournaments are kept, without your name, so finished brackets and other players' ratings stay correct.
      You can't delete your account while you're playing in a live tournament.</p>
    <p>Signing in again later creates a new, empty account.</p>
    ${state.me ? `<p><a class="btn" href="#/p/${esc(state.me.id)}">Go to my profile</a></p>` : ''}

    <h2>Questions</h2>
    <p>Ask one of the admins in the community Discord.</p>
  </section>`;
}
