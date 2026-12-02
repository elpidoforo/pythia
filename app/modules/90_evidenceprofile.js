'use strict';
// Evidence Profile: for one player, each stored per-90 metric shown as raw value, minutes behind it, a shrunken estimate toward the position-and-league-group mean
// (empirical-Bayes, normal-normal model, prior fitted from the pool in code), an interval, and a verdict computed in tested code (lib/evidenceprofile.js).
// Deliberately NO overall rating or single score. Read-only: no table is written. Synthetic demo tenant only; a real workspace gets an honest empty state.
const { q } = require('../lib/db'); const { HttpError } = require('../lib/util'); const auth = require('../lib/auth'); const collectors = require('../lib/collectors'); const E = require('../lib/evidenceprofile');
const cap = (name, def) => { const v = parseInt(process.env['PYTHIA_CAP_' + name], 10); return Number.isInteger(v) && v >= 0 ? v : def; };
const CAP_LIST = () => cap('EVIDENCEPROFILE_PLAYERS', 500), CAP_POOL = () => cap('EVIDENCEPROFILE_POOL', 20000);
const EVIDENCE = 'research method (idea from Mahmudlu et al. arXiv 2511.23072 and Andorra and Goebel arXiv 2412.05911; no code released, reimplemented from the general method, equations not verified against the papers)';
const SYN = 'Synthetic sample';
const METRICS = [{ key: 'm_prog_passes', label: 'Progressive passes /90' }, { key: 'm_aerials_won', label: 'Aerials won /90' }, { key: 'm_def_actions', label: 'Defensive actions /90' }, { key: 'm_final_third_passes', label: 'Final-third passes /90' }, { key: 'm_av90', label: 'Action value /90 (AV90)' }];
const KEYS = METRICS.map(m => m.key);
const NOT_SHOWN = [
  'There is deliberately no overall rating, total or ranking of players. Each metric is judged on its own.',
  'The model is normal-normal on per-90 rates: a player has one true level per metric, noisy observations scale with 1 / minutes, and the group of players with the same position and league group shares one prior. The prior is fitted from this pool by simple moments, not validated on real data.',
  'Season-to-season change in a player\'s true level is counted as noise, so intervals may be wider than needed. The pool mean and spreads are treated as known, so intervals are a little too narrow.',
  '"Cannot be told apart from average" means the interval contains the group mean. It does not mean the player is average.',
  'A shrunken estimate is a cautious guess, not a measurement. It is pulled toward the group mean most where minutes are few.',
  'Comparing two players: overlapping intervals mean they cannot be separated. Non-overlap is a rough screen, not a significance test, and nobody is ranked.',
  'Groups are position by league tier; league strength inside a tier is ignored. The five metrics are outfield per-90 numbers, so read goalkeepers with care. A season with no stored metrics is skipped: unknown, not zero.',
  'Minutes needed for a narrower interval is about the width only; the player\'s level, and so the verdict, may go either way.',
  'A player flagged as a minor is shown by initials only, unless your role may view minors (sporting director). Admin sees no names.',
  'A player whose seasons span more than one league tier is pooled and compared by the tier of the latest season only; earlier seasons at another tier are still counted in the minutes and in the raw value. Such a profile is flagged "mixed tiers".',
  'Per-player rows and values need the player.view permission. A role without it sees only this method description, with no player ids, positions or numbers.',
  'Not validated on real football data. The sample here is synthetic.',
];
const isSyn = (tenant) => !!q.get('SELECT 1 AS x FROM tenants WHERE id=? AND is_synthetic=1', tenant);
const num = (v, name, lo, hi, def, int) => { if (v == null || v === '') return def; const n = Number(v); if (!Number.isFinite(n) || (int && !Number.isInteger(n)) || n < lo || n > hi) throw new HttpError(422, `${name} must be ${int ? 'an integer' : 'a number'} from ${lo} to ${hi}`); return n; };
const params = (query) => ({ level: num(query.level, 'level', 0.5, 0.99, E.DEFAULTS.level, false), minMinutes: num(query.min_minutes, 'min_minutes', 0, 5000, E.DEFAULTS.minMinutes, true) });
const head = (tenant, extra) => ({ is_synthetic: true, label: SYN + ': invented players and numbers, not real people. The method is real; the numbers show it working, nothing more.', evidence_label: EVIDENCE, tenant_id: tenant, metrics: METRICS, not_shown: NOT_SHOWN, model: 'normal-normal on per-90 rates, group prior fitted from the pool (position and league tier)', ...extra });
const empty = (tenant, extra) => ({ is_synthetic: false, label: null, evidence_label: EVIDENCE, tenant_id: tenant, metrics: METRICS, not_shown: NOT_SHOWN, empty: true, empty_note: 'Nothing is shown for this workspace. The method has not been validated on real data and no stats provider covering Cyprus is confirmed, so no profile is computed. Nothing is invented to fill the gap.', ...extra });

