import * as api from '../api.js';
import { esc, FORMATS, badge, fmtDate, player, rating, provisional } from '../ui.js';
import { isOrganizer } from '../app.js';

export function tournamentCard(t, count) {
  const cap = t.max_players ? `${count || 0}/${t.max_players}` : `${count || 0}`;
  return `<a class="tc" href="#/t/${t.id}">
    <div class="tc-top">${badge(t.status)}${t.season ? `<span class="chip">${esc(t.season)}</span>` : ''}</div>
    <h3>${esc(t.name)}</h3>
    <p class="muted small">${esc(FORMATS[t.format])} · Bo${t.best_of}${t.rated ? '' : ' · unrated'}</p>
    <div class="tc-foot"><span>${cap} players</span><span>${t.starts_at ? esc(fmtDate(t.starts_at)) : ''}</span></div>
  </a>`;
}

export default async function home(el, _p, { state }) {
  const cfg = window.TL_CONFIG;
  const [live, top, recent] = await Promise.all([
    api.tournaments(['registration', 'in_progress'], 6),
    api.leaderboard(8),
    api.recentResults(6),
  ]);
  const counts = await api.participantCounts(live.map((t) => t.id));
  const P = await api.profiles([...top.map((r) => r.id), ...recent.flatMap((m) => [m.p1, m.p2])]);

  el.innerHTML = `
  <section class="hero">
    <div class="wrap hero-in">
      <div class="hero-text">
        <h1>${esc(cfg.SITE_NAME)}</h1>
        <p class="lead">${esc(cfg.TAGLINE)}</p>
        <p>Sign in with Discord, join brackets run by community organizers, and climb a Glicko-2 ladder that counts every confirmed match.</p>
        <div class="row">
          <a class="btn pri" href="#/tournaments">Browse tournaments</a>
          ${isOrganizer() ? '<a class="btn" href="#/tournaments/new">Host a tournament</a>' : '<a class="btn" href="#/ladder">See the ladder</a>'}
        </div>
      </div>
      <div class="podium" aria-label="Top three on the ladder">
        ${[1, 0, 2].map((i) => {
          const r = top[i];
          return `<div class="pod pod-${i + 1}">
            ${r ? `<a href="#/p/${esc(r.id)}" class="pod-p">${player(P[r.id], { size: 44, link: false })}</a>
            <span class="pod-r">${rating(r.rating)}</span>` : '<span class="muted small">Open spot</span>'}
            <div class="pod-b"><span>${i + 1}</span></div></div>`;
        }).join('')}
      </div>
    </div>
  </section>

  <section class="wrap">
    <div class="sec-h"><h2>Open and live</h2><a href="#/tournaments">All tournaments</a></div>
    ${live.length ? `<div class="grid-cards">${live.map((t) => tournamentCard(t, counts[t.id])).join('')}</div>`
      : `<div class="empty small"><p>No tournaments open right now.</p>${isOrganizer() ? '<a class="btn" href="#/tournaments/new">Create one</a>' : ''}</div>`}
  </section>

  <section class="wrap two">
    <div>
      <div class="sec-h"><h2>Ladder</h2><a href="#/ladder">Full ladder</a></div>
      ${top.length ? `<ol class="mini-lb">${top.map((r, i) => `<li><span class="rk">${i + 1}</span>${player(P[r.id])}
        <span class="r">${rating(r.rating)}${provisional(r.rd) ? '<abbr title="Provisional: few games played">?</abbr>' : ''}</span></li>`).join('')}</ol>`
        : '<p class="muted">No rated matches yet.</p>'}
    </div>
    <div>
      <div class="sec-h"><h2>Recent results</h2></div>
      ${recent.length ? `<ul class="results">${recent.map((m) => {
        const w = m.winner === m.p1 ? [m.p1, m.p1_score, m.p2, m.p2_score] : [m.p2, m.p2_score, m.p1, m.p1_score];
        return `<li>${player(P[w[0]], { size: 22 })}<span class="score">${esc(w[1])}–${esc(w[3])}</span>${player(P[w[2]], { size: 22 })}
          <span class="when muted small">${esc(fmtDate(m.completed_at))}</span></li>`;
      }).join('')}</ul>` : '<p class="muted">Results appear here once matches are confirmed.</p>'}
    </div>
  </section>
  ${state.me ? '' : `<section class="wrap"><div class="cta"><h2>New here?</h2>
    <p>Sign in with your Discord account. No password. Other players see your display name (your Discord name to start with; you can change it).
      <a href="#/privacy">How your data is used</a></p></div></section>`}`;
}
