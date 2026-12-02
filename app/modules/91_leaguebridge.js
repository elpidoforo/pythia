'use strict';
// League Bridge: how do per-90 numbers change when players move from competition X to competition Y?
// For each ordered pair (X to Y) the movers are players with a season row in X and a row in Y in the next season. For each of the five per-90 metrics
// of the Similar Player Finder (modules/84_similar.js) the tool computes the mean LOG RATIO of after / before for movers with enough minutes on both sides,
// shrinks it toward "no league effect", and gives an interval. A pair with fewer than 5 comparable movers abstains ("too few comparable movers"); below 10
// movers the result carries a low-link warning. A projection endpoint applies the factor to one player's own number and shows the range; if the pair
// abstains it says "no projection" and invents nothing. Unknown stays unknown: a missing or non-positive value is left out of that metric, never read as zero.
//
// How this differs from the existing /translation (modules/30_forecast.js): translation() reads the synthetic `transfers` table, one number (AV90 only),
// centre-backs only, shrinks the mean log change with weight n/(n+10) and has no interval, no minutes gate and no abstention below a minimum. League Bridge
// reuses the same shrinkage form and the same prior weight (10) so the two stay comparable, but works per metric from season rows of any position, requires a
// minutes threshold on both sides, adds a t-interval and an approximate individual range, abstains under 5 movers, and never chains through a third league.
//
// Method source: idea from Dinsdale and Gallagher, Transfer Portal, arXiv 2201.11533 (neural net, no code); this tool is a transparent shrinkage-factor version
// of our own design, not validated. League-strength link idea from Shelopugin and Sirotkin, arXiv 2310.11459 (GlickoSoccer, MIT); no code copied.
//
// Synthetic tenant: the seed has no player who changes competition, so ensure(tenant) adds a labelled deterministic Synthetic sample of movers in a SEPARATE
// table (bridge_movers). It never touches players, player_seasons or any other tool's tables, so other tools' counts do not change. It writes only to a
// synthetic tenant, only once, and only when the tenant has fewer than 30 real transitions in player_seasons. A real tenant such as t_open gets an honest empty state.
const { q, migrate } = require('../lib/db'); const { HttpError, rng } = require('../lib/util'); const auth = require('../lib/auth'); const audit = require('../lib/audit'); const U = require('../lib/uncertainty');
const { KEYS } = require('./84_similar');

migrate('leaguebridge_001', `
CREATE TABLE bridge_movers (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, label TEXT NOT NULL, from_comp_id TEXT NOT NULL, to_comp_id TEXT NOT NULL, season_before TEXT, season_after TEXT,
  minutes_before INTEGER, minutes_after INTEGER,
  b_prog REAL, b_aerials REAL, b_def REAL, b_final REAL, b_av90 REAL, a_prog REAL, a_aerials REAL, a_def REAL, a_final REAL, a_av90 REAL, is_synthetic INTEGER NOT NULL DEFAULT 1);
CREATE INDEX bridge_movers_t ON bridge_movers(tenant_id, from_comp_id, to_comp_id);
`);

