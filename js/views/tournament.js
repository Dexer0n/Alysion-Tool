import * as api from '../api.js';
import {
  esc, FORMATS, badge, fmtDate, ordinal, player, rating, matchCard, bindMatchActions, toast, fail, openDialog,
} from '../ui.js';
import { isAdmin, onCleanup, refresh } from '../app.js';

function roundTitle(bracket, r, maxRound, double) {
  if (bracket === 'W') {
    const fromEnd = maxRound - r;
    if (double) return ['Winners final', 'Winners semifinals'][fromEnd] || `Winners round ${r}`;
    return ['Final', 'Semifinals', 'Quarterfinals'][fromEnd] || `Round ${r}`;
  }
  if (bracket === 'L') return r === maxRound ? 'Losers final' : `Losers round ${r}`;
  return '';
}

function bracketSection(title, bracket, matches, ctx, double) {
  const ms = matches.filter((m) => m.bracket === bracket);
  if (!ms.length) return '';
  const rounds = [...new Set(ms.map((m) => m.round))].sort((a, b) => a - b);
  const max = rounds.at(-1);
  return `<div class="bk-sec">${title ? `<h3>${title}</h3>` : ''}
    <div class="bk scroll" tabindex="0">${rounds.map((r) => `<div class="bk-col">
      <div class="bk-h">${esc(roundTitle(bracket, r, max, double))}</div>
      <div class="bk-ms">${ms.filter((m) => m.round === r).sort((a, b) => a.position - b.position)
        .map((m) => matchCard(m, ctx)).join('')}</div></div>`).join('')}
    </div></div>`;
}

function elimView(t, matches, ctx) {
  const double = t.format === 'double_elim';
  const finals = matches.filter((m) => (m.bracket === 'GF' || m.bracket === 'GR') && m.status !== 'dead');
  return bracketSection(double ? 'Winners bracket' : '', 'W', matches, ctx, double)
    + (double ? bracketSection('Losers bracket', 'L', matches, ctx, double) : '')
    + (finals.length ? `<div class="bk-sec"><h3>Grand final</h3><div class="bk"><div class="bk-col"><div class="bk-ms row-ms">
        ${finals.map((m) => matchCard(m, ctx, { label: m.bracket === 'GR' ? `Reset · Bo${m.best_of}` : `Bo${m.best_of}` })).join('')}
      </div></div></div></div>` : '');
}

function standingsTable(t, standings, P) {
  const swiss = t.format === 'swiss';
  return `<div class="scroll"><table class="tbl num">
    <thead><tr><th>#</th><th>Player</th><th class="n">W–L</th><th class="n">Games</th>
      ${swiss ? '<th class="n">Buchholz</th>' : ''}<th class="n">Points</th></tr></thead>
    <tbody>${standings.map((s) => `<tr>
      <td class="n">${s.rank}</td><td>${player(P[s.user_id], { size: 22 })}</td>
      <td class="n">${s.wins}–${s.losses}${s.byes ? ` <span class="muted small">(+${s.byes} bye)</span>` : ''}</td>
      <td class="n">${s.game_wins}–${s.game_losses}</td>
      ${swiss ? `<td class="n">${s.buchholz}</td>` : ''}<td class="n strong">${s.points}</td></tr>`).join('')}
    </tbody></table></div>
    <p class="hint">Ties broken by ${swiss ? 'Buchholz (opponents\' points), then ' : ''}game difference, games won, ladder rating.</p>`;
}

function roundsView(t, matches, ctx) {
  const rounds = [...new Set(matches.map((m) => m.round))].sort((a, b) => a - b);
  return rounds.map((r) => {
    const ms = matches.filter((m) => m.round === r);
    const open = ms.filter((m) => m.status === 'ready' || m.status === 'disputed').length;
    return `<details class="round"${open || r === rounds.at(-1) ? ' open' : ''}>
      <summary><span>Round ${r}${t.format === 'swiss' && r === t.current_round && t.status === 'in_progress' ? ' (current)' : ''}</span>
        <span class="muted small">${open ? `${open} to play` : 'done'}</span></summary>
      <div class="grid-ms">${ms.map((m) => matchCard(m, ctx)).join('')}</div></details>`;
  }).join('');
}

