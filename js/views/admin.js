import * as api from '../api.js';
import { esc, player, toast, fail, fmtDate, badge, FORMATS, rating, openDialog } from '../ui.js';
import { isAdmin, refresh } from '../app.js';

// value = what the database stores (lowercase), label = what people see
const ROLES = [['player', 'Player'], ['organizer', 'Organizer'], ['admin', 'Admin']];
const TABS = [['overview', 'Overview'], ['players', 'Players'], ['tournaments', 'Tournaments'], ['decks', 'Decks'], ['seasons', 'Seasons'], ['roles', 'Roles']];

// 'YYYY-MM-DD' as a local date (new Date('YYYY-MM-DD') would be UTC and can shift a day)
const weekLabel = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};
const pct = (a, n) => (n ? `${Math.round((100 * a) / n)}%` : '—');
const signed = (x) => (Math.round(x) > 0 ? `+${Math.round(x)}` : `${Math.round(x)}`);
function duration(from, to) {
  if (!from) return '—';
  const h = (new Date(to || Date.now()) - new Date(from)) / 36e5;
  return h < 48 ? `${Math.max(1, Math.round(h))} h` : `${Math.round(h / 24)} d`;
}
const notInstalled = `<div class="empty"><h2>Analytics not set up yet</h2>
  <p>Run <code>supabase/migrations/003_decks_and_analytics.sql</code> in the Supabase SQL Editor, then reload.</p></div>`;

/**
 * Sortable table. cols: [{ key, label, num, html(row), val(row), title }]
 * Renders into `box`; clicking a header sorts by it (again to flip). sortKey null keeps the given order.
 */
function sortable(box, cols, rows, sortKey, filter = () => true) {
  let key = sortKey, dir = -1;
  const render = () => {
    const col = cols.find((c) => c.key === key);
    const val = col?.val || ((r) => r[key]);
    const list = !col ? rows.filter(filter) : rows.filter(filter).sort((a, b) => {
      const x = val(a), y = val(b);
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      return (typeof x === 'string' ? x.localeCompare(y) : x - y) * dir;
    });
    box.innerHTML = `<div class="scroll"><table class="tbl num an">
      <thead><tr>${cols.map((c) => `<th class="${c.num ? 'n' : ''}"${c.title ? ` title="${esc(c.title)}"` : ''}
        aria-sort="${c.key === key ? (dir < 0 ? 'descending' : 'ascending') : 'none'}">
        <button class="th-btn" data-k="${c.key}">${esc(c.label)}${c.key === key ? (dir < 0 ? ' ↓' : ' ↑') : ''}</button></th>`).join('')}</tr></thead>
      <tbody>${list.length ? list.map((r) => `<tr>${cols.map((c) => `<td class="${c.num ? 'n' : ''}">${c.html(r)}</td>`).join('')}</tr>`).join('')
        : `<tr><td colspan="${cols.length}" class="muted">Nothing to show yet.</td></tr>`}</tbody></table></div>`;
    box.querySelectorAll('.th-btn').forEach((b) => b.addEventListener('click', () => {
      if (key === b.dataset.k) dir = -dir; else { key = b.dataset.k; dir = cols.find((c) => c.key === key).num ? -1 : 1; }
      render();
    }));
  };
  render();
  return render;
}

// ---- tabs --------------------------------------------------------------------

