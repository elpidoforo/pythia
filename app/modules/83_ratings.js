'use strict';
// Schedule-Adjusted Form: Dixon-Coles team ratings from fixtures, and how they would adjust a player's raw per-90 numbers.
// Synthetic League A fixtures (demo tenant) and real open fixtures (t_open) are fitted separately and never mixed.
const { q } = require('../lib/db'); const { HttpError } = require('../lib/util');
const R = require('../lib/ratings'); const collectors = require('../lib/collectors'); const feeds = require('../lib/feeds');
const SYN = 'Synthetic sample', OPEN = feeds.OPEN_TENANT, BOOT = 100;
const EVIDENCE = { model: 'research-method (Dixon and Coles 1997, reimplemented from the paper)', adjustment: 'proposed for our product' };
const ATTACKING = ['m_prog_passes', 'm_final_third_passes', 'm_av90'], DEFENSIVE = ['m_def_actions', 'm_aerials_won'];
const NOT_SHOWN = [
  'Ratings come from final scores only. They do not see chance quality, lineups, injuries, tactics or red cards.',
  'A rating describes the results in this data. It is not a forecast of strength next season and has not been validated on real football data.',
  'Intervals are bootstrap intervals over the matches in this data: sampling noise under the model only. They ignore model error.',
  'The player adjustment is a transparent scaling by schedule strength, not a measured causal effect. Raw numbers always stay visible.',
  'A score prediction for two named clubs is given only when the bootstrap intervals for the two sides\' scoring rates separate; if they overlap the endpoint abstains and says so, instead of returning a win probability the data cannot support.',
  'Defensive per-90 metrics are not adjusted: the direction of the schedule effect on them is not established here, so the adjusted value is left unknown rather than guessed.',
];
const cache = new Map();
const memo = (key, build) => { if (!cache.has(key)) { if (cache.size > 20) cache.clear(); cache.set(key, build()); } return cache.get(key); };
const r3 = (v) => (v == null ? null : +v.toFixed(3));
const iv = (a) => (a ? a.map(r3) : null);

function summarise(fit, matches) {
  if (fit.abstain) return { abstain: true, reason: fit.reason, n_matches: fit.n_matches, n_teams: fit.n_teams, excluded: fit.excluded, thin_teams: fit.thin_teams || null };
  const teams = Object.entries(fit.teams).map(([id, t]) => { const of = R.opponentFactor(fit, id), bi = fit.intervals && fit.intervals.teams[id];
    return { team: id, matches: t.matches, attack: r3(t.attack), defence: r3(t.defence), net: r3(t.net), attack_interval: bi ? iv(bi.attack) : null, defence_interval: bi ? iv(bi.defence) : null,
      opp_attack_factor: of.abstain ? null : r3(of.opp_attack_factor), opp_defence_factor: of.abstain ? null : r3(of.opp_defence_factor) }; }).sort((a, b) => b.net - a.net || a.team.localeCompare(b.team));
  teams.forEach((t, i) => { t.rank = i + 1; });
  return { abstain: false, method: fit.method, n_matches: fit.n_matches, n_teams: fit.n_teams, excluded: fit.excluded, as_of: fit.as_of, decay_per_day: fit.xi, effective_matches: fit.effective_matches,
    home_advantage: r3(fit.home_advantage), home_advantage_interval: fit.intervals ? iv(fit.intervals.home_advantage) : null, rho: r3(fit.rho), baseline_log_goals: r3(fit.mu), converged: fit.converged, iterations: fit.iterations,
    interval: fit.intervals ? { level: fit.intervals.level, resamples: fit.intervals.resamples, note: fit.intervals.note } : null,
    scale_note: 'attack > 0 scores more than the league average, defence > 0 concedes less; both on a log-goals scale. net = attack + defence.', teams };
}

function syntheticFit(tenant) {
  if (!q.get('SELECT 1 AS x FROM tenants WHERE id=? AND is_synthetic=1', tenant)) return null;
  collectors.ensure('fixtures', tenant);
  const sig = q.get("SELECT COUNT(*) n, COALESCE(MAX(id),0) m FROM open_fixtures WHERE tenant_id=? AND source='synthetic'", tenant);
  return memo(`syn|${tenant}|${sig.n}|${sig.m}`, () => {
    const rows = q.all("SELECT home,away,home_goals,away_goals,match_date AS date,season FROM open_fixtures WHERE tenant_id=? AND source='synthetic' ORDER BY match_date, id", tenant);
    if (!rows.length) return null;
    const fit = R.fitDixonColes(rows, { bootstrap: BOOT, seed: 83 });
    return { fit, rows, season: rows[0].season };
  });
}

