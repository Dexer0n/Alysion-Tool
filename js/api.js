// Data access. Every write goes through a database function (rpc) except own-profile edits.
let sb = null;
const profileCache = new Map();

export function init(cfg) {
  sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, {
    auth: { flowType: 'pkce', detectSessionInUrl: true, persistSession: true, autoRefreshToken: true },
  });
  return sb;
}
export const auth = () => sb.auth;

function ok({ data, error }) {
  if (error) throw new Error(error.message || 'Request failed');
  return data;
}

export const rpc = async (fn, args = {}) => ok(await sb.rpc(fn, args));

export function signIn() {
  return sb.auth.signInWithOAuth({
    provider: 'discord',
    options: { redirectTo: location.origin + location.pathname, scopes: 'identify' },
  });
}
export const signOut = (scope = 'global') => sb.auth.signOut({ scope });

// ---- profiles & ratings ----------------------------------------------------

const uniq = (ids) => [...new Set(ids.filter(Boolean))];

export async function profiles(ids) {
  const need = uniq(ids).filter((id) => !profileCache.has(id));
  if (need.length) {
    const rows = ok(await sb.from('profiles').select('*').in('id', need));   // '*': tolerant of schema additions
    rows.forEach((r) => profileCache.set(r.id, r));
  }
  const out = {};
  uniq(ids).forEach((id) => { out[id] = profileCache.get(id); });
  return out;
}
export function forgetProfile(id) { profileCache.delete(id); }

export async function profile(id) {
  profileCache.delete(id);
  return (await profiles([id]))[id] || null;
}

export async function ratings(ids) {
  const list = uniq(ids);
  if (!list.length) return {};
  const rows = ok(await sb.from('ratings').select('user_id,rating,rd,games').in('user_id', list));
  return Object.fromEntries(rows.map((r) => [r.user_id, r]));
}

export async function updateProfile(id, fields) {
  ok(await sb.from('profiles').update(fields).eq('id', id));
  profileCache.delete(id);
}

export async function allProfiles() {
  const rows = ok(await sb.from('profiles').select('*').order('username').limit(1000));
  rows.forEach((r) => profileCache.set(r.id, r));
  return rows;
}

// ---- tournaments -------------------------------------------------------------

export async function tournaments(statuses, limit = 50) {
  let q = sb.from('tournaments')
    .select('id,name,format,best_of,status,season,starts_at,max_players,organizer_id,created_at,completed_at,rated');
  if (statuses) q = q.in('status', statuses);
  return ok(await q.order('created_at', { ascending: false }).limit(limit));
}

export async function participantCounts(tids) {
  if (!tids.length) return {};
  const rows = ok(await sb.from('participants').select('tournament_id').in('tournament_id', tids));
  const c = {};
  rows.forEach((r) => { c[r.tournament_id] = (c[r.tournament_id] || 0) + 1; });
  return c;
}

/** Ids of the given tournaments that have at least one played game (a completed match). */
export async function playedTournaments(tids) {
  if (!tids.length) return new Set();
  const rows = ok(await sb.from('matches').select('tournament_id').in('tournament_id', tids).eq('status', 'completed'));
  return new Set(rows.map((r) => r.tournament_id));
}

export async function tournament(id) {
  const t = ok(await sb.from('tournaments').select('*').eq('id', id).maybeSingle());
  if (!t) return null;
  const [parts, matches] = await Promise.all([
    sb.from('participants').select('*').eq('tournament_id', id).order('joined_at').then(ok),
    sb.from('matches').select('*').eq('tournament_id', id).order('id').then(ok),
  ]);
  const open = matches.filter((m) => m.status === 'ready' || m.status === 'disputed').map((m) => m.id);
  const reports = open.length
    ? ok(await sb.from('match_reports').select('match_id,reporter,p1_score,p2_score').in('match_id', open))
    : [];
  const standings = (t.format === 'round_robin' || t.format === 'swiss') && t.status !== 'registration'
    ? await rpc('standings', { p_tid: id })
    : [];
  return { t, parts, matches, reports, standings };
}

// ---- matches -----------------------------------------------------------------