async function overview(box) {
  const o = await api.rpc('admin_overview').catch(() => null);
  if (!o) { box.innerHTML = notInstalled; return; }
  const t = o.tournaments || {};
  const tiles = [
    ['Players', o.players, `${o.new_players_30d} new in 30 days`],
    ['Active players', o.active_players_30d, 'played a match in 30 days'],
    ['Matches', o.matches_30d, `last 30 days · ${o.matches_7d} in 7 days`],
    ['All-time matches', o.matches_total, `${o.challenges_total} were challenges`],
    ['Open disputes', o.open_disputes, o.open_disputes ? 'need an organizer' : 'none waiting'],
    ['Organizer-decided', pct(o.organizer_decided, o.matches_total), `${o.organizer_decided} result${o.organizer_decided === 1 ? '' : 's'} set by an organizer`],
  ];
  const max = Math.max(1, ...o.weekly.map((w) => w.matches));
  box.innerHTML = `<div class="tiles">${tiles.map(([k, v, s]) => `<div class="tile"><span class="k">${esc(k)}</span>
      <span class="v">${esc(v ?? 0)}</span><span class="s">${esc(s)}</span></div>`).join('')}</div>
    <div class="two">
      <div class="panel"><h3>Matches per week</h3>
        <div class="bars">${o.weekly.map((w) => `<div class="bar-row"><span class="bl">${esc(weekLabel(w.week))}</span>
          <span class="bt"><span class="bf" style="width:${(100 * w.matches) / max}%"></span></span>
          <span class="bv">${esc(w.matches)}</span><span class="bn muted small">${w.new_players ? `+${esc(w.new_players)} new` : ''}</span></div>`).join('')}</div></div>
      <div class="panel"><h3>Tournaments</h3>
        <ul class="kv">
          <li><span>Open for sign-up</span><strong>${esc(t.registration || 0)}</strong></li>
          <li><span>Live</span><strong>${esc(t.in_progress || 0)}</strong></li>
          <li><span>Finished</span><strong>${esc(t.completed || 0)}</strong></li>
          <li><span>Cancelled</span><strong>${esc(t.cancelled || 0)}</strong></li>
          <li><span>Average players per event</span><strong>${esc(o.avg_players ?? '—')}</strong></li>
        </ul></div>
    </div>`;
}

async function players(box) {
  const rows = await api.rpc('admin_player_stats').catch(() => null);
  if (!rows) { box.innerHTML = notInstalled; return; }
  const P = await api.profiles(rows.map((r) => r.user_id));
  rows.forEach((r) => { r.name = P[r.user_id]?.username || ''; r.games = r.game_wins + r.game_losses; });
  box.innerHTML = `<input id="pq" type="search" placeholder="Search players" aria-label="Search players"><div id="pt"></div>
    <p class="hint"><strong>Disputes</strong>: matches where the two players' reports differed.
      <strong>Overruled</strong>: completed matches where this player's own report didn't match the final result; repeated cases are worth a look.
      <strong>Org-decided</strong>: results set by an organizer (disputes, no-shows, forfeits). Win % counts all completed matches, rated or not.</p>`;
  let q = '';
  const render = sortable(box.querySelector('#pt'), [
    { key: 'name', label: 'Player', html: (r) => player(P[r.user_id], { size: 22 }) },
    { key: 'rating', label: 'Rating', num: true, html: (r) => `${rating(r.rating)}${r.rating_30d ? ` <span class="small ${r.rating_30d > 0 ? 'up' : 'down'}">${signed(r.rating_30d)}</span>` : ''}`, title: 'Ladder rating, change over the last 30 days' },
    { key: 'matches', label: 'Matches', num: true, html: (r) => esc(r.matches) },
    { key: 'winp', label: 'Win %', num: true, val: (r) => (r.matches ? r.wins / r.matches : null), html: (r) => `${pct(r.wins, r.matches)} <span class="muted small">${r.wins}–${r.losses}</span>` },
    { key: 'gamep', label: 'Game %', num: true, val: (r) => (r.games ? r.game_wins / r.games : null), html: (r) => pct(r.game_wins, r.games), title: 'Share of individual games won' },
    { key: 'finished', label: 'Events', num: true, html: (r) => `${esc(r.finished)}${r.tournaments > r.finished ? ` <span class="muted small">+${r.tournaments - r.finished}</span>` : ''}`, title: 'Finished tournaments (+ upcoming or live)' },
    { key: 'titles', label: 'Titles', num: true, html: (r) => esc(r.titles) },
    { key: 'best_placement', label: 'Best', num: true, val: (r) => (r.best_placement == null ? null : -r.best_placement), html: (r) => esc(r.best_placement ?? '—') },
    { key: 'disputes', label: 'Disputes', num: true, html: (r) => esc(r.disputes) },
    { key: 'overruled', label: 'Overruled', num: true, html: (r) => `<span class="${r.overruled >= 2 ? 'warn strong' : ''}">${esc(r.overruled)}</span>` },
    { key: 'organizer_decided', label: 'Org-decided', num: true, html: (r) => esc(r.organizer_decided) },
    { key: 'last_active', label: 'Last active', num: true, val: (r) => new Date(r.last_active).getTime(), html: (r) => `<span class="small">${esc(fmtDate(r.last_active, false))}</span>` },
    { key: 'main_deck', label: 'Main deck', html: (r) => (r.main_deck ? esc(r.main_deck) : '<span class="muted">—</span>') },
  ], rows, 'rating', (r) => !q || r.name.toLowerCase().includes(q));
  box.querySelector('#pq').addEventListener('input', (e) => { q = e.target.value.trim().toLowerCase(); render(); });
}

