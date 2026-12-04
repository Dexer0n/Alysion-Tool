import * as api from '../api.js';
import { esc, player, rating, provisional, fmtDate } from '../ui.js';

export default async function ladder(el, [tab]) {
  const points = tab === 'points';
  const tabs = `<div class="tabs" role="tablist">
    <a role="tab" href="#/ladder" aria-selected="${!points}">Rating</a>
    <a role="tab" href="#/ladder/points" aria-selected="${points}">Season points</a></div>`;

  if (!points) {
    const rows = await api.leaderboard(500);
    const P = await api.profiles(rows.map((r) => r.id));
    el.innerHTML = `<section class="wrap">
      <div class="page-h"><h1>Ladder</h1></div>${tabs}
      <p class="hint">Glicko-2 rating from every confirmed rated match: tournaments and 1v1 challenges.
        A "?" marks a provisional rating (high uncertainty, usually under ~10 games). Ratings drift less certain after weeks of inactivity.
        Win/loss records are private: each player sees their own on their profile.</p>
      ${rows.length ? `<div class="scroll"><table class="tbl num lb">
        <thead><tr><th class="n">#</th><th>Player</th><th class="n">Rating</th><th class="n">±</th><th class="n">Games</th></tr></thead>
        <tbody>${rows.map((r, i) => `<tr>
          <td class="n rk">${i + 1}</td><td>${player(P[r.id])}${r.ign ? ` <span class="muted small">${esc(r.ign)}</span>` : ''}</td>
          <td class="n strong">${rating(r.rating)}${provisional(r.rd) ? '<abbr title="Provisional">?</abbr>' : ''}</td>
          <td class="n muted">${Math.round(r.rd * 2)}</td>
          <td class="n">${r.games}</td></tr>`).join('')}
        </tbody></table></div>
        <p class="hint">"±" is the 95% range: the real skill is very likely within rating ± that number.</p>`
        : '<div class="empty"><p>No rated matches yet. Join a tournament or challenge someone from their profile.</p></div>'}
    </section>`;
    return;
  }

  const [rows, closed] = await Promise.all([api.seasonPoints(), api.seasons()]);
  const C = Object.fromEntries((closed || []).map((s) => [s.name, s]));
  const seasons = [...new Set(rows.map((r) => r.season))].sort((a, b) =>
    a === 'All-time' ? 1 : b === 'All-time' ? -1 : b.localeCompare(a, undefined, { numeric: true }));
  const P = await api.profiles(rows.map((r) => r.user_id));
  const render = (season) => {
    const list = rows.filter((r) => r.season === season).sort((a, b) => b.points - a.points || a.best_placement - b.best_placement);
    const c = C[season];
    const note = c ? `<p class="small"><span class="chip ok">Closed</span> ${esc(fmtDate(c.closed_at, false))}: titles went to the top ${esc(c.top)}.
      <a href="#/hall">Hall of Fame</a></p>` : '';
    return note + (list.length ? `<div class="scroll"><table class="tbl num">
      <thead><tr><th class="n">#</th><th>Player</th><th class="n">Points</th><th class="n">Events</th><th class="n">Best</th></tr></thead>
      <tbody>${list.map((r, i) => `<tr><td class="n rk">${i + 1}</td><td>${player(P[r.user_id])}</td>
        <td class="n strong">${r.points}</td><td class="n">${r.events}</td><td class="n">${r.best_placement ?? '—'}</td></tr>`).join('')}
      </tbody></table></div>` : '<p class="muted">No finished tournaments in this season.</p>');
  };
  el.innerHTML = `<section class="wrap">
    <div class="page-h"><h1>Ladder</h1></div>${tabs}
    <p class="hint">Points come from placements in finished tournaments, using each tournament's own points table. Tournaments without a season tag count under "All-time".</p>
    ${seasons.length ? `<label class="inline">Season <select id="season">${seasons.map((s) => `<option>${esc(s)}</option>`).join('')}</select></label>
      <div id="sp">${render(seasons[0])}</div>`
      : '<div class="empty"><p>No finished tournaments yet.</p></div>'}
  </section>`;
  el.querySelector('#season')?.addEventListener('change', (e) => {
    el.querySelector('#sp').innerHTML = render(e.target.value);
  });
}
