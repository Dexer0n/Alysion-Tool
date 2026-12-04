import * as api from '../api.js';
import { isOrganizer, isAdmin } from '../app.js';
import { tournamentCard } from './home.js';

const GROUPS = [
  ['Open for sign-up', ['registration']],
  ['Live', ['in_progress']],
  ['Finished', ['completed']],
  ['Cancelled', ['cancelled']],
];

export default async function tournaments(el) {
  const rows = await api.tournaments(null, 200);
  const all = rows.filter((t) => !t.hidden_at);
  const removed = isAdmin() ? rows.filter((t) => t.hidden_at) : [];
  const counts = await api.participantCounts(rows.map((t) => t.id));
  const groups = [...GROUPS, ...(removed.length ? [['Removed (only admins see these)', ['removed']]] : [])];
  const sections = groups.map(([title, st]) => {
    const list = st[0] === 'removed' ? removed : all.filter((t) => st.includes(t.status));
    if (!list.length) return '';
    return `<div class="sec-h"><h2>${title}</h2><span class="muted small">${list.length}</span></div>
      <div class="grid-cards">${list.map((t) => tournamentCard(t, counts[t.id])).join('')}</div>`;
  }).join('');

  el.innerHTML = `<section class="wrap">
    <div class="page-h"><h1>Tournaments</h1>
      ${isOrganizer() ? '<a class="btn pri" href="#/tournaments/new">New tournament</a>' : ''}</div>
    ${sections || `<div class="empty"><h2>No tournaments yet</h2>
      <p>${isOrganizer() ? 'Create the first one.' : 'Organizers will post events here. Ask an admin if you want to host.'}</p>
      ${isOrganizer() ? '<a class="btn pri" href="#/tournaments/new">New tournament</a>' : ''}</div>`}
  </section>`;
}