async function tournaments(box) {
  const rows = await api.rpc('admin_tournament_stats').catch(() => null);
  if (!rows) { box.innerHTML = notInstalled; return; }
  const P = await api.profiles(rows.flatMap((r) => [r.winner, r.organizer_id]));
  sortable(box, [
    { key: 'name', label: 'Tournament', html: (r) => `<a href="#/t/${r.id}">${esc(r.name)}</a>${r.season ? ` <span class="muted small">${esc(r.season)}</span>` : ''}` },
    { key: 'format', label: 'Format', html: (r) => `<span class="small">${esc(FORMATS[r.format])}</span>` },
    { key: 'status', label: 'Status', html: (r) => badge(r.status) },
    { key: 'players', label: 'Players', num: true, html: (r) => esc(r.players) },
    { key: 'decks_declared', label: 'Decks', num: true, val: (r) => (r.players ? r.decks_declared / r.players : null), html: (r) => `${esc(r.decks_declared)}/${esc(r.players)}`, title: 'Players who entered a deck' },
    { key: 'matches_played', label: 'Matches', num: true, html: (r) => `${esc(r.matches_played)}${r.open_matches ? ` <span class="muted small">+${esc(r.open_matches)} open</span>` : ''}` },
    { key: 'byes', label: 'Byes', num: true, html: (r) => esc(r.byes) },
    { key: 'disputes', label: 'Disputes', num: true, html: (r) => esc(r.disputes) },
    { key: 'organizer_decided', label: 'Org-decided', num: true, html: (r) => esc(r.organizer_decided) },
    { key: 'duration', label: 'Duration', num: true, val: (r) => (r.started_at ? new Date(r.completed_at || Date.now()) - new Date(r.started_at) : null), html: (r) => duration(r.started_at, r.completed_at), title: 'From start to last result (still running: until now)' },
    { key: 'winner', label: 'Winner', val: (r) => P[r.winner]?.username || null, html: (r) => (r.winner ? player(P[r.winner], { size: 20 }) : '<span class="muted">—</span>') },
    { key: 'organizer', label: 'Organizer', val: (r) => P[r.organizer_id]?.username || '', html: (r) => player(P[r.organizer_id], { size: 20 }) },
  ], rows.sort((a, b) => b.id - a.id), null);
}