const cap = (name, def) => { const v = parseInt(process.env['PYTHIA_CAP_' + name], 10); return Number.isInteger(v) && v >= 0 ? v : def; };
const CAP_ROWS = () => cap('LEAGUEBRIDGE', 50000);          // season rows read per request
const CAP_LIST = () => cap('LEAGUEBRIDGE_MOVERS', 25);      // movers listed in a pair detail
const MIN_MOVERS = 5, LOW_LINK_BELOW = 10, PRIOR_WEIGHT = 10, LEVEL = 0.9, INDIVIDUAL_ALPHA = 0.2, DEFAULT_MIN_MINUTES = 900, ENOUGH_REAL = 30;
const SYN = 'Synthetic sample';
const EVIDENCE = 'idea from Dinsdale and Gallagher, Transfer Portal, arXiv 2201.11533 (neural net, no code); this tool is a transparent shrinkage-factor version of our own design, not validated. League-strength link idea from Shelopugin and Sirotkin, arXiv 2310.11459 (GlickoSoccer, MIT; no code copied).';
const METRICS = [
  { key: 'm_prog_passes', label: 'Progressive passes /90', short: 'prog' }, { key: 'm_aerials_won', label: 'Aerials won /90', short: 'aerials' }, { key: 'm_def_actions', label: 'Defensive actions /90', short: 'def' },
  { key: 'm_final_third_passes', label: 'Final-third passes /90', short: 'final' }, { key: 'm_av90', label: 'Action value /90 (AV90)', short: 'av90' },
];
const NOT_SHOWN = [
  { code: 'survivorship', en: 'Survivorship: the movers are only the players who moved, not all players. Clubs choose who to sign and who to sell, so a mover\'s change can reflect that choice as much as the league. The factor is not the effect of the league on a typical player.' },
  { code: 'no_chaining', en: 'No chaining in v1: a factor is shown only for a pair with its own direct movers. Nothing is multiplied through a third league, and the reverse pair (Y to X) is not inverted either.' },
  { code: 'not_causal', en: 'A factor is an average change in the numbers of players who moved. It does not say what a given player would do: age, role, tactics, minutes and form are not in the model.' },
  { code: 'interval_mean', en: 'The interval is for the average factor (sampling noise only). The wider individual range is approximate: it comes from leave-one-out residuals, has no held-out calibration and carries no coverage guarantee.' },
  { code: 'shrink_choice', en: 'Shrinkage toward "no league effect" uses a fixed prior weight of 10 movers, the same as the existing league translation. It is a design choice, not a fitted value.' },
  { code: 'five_metrics', en: 'Only the five stored per-90 metrics are used. A value that is missing, or not above zero, is left out of that metric for that mover: unknown, never zero.' },
  { code: 'minutes_gate', en: 'Movers need enough minutes in both seasons. Movers below the threshold are counted apart and not used.' },
  { code: 'not_validated', en: 'Not validated on real football data. The sample here is synthetic and has built-in effects, so a recovered factor shows the arithmetic works, not that football behaves this way.' },
];
const isSyn = (tenant) => !!q.get('SELECT 1 AS x FROM tenants WHERE id=? AND is_synthetic=1', tenant);
const fin = (v) => typeof v === 'number' && Number.isFinite(v);
const r4 = (v) => (v == null ? null : +v.toFixed(4)); const r3 = (v) => (v == null ? null : +v.toFixed(3));
const intParam = (v, name, lo, hi, def) => { if (v == null || v === '') return def; if (!/^\d+$/.test(String(v))) throw new HttpError(422, `${name} must be a whole number ${lo}-${hi}`); const n = Number(v); if (n < lo || n > hi) throw new HttpError(422, `${name} must be a whole number ${lo}-${hi}`); return n; };

