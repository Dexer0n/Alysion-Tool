import * as api from '../api.js';
import { esc, player, toast, fail, fmtDate } from '../ui.js';
import { isAdmin } from '../app.js';

// value = what the database stores (lowercase), label = what people see
const ROLES = [['player', 'Player'], ['organizer', 'Organizer'], ['admin', 'Admin']];

export default async function admin(el, _p, { state }) {
  if (!isAdmin()) {
    el.innerHTML = '<section class="wrap"><div class="empty"><h2>Admins only</h2></div></section>';
    return;
  }
  const users = (await api.allProfiles()).filter((u) => !u.deleted_at);
  const rowHtml = (u) => `<tr data-name="${esc((u.username + ' ' + (u.ign || '')).toLowerCase())}">
    <td>${player(u)}</td><td class="muted small">${esc(u.ign || '')}</td>
    <td class="small muted">${esc(fmtDate(u.created_at, false))}</td>
    <td><select data-user="${esc(u.id)}" aria-label="Role for ${esc(u.username)}"${u.id === state.me.id ? ' disabled' : ''}>
      ${ROLES.map(([value, label]) => `<option value="${value}"${value === u.role ? ' selected' : ''}>${label}</option>`).join('')}
    </select></td></tr>`;

  el.innerHTML = `<section class="wrap">
    <div class="page-h"><h1>Admin</h1></div>
    <p class="hint">Organizers can create and run tournaments and settle disputes in their own events. Admins can do that for every event, resolve disputed challenges, and change roles.</p>
    <input id="q" type="search" placeholder="Search players" aria-label="Search players">
    <div class="scroll"><table class="tbl stack"><thead><tr><th>Player</th><th>In-game</th><th>Joined</th><th>Role</th></tr></thead>
      <tbody id="rows">${users.map(rowHtml).join('')}</tbody></table></div>
  </section>`;

  el.querySelector('#q').addEventListener('input', (e) => {
    const q = e.target.value.trim().toLowerCase();
    el.querySelectorAll('#rows tr').forEach((tr) => { tr.hidden = q && !tr.dataset.name.includes(q); });
  });
  el.querySelectorAll('select[data-user]').forEach((s) => {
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
