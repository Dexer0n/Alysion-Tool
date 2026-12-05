import * as api from './api.js';
import { esc, avatar, fail } from './ui.js';
import home from './views/home.js';
import tournaments from './views/tournaments.js';
import createTournament from './views/create.js';
import tournament from './views/tournament.js';
import ladder from './views/ladder.js';
import profile from './views/profile.js';
import myMatches from './views/matches.js';
import admin from './views/admin.js';
import privacy from './views/privacy.js';
import hall from './views/hall.js';

const cfg = window.TL_CONFIG || {};
export const state = { session: null, me: null };

const app = document.getElementById('app');
let cleanup = null;      // view-registered teardown (timers)
let routeSeq = 0;

const ROUTES = [
  [/^$/, home],
  [/^tournaments$/, tournaments],
  [/^tournaments\/new$/, createTournament],
  [/^t\/(\d+)$/, tournament],
  [/^ladder(?:\/(points))?$/, ladder],
  [/^p\/([0-9a-f-]{36})$/, profile],
  [/^matches$/, myMatches],
  [/^admin(?:\/(overview|players|tournaments|decks|seasons|roles))?$/, admin],
  [/^privacy$/, privacy],
  [/^hall$/, hall],
];

export const isOrganizer = () => ['organizer', 'admin'].includes(state.me?.role);
export const isAdmin = () => state.me?.role === 'admin';

export function onCleanup(fn) { cleanup = fn; }

/** Re-render the current route (after a write). */
export function refresh() { return route(true); }

async function route(keepScroll = false) {
  const seq = ++routeSeq;
  cleanup?.(); cleanup = null;
  const path = location.hash.replace(/^#\/?/, '').replace(/\/$/, '');
  renderNav(path);
  for (const [re, view] of ROUTES) {
    const m = path.match(re);
    if (!m) continue;
    const y = window.scrollY;
    try {
      // views render into a detached container that is swapped in whole once ready,
      // so stale renders can be dropped and handlers can keep using el.querySelector
      const el = document.createElement('div');
      el.className = 'view';
      await view(el, m.slice(1), { state, stale: () => seq !== routeSeq });
      if (seq !== routeSeq) return;
      app.replaceChildren(el);
      if (keepScroll === true) window.scrollTo(0, y); else window.scrollTo(0, 0);
    } catch (e) {
      if (seq !== routeSeq) return;
      app.innerHTML = `<section class="wrap"><div class="empty"><h2>Something went wrong</h2><p>${esc(e.message)}</p>
        <button class="btn" id="reload">Reload</button></div></section>`;
      app.querySelector('#reload').addEventListener('click', () => location.reload());
    }
    return;
  }
  app.innerHTML = '<section class="wrap"><div class="empty"><h2>Page not found</h2><a class="btn" href="#/">Home</a></div></section>';
}

function renderNav(path) {
  const links = [
    ['tournaments', 'Tournaments'],
    ['ladder', 'Ladder'],
    ['hall', 'Hall of Fame'],
    ...(state.me ? [['matches', 'My matches']] : []),
    ...(isAdmin() ? [['admin', 'Admin']] : []),
  ];
  document.getElementById('nav').innerHTML = links.map(([href, label]) =>
    `<a href="#/${href}"${path.split('/')[0] === href ? ' aria-current="page"' : ''}>${label}</a>`).join('');
}

function renderAuth() {
  const el = document.getElementById('auth');
  if (state.me) {
    el.innerHTML = `<a class="me" href="#/p/${esc(state.me.id)}" title="Your profile">${avatar(state.me, 30)}
      <span class="me-n">${esc(state.me.username)}</span></a>
      <button class="btn ghost sm" id="signout">Sign out</button>`;
    el.querySelector('#signout').addEventListener('click', async () => {
      await api.signOut();
      location.hash = '#/';
    });
  } else {
    el.innerHTML = `<button class="btn discord" id="signin">
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M20.3 4.4A19.6 19.6 0 0 0 15.4 3l-.6 1.3a18 18 0 0 0-5.6 0L8.6 3a19.6 19.6 0 0 0-4.9 1.5C.6 9.1-.3 13.7.1 18.2a19.8 19.8 0 0 0 6 3l1.3-2a12.8 12.8 0 0 1-2-1l.5-.4a14 14 0 0 0 12.2 0l.5.4-2 1 1.3 2a19.7 19.7 0 0 0 6-3c.5-5.2-.8-9.8-3.6-13.8ZM8 15.4c-1.2 0-2.2-1.1-2.2-2.4S6.8 10.6 8 10.6s2.2 1.1 2.2 2.4-1 2.4-2.2 2.4Zm8 0c-1.2 0-2.2-1.1-2.2-2.4s1-2.4 2.2-2.4 2.2 1.1 2.2 2.4-1 2.4-2.2 2.4Z"/></svg>
      Sign in with Discord</button>`;
    el.querySelector('#signin').addEventListener('click', () => api.signIn().catch(fail));
  }
}

export async function loadMe() {
  const uid = state.session?.user?.id;
  const me = uid ? await api.profile(uid) : null;
  if ((state.session?.user?.id || null) !== (uid || null)) return;   // session changed while loading: a newer call wins
  state.me = me && !me.deleted_at ? me : null;
  renderAuth();
}

async function setSession(session) {
  state.session = session;
  await loadMe();
}

async function init() {
  document.title = cfg.SITE_NAME || 'Tamer League';
  document.getElementById('site-name').textContent = cfg.SITE_NAME || 'Tamer League';
  if (!cfg.SUPABASE_URL || /YOUR-PROJECT/.test(cfg.SUPABASE_URL)) {
    app.innerHTML = `<section class="wrap"><div class="empty"><h2>Almost there</h2>
      <p>Add your Supabase URL and anon key to <code>js/config.js</code>. See the README for the full setup.</p></div></section>`;
    return;
  }
  api.init(cfg);
  const { data } = await api.auth().getSession();
  await setSession(data.session);
  if (new URLSearchParams(location.search).has('code')) {
    history.replaceState(null, '', location.pathname + (location.hash || '#/'));
  }
  api.auth().onAuthStateChange((_evt, session) => {
    if ((session?.user?.id || null) === (state.session?.user?.id || null)) { state.session = session; return; }
    // supabase-js: don't await other client calls inside this callback
    setTimeout(() => setSession(session).then(() => route()), 0);
  });
  window.addEventListener('hashchange', () => route());
  await route();
}

init().catch((e) => {
  app.innerHTML = `<section class="wrap"><div class="empty"><h2>Could not start</h2><p>${esc(e.message)}</p></div></section>`;
});

// Label cells of .stack tables so they read as cards on narrow screens
new MutationObserver(() => {
  for (const c of document.querySelectorAll('.stack td:not([data-l])')) {
    let i = 0, p = c;
    while ((p = p.previousElementSibling)) i += p.colSpan;
    c.dataset.l = c.closest('table').rows[0].cells[i]?.textContent || '';
  }
}).observe(app, { childList: true, subtree: true });
