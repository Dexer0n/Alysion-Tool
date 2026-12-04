import * as api from '../api.js';
import { esc, player, ordinal, fmtDate } from '../ui.js';

export default async function hall(el) {
  const [seasons, awards, podiums] = await Promise.all([api.seasons(), api.seasonAwards(), api.podiums(100)]);
  const tids = podiums.map((x) => x.t.id);
  const [decks, P] = await Promise.all([
    api.decksOf(tids),
    api.profiles([...(awards || []).map((a) => a.user_id), ...podiums.flatMap((x) => x.top.map((r) => r.user_id))]),
  ]);
  const deck = (tid, uid) => {
    const d = (decks || []).find((r) => r.tournament_id === tid && r.user_id === uid);
    return d ? ` <span class="deck">${esc(d.deck)}</span>` : '';
  };

  // season titles, newest season first
  const seasonCards = (seasons || []).map((s) => {
    const list = (awards || []).filter((a) => a.season === s.name).sort((a, b) => a.place - b.place || b.points - a.points);
    return `<div class="panel hof-season"><div class="sec-h"><h3>${esc(s.name)}</h3>
        <span class="muted small">Closed ${esc(fmtDate(s.closed_at, false))}</span></div>
      <ol class="placements">${list.map((a) => `<li class="pl-${a.place <= 3 ? a.place : 'n'}"><span class="place">${ordinal(a.place)}</span>
        ${player(P[a.user_id])}<span class="pts">${esc(a.points)} pts</span></li>`).join('')}</ol></div>`;
  }).join('');

  // most tournament wins
  const wins = {};
  podiums.forEach((x) => x.top.filter((r) => r.placement === 1).forEach((r) => { wins[r.user_id] = (wins[r.user_id] || 0) + 1; }));
  const most = Object.entries(wins).sort((a, b) => b[1] - a[1]).slice(0, 10);

  el.innerHTML = `<section class="wrap">
    <div class="page-h"><h1>Hall of Fame</h1></div>
    <p class="hint">Season champions are crowned when an admin closes a season: the top players by season points get a permanent title on their profile.</p>
    ${seasons === null ? '' : `<div class="sec-h"><h2>Season champions</h2></div>
      ${seasonCards ? `<div class="grid-cards hof">${seasonCards}</div>` : '<p class="muted">No season has been closed yet.</p>'}`}

    <div class="sec-h"><h2>Tournament winners</h2></div>
    ${podiums.length ? `<div class="scroll"><table class="tbl stack hof-t">
      <thead><tr><th>Tournament</th><th>Champion</th><th>2nd</th><th>3rd</th><th>Date</th></tr></thead>
      <tbody>${podiums.map(({ t, top }) => {
        const at = (n) => top.filter((r) => r.placement === n).map((r) => player(P[r.user_id], { size: 22 }) + (n === 1 ? deck(t.id, r.user_id) : '')).join(' ') || '—';
        return `<tr><td><a href="#/t/${t.id}">${esc(t.name)}</a>${t.season ? ` <span class="chip">${esc(t.season)}</span>` : ''}</td>
          <td class="strong">${at(1)}</td><td>${at(2)}</td><td>${at(3)}</td>
          <td class="muted small">${esc(fmtDate(t.completed_at, false))}</td></tr>`;
      }).join('')}</tbody></table></div>` : '<p class="muted">No finished tournaments yet.</p>'}

    ${most.length ? `<div class="sec-h"><h2>Most tournament wins</h2></div>
      <ol class="results">${most.map(([uid, n]) => `<li><span class="place">${n}×</span>${player(P[uid])}</li>`).join('')}</ol>` : ''}
  </section>`;
}