// Per-player units from season rows. y is pooled per-90 over all seasons with the metric known (minutes-weighted); unknown seasons are skipped, never zero.
function loadPool(tenant) {
  const rows = q.all(`SELECT p.id,p.name,p.position,p.minor,s.season,s.minutes,k.tier,s.m_prog_passes,s.m_aerials_won,s.m_def_actions,s.m_final_third_passes,s.m_av90
    FROM players p JOIN player_seasons s ON s.player_id=p.id AND s.tenant_id=p.tenant_id LEFT JOIN competitions k ON k.id=s.competition_id AND k.tenant_id=p.tenant_id
    WHERE p.tenant_id=? ORDER BY p.id, s.season LIMIT ?`, tenant, CAP_POOL() + 1), by = new Map(), truncated = rows.length > CAP_POOL(); if (truncated) rows.length = CAP_POOL();
  for (const r of rows) { let p = by.get(r.id); if (!p) by.set(r.id, p = { id: r.id, tenant_id: tenant, name: r.name, position: r.position, minor: r.minor, seasonsRows: [] }); p.seasonsRows.push(r); p.tier = r.tier; }
  by.truncated = truncated; // the pool LIMIT cut rows: pools, priors and profiles may be incomplete
  for (const p of by.values()) { p.mixed_tiers = new Set(p.seasonsRows.map(r => r.tier).filter(t => t != null)).size > 1; p.group = `${p.position}|${p.tier == null ? 'tier unknown' : 'tier ' + p.tier}`; p.league_group = p.tier == null ? 'tier unknown' : 'tier ' + p.tier;
    p.m = {}; for (const k of KEYS) { const ss = p.seasonsRows.filter(r => r[k] != null && Number.isFinite(r[k]) && r.minutes > 0).map(r => ({ season: r.season, y: r[k], minutes: r.minutes })), M = ss.reduce((s, x) => s + x.minutes, 0);
      p.m[k] = ss.length ? { y: ss.reduce((s, x) => s + x.y * x.minutes, 0) / M, minutes: M, seasons: ss } : null; } }
  return by;
}
const priors = (pool) => { const memo = new Map(); return (group, k) => { const key = group + '|' + k; if (!memo.has(key)) memo.set(key, E.fitNormalPrior([...pool.values()].filter(p => p.group === group && p.m[k]).map(p => ({ y: p.m[k].y, minutes: p.m[k].minutes, seasons: p.m[k].seasons })))); return memo.get(key); }; };
// Roles without player.view get an opaque alias id, no name and no position. (The endpoints below return no per-player rows or values to them at all; this is the second line of defence.)
const who = (user, p) => { const see = auth.can(user, 'player.view'); return { id: see ? p.id : auth.aliasId(p.tenant_id, p.id), name: see ? auth.playerName(user, p) : null, name_hidden: !see, name_initials_only: see && auth.isMinor(p) && !auth.can(user, 'minor.view'), position: see ? p.position : null, league_group: p.league_group, mixed_tiers: !!p.mixed_tiers }; };
const WITHHELD = 'Per-player values need the player.view permission; your role does not have it, so no player rows, ids, positions or numbers are shown (unknown to you, not zero).';
const seeing = (user) => auth.can(user, 'player.view');
function profileOf(pool, getPrior, p, user, opts) {
  const metrics = METRICS.map(({ key, label }) => { const m = p.m[key], pr = getPrior(p.group, key), r = E.shrinkRate({ raw: m ? m.y : null, minutes: m ? m.minutes : null, seasons: m ? m.seasons.length : 0 }, pr, opts);
    return { key, label, ...r, coverage: m ? `${m.minutes} minutes over ${m.seasons.length} season${m.seasons.length === 1 ? '' : 's'}` : 'no minutes: metric not stored for this player', group_n: pr.units ?? null, prior: pr.abstain ? { abstain: true, reason: pr.reason } : { abstain: false, mean: pr.mean, tau2: pr.tau2, noise_var_per90: pr.noise_var_per90, units: pr.units, pairs: pr.pairs } }; });
  return { player: who(user, p), group: p.group, mixed_tiers: !!p.mixed_tiers, truncated: !!pool.truncated, level: opts.level, min_minutes: opts.minMinutes, metrics };
}
function ensure(tenant) { if (!isSyn(tenant)) return { skipped: true }; collectors.ensure('players_stats', tenant); return { skipped: false }; }
const getPlayer = (pool, id, tenant) => { if (typeof id !== 'string' || !id) throw new HttpError(422, 'player_id required'); const p = pool.get(id); if (!p) { if (!q.get('SELECT 1 AS x FROM players WHERE id=? AND tenant_id=?', id, tenant)) throw new HttpError(404, 'Player not found'); return null; } return p; };

