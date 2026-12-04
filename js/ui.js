// Shared rendering helpers. All data from the database is escaped with esc().
import * as api from './api.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const FORMATS = {
  single_elim: 'Single elimination',
  double_elim: 'Double elimination',
  round_robin: 'Round robin',
  swiss: 'Swiss',
};
const STATUS = {
  registration: 'Open for sign-up', in_progress: 'Live', completed: 'Finished', cancelled: 'Cancelled',
  pending: 'Waiting', ready: 'To play', disputed: 'Disputed', walkover: 'Bye', dead: '—',
};
export const badge = (s) => `<span class="badge b-${esc(s)}">${esc(STATUS[s] || s)}</span>`;

export const fmtDate = (iso, withTime = true) => {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleString(undefined, withTime
    ? { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }
    : { day: 'numeric', month: 'short', year: 'numeric' });
};
export const ordinal = (n) => {
  const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
};
export const rating = (r) => (r == null ? '—' : Math.round(r).toString());
export const provisional = (rd) => rd > 110;

export function avatar(p, size = 28) {
  const url = p?.avatar_url;
  if (typeof url === 'string' && url.startsWith('https://')) {
    return `<img class="av" src="${esc(url)}" width="${size}" height="${size}" alt="" loading="lazy">`;
  }
  const ini = esc((p?.username || '?').trim().charAt(0).toUpperCase() || '?');
  return `<span class="av av-i" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.45)}px">${ini}</span>`;
}

export function player(p, { size = 28, link = true } = {}) {
  if (!p) return '<span class="pl muted">TBD</span>';
  const inner = `${avatar(p, size)}<span class="pl-n">${esc(p.username)}</span>`;
  return link ? `<a class="pl" href="#/p/${esc(p.id)}">${inner}</a>` : `<span class="pl">${inner}</span>`;
}

// ---- toast -------------------------------------------------------------------