export async function playerMatches(uid, statuses, limit = 30) {
  return ok(await sb.from('matches').select('*')
    .or(`p1.eq.${uid},p2.eq.${uid}`)
    .in('status', statuses)
    .order('id', { ascending: false })
    .limit(limit));
}

export async function recentResults(limit = 8) {
  return ok(await sb.from('matches').select('*').eq('status', 'completed')
    .order('completed_at', { ascending: false }).limit(limit));
}

export async function reportsFor(matchIds) {
  if (!matchIds.length) return [];
  return ok(await sb.from('match_reports').select('match_id,reporter,p1_score,p2_score').in('match_id', matchIds));
}

export async function tournamentNames(ids) {
  const list = uniq(ids);
  if (!list.length) return {};
  const rows = ok(await sb.from('tournaments').select('id,name').in('id', list));
  return Object.fromEntries(rows.map((r) => [r.id, r.name]));
}

// ---- ladder ------------------------------------------------------------------

export async function leaderboard(limit = 200) {
  return ok(await sb.from('leaderboard').select('*').order('rating', { ascending: false }).limit(limit));
}

export async function seasonPoints() {
  return ok(await sb.from('season_points').select('*').order('points', { ascending: false }).limit(1000));
}

/** Win/loss record: only the player and admins can read it (migration 004). Null when not allowed. */
export async function playerRecord(uid) {
  const { data, error } = await sb.rpc('player_record', { p_user: uid });
  if (!error) return data?.[0] || { wins: 0, losses: 0, games: 0 };
  if (!/player_record/.test(error.message || '')) return null;
  // site not migrated yet: the columns are still readable
  const { data: r } = await sb.from('ratings').select('wins,losses,games').eq('user_id', uid).maybeSingle();
  return r || { wins: 0, losses: 0, games: 0 };
}

export async function playerHistory(uid) {
  const [hist, placements] = await Promise.all([
    sb.from('rating_history').select('rating_after,created_at').eq('user_id', uid).order('created_at').limit(500).then(ok),
    sb.from('participants').select('tournament_id,placement,points_awarded').eq('user_id', uid).order('joined_at', { ascending: false }).limit(50).then(ok),
  ]);
  return { hist, placements };
}

// ---- decks (migration 003). Return null when the feature isn't installed yet. ----

async function optional(q) {
  const { data, error } = await q;
  return error ? null : data;
}
/** Decks of a tournament that this viewer may see (own, all for admins, all after the event). */
export const tournamentDecks = (tid) =>
  optional(sb.from('decks').select('user_id,deck').eq('tournament_id', tid));
export const decksOf = (tids) => (tids.length
  ? optional(sb.from('decks').select('tournament_id,user_id,deck').in('tournament_id', tids)) : Promise.resolve([]));
export const playerDecks = (uid) =>
  optional(sb.from('decks').select('tournament_id,deck').eq('user_id', uid));
/** Deck names this viewer can see, for autocomplete. */
export async function deckNames() {
  const rows = await optional(sb.from('decks').select('deck').limit(1000));
  const seen = new Map();
  (rows || []).forEach((r) => { const k = r.deck.toLowerCase(); if (!seen.has(k)) seen.set(k, r.deck); });
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

// ---- seasons & titles (migration 006). Null when the feature isn't installed yet. ----

export async function seasons() {
  return optional(sb.from('seasons').select('*').order('closed_at', { ascending: false }));
}

export async function seasonAwards(uid = null) {
  let q = sb.from('season_awards').select('*');
  if (uid) q = q.eq('user_id', uid);
  return optional(q.order('place'));
}

/** Top-3 placements of finished tournaments, newest first: [{ t, top: [participant rows] }] */
export async function podiums(limit = 100) {
  const ts = ok(await sb.from('tournaments').select('id,name,season,format,completed_at').eq('status', 'completed')
    .order('completed_at', { ascending: false }).limit(limit));
  if (!ts.length) return [];
  const rows = ok(await sb.from('participants').select('tournament_id,user_id,placement')
    .in('tournament_id', ts.map((t) => t.id)).lte('placement', 3).order('placement'));
  return ts.map((t) => ({ t, top: rows.filter((r) => r.tournament_id === t.id) }));
}
