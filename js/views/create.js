import * as api from '../api.js';
import { esc, fail, toast } from '../ui.js';
import { isOrganizer } from '../app.js';

export default async function create(el, _p, { state }) {
  if (!state.me) {
    el.innerHTML = '<section class="wrap"><div class="empty"><h2>Sign in to host a tournament</h2></div></section>';
    return;
  }
  if (!isOrganizer()) {
    el.innerHTML = `<section class="wrap"><div class="empty"><h2>Organizer role needed</h2>
      <p>Only organizers can create tournaments. Ask an admin to give you the role.</p></div></section>`;
    return;
  }
  el.innerHTML = `<section class="wrap narrow">
    <div class="page-h"><h1>New tournament</h1></div>
    <form id="f" class="form" novalidate>
      <label>Name<input name="name" required minlength="3" maxlength="80" placeholder="Friday Night Brawl #1"></label>
      <label>Description <span class="muted">(rules, check-in time, prizes)</span>
        <textarea name="description" rows="4" maxlength="2000"></textarea></label>
      <div class="cols">
        <label>Format<select name="format">
          <option value="single_elim">Single elimination</option>
          <option value="double_elim">Double elimination</option>
          <option value="round_robin">Round robin (league)</option>
          <option value="swiss">Swiss</option></select></label>
        <label>Match length<select name="best_of">
          <option value="1">Best of 1</option><option value="3" selected>Best of 3</option>
          <option value="5">Best of 5</option><option value="7">Best of 7</option></select></label>
      </div>
      <p class="hint" id="fmt-hint"></p>
      <div class="cols">
        <label>Max players <span class="muted">(optional)</span><input name="max_players" type="number" min="2" max="256" inputmode="numeric"></label>
        <label>Start time <span class="muted">(optional)</span><input name="starts_at" type="datetime-local"></label>
      </div>
      <div class="cols">
        <label>Season tag <span class="muted">(optional)</span><input name="season" maxlength="40" placeholder="Season 1"></label>
        <label class="check"><input type="checkbox" name="rated" checked> Rated: matches change ladder ratings</label>
      </div>
      <fieldset id="league" hidden>
        <legend>League points</legend>
        <div class="cols3">
          <label>Win<input name="points_win" type="number" value="3" min="0" max="100"></label>
          <label>Loss<input name="points_loss" type="number" value="0" min="0" max="100"></label>
          <label>Bye<input name="points_bye" type="number" value="3" min="0" max="100"></label>
        </div>
        <label id="swiss-rounds" hidden>Swiss rounds <span class="muted">(blank = log₂ of player count)</span>
          <input name="swiss_rounds" type="number" min="1" max="15"></label>
      </fieldset>
      <label>Season points by placement <span class="muted">(1st, 2nd, 3rd…; comma separated)</span>
        <input name="placement_points" value="100, 70, 50, 50, 30, 30, 30, 30" inputmode="numeric"></label>
      <p class="hint">Players earn these when the tournament ends. They add up on the season-points ladder.</p>
      <div class="row end"><a class="btn ghost" href="#/tournaments">Cancel</a><button class="btn pri" type="submit">Create tournament</button></div>
    </form>
  </section>`;

  const f = el.querySelector('#f');
  const hints = {
    single_elim: 'Lose once and you are out. Fastest format. Seeds by ladder rating or at random.',
    double_elim: 'Losers drop to a second bracket. The grand final is reset if the losers-bracket player wins it.',
    round_robin: 'Everyone plays everyone. Matches can be played in any order. Ranked by points, then game difference.',
    swiss: 'Players with similar records meet each round, no rematches where possible. The next round is paired automatically.',
  };
  const sync = () => {
    const fmt = f.format.value;
    el.querySelector('#fmt-hint').textContent = hints[fmt];
    el.querySelector('#league').hidden = !(fmt === 'round_robin' || fmt === 'swiss');
    el.querySelector('#swiss-rounds').hidden = fmt !== 'swiss';
  };
  f.format.addEventListener('change', sync);
  sync();

  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(f));
    if (v.name.trim().length < 3) { toast('Name needs at least 3 characters', 'err'); f.name.focus(); return; }
    const pp = v.placement_points.split(/[,\s]+/).filter(Boolean).map(Number);
    if (pp.some((n) => !Number.isInteger(n) || n < 0)) { toast('Placement points must be whole numbers', 'err'); return; }
    const num = (x) => (x === '' || x == null ? null : Number(x));
    const btn = f.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      const id = await api.rpc('create_tournament', {
        p_name: v.name, p_description: v.description, p_format: v.format, p_best_of: Number(v.best_of),
        p_max_players: num(v.max_players), p_rated: f.rated.checked,
        p_points_win: num(v.points_win) ?? 3, p_points_loss: num(v.points_loss) ?? 0, p_points_bye: num(v.points_bye) ?? 3,
        p_placement_points: pp, p_swiss_rounds: v.format === 'swiss' ? num(v.swiss_rounds) : null,
        p_season: v.season, p_starts_at: v.starts_at ? new Date(v.starts_at).toISOString() : null,
      });
      toast('Tournament created. Share the link so players can join.');
      location.hash = `#/t/${esc(id)}`;
    } catch (err) { fail(err); btn.disabled = false; }
  });
}