// ---------------------------------------------------------------- pure computation (tested)
// Student t distribution via the regularised incomplete beta already in lib/uncertainty.js.
function tCdf(t, df) { const x = df / (df + t * t), i = U.betaCdf(x, df / 2, 0.5); return t > 0 ? 1 - i / 2 : i / 2; }
function tQuantile(p, df) { // upper-tail quantile for p in (0.5, 1), bisection on the monotone CDF
  if (!(p > 0.5 && p < 1) || !(df >= 1)) throw new RangeError('p must be in (0.5,1) and df >= 1');
  let lo = 0, hi = 1000; for (let i = 0; i < 200; i++) { const m = (lo + hi) / 2; if (tCdf(m, df) < p) lo = m; else hi = m; } return (lo + hi) / 2;
}
// Shrunk league factor from the log ratios (after / before) of comparable movers.
//  mean, sample sd, se = sd / sqrt(n). Shrunk log factor = w * mean with w = n / (n + priorWeight), shrinking toward 0 (no league effect).
//  Interval: the t-interval of the UNSHRUNK mean, widened if needed to contain the shrunk point (shrinkage never makes the interval narrower than the data allow).
//  Individual range: leave-one-out absolute residuals around the shrunk centre, through the split-conformal helper (approximate, not a guarantee).
function computeFactor(logs, { priorWeight = PRIOR_WEIGHT, level = LEVEL, minMovers = MIN_MOVERS, lowLinkBelow = LOW_LINK_BELOW } = {}) {
  const x = (logs || []).filter(fin), n = x.length;
  if (n < minMovers) return { abstain: true, code: 'too_few_movers', reason: 'too few comparable movers', n, needed: minMovers };
  const mean = x.reduce((s, v) => s + v, 0) / n, sd = Math.sqrt(x.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1)), se = sd / Math.sqrt(n);
  const w = n / (n + priorWeight), shrunk = w * mean, t = tQuantile(1 - (1 - level) / 2, n - 1);
  const lo = Math.min(mean - t * se, shrunk), hi = Math.max(mean + t * se, shrunk);
  const loo = x.map((v, i) => Math.abs(v - (x.reduce((s, u) => s + u, 0) - v) / (n - 1)));
  // no spread among the movers (sd 0): residuals are all zero, so a conformal range would have zero width and look falsely precise. Abstain from it.
  const noSpread = !(sd > 1e-9), ind = noSpread ? { abstain: true } : U.conformalInterval(loo, shrunk, INDIVIDUAL_ALPHA);
  const low = n < lowLinkBelow;
  return { abstain: false, n, mean_log_ratio: r4(mean), sd_log_ratio: r4(sd), se: r4(se), prior_weight: priorWeight, weight_on_data: r4(w), shrunk_log_ratio: r4(shrunk),
    factor: r4(Math.exp(shrunk)), raw_factor: r4(Math.exp(mean)), level, interval: [r4(Math.exp(lo)), r4(Math.exp(hi))],
    individual_range: ind.abstain ? null : { level: 1 - INDIVIDUAL_ALPHA, factor_low: r4(Math.exp(ind.lower)), factor_high: r4(Math.exp(ind.upper)), note: 'approximate, leave-one-out, no coverage guarantee' },
    individual_range_note: noSpread ? 'no individual range: the movers show no spread (sd 0), so the residual-based range would be falsely narrow' : null,
    low_link: low, warning: low ? `low link: only ${n} movers (fewer than ${lowLinkBelow}); read the factor and its interval with care` : null };
}
// Season label to a start year, so that only CONSECUTIVE seasons make a move.
function seasonYear(s) { const m = /^(\d{4})(?:\/\d{2})?$/.exec(String(s ?? '')); return m ? Number(m[1]) : null; }
// rows: player_seasons rows (player_id, season, competition_id, club_id, minutes, m_*). Adjacent consecutive seasons in different competitions are one move.
// Only direct moves are made: a player who goes X, Y, Z gives X to Y and Y to Z, never X to Z. A player with two rows in one season is ambiguous and skipped.
function transitionsFromRows(rows) {
  const byP = new Map(), out = [], excl = { ambiguous_season: 0, unparsable_season: 0 };
  for (const r of rows) { if (!byP.has(r.player_id)) byP.set(r.player_id, []); byP.get(r.player_id).push(r); }
  for (const [pid, list] of byP) {
    const bySeason = new Map(); let bad = 0;
    for (const r of list) { const y = seasonYear(r.season); if (y == null) { bad++; continue; } if (!bySeason.has(y)) bySeason.set(y, []); bySeason.get(y).push(r); }
    excl.unparsable_season += bad;
    const years = [...bySeason.keys()].sort((a, b) => a - b);
    for (const y of years) if (bySeason.get(y).length > 1) excl.ambiguous_season++;
    for (const y of years) {
      const a = bySeason.get(y), b = bySeason.get(y + 1); if (!b || a.length !== 1 || b.length !== 1) continue;
      if (a[0].competition_id === b[0].competition_id) continue;
      out.push({ id: pid, player_id: pid, source: 'player_seasons', from: a[0].competition_id, to: b[0].competition_id, season_before: a[0].season, season_after: b[0].season,
        minutes_before: a[0].minutes, minutes_after: b[0].minutes, before: Object.fromEntries(KEYS.map(k => [k, a[0][k] ?? null])), after: Object.fromEntries(KEYS.map(k => [k, b[0][k] ?? null])) });
    }
  }
  return { transitions: out, excluded: excl };
}
// Summary for one ordered pair from its movers (any minutes). n_movers counts only movers with at least minMinutes on both sides.
function pairSummary(transitions, { minMinutes = DEFAULT_MIN_MINUTES } = {}) {
  const ok = transitions.filter(t => fin(t.minutes_before) && fin(t.minutes_after) && t.minutes_before >= minMinutes && t.minutes_after >= minMinutes);
  const n = ok.length, abstain = n < MIN_MOVERS, metrics = {};
  for (const m of METRICS) {
    const logs = ok.map(t => { const b = t.before[m.key], a = t.after[m.key]; return fin(b) && fin(a) && b > 0 && a > 0 ? Math.log(a / b) : null; }).filter(v => v !== null);
    if (abstain) { metrics[m.key] = { abstain: true, code: 'too_few_movers', reason: 'too few comparable movers', n: logs.length, needed: MIN_MOVERS }; continue; }
    const f = computeFactor(logs);
    metrics[m.key] = f.abstain ? { ...f, code: 'too_few_metric', reason: 'too few comparable movers with this metric known on both sides' } : f;
  }
  const low = !abstain && n < LOW_LINK_BELOW;
  return { n_movers: n, n_seen: transitions.length, n_below_minutes: transitions.length - n, min_minutes: minMinutes, abstain, code: abstain ? 'too_few_movers' : null,
    reason: abstain ? `too few comparable movers (${n}, need ${MIN_MOVERS})` : null, low_link: low, warning: low ? `low link: only ${n} movers (fewer than ${LOW_LINK_BELOW})` : null, metrics };
}
// Project one player's value through a metric factor. Never called for an abstained metric.
function project(value, f) {
  if (!fin(value) || value <= 0) return { abstain: true, code: 'value_unknown', reason: 'the player\'s own value is unknown or not above zero, so nothing is projected (a ratio factor cannot be applied to it; unknown is not zero)' };
  if (!f || f.abstain) return { abstain: true, code: 'no_factor', reason: 'no projection: ' + ((f && f.reason) || 'no factor') };
  return { abstain: false, projected: r3(value * f.factor), projected_range: [r3(value * f.interval[0]), r3(value * f.interval[1])],
    individual_range: f.individual_range ? [r3(value * f.individual_range.factor_low), r3(value * f.individual_range.factor_high)] : null };
}