let toastTimer;
export function toast(msg, kind = 'ok') {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = `show t-${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = ''; }, 4200);
}
export const fail = (e) => toast(e?.message || String(e), 'err');

// ---- dialog ------------------------------------------------------------------

export function openDialog(html, bind) {
  const dlg = document.getElementById('dlg');
  document.getElementById('dlg-body').innerHTML = html;
  dlg.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => dlg.close()));
  bind?.(dlg);
  dlg.showModal();
  return dlg;
}

// ---- matches -----------------------------------------------------------------

const isOpen = (m) => m.status === 'ready' || m.status === 'disputed';

/** One match as a card. ctx: { P (profiles), me (uid), canManage, reports } */
export function matchCard(m, ctx, { label = '' } = {}) {
  const { P, me, canManage, reports = [] } = ctx;
  if (m.status === 'dead') return `<div class="mc mc-dead" aria-hidden="true"></div>`;
  const done = m.status === 'completed' || m.status === 'walkover';
  const row = (uid, score, src) => {
    const win = done && m.winner && uid === m.winner;
    const lose = done && m.winner && uid && uid !== m.winner;
    const who = uid ? player(P[uid], { size: 22 })
      : m.status === 'walkover' ? '<span class="pl muted">Bye</span>'
      : `<span class="pl muted">${src ? 'TBD' : '—'}</span>`;
    return `<div class="mc-row${win ? ' win' : ''}${lose ? ' lose' : ''}${uid && uid === me ? ' me' : ''}">
      ${who}<span class="sc">${m.status === 'completed' ? esc(score) : ''}</span></div>`;
  };
  const mine = me && (m.p1 === me || m.p2 === me);
  const rep = reports.filter((r) => r.match_id === m.id);
  let note = '';
  if (m.status === 'disputed') {
    note = '<div class="mc-note warn">Reports differ: ' + rep.map((r) =>
      `${esc(P[r.reporter]?.username || '?')} said ${esc(r.p1_score)}–${esc(r.p2_score)}`).join(', ') + '</div>';
  } else if (m.status === 'ready' && rep.length) {
    const r = rep[0];
    note = `<div class="mc-note">${r.reporter === me ? 'You' : esc(P[r.reporter]?.username || 'A player')} reported ${esc(r.p1_score)}–${esc(r.p2_score)}${r.reporter === me ? ', waiting for opponent' : ', confirm below'}</div>`;
  }
  if (m.deadline && isOpen(m)) {
    const late = new Date(m.deadline) < new Date();
    note += `<div class="mc-note${late ? ' warn' : ''}">${late ? 'Overdue since' : 'Play by'} ${esc(fmtDate(m.deadline))}</div>`;
  }
  const acts = [];
  if (isOpen(m) && mine) acts.push(`<button class="btn sm pri" data-act="report" data-id="${m.id}">Report score</button>`);
  if (isOpen(m) && canManage) acts.push(`<button class="btn sm" data-act="resolve" data-id="${m.id}">Set result</button>`);
  return `<div class="mc mc-${esc(m.status)}${mine ? ' mc-mine' : ''}">
    <div class="mc-head"><span>${esc(label || `Bo${m.best_of}`)}</span>${m.status === 'walkover' ? '' : badge(m.status)}</div>
    ${row(m.p1, m.p1_score, m.p1_src)}${row(m.p2, m.p2_score, m.p2_src)}
    ${note}${acts.length ? `<div class="mc-acts">${acts.join('')}</div>` : ''}
  </div>`;
}

/** Score picker dialog. asOrganizer: result is set directly (resolve_match). */
export function scoreDialog(m, P, me, asOrganizer, onDone) {
  const need = Math.floor(m.best_of / 2) + 1;
  const n1 = P[m.p1]?.username || 'Player 1', n2 = P[m.p2]?.username || 'Player 2';
  const opts = [];
  for (let l = 0; l < need; l++) opts.push([need, l]);
  for (let l = need - 1; l >= 0; l--) opts.push([l, need]);
  const label = ([a, b]) => {
    if (asOrganizer || (me !== m.p1 && me !== m.p2)) return a > b ? `${n1} wins ${a}–${b}` : `${n2} wins ${b}–${a}`;
    const mineFirst = me === m.p1;
    const [x, y] = mineFirst ? [a, b] : [b, a];
    return x > y ? `I won ${x}–${y}` : `I lost ${x}–${y}`;
  };
  const html = `<h2>${asOrganizer ? 'Set result' : 'Report score'}</h2>
    <p class="muted">${esc(n1)} vs ${esc(n2)} · best of ${m.best_of}</p>
    ${asOrganizer ? '' : '<p class="small">Your opponent reports too. Matching reports confirm the result; different ones go to the organizer.</p>'}
    <div class="opts">${opts.map((o, i) => `<button class="btn opt" data-i="${i}">${esc(label(o))}</button>`).join('')}</div>
    <div class="row end"><button class="btn ghost" data-close>Cancel</button></div>`;
  openDialog(html, (dlg) => {
    dlg.querySelectorAll('.opt').forEach((b) => b.addEventListener('click', async () => {
      const [a, c] = opts[+b.dataset.i];
      dlg.querySelectorAll('.opt').forEach((x) => { x.disabled = true; });
      try {
        if (asOrganizer) {
          await api.rpc('resolve_match', { p_match: m.id, p_p1_score: a, p_p2_score: c });
          toast('Result saved.');
        } else {
          const r = await api.rpc('report_match', { p_match: m.id, p_p1_score: a, p_p2_score: c });
          toast({
            confirmed: 'Result confirmed. Ratings updated.',
            awaiting_opponent: 'Reported. Waiting for your opponent to confirm.',
            disputed: 'Your reports differ. The organizer will settle it.',
          }[r] || 'Saved.', r === 'disputed' ? 'warn' : 'ok');
        }
        dlg.close();
        onDone?.();
      } catch (e) {
        fail(e);
        dlg.querySelectorAll('.opt').forEach((x) => { x.disabled = false; });
      }
    }));
  });
}

/** Wire report/resolve buttons inside `root` for the given matches. */
export function bindMatchActions(root, matches, P, me, onDone) {
  root.querySelectorAll('[data-act="report"],[data-act="resolve"]').forEach((b) => {
    b.addEventListener('click', () => {
      const m = matches.find((x) => x.id === +b.dataset.id);
      if (m) scoreDialog(m, P, me, b.dataset.act === 'resolve', onDone);
    });
  });
}

/** Small SVG sparkline of ratings. */
export function sparkline(values) {
  if (values.length < 2) return '<p class="muted small">Play a few rated matches to see a rating trend.</p>';
  const min = Math.min(...values), max = Math.max(...values), span = max - min || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 100},${38 - ((v - min) / span) * 34}`).join(' ');
  return `<svg class="spark" viewBox="0 0 100 40" preserveAspectRatio="none" role="img"
      aria-label="Rating from ${Math.round(values[0])} to ${Math.round(values.at(-1))}">
    <polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>
    <div class="spark-l small muted"><span>${Math.round(min)}</span><span>${Math.round(max)}</span></div>`;
}