async function decks(box) {
  const rows = await api.rpc('admin_deck_stats').catch(() => null);
  if (!rows) { box.innerHTML = notInstalled; return; }
  rows.forEach((r) => { r.n = r.wins + r.losses; });
  box.innerHTML = `<div id="dt"></div>
    <p class="hint">Players enter their deck when they join a tournament. Names are grouped regardless of capitals.
      Win % leaves out mirror matches (same deck on both sides). Under 10 matches the win rate is mostly noise, so it's greyed out.
      Includes live events: these numbers are visible only to admins until each event ends.</p>`;
  sortable(box.querySelector('#dt'), [
    { key: 'deck', label: 'Deck', html: (r) => `<strong>${esc(r.deck)}</strong>` },
    { key: 'players', label: 'Players', num: true, html: (r) => esc(r.players) },
    { key: 'entries', label: 'Entries', num: true, html: (r) => esc(r.entries), title: 'Times entered in a tournament' },
    { key: 'tournaments', label: 'Events', num: true, html: (r) => esc(r.tournaments) },
    { key: 'winp', label: 'Win %', num: true, val: (r) => (r.n ? r.wins / r.n : null), html: (r) => `<span class="${r.n < 10 ? 'muted' : 'strong'}">${pct(r.wins, r.n)}</span> <span class="muted small">${r.wins}–${r.losses}</span>` },
    { key: 'mirrors', label: 'Mirrors', num: true, html: (r) => esc(r.mirrors) },
    { key: 'titles', label: 'Titles', num: true, html: (r) => esc(r.titles) },
    { key: 'best_placement', label: 'Best', num: true, val: (r) => (r.best_placement == null ? null : -r.best_placement), html: (r) => esc(r.best_placement ?? '—') },
  ], rows, 'entries');
}

async function seasons(box) {
  const [closed, ts] = await Promise.all([api.seasons(), api.tournaments(null, 1000)]);
  if (closed === null) {
    box.innerHTML = `<div class="empty"><h2>Seasons not set up yet</h2>
      <p>Run <code>supabase/migrations/006_checkin_deadlines_seasons.sql</code> in the Supabase SQL Editor, then reload.</p></div>`;
    return;
  }
  const C = Object.fromEntries(closed.map((s) => [s.name, s]));
  const names = [...new Set([...ts.map((t) => t.season).filter(Boolean), ...closed.map((s) => s.name)])]
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  const rows = names.map((name) => {
    const of = ts.filter((t) => t.season === name);
    const done = of.filter((t) => t.status === 'completed').length;
    const open = of.filter((t) => t.status === 'registration' || t.status === 'in_progress').length;
    const c = C[name];
    const action = c
      ? `<span class="small muted">Closed ${esc(fmtDate(c.closed_at, false))}, top ${esc(c.top)}</span>
         <button class="btn ghost sm" data-reopen="${esc(name)}">Reopen</button>`
      : open ? `<span class="small muted">Finish or cancel ${open} tournament${open > 1 ? 's' : ''} first</span>`
      : !done ? '<span class="small muted">No finished tournaments</span>'
      : `<label class="inline small">Titles for top <input type="number" min="1" max="16" value="3" data-top="${esc(name)}" class="num-in"></label>
         <button class="btn pri sm" data-close-season="${esc(name)}">Close season</button>`;
    return `<tr><td class="strong">${esc(name)}</td><td class="n">${done}</td><td class="n">${open}</td>
      <td>${c ? '<span class="chip ok">Closed</span>' : '<span class="chip">Open</span>'}</td><td><div class="row">${action}</div></td></tr>`;
  });
  box.innerHTML = `<p class="hint">Closing a season gives its top players by season points a permanent title (shown on their profile and in the Hall of Fame)
      and stops new tournaments from using that season name. Tournaments without a season tag aren't part of any season.</p>
    ${rows.length ? `<div class="scroll"><table class="tbl stack">
      <thead><tr><th>Season</th><th class="n">Finished</th><th class="n">Open / live</th><th>Status</th><th></th></tr></thead>
      <tbody>${rows.join('')}</tbody></table></div>`
      : '<p class="muted">No tournament has a season tag yet. Set one when creating a tournament.</p>'}`;

  box.querySelectorAll('[data-close-season]').forEach((b) => b.addEventListener('click', () => {
    const name = b.dataset.closeSeason;
    const top = +box.querySelector(`[data-top="${CSS.escape(name)}"]`).value;
    openDialog(`<h2>Close ${esc(name)}?</h2>
      <p>The top ${esc(top)} players by season points get a "${esc(name)}" title (ties share a place).
        No new tournaments can use this season name afterwards. You can reopen it later to fix a mistake.</p>
      <div class="row end"><button class="btn ghost" data-close>Not yet</button><button class="btn pri" id="yes">Close season</button></div>`,
    (dlg) => dlg.querySelector('#yes').addEventListener('click', async (e) => {
      e.currentTarget.disabled = true;
      try {
        const n = await api.rpc('close_season', { p_season: name, p_top: top });
        dlg.close(); toast(`${name} closed: ${n} title${n === 1 ? '' : 's'} awarded.`); refresh();
      } catch (err) { fail(err); e.currentTarget.disabled = false; }
    }));
  }));
  box.querySelectorAll('[data-reopen]').forEach((b) => b.addEventListener('click', () => {
    openDialog(`<h2>Reopen ${esc(b.dataset.reopen)}?</h2><p>Its titles are removed until you close it again.</p>
      <div class="row end"><button class="btn ghost" data-close>Keep closed</button><button class="btn danger" id="yes">Reopen</button></div>`,
    (dlg) => dlg.querySelector('#yes').addEventListener('click', async () => {
      try { await api.rpc('reopen_season', { p_season: b.dataset.reopen }); dlg.close(); toast('Season reopened.'); refresh(); } catch (err) { fail(err); }
    }));
  }));
}