// ---------------------------------------------------------------- data
function loadMovers(tenant) {
  const lim = CAP_ROWS(), rows = q.all('SELECT player_id,season,competition_id,club_id,minutes,m_prog_passes,m_aerials_won,m_def_actions,m_final_third_passes,m_av90 FROM player_seasons WHERE tenant_id=? ORDER BY player_id, season, id LIMIT ?', tenant, lim + 1);
  const truncated = rows.length > lim; if (truncated) rows.length = lim;
  const { transitions, excluded } = transitionsFromRows(rows);
  for (const b of q.all('SELECT * FROM bridge_movers WHERE tenant_id=? ORDER BY id', tenant)) {
    const pick = (p) => ({ m_prog_passes: b[p + 'prog'], m_aerials_won: b[p + 'aerials'], m_def_actions: b[p + 'def'], m_final_third_passes: b[p + 'final'], m_av90: b[p + 'av90'] });
    transitions.push({ id: b.id, player_id: null, label: b.label, source: 'bridge_sample', from: b.from_comp_id, to: b.to_comp_id, season_before: b.season_before, season_after: b.season_after,
      minutes_before: b.minutes_before, minutes_after: b.minutes_after, before: pick('b_'), after: pick('a_') });
  }
  return { transitions, excluded, truncated };
}
const byPair = (transitions) => { const m = new Map(); for (const t of transitions) { const k = t.from + '|' + t.to; if (!m.has(k)) m.set(k, []); m.get(k).push(t); } return m; };
const compNames = (tenant) => new Map(q.all('SELECT id,name,tier FROM competitions WHERE tenant_id=? ORDER BY id', tenant).map(c => [c.id, c]));
const nameOf = (names, id) => (names.get(id) ? names.get(id).name : id);

