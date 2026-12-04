import * as api from '../api.js';
import { isOrganizer, isAdmin, refresh } from '../app.js';
import { esc, openDialog, toast, fail } from '../ui.js';
import { tournamentCard } from './home.js';

const GROUPS = [
  ['Open for sign-up', ['registration']],
  ['Live', ['in_progress']],
  ['Finished', ['completed']],
  ['Cancelled', ['cancelled']],
];

export default async function tournaments(el) {
  const all = await api.tournaments(null, 200);
  const counts = await api.participantCounts(all.map((t) => t.id));
  // admins can delete cancelled tournaments in which no games were played
  const cancelled = isAdmin() ? all.filter((t) => t.status === 'cancelled').map((t) => t.id) : [];
  const played = await api.playedTournaments(cancelled);
  const deletable = new Set(cancelled.filter((id) => !played.has(id)));
  const card = (t) => (deletable.has(t.id)
    ? `<div class="tc-wrap">${tournamentCard(t, counts[t.id])}
        <button class="btn danger sm" data-del="${t.id}" data-name="${esc(t.name)}">Delete</button></div>`
    : tournamentCard(t, counts[t.id]));
  const sections = GROUPS.map(([title, st]) => {
    const list = all.filter((t) => st.includes(t.status));
    if (!list.length) return '';
    return `<div class="sec-h"><h2>${title}</h2><span class="muted small">${list.length}</span></div>
      <div class="grid-cards">${list.map(card).join('')}</div>`;
  }).join('');

  el.innerHTML = `<section class="wrap">
    <div class="page-h"><h1>Tournaments</h1>
      ${isOrganizer() ? '<a class="btn pri" href="#/tournaments/new">New tournament</a>' : ''}</div>
    ${sections || `<div class="empty"><h2>No tournaments yet</h2>
      <p>${isOrganizer() ? 'Create the first one.' : 'Organizers will post events here. Ask an admin if you want to host.'}</p>
      ${isOrganizer() ? '<a class="btn pri" href="#/tournaments/new">New tournament</a>' : ''}</div>`}
  </section>`;

  el.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => {
    openDialog(`<h2>Delete "${esc(b.dataset.name)}"?</h2>
      <p>This permanently deletes the tournament with its registrations and decks. It can't be undone.</p>
      <div class="row end"><button class="btn ghost" data-close>Keep it</button><button class="btn danger" id="yes">Delete tournament</button></div>`,
    (dlg) => dlg.querySelector('#yes').addEventListener('click', async (e) => {
      e.currentTarget.disabled = true;
      try {
        await api.rpc('delete_tournament', { p_tid: +b.dataset.del });
        dlg.close(); toast('Tournament deleted.'); refresh();
      } catch (err) {
        fail(/delete_tournament/.test(err.message) ? new Error('Deleting tournaments is not set up on this site yet (run migration 005).') : err);
        e.currentTarget.disabled = false;
      }
    }));
  }));
}