function register(router) {
  const P = 'evidenceprofile.view';
  router.get('/evidenceprofile/overview', P, ({ tenant, user }) => {
    if (!isSyn(tenant)) return empty(tenant, { players: [], total: 0, truncated: false });
    ensure(tenant); const pool = loadPool(tenant), all = [...pool.values()], lim = CAP_LIST();
    if (!seeing(user)) return { ...head(tenant, { defaults: E.DEFAULTS }), players: [], players_hidden: true, withheld_note: WITHHELD, total: all.length, truncated: false, pool_truncated: !!pool.truncated };
    const players = all.slice(0, lim).map(p => ({ ...who(user, p), minutes: p.seasonsRows.reduce((s, r) => s + (r.minutes || 0), 0), metrics_known: KEYS.filter(k => p.m[k]).length }));
    return { ...head(tenant, { defaults: E.DEFAULTS }), players, players_hidden: false, total: all.length, truncated: all.length > lim, pool_truncated: !!pool.truncated };
  });
  router.get('/evidenceprofile', P, ({ tenant, user, query }) => {
    const opts = params(query); if (!query.player_id) throw new HttpError(422, 'player_id required');
    if (!isSyn(tenant)) return empty(tenant, { player: null, profile: null });
    if (!seeing(user)) return head(tenant, { withheld: true, reason: WITHHELD, ...opts, player: { id: auth.aliasId(tenant, String(query.player_id)), name: null, name_hidden: true, position: null }, profile: null });
    ensure(tenant); const pool = loadPool(tenant), p = getPlayer(pool, query.player_id, tenant);
    if (!p) return head(tenant, { abstain: true, reason: 'This player has no season row, so no profile is shown (unknown, not zero).', ...opts, profile: null });
    return head(tenant, { ...profileOf(pool, priors(pool), p, user, opts) });
  });
  router.get('/evidenceprofile/compare', P, ({ tenant, user, query }) => {
    const opts = params(query); if (!query.a || !query.b) throw new HttpError(422, 'a and b (two player ids) required'); if (query.a === query.b) throw new HttpError(422, 'a and b must be two different players');
    if (!isSyn(tenant)) return empty(tenant, { comparison: null });
    if (!seeing(user)) return head(tenant, { withheld: true, reason: WITHHELD, comparison: null, level: opts.level, min_minutes: opts.minMinutes });
    ensure(tenant); const pool = loadPool(tenant), pa = getPlayer(pool, query.a, tenant), pb = getPlayer(pool, query.b, tenant);
    if (!pa || !pb) return head(tenant, { abstain: true, reason: 'A player has no season row, so no comparison is shown (unknown, not zero).', comparison: null });
    const gp = priors(pool), A = profileOf(pool, gp, pa, user, opts), B = profileOf(pool, gp, pb, user, opts);
    const rows = METRICS.map(({ key, label }, i) => ({ key, label, a: { shrunk: A.metrics[i].shrunk, lower: A.metrics[i].lower, upper: A.metrics[i].upper, minutes: A.metrics[i].minutes, verdict_code: A.metrics[i].verdict_code }, b: { shrunk: B.metrics[i].shrunk, lower: B.metrics[i].lower, upper: B.metrics[i].upper, minutes: B.metrics[i].minutes, verdict_code: B.metrics[i].verdict_code }, ...E.compareIntervals(A.metrics[i], B.metrics[i]) }));
    return head(tenant, { level: opts.level, min_minutes: opts.minMinutes, a: A.player, b: B.player, same_group: pa.group === pb.group, group_note: pa.group === pb.group ? null : 'The two players are in different position or league groups, so each is shrunk toward a different mean; the comparison is on the per-90 scale only and ignores league strength.', rows });
  });
}
module.exports = { register, ensure, METRICS, KEYS, loadPool, EVIDENCE };