export default async function tournamentView(el, [id], { state }) {
  const data = await api.tournament(+id);
  if (!data) {
    el.innerHTML = '<section class="wrap"><div class="empty"><h2>Tournament not found</h2><a class="btn" href="#/tournaments">All tournaments</a></div></section>';
    return;
  }
  const { t, parts, matches, reports, standings } = data;
  const me = state.me?.id;
  const ids = [t.organizer_id, ...parts.map((p) => p.user_id), ...reports.map((r) => r.reporter)];
  const [P, R, decks] = await Promise.all([
    api.profiles(ids), api.ratings(parts.map((p) => p.user_id)), api.tournamentDecks(t.id),
  ]);
  // decks this viewer may see: their own, all for admins, everyone's once the event is over (null: feature not installed)
  const D = Object.fromEntries((decks || []).map((d) => [d.user_id, d.deck]));
  const deckTag = (uid) => (D[uid] ? ` <span class="deck" title="Deck">${esc(D[uid])}</span>` : '');
  const canManage = !!me && (t.organizer_id === me || isAdmin());
  const joined = parts.some((p) => p.user_id === me);
  const full = t.max_players && parts.length >= t.max_players;
  const ctx = { P, me, canManage, reports };
  const myOpen = matches.filter((m) => (m.p1 === me || m.p2 === me) && (m.status === 'ready' || m.status === 'disputed'));
  const disputes = matches.filter((m) => m.status === 'disputed');
  // check-in and deadlines need migration 006; until then the columns are missing
  const hasCheckin = 'checkin_opened_at' in t;
  const checkin = hasCheckin && !!t.checkin_opened_at && t.status === 'registration';
  const myPart = parts.find((p) => p.user_id === me);
  const checkedIn = parts.filter((p) => p.checked_in_at);
  const openMs = matches.filter((m) => m.status === 'ready' || m.status === 'disputed');
  const overdue = openMs.filter((m) => m.deadline && new Date(m.deadline) < new Date());
  const hasDeadlines = matches.length > 0 && 'deadline' in matches[0];
  // datetime-local value for "now + days", in local time
  const localInput = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16);

  // ---- header & actions
  const facts = [
    FORMATS[t.format], `Best of ${t.best_of}`, t.rated ? 'Rated' : 'Unrated',
    t.format === 'swiss' && t.swiss_rounds ? `${t.swiss_rounds} rounds` : '',
    t.season || '',
  ].filter(Boolean);

  let actions = '';
  if (t.status === 'registration') {
    if (!state.me) actions = '<p class="muted">Sign in with Discord to join.</p>';
    else if (joined && checkin) {
      actions = myPart.checked_in_at
        ? '<span class="chip ok ci">Checked in</span><button class="btn ghost sm" id="uncheck">Undo check-in</button><button class="btn ghost" id="leave">Leave tournament</button>'
        : '<button class="btn pri" id="checkin">Check in</button><button class="btn" id="leave">Leave tournament</button><p class="muted small">Check-in is open: players who haven\'t checked in are removed when the tournament starts.</p>';
    } else if (joined) actions = '<button class="btn" id="leave">Leave tournament</button>';
    else if (full) actions = '<button class="btn" disabled>Full</button>';
    else actions = '<button class="btn pri" id="join">Join tournament</button>';
  }

  let manage = '';
  if (canManage && (t.status === 'registration' || t.status === 'in_progress')) {
    manage = `<div class="panel manage"><h3>Organizer tools</h3>
      ${t.status === 'registration' ? `<div class="row">
        <label class="inline">Seeding <select id="seeding"><option value="rating">By ladder rating</option><option value="random">Random</option></select></label>
        <button class="btn pri" id="start"${(checkin ? checkedIn.length : parts.length) < 2 ? ' disabled' : ''}>Start tournament (${checkin ? `${checkedIn.length} checked in` : `${parts.length} players`})</button></div>
        <p class="hint">Starting locks sign-ups and creates the ${t.format === 'swiss' ? 'first round' : 'bracket'}. It can't be undone.</p>
        ${hasCheckin ? (checkin
          ? `<div class="row"><span class="small">Check-in is open: <strong>${checkedIn.length} / ${parts.length}</strong> checked in.
              ${parts.length > checkedIn.length ? `Starting removes the ${parts.length - checkedIn.length} who ${parts.length - checkedIn.length === 1 ? 'hasn\'t' : 'haven\'t'}.` : ''}</span>
              <button class="btn ghost sm" id="checkin-close">Close check-in</button></div>`
          : `<div class="row"><button class="btn sm" id="checkin-open">Open check-in</button>
              <span class="hint">Shortly before the start, so players confirm they're here. Only checked-in players get seeded.</span></div>`) : ''}` : ''}
      ${t.status === 'in_progress' && hasDeadlines ? `<form class="row" id="deadline-form">
        <label class="inline">Match deadline <input type="datetime-local" name="deadline" required
          min="${localInput(new Date())}" value="${localInput(new Date(Date.now() + 2 * 864e5))}"></label>
        <button class="btn sm" type="submit">Set deadline (${openMs.length})</button>
        ${openMs.some((m) => m.deadline) ? '<button class="btn ghost sm" type="button" id="deadline-clear">Clear</button>' : ''}</form>
        <p class="hint">Applies to the matches that can be played now; set it again for later rounds. Overdue matches are only flagged.</p>` : ''}
      ${overdue.length ? `<p class="warn">${overdue.length} match${overdue.length > 1 ? 'es are' : ' is'} past the deadline: use "Set result" to award the win.</p>` : ''}
      ${disputes.length ? `<p class="warn">${disputes.length} disputed match${disputes.length > 1 ? 'es' : ''}: use "Set result" on ${disputes.length > 1 ? 'them' : 'it'} below.</p>` : ''}
      <p class="hint">Use "Set result" on any open match for no-shows and forfeits.</p>
      <button class="btn danger sm" id="cancel">Cancel tournament</button></div>`;
  }

  // ---- your deck
  let deckPanel = '';
  if (decks !== null && joined && t.status === 'registration') {
    const names = await api.deckNames();
    deckPanel = `<form class="panel deck-form" id="deck-form">
      <label>Your deck <span class="muted">(hidden from other players until the tournament ends)</span>
        <input name="deck" maxlength="40" list="deck-names" value="${esc(D[me] || '')}" placeholder="e.g. the deck's main card or archetype"></label>
      <datalist id="deck-names">${names.map((n) => `<option value="${esc(n)}">`).join('')}</datalist>
      <button class="btn" type="submit">${D[me] ? 'Update deck' : 'Save deck'}</button>
      <p class="hint">You can change it until the organizer starts the tournament.</p></form>`;
  } else if (joined && t.status === 'in_progress' && D[me]) {
    deckPanel = `<p class="small muted">Your deck: <span class="deck">${esc(D[me])}</span> (locked; revealed to everyone when the tournament ends)</p>`;
  }

  // ---- body
  let body = deckPanel;
  if (t.status === 'registration') {
    const sorted = [...parts].sort((a, b) => (R[b.user_id]?.rating ?? 0) - (R[a.user_id]?.rating ?? 0));
    body += `<div class="sec-h"><h2>Players</h2><span class="muted small">${parts.length}${t.max_players ? ` / ${t.max_players}` : ''}</span></div>
      ${parts.length ? `<ol class="plist">${sorted.map((p) => `<li>${player(P[p.user_id])}${deckTag(p.user_id)}
        ${checkin ? (p.checked_in_at ? '<span class="chip ok ci">Checked in</span>' : '<span class="chip ci">Not checked in</span>') : ''}
        ${checkin && canManage ? `<button class="btn ghost sm" data-ci="${esc(p.user_id)}" data-in="${p.checked_in_at ? '' : '1'}">${p.checked_in_at ? 'Undo' : 'Check in'}</button>` : ''}
        <span class="r">${rating(R[p.user_id]?.rating)}</span>
        ${canManage ? `<button class="btn ghost sm" data-remove="${esc(p.user_id)}" aria-label="Remove ${esc(P[p.user_id]?.username)}">Remove</button>` : ''}</li>`).join('')}</ol>`
        : '<p class="muted">Nobody has joined yet. Share this page in Discord.</p>'}`;
  } else {
    if (t.status === 'completed') {
      const placed = [...parts].filter((p) => p.placement).sort((a, b) => a.placement - b.placement);
      body += `<div class="sec-h"><h2>Final placements</h2></div><ol class="placements">${placed.map((p) => `
        <li class="pl-${p.placement <= 3 ? p.placement : 'n'}"><span class="place">${ordinal(p.placement)}</span>${player(P[p.user_id])}${deckTag(p.user_id)}
        ${p.points_awarded ? `<span class="pts">+${p.points_awarded} pts</span>` : ''}</li>`).join('')}</ol>`;
    }
    if (myOpen.length && t.status === 'in_progress') {
      body += `<div class="panel yours"><h3>Your match${myOpen.length > 1 ? 'es' : ''}</h3>
        <div class="grid-ms">${myOpen.map((m) => matchCard(m, ctx)).join('')}</div></div>`;
    }
    if (t.format === 'round_robin' || t.format === 'swiss') {
      body += `<div class="sec-h"><h2>Standings</h2></div>${standingsTable(t, standings, P)}
        <div class="sec-h"><h2>Rounds</h2></div>${roundsView(t, matches, ctx)}`;
    } else {
      body += `<div class="sec-h"><h2>Bracket</h2></div>${elimView(t, matches, ctx)}`;
    }
  }

  el.innerHTML = `<section class="t-head"><div class="wrap">
      <a class="back" href="#/tournaments">← Tournaments</a>
      <div class="t-title"><h1>${esc(t.name)}</h1>${badge(t.status)}</div>
      <ul class="facts">${facts.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
      <p class="muted small">Hosted by ${player(P[t.organizer_id], { size: 20 })}${t.starts_at ? ` · Starts ${esc(fmtDate(t.starts_at))}` : ''}</p>
      ${t.description ? `<p class="desc">${esc(t.description)}</p>` : ''}
      ${t.placement_points?.length ? `<p class="small muted">Season points: ${t.placement_points.slice(0, 8).map((n, i) => `${ordinal(i + 1)} ${esc(n)}`).join(' · ')}</p>` : ''}
      <div class="row">${actions}</div>
    </div></section>
    <section class="wrap">${manage}${body}</section>`;

  // ---- events
  const act = (sel, fn) => el.querySelector(sel)?.addEventListener('click', async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    try { await fn(); await refresh(); } catch (err) { fail(err); b.disabled = false; }
  });
  act('#join', async () => { await api.rpc('join_tournament', { p_tid: t.id }); toast("You're in. Good luck!"); });
  act('#checkin', async () => { await api.rpc('check_in', { p_tid: t.id }); toast("You're checked in."); });
  act('#uncheck', async () => { await api.rpc('check_in', { p_tid: t.id, p_in: false }); });
  act('#checkin-open', async () => { await api.rpc('set_checkin_open', { p_tid: t.id, p_open: true }); toast('Check-in is open.'); });
  act('#checkin-close', async () => { await api.rpc('set_checkin_open', { p_tid: t.id, p_open: false }); toast('Check-in closed.'); });
  act('#deadline-clear', async () => { await api.rpc('set_deadline', { p_tid: t.id, p_deadline: null }); toast('Deadline cleared.'); });
  el.querySelectorAll('[data-ci]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    try { await api.rpc('check_in', { p_tid: t.id, p_user: b.dataset.ci, p_in: !!b.dataset.in }); refresh(); } catch (err) { fail(err); b.disabled = false; }
  }));
  el.querySelector('#deadline-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const at = new Date(e.currentTarget.deadline.value);
    try {
      const n = await api.rpc('set_deadline', { p_tid: t.id, p_deadline: at.toISOString() });
      toast(`Deadline set for ${n} match${n === 1 ? '' : 'es'}.`); refresh();
    } catch (err) { fail(err); }
  });
  act('#leave', async () => { await api.rpc('leave_tournament', { p_tid: t.id }); toast('You left the tournament.'); });
  const start = async () => {
    await api.rpc('start_tournament', { p_tid: t.id, p_seeding: el.querySelector('#seeding').value });
    toast('Tournament started.');
  };
  const missing = checkin ? parts.filter((p) => !p.checked_in_at) : [];
  if (!missing.length) act('#start', start);
  else {
    el.querySelector('#start')?.addEventListener('click', () => {
      openDialog(`<h2>Start without ${missing.length} player${missing.length > 1 ? 's' : ''}?</h2>
        <p>They haven't checked in and will be removed: ${missing.map((p) => esc(P[p.user_id]?.username || 'Player')).join(', ')}.</p>
        <div class="row end"><button class="btn ghost" data-close>Wait</button><button class="btn pri" id="yes">Start tournament</button></div>`,
      (dlg) => dlg.querySelector('#yes').addEventListener('click', async (e) => {
        e.currentTarget.disabled = true;
        try { await start(); dlg.close(); refresh(); } catch (err) { fail(err); e.currentTarget.disabled = false; }
      }));
    });
  }
  el.querySelector('#cancel')?.addEventListener('click', () => {
    openDialog(`<h2>Cancel this tournament?</h2><p>Open matches are cancelled. Results already confirmed stay on the ladder.</p>
      <div class="row end"><button class="btn ghost" data-close>Keep it</button><button class="btn danger" id="yes">Cancel tournament</button></div>`,
    (dlg) => dlg.querySelector('#yes').addEventListener('click', async () => {
      try { await api.rpc('cancel_tournament', { p_tid: t.id }); dlg.close(); toast('Tournament cancelled.'); refresh(); } catch (err) { fail(err); }
    }));
  });
  el.querySelectorAll('[data-remove]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    try { await api.rpc('remove_participant', { p_tid: t.id, p_user: b.dataset.remove }); refresh(); } catch (err) { fail(err); b.disabled = false; }
  }));
  el.querySelector('#deck-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const b = e.currentTarget.querySelector('button');
    b.disabled = true;
    try {
      const deck = e.currentTarget.deck.value;
      await api.rpc('set_deck', { p_tid: t.id, p_deck: deck });
      toast(deck.trim() ? 'Deck saved. Only you and the admins can see it until the event ends.' : 'Deck cleared.');
      refresh();
    } catch (err) { fail(err); b.disabled = false; }
  });
  bindMatchActions(el, matches, P, me, refresh);

  // live-ish updates while running
  if (t.status === 'in_progress' || t.status === 'registration') {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible' && !document.getElementById('dlg').open) refresh();
    }, 20000);
    onCleanup(() => clearInterval(timer));
  }
}