// Synthetic plan: [from, to, movers, planted log change per metric (prog, aerials, def, final, av90)]. The effects are invented for the demo and said so on the page.
const PLAN = [
  ['c_cy2', 'c_cy1', 14, [-0.06, 0.00, -0.04, -0.07, -0.10]],
  ['c_cy1', 'c_gr', 12, [-0.10, -0.02, -0.05, -0.08, -0.12]],
  ['c_pt2', 'c_cy1', 10, [-0.04, 0.01, -0.03, -0.05, -0.07]],
  ['c_gr', 'c_cy1', 7, [0.08, 0.02, 0.04, 0.06, 0.10]],
  ['c_cy1', 'c_be', 3, [-0.12, -0.03, -0.06, -0.10, -0.15]],
];
function ensure(tenant, plan = PLAN) {
  if (!isSyn(tenant)) return { skipped: true, note: 'Synthetic movers are only created for a synthetic tenant.' };
  if (q.get('SELECT 1 AS x FROM bridge_movers WHERE tenant_id=? LIMIT 1', tenant)) return { skipped: false, seeded: false };
  const have = loadMovers(tenant).transitions.length; // real transitions already in the tenant (no bridge rows exist yet)
  if (have >= ENOUGH_REAL) return { skipped: true, seeded: false, note: `Not needed: the tenant already has ${have} transitions in player_seasons.` };
  const comps = new Set(q.all('SELECT id FROM competitions WHERE tenant_id=?', tenant).map(c => c.id));
  if (!plan.every(([a, b]) => comps.has(a) && comps.has(b))) return { skipped: true, note: 'Planned competitions are not all present in this tenant.' };
  const r = rng(20261220), base = [5, 3, 9, 6, 0.55], sdv = [1.5, 0.8, 1.4, 1.2, 0.15];
  q.tx(() => {
    let n = 0;
    for (const [from, to, count, eff] of plan) for (let i = 0; i < count; i++) {
      n++;
      const b = base.map((m, j) => Math.max(0.1, +(m + r.normal() * sdv[j]).toFixed(3))), a = b.map((v, j) => +(v * Math.exp(eff[j] + r.normal() * 0.1)).toFixed(3));
      // a few honest gaps so exclusions are visible: one unknown aerials value on the after side, one mover under the minutes threshold
      if (i === 2) a[1] = null; const mb = r.int(1000, 3000); let ma = r.int(1000, 3000); if (i === count - 1 && count >= 11) ma = r.int(300, 700);
      q.run('INSERT INTO bridge_movers VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1)', `bm_${tenant}_${String(n).padStart(3, '0')}`, tenant, `${SYN} mover ${String(n).padStart(3, '0')}`, from, to, '2024/25', '2025/26', mb, ma, ...b, ...a);
    }
    audit.log(tenant, 'system', 'leaguebridge.sample_seeded', 'tenant', tenant, { movers: n, label: SYN });
  });
  return { skipped: false, seeded: true };
}

// ---------------------------------------------------------------- API
const LABEL = (tenant) => ({ is_synthetic: isSyn(tenant), label: isSyn(tenant) ? `${SYN}: invented movers with planted effects, not real players` : null, evidence_label: EVIDENCE,
  metrics: METRICS.map(m => ({ key: m.key, label: m.label })), thresholds: { min_movers: MIN_MOVERS, low_link_below: LOW_LINK_BELOW, prior_weight: PRIOR_WEIGHT, level: LEVEL, individual_level: 1 - INDIVIDUAL_ALPHA }, not_shown: NOT_SHOWN });
const compFrom = (names, id, what) => { if (!id) throw new HttpError(422, `${what} (a competition id) is required`); if (!names.has(id)) throw new HttpError(404, `Competition not found: ${what}`); return id; };

