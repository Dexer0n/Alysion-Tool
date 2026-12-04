import * as api from '../api.js';
import { esc, matchCard, bindMatchActions, toast, fail } from '../ui.js';
import { refresh } from '../app.js';

export default async function myMatches(el, _p, { state }) {
  if (!state.me) {
    el.innerHTML = '<section class="wrap"><div class="empty"><h2>Sign in to see your matches</h2></div></section>';
    return;
  }
  const me = state.me.id;
  const [open, done] = await Promise.all([
    api.playerMatches(me, ['ready', 'disputed'], 100),
    api.playerMatches(me, ['completed'], 20),
  ]);
  const all = [...open, ...done];
  const [P, tnames, reports] = await Promise.all([
    api.profiles(all.flatMap((m) => [m.p1, m.p2])),
    api.tournamentNames(all.map((m) => m.tournament_id)),
    api.reportsFor(open.map((m) => m.id)),
  ]);
  const ctx = { P, me, canManage: false, reports };
  const where = (m) => (m.tournament_id
    ? `<a href="#/t/${m.tournament_id}">${esc(tnames[m.tournament_id] || 'Tournament')}</a>`
    : 'Challenge');
  const card = (m) => `<div class="mwrap"><div class="mwhere small">${where(m)}</div>${matchCard(m, ctx)}
    ${m.bracket === 'CH' && m.status === 'ready' && !reports.some((r) => r.match_id === m.id && r.reporter !== me)
      ? `<button class="btn ghost sm" data-cancel="${m.id}">Cancel challenge</button>` : ''}</div>`;

  const needs = open.filter((m) => !reports.some((r) => r.match_id === m.id && r.reporter === me) || m.status === 'disputed');
  const waiting = open.filter((m) => !needs.includes(m));

  el.innerHTML = `<section class="wrap">
    <div class="page-h"><h1>My matches</h1></div>
    <p class="hint">Play the match in game, then report the score here. When both players report the same score it's confirmed and ratings update.
      To challenge someone, open their profile from the <a href="#/ladder">ladder</a>.</p>
    <div class="sec-h"><h2>Needs your report</h2><span class="muted small">${needs.length}</span></div>
    ${needs.length ? `<div class="grid-ms">${needs.map(card).join('')}</div>` : '<p class="muted">Nothing to report.</p>'}
    ${waiting.length ? `<div class="sec-h"><h2>Waiting for opponent</h2></div><div class="grid-ms">${waiting.map(card).join('')}</div>` : ''}
    <div class="sec-h"><h2>Recent results</h2></div>
    ${done.length ? `<div class="grid-ms">${done.map(card).join('')}</div>` : '<p class="muted">No results yet.</p>'}
  </section>`;

  bindMatchActions(el, open, P, me, refresh);
  el.querySelectorAll('[data-cancel]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    try { await api.rpc('cancel_challenge', { p_match: +b.dataset.cancel }); toast('Challenge cancelled.'); refresh(); }
    catch (err) { fail(err); b.disabled = false; }
  }));
}
