import * as api from '../api.js';
import { esc, avatar, player, rating, provisional, ordinal, fmtDate, sparkline, toast, fail, openDialog } from '../ui.js';
import { loadMe, refresh, isAdmin } from '../app.js';

export default async function profile(el, [id], { state }) {
  const p = await api.profile(id);
  if (!p) {
    el.innerHTML = '<section class="wrap"><div class="empty"><h2>Player not found</h2></div></section>';
    return;
  }
  // record, rating trend and match list: only for the player themselves and admins
  const priv = state.me?.id === id || isAdmin();
  const [R, { hist, placements }, matches, decks, rec, awards] = await Promise.all([
    api.ratings([id]), api.playerHistory(id), priv ? api.playerMatches(id, ['completed'], 15) : [], api.playerDecks(id),
    priv ? api.playerRecord(id) : null, api.seasonAwards(id),
  ]);
  const DK = Object.fromEntries((decks || []).map((d) => [d.tournament_id, d.deck]));
  const r = R[id];
  const tnames = await api.tournamentNames([...placements.map((x) => x.tournament_id), ...matches.map((m) => m.tournament_id)]);
  const P = await api.profiles([id, ...matches.flatMap((m) => [m.p1, m.p2])]);
  const own = state.me?.id === id;
  const deleted = !!p.deleted_at;
  const finished = placements.filter((x) => x.placement);
  const wins = finished.filter((x) => x.placement === 1).length;
  const titles = [
    ...(awards || []).map((a) => `<span class="chip title${a.place === 1 ? ' gold' : ''}">${esc(a.season)} ${a.place === 1 ? 'Champion' : ordinal(a.place)}</span>`),
    ...(wins ? [`<span class="chip title">${wins > 1 ? `${wins}× ` : ''}Tournament winner</span>`] : []),
  ];

  el.innerHTML = `<section class="wrap">
    <div class="prof">
      <div class="prof-id">${avatar(p, 72)}<div>
        <h1>${esc(p.username)}</h1>
        ${p.ign ? `<p class="muted">In game: <strong>${esc(p.ign)}</strong></p>` : ''}
        ${p.role !== 'player' ? `<span class="chip">${esc(p.role)}</span>` : ''}
        ${titles.length ? `<div class="titles">${titles.join('')}</div>` : ''}
        ${deleted ? '<p class="muted small">This player deleted their account. Past results are kept without their details.</p>' : ''}
      </div></div>
      <div class="stats">
        <div><span class="k">Rating</span><span class="v">${rating(r?.rating)}${r && provisional(r.rd) ? '<abbr title="Provisional">?</abbr>' : ''}</span></div>
        ${priv ? `<div><span class="k">Record</span><span class="v">${rec ? `${rec.wins}–${rec.losses}` : '—'}</span></div>` : ''}
        <div><span class="k">Events</span><span class="v">${finished.length}</span></div>
      </div>
    </div>
    ${priv ? `<div class="panel trend"><h3>Rating trend${own ? '' : ' <span class="chip">Admin view</span>'}</h3>${sparkline(hist.map((h) => h.rating_after))}
      <p class="small muted">Only ${own ? 'you' : 'this player'} and admins can see the record, rating trend and match list.</p></div>` : ''}

    ${state.me && !own && !deleted ? `<div class="panel"><h3>Challenge ${esc(p.username)}</h3>
      <p class="small muted">A rated 1v1 outside tournaments. Play it in game, then both of you report the score under My matches.</p>
      <div class="row"><select id="bo" aria-label="Match length"><option value="1">Best of 1</option><option value="3" selected>Best of 3</option><option value="5">Best of 5</option></select>
      <button class="btn pri" id="challenge">Send challenge</button></div></div>` : ''}

    ${own ? `<form class="panel form" id="edit"><h3>Your profile</h3>
      <div class="cols"><label>Display name<input name="username" value="${esc(p.username)}" required maxlength="32"></label>
      <label>In-game name<input name="ign" value="${esc(p.ign || '')}" maxlength="32"></label></div>
      <div class="row end"><button class="btn" type="submit">Save</button></div></form>` : ''}
    ${own ? `<div class="panel"><h3>Your data</h3>
      <p class="small muted">Download a copy of everything this site stores about you, as a JSON file. <a href="#/privacy">Privacy notice</a></p>
      <button class="btn" id="export">Download my data</button></div>` : ''}
    ${own ? `<div class="panel danger-zone"><h3>Delete account</h3>
      <p class="small muted">Deletes your login, email and Discord link, and removes your name. Past results stay, shown as "Deleted player".
        <a href="#/privacy">Details</a></p>
      <button class="btn danger" id="delete">Delete my account</button></div>` : ''}

    <div class="${priv ? 'two' : ''}">
      <div><div class="sec-h"><h2>Tournaments</h2></div>
        ${finished.length ? `<ul class="results">${finished.map((x) => `<li><span class="place">${ordinal(x.placement)}</span>
          <a href="#/t/${x.tournament_id}">${esc(tnames[x.tournament_id] || 'Tournament')}</a>
          ${DK[x.tournament_id] ? `<span class="deck">${esc(DK[x.tournament_id])}</span>` : ''}
          ${x.points_awarded ? `<span class="pts">+${x.points_awarded}</span>` : ''}</li>`).join('')}</ul>`
          : '<p class="muted">No finished tournaments yet.</p>'}</div>
      ${priv ? `<div><div class="sec-h"><h2>Recent matches</h2></div>
        ${matches.length ? `<ul class="results">${matches.map((m) => {
          const won = m.winner === id, opp = m.p1 === id ? m.p2 : m.p1;
          const [a, b] = m.p1 === id ? [m.p1_score, m.p2_score] : [m.p2_score, m.p1_score];
          return `<li><span class="wl ${won ? 'w' : 'l'}">${won ? 'W' : 'L'}</span><span class="score">${esc(a)}–${esc(b)}</span>
            ${player(P[opp], { size: 22 })}<span class="when small muted">${m.tournament_id
              ? `<a href="#/t/${m.tournament_id}">${esc(tnames[m.tournament_id] || 'Tournament')}</a>` : 'Challenge'} · ${esc(fmtDate(m.completed_at, false))}</span></li>`;
        }).join('')}</ul>` : '<p class="muted">No matches played yet.</p>'}</div>` : ''}
    </div>
  </section>`;

  el.querySelector('#challenge')?.addEventListener('click', async (e) => {
    const b = e.currentTarget; b.disabled = true;
    try {
      await api.rpc('create_challenge', { p_opponent: id, p_best_of: +el.querySelector('#bo').value });
      toast('Challenge sent. It shows under My matches for both of you.');
      location.hash = '#/matches';
    } catch (err) { fail(err); b.disabled = false; }
  });
  el.querySelector('#export')?.addEventListener('click', async (e) => {
    const b = e.currentTarget; b.disabled = true;
    try {
      const data = await api.rpc('export_my_data');
      const here = location.origin + location.pathname;
      const doc = { site: window.TL_CONFIG?.SITE_NAME || 'Tamer League', site_url: here, privacy_notice: `${here}#/privacy`, ...data };
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' }));
      a.download = `my-data-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    } catch (err) {
      fail(/export_my_data/.test(err.message) ? new Error('Data download is not set up on this site yet. Ask an admin.') : err);
    } finally { b.disabled = false; }
  });
  el.querySelector('#delete')?.addEventListener('click', () => {
    openDialog(`<h2>Delete your account?</h2>
      <p>This can't be undone. Your login, email and Discord link are deleted, your name is removed,
        and you leave any tournaments that haven't started. Past results stay as "Deleted player".</p>
      <label class="confirm">Type <strong>DELETE</strong> to confirm<input id="confirm-del" autocomplete="off"></label>
      <div class="row end"><button class="btn ghost" data-close>Keep my account</button>
        <button class="btn danger" id="yes" disabled>Delete account</button></div>`, (dlg) => {
      const input = dlg.querySelector('#confirm-del'), yes = dlg.querySelector('#yes');
      input.addEventListener('input', () => { yes.disabled = input.value.trim() !== 'DELETE'; });
      yes.addEventListener('click', async () => {
        yes.disabled = true;
        try {
          await api.rpc('delete_my_account');
          dlg.close();
          await api.signOut('local').catch(() => {});
          state.session = null;
          await loadMe();
          toast('Your account was deleted.');
          location.hash = '#/';
        } catch (err) {
          const msg = /delete_my_account/.test(err.message)
            ? 'Account deletion is not set up on this site yet. Ask an admin.'
            : err.message;
          fail(new Error(msg));
          yes.disabled = false;
        }
      });
      setTimeout(() => input.focus(), 0);
    });
  });
  el.querySelector('#edit')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const username = f.username.value.trim(), ign = f.ign.value.trim();
    if (!username) { toast('Display name is required', 'err'); return; }
    try {
      await api.updateProfile(id, { username, ign: ign || null });
      await loadMe();
      toast('Profile saved.');
      refresh();
    } catch (err) { fail(err); }
  });
}