function register(router) {
  router.get('/leaguebridge/overview', 'leaguebridge.view', ({ tenant, user, query }) => {
    ensure(tenant);
    const minMinutes = intParam(query.min_minutes, 'min_minutes', 0, 5000, DEFAULT_MIN_MINUTES), { transitions, excluded, truncated } = loadMovers(tenant), names = compNames(tenant);
    const pairs = [...byPair(transitions).entries()].map(([k, ts]) => { const [from, to] = k.split('|'); return { from, to, from_name: nameOf(names, from), to_name: nameOf(names, to), ...pairSummary(ts, { minMinutes }) }; })
      .sort((a, b) => b.n_movers - a.n_movers || a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
    const players = auth.can(user, 'player.view') ? q.all('SELECT p.id,p.name,p.position,p.minor FROM players p WHERE p.tenant_id=? AND EXISTS (SELECT 1 FROM player_seasons s WHERE s.player_id=p.id AND s.tenant_id=p.tenant_id) ORDER BY p.id LIMIT ?', tenant, CAP_LIST() * 20).map(r => ({ id: r.id, name: auth.playerName(user, r), position: r.position })) : [];
    return { ...LABEL(tenant), title: 'League Bridge', players, players_hidden: !auth.can(user, 'player.view'), min_minutes: minMinutes, n_moves_seen: transitions.length, n_pairs: pairs.length, pairs, competitions: [...names.values()], excluded, truncated,
      empty: !transitions.length, empty_note: transitions.length ? null : 'No player in this workspace has season rows in two different competitions in consecutive seasons, so there are no movers and no factors. Nothing is invented to fill the gap.' };
  });
  router.get('/leaguebridge/pair', 'leaguebridge.view', ({ tenant, user, query }) => {
    ensure(tenant);
    const names = compNames(tenant), from = compFrom(names, query.from, 'from'), to = compFrom(names, query.to, 'to'); if (from === to) throw new HttpError(422, 'from and to must be different competitions');
    const minMinutes = intParam(query.min_minutes, 'min_minutes', 0, 5000, DEFAULT_MIN_MINUTES), { transitions, truncated } = loadMovers(tenant), ts = transitions.filter(t => t.from === from && t.to === to);
    const sum = pairSummary(ts, { minMinutes }), seeNames = auth.can(user, 'player.view'), bp = byPair(transitions), withheldMovers = seeNames ? 0 : ts.filter(t => t.source !== 'bridge_sample').length;
    // roles without player.view get no per-player rows (ids, minutes, ratios); the labelled synthetic sample movers are not real players and stay
    const list = [...ts].filter(t => seeNames || t.source === 'bridge_sample').sort((a, b) => (b.minutes_before >= minMinutes && b.minutes_after >= minMinutes) - (a.minutes_before >= minMinutes && a.minutes_after >= minMinutes) || String(a.id).localeCompare(String(b.id))).slice(0, CAP_LIST());
    const pl = new Map(); for (const t of list) if (t.player_id) pl.set(t.player_id, q.get('SELECT id,name,minor FROM players WHERE id=? AND tenant_id=?', t.player_id, tenant));
    const movers = list.map(t => { const p = t.player_id ? pl.get(t.player_id) : null, qual = fin(t.minutes_before) && fin(t.minutes_after) && t.minutes_before >= minMinutes && t.minutes_after >= minMinutes;
      return { id: t.id, source: t.source, name: t.source === 'bridge_sample' ? t.label : (seeNames && p ? auth.playerName(user, p) : null), name_hidden: t.source !== 'bridge_sample' && !seeNames, name_initials_only: !!(t.source !== 'bridge_sample' && seeNames && p && auth.isMinor(p) && !auth.can(user, 'minor.view')),
        season_before: t.season_before, season_after: t.season_after, minutes_before: t.minutes_before, minutes_after: t.minutes_after, used: qual,
        ratios: Object.fromEntries(KEYS.map(k => [k, fin(t.before[k]) && fin(t.after[k]) && t.before[k] > 0 && t.after[k] > 0 ? r3(t.after[k] / t.before[k]) : null])) }; });
    const via = [...compNames(tenant).keys()].filter(c => c !== from && c !== to && bp.has(from + '|' + c) && bp.has(c + '|' + to)).map(c => nameOf(names, c));
    return { ...LABEL(tenant), from, to, from_name: nameOf(names, from), to_name: nameOf(names, to), ...sum, movers, movers_shown: movers.length, movers_total: ts.length, movers_withheld: withheldMovers, truncated,
      chaining: ts.length ? null : { done: false, via_third_league_exists: via.length > 0, via, note: 'No direct movers for this pair. League Bridge v1 never chains through a third league, so no factor is shown.' } };
  });
  router.get('/leaguebridge/project', 'leaguebridge.view', ({ tenant, user, query }) => {
    ensure(tenant);
    if (!query.player_id) throw new HttpError(422, 'player_id is required');
    const names = compNames(tenant), to = compFrom(names, query.to, 'to'), minMinutes = intParam(query.min_minutes, 'min_minutes', 0, 5000, DEFAULT_MIN_MINUTES);
    const p = q.get('SELECT id,name,position,minor FROM players WHERE id=? AND tenant_id=?', query.player_id, tenant); if (!p) throw new HttpError(404, 'Player not found');
    const seeNames = auth.can(user, 'player.view');
    const player = { id: seeNames ? p.id : auth.aliasId(tenant, p.id), name: seeNames ? auth.playerName(user, p) : null, name_hidden: !seeNames, name_initials_only: seeNames && auth.isMinor(p) && !auth.can(user, 'minor.view'), position: seeNames ? p.position : null };
    const rowsTruncated = q.get('SELECT COUNT(*) AS n FROM player_seasons WHERE tenant_id=?', tenant).n > CAP_ROWS();
    // a role without player.view gets no per-player numbers (current values, projections): only the opaque alias and the reason
    if (!seeNames) return { ...LABEL(tenant), player, to, to_name: nameOf(names, to), min_minutes: minMinutes, truncated: rowsTruncated, withheld: true, abstain: true, projection: null, code: 'player_view_required', reason: 'no projection shown: per-player values need the player.view permission, which your role does not have' };
    const s = q.get('SELECT * FROM player_seasons WHERE player_id=? AND tenant_id=? ORDER BY season DESC, id DESC LIMIT 1', p.id, tenant);
    const head = { ...LABEL(tenant), player, to, to_name: nameOf(names, to), min_minutes: minMinutes, truncated: rowsTruncated };
    if (!s) return { ...head, abstain: true, projection: null, code: 'no_season', reason: 'no projection: this player has no season row, so there is no current number to project (unknown, not zero)' };
    const from = s.competition_id; Object.assign(head, { from, from_name: nameOf(names, from), season: s.season, minutes: s.minutes });
    if (from === to) throw new HttpError(422, 'the target league is the player\'s current league');
    if (!fin(s.minutes) || s.minutes < minMinutes) return { ...head, abstain: true, projection: null, code: 'player_minutes', reason: `no projection: the player has ${fin(s.minutes) ? s.minutes : 'unknown'} minutes, below the ${minMinutes} minute threshold` };
    const { transitions, truncated } = loadMovers(tenant), pairs = byPair(transitions), ts = pairs.get(from + '|' + to) || [], sum = pairSummary(ts, { minMinutes });
    head.truncated = truncated; const pair = { n_movers: sum.n_movers, n_seen: sum.n_seen, n_below_minutes: sum.n_below_minutes, low_link: sum.low_link, warning: sum.warning, abstain: sum.abstain };
    if (sum.abstain) {
      const via = ts.length ? [] : [...names.keys()].filter(c => c !== from && c !== to && pairs.has(from + '|' + c) && pairs.has(c + '|' + to)).map(c => nameOf(names, c));
      return { ...head, pair, abstain: true, projection: null, code: ts.length ? 'too_few_movers' : 'no_direct_movers',
        reason: ts.length ? `no projection: too few comparable movers (${sum.n_movers}, need ${MIN_MOVERS})` : 'no projection: no direct movers between these leagues; League Bridge v1 does not chain through a third league',
        chaining: ts.length ? null : { done: false, via_third_league_exists: via.length > 0, via }, metrics: METRICS.map(m => ({ key: m.key, label: m.label, value: s[m.key] ?? null, projected: null })) };
    }
    const metrics = METRICS.map(m => { const f = sum.metrics[m.key], v = s[m.key] ?? null, pr = project(v, f);
      return { key: m.key, label: m.label, value: v, n_movers: f.n, abstain: pr.abstain, code: pr.code || null, reason: pr.reason || null, factor: f.abstain ? null : f.factor, interval: f.abstain ? null : f.interval, low_link: f.abstain ? null : f.low_link,
        projected: pr.abstain ? null : pr.projected, projected_range: pr.abstain ? null : pr.projected_range, individual_range: pr.abstain ? null : pr.individual_range, individual_range_note: pr.abstain || f.abstain ? null : f.individual_range_note }; });
    const any = metrics.some(m => !m.abstain);
    return { ...head, pair, abstain: !any, projection: any ? 'shown' : null, code: any ? null : 'no_metric', reason: any ? null : 'no projection: no metric has both a known value and a factor', metrics,
      note: 'The projected range comes from the interval of the average factor. The individual range is wider and approximate. Neither is a forecast of this player\'s season.' };
  });
}
module.exports = { register, ensure, computeFactor, pairSummary, transitionsFromRows, project, tQuantile, seasonYear, METRICS, MIN_MOVERS, LOW_LINK_BELOW, PRIOR_WEIGHT, PLAN };