async function roles(box, state) {
  const users = (await api.allProfiles()).filter((u) => !u.deleted_at);
  const rowHtml = (u) => `<tr data-name="${esc((u.username + ' ' + (u.ign || '')).toLowerCase())}">
    <td>${player(u)}</td><td class="muted small">${esc(u.ign || '')}</td>
    <td class="small muted">${esc(fmtDate(u.created_at, false))}</td>
    <td><select data-user="${esc(u.id)}" aria-label="Role for ${esc(u.username)}"${u.id === state.me.id ? ' disabled' : ''}>
      ${ROLES.map(([value, label]) => `<option value="${value}"${value === u.role ? ' selected' : ''}>${label}</option>`).join('')}
    </select></td></tr>`;
  box.innerHTML = `<p class="hint">Organizers can create and run tournaments and settle disputes in their own events. Admins can do that for every event, resolve disputed challenges, see these analytics, and change roles.</p>
    <input id="q" type="search" placeholder="Search players" aria-label="Search players">
    <div class="scroll"><table class="tbl stack"><thead><tr><th>Player</th><th>In-game</th><th>Joined</th><th>Role</th></tr></thead>
      <tbody id="rows">${users.map(rowHtml).join('')}</tbody></table></div>`;
  box.querySelector('#q').addEventListener('input', (e) => {
    const q = e.target.value.trim().toLowerCase();
    box.querySelectorAll('#rows tr').forEach((tr) => { tr.hidden = q && !tr.dataset.name.includes(q); });
  });
  box.querySelectorAll('select[data-user]').forEach((s) => {
    let prev = s.value;
    s.addEventListener('change', async () => {
      try {
        await api.rpc('set_role', { p_user: s.dataset.user, p_role: s.value });
        prev = s.value;
        api.forgetProfile(s.dataset.user);
        toast('Role updated.');
      } catch (err) { fail(err); s.value = prev; }
    });
  });
}

export default async function admin(el, [tab = 'overview'], { state }) {
  if (!isAdmin()) {
    el.innerHTML = '<section class="wrap"><div class="empty"><h2>Admins only</h2></div></section>';
    return;
  }
  el.innerHTML = `<section class="wrap">
    <div class="page-h"><h1>Admin</h1></div>
    <div class="tabs scroll" role="tablist">${TABS.map(([k, label]) =>
      `<a role="tab" href="#/admin/${k}" aria-selected="${k === tab}">${label}</a>`).join('')}</div>
    <p class="hint">Visible to admins only. Deck choices in live tournaments are hidden from everyone else until the event ends.</p>
    <div id="tab"></div></section>`;
  const box = el.querySelector('#tab');
  await ({ overview, players, tournaments, decks, seasons, roles }[tab])(box, state);
}