// Player adjustment for League A clubs, from the same fit. Raw is always shown; adjusted is null when not computable.
function playerAdjustment(tenant, fit, season) {
  if (!fit || fit.abstain) return { abstain: true, reason: 'No team ratings, so no schedule factor can be computed.' };
  const clubs = q.all("SELECT id,name FROM clubs WHERE tenant_id=? AND id LIKE 'c\\_cy1\\_k%' ESCAPE '\\'", tenant), byId = new Map(clubs.map(c => [c.id, c.name]));
  const seasonKey = (season || '2025-26').replace('-', '/');
  const rows = q.all(`SELECT p.id,p.name,p.position,s.club_id,s.minutes,s.m_prog_passes,s.m_final_third_passes,s.m_av90,s.m_def_actions,s.m_aerials_won FROM players p JOIN player_seasons s ON s.player_id=p.id AND s.tenant_id=p.tenant_id
    WHERE p.tenant_id=? AND s.season=? AND s.club_id LIKE 'c\\_cy1\\_k%' ESCAPE '\\' ORDER BY p.id`, tenant, seasonKey);
  const out = rows.map(p => {
    const club = byId.get(p.club_id), of = club ? R.opponentFactor(fit, club) : { abstain: true, reason: 'club not in the fitted league' };
    const metrics = {};
    for (const k of ATTACKING) metrics[k] = p[k] == null ? { raw: null, adjusted: null, reason: 'raw value unknown' } : of.abstain ? { raw: p[k], adjusted: null, reason: of.reason } : { raw: p[k], adjusted: r3(p[k] / of.opp_defence_factor), factor: r3(of.opp_defence_factor) };
    for (const k of DEFENSIVE) metrics[k] = { raw: p[k] ?? null, adjusted: null, reason: 'schedule effect on defensive volume not established; left unknown' };
    return { player_id: p.id, name: p.name, position: p.position, club, minutes: p.minutes, opp_defence_factor: of.abstain ? null : r3(of.opp_defence_factor), metrics };
  });
  out.sort((a, b) => (b.metrics.m_prog_passes.raw != null) - (a.metrics.m_prog_passes.raw != null)); // players with known numbers first; unknown ones stay listed, as unknown
  return { abstain: false, season: seasonKey, rule: 'Attacking per-90 metrics: adjusted = raw / opp_defence_factor (factor > 1 means the club faced leakier defences than average, so its raw numbers are scaled down). Factors use the fixtures in the fit; minutes and match counts in the player rows may differ.', evidence_label: EVIDENCE.adjustment, n_players: out.length, players: out.slice(0, 30) };
}

const REAL_MIN_MATCHES = 1;
function realFits() {
  const sig = q.get("SELECT COUNT(*) n, COALESCE(MAX(id),0) m FROM open_fixtures WHERE tenant_id=? AND source NOT IN ('synthetic','statsbomb')", OPEN);
  if (!sig.n) return { present: false };
  return memo(`real|${sig.n}|${sig.m}`, () => {
    const all = q.all("SELECT source,dataset,competition,season,home,away,home_goals,away_goals,match_date AS date,licence,attribution FROM open_fixtures WHERE tenant_id=? AND source NOT IN ('synthetic','statsbomb') ORDER BY match_date, id", OPEN);
    const groups = new Map(); for (const r of all) { const k = `${r.dataset || r.competition || 'unknown'}|${r.season || ''}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
    const list = [...groups.entries()].map(([k, rows]) => ({ k, rows })).sort((a, b) => b.rows.length - a.rows.length);
    const out = list.slice(0, 8).filter(g => g.rows.length >= REAL_MIN_MATCHES).map(g => {
      const fit = R.fitDixonColes(g.rows, { bootstrap: BOOT, seed: 83 }), f = g.rows[0];
      return { dataset: f.dataset, competition: f.competition, season: f.season, source: f.source, licence: f.licence, attribution: f.attribution, n_fixtures: g.rows.length, ...summarise(fit) };
    });
    return { present: true, n_fixtures: sig.n, n_groups: list.length, shown_groups: out.length, groups: out };
  });
}

function register(router) {
  router.get('/ratings/overview', 'pool.view', ({ tenant }) => {
    const s = syntheticFit(tenant);
    const real = realFits();
    return {
      title: 'Schedule-Adjusted Form', evidence_labels: EVIDENCE, not_shown: NOT_SHOWN,
      synthetic: s ? { is_synthetic: true, label: `${SYN}: invented League A results (the generator gives no team a built-in strength, so any rating gaps are chance), not real matches`, season: s.season, ...summarise(s.fit), player_adjustment: playerAdjustment(tenant, s.fit, s.season) }
        : { is_synthetic: true, abstain: true, reason: 'No synthetic League A fixtures in this workspace.' },
      real: { is_synthetic: false, tenant: OPEN, label: 'Real open fixtures from t_open, fitted separately from the synthetic sample. Each group names its source and licence.',
        ...(real.present ? real : { present: false, note: 'No real open fixtures ingested yet (run the fixtures feed). Nothing is shown in their place.' }) },
    };
  });
  router.get('/ratings/predict', 'pool.view', ({ tenant, query }) => {
    const s = syntheticFit(tenant); if (!s) throw new HttpError(404, 'No synthetic fixtures in this workspace');
    const nm = (v) => { const c = q.get('SELECT name FROM clubs WHERE tenant_id=? AND id=?', tenant, v || ''); return c ? c.name : v; };
    const h = nm(query.home), a = nm(query.away);
    if (!h || !a) throw new HttpError(422, 'home and away are both required');
    if (h === a) throw new HttpError(422, 'home and away must be different clubs');
    const p = R.predictWithUncertainty(s.fit, h, a);
    if (p.abstain) return { is_synthetic: true, ...p };
    const { grid, ...rest } = p; return { is_synthetic: true, label: `${SYN}: ratings from invented results`, ...rest, evidence_label: EVIDENCE.model };
  });
}
module.exports = { register, summarise };
