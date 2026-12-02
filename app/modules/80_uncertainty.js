'use strict';
// Small-Sample Lab: honest uncertainty for thin football data. Runs on the SYNTHETIC demo tenant only. All maths lives in lib/uncertainty.js (tested);
// this module only selects rows and calls it. Every output is labelled synthetic and every part abstains with a reason below its gate.
const { q, migrate } = require('../lib/db'); const { rng, HttpError } = require('../lib/util'); const U = require('../lib/uncertainty'); const S = require('../lib/stats');
const collectors = require('../lib/collectors'); const { TARGETS } = require('./10_briefs');
migrate('uncertainty_001', `
CREATE TABLE uncertainty_spells (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id TEXT NOT NULL, spell_ref TEXT NOT NULL, duration_days INTEGER NOT NULL, returned INTEGER NOT NULL, is_synthetic INTEGER NOT NULL DEFAULT 1, label TEXT NOT NULL DEFAULT 'Synthetic sample', UNIQUE(tenant_id, spell_ref));
CREATE TABLE uncertainty_counts (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id TEXT NOT NULL, player_id TEXT NOT NULL, metric TEXT NOT NULL, trials INTEGER NOT NULL, successes INTEGER NOT NULL, is_synthetic INTEGER NOT NULL DEFAULT 1, label TEXT NOT NULL DEFAULT 'Synthetic sample', UNIQUE(tenant_id, player_id, metric));
CREATE TABLE uncertainty_pairs (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id TEXT NOT NULL, pair_ref TEXT NOT NULL, prob REAL NOT NULL, outcome INTEGER NOT NULL, is_synthetic INTEGER NOT NULL DEFAULT 1, label TEXT NOT NULL DEFAULT 'Synthetic sample', UNIQUE(tenant_id, pair_ref));
`);
const LABEL = 'Synthetic sample';
const GATES = { min_shots: 10, min_players_prior: 8, conformal_alpha: 0.1, min_events_km: 10, min_pairs_brier: 50, min_n_psi: 30 };
const isSyn = (tenant) => !!q.get('SELECT 1 AS x FROM tenants WHERE id=? AND is_synthetic=1', tenant);
const gateTenant = (tenant) => { if (!isSyn(tenant)) throw new HttpError(403, 'Small-Sample Lab runs on the synthetic demo tenant only'); };

// Deterministic synthetic spells: unlabelled "absence spells" with a return time and random censoring. No diagnosis, no body part, no real people.
// Return times follow a Weibull with shape 1.4 and scale 28 days; censoring is uniform 5..70 days. Illustrative only.
function seedSynthetic(tenant) {
  if (!q.get('SELECT 1 AS x FROM uncertainty_spells WHERE tenant_id=? LIMIT 1', tenant)) {
    const r = rng(80080); q.tx(() => { for (let i = 0; i < 60; i++) { const t = Math.max(1, Math.round(28 * Math.pow(-Math.log(1 - r()), 1 / 1.4))), c = r.int(5, 70), dur = Math.min(t, c); q.run('INSERT INTO uncertainty_spells(tenant_id,spell_ref,duration_days,returned) VALUES(?,?,?,?)', tenant, 'sp_' + String(i + 1).padStart(3, '0'), dur, t <= c ? 1 : 0); } });
  }
  if (!q.get('SELECT 1 AS x FROM uncertainty_counts WHERE tenant_id=? LIMIT 1', tenant)) {
    // Invented duel counts. True rates DO differ between players (normal around 0.5, sd 0.10) and trials vary widely (4 to 70), so a league prior is identifiable.
    const r = rng(80082), ps = q.all("SELECT id FROM players WHERE tenant_id=? AND id LIKE 'p\\_%' ESCAPE '\\' ORDER BY id LIMIT 40", tenant);
    q.tx(() => { for (const p of ps) { const n = r.int(4, 70), pt = Math.min(0.9, Math.max(0.1, 0.5 + 0.10 * r.normal())); let k = 0; for (let i = 0; i < n; i++) if (r() < pt) k++; q.run('INSERT INTO uncertainty_counts(tenant_id,player_id,metric,trials,successes) VALUES(?,?,?,?,?)', tenant, p.id, 'duels_won', n, k); } });
  }
  if (!q.get('SELECT 1 AS x FROM uncertainty_pairs WHERE tenant_id=? LIMIT 1', tenant)) {
    // Stated probabilities are a little over-confident versus the truth (true logit = 0.7 * stated logit), so the reliability diagram has something to show.
    const r = rng(80081), lg = (p) => Math.log(p / (1 - p)), sg = (x) => 1 / (1 + Math.exp(-x));
    q.tx(() => { for (let i = 0; i < 300; i++) { const p = Math.min(0.97, Math.max(0.03, 0.05 + 0.9 * r())), truth = sg(0.7 * lg(p)); q.run('INSERT INTO uncertainty_pairs(tenant_id,pair_ref,prob,outcome) VALUES(?,?,?,?)', tenant, 'pr_' + String(i + 1).padStart(3, '0'), +p.toFixed(4), r() < truth ? 1 : 0); } });
  }
}
function ensure(tenant) { gateTenant(tenant); collectors.ensure('events', tenant); collectors.ensure('players_stats', tenant); seedSynthetic(tenant); }
const head = (tenant) => ({ is_synthetic: true, label: LABEL + ': invented data from a deterministic generator, not real players or matches. The methods are real; the numbers show them working, nothing more.', tenant_id: tenant, gates: GATES });

function shrinkOne(rows, metric, source) {
  const prior = U.fitBetaPrior(rows.map(r => r.successes), rows.map(r => r.trials), { minPlayers: GATES.min_players_prior });
  const players = rows.map(r => { const s = U.betaBinomialShrink({ successes: r.successes, trials: r.trials }, prior, { minTrials: GATES.min_shots, level: 0.9 });
    return { player_id: r.player_id, name: r.name, trials: r.trials, successes: r.successes, raw_rate: r.trials ? r.successes / r.trials : null, ...(s.abstain ? { abstain: true, reason: s.reason, shrunk: null, lower: null, upper: null } : { abstain: false, shrunk: s.posterior_mean, lower: s.lower, upper: s.upper, weight_on_data: s.weight_on_data }) }; });
  return { metric, source, level: 0.9, prior: prior.abstain ? prior : { abstain: false, a: prior.a, b: prior.b, prior_mean: prior.prior_mean, prior_strength: prior.prior_strength, units: prior.units }, players };
}
function shrinkage(tenant) {
  const shots = q.all("SELECT m.player_id, p.name, COUNT(*) AS trials, SUM(m.goal) AS successes FROM match_events m JOIN players p ON p.id=m.player_id AND p.tenant_id=m.tenant_id WHERE m.tenant_id=? AND m.kind='shot' GROUP BY m.player_id ORDER BY trials DESC, m.player_id", tenant);
  const duels = q.all("SELECT c.player_id, p.name, c.trials, c.successes FROM uncertainty_counts c JOIN players p ON p.id=c.player_id AND p.tenant_id=c.tenant_id WHERE c.tenant_id=? AND c.metric='duels_won' ORDER BY c.trials DESC, c.player_id", tenant);
  return { ...head(tenant), level: 0.9, sets: [shrinkOne(duels, 'Duels won (share of duels), invented counts with real between-player spread', 'uncertainty_counts (synthetic)'), shrinkOne(shots, 'Shot conversion (goals per shot), synthetic match events', 'match_events (synthetic)')],
    not_shown: 'Shrinkage pulls thin records toward the league average; it does not tell you which player is better. It assumes one shared prior for every player (no position or team effects) and ignores shot or duel quality. The shot-conversion set can abstain: no player-specific finishing skill is built into the simulator, so the league spread is only noise and the method correctly refuses to invent a prior.' };
}

function conformal(tenant) {
  const rows = q.all('SELECT player_id, season, m_prog_passes AS y FROM player_seasons WHERE tenant_id=? AND m_prog_passes IS NOT NULL ORDER BY player_id, season', tenant), by = {};
  for (const r of rows) (by[r.player_id] = by[r.player_id] || []).push(r);
  const pairs = Object.values(by).filter(a => a.length >= 2).map(a => ({ player_id: a[a.length - 2].player_id, x: a[a.length - 2].y, y: a[a.length - 1].y, from: a[a.length - 2].season, to: a[a.length - 1].season })).sort((a, b) => (a.player_id < b.player_id ? -1 : 1));
  const train = pairs.filter((_, i) => i % 3 === 0), cal = pairs.filter((_, i) => i % 3 === 1), test = pairs.filter((_, i) => i % 3 === 2), alpha = GATES.conformal_alpha;
  const base = { ...head(tenant), metric: 'Progressive passes per 90, next season predicted from previous season', alpha, split: { train: train.length, calibration: cal.length, test: test.length } };
  if (train.length < 5) return { ...base, abstain: true, reason: `only ${train.length} training pairs; need 5 to fit the line` };
  const w = S.ridge(train.map(t => [1, t.x]), train.map(t => t.y), 0), pred = (x) => w[0] + w[1] * x, res = cal.map(c => Math.abs(c.y - pred(c.x)));
  const ints = test.map(t => U.conformalInterval(res, pred(t.x), alpha)), first = ints[0];
  if (!first || first.abstain) return { ...base, abstain: true, reason: first ? first.reason : 'no test pairs', fit: { intercept: w[0], slope: w[1] } };
  const cov = U.empiricalCoverage(ints, test.map(t => t.y));
  return { ...base, abstain: false, fit: { intercept: w[0], slope: w[1] }, half_width: first.half_width, nominal: first.nominal, coverage: cov, rows: test.slice(0, 15).map((t, i) => ({ player_id: t.player_id, previous: t.x, actual: t.y, predicted: pred(t.x), lower: ints[i].lower, upper: ints[i].upper, covered: t.y >= ints[i].lower && t.y <= ints[i].upper })),
    not_shown: 'The 90% promise is about coverage on average over future cases, if they resemble the calibration cases. It is not a 90% chance for any one player, intervals are the same width for everyone, and with this few calibration cases the realised coverage on the test set is itself noisy.' };
}

// Spells from the availability board: an injured entry is closed by a later "available" entry (returned) or left open (censored at last record).
function availabilitySpells(tenant) {
  let rows; try { rows = q.all("SELECT player_id, status, entered_at FROM availability_log WHERE tenant_id=? ORDER BY player_id, entered_at, rowid", tenant); } catch { return { durations: [], events: [], note: 'availability table not present' }; }
  const times = rows.map(r => Date.parse(r.entered_at)).filter(Number.isFinite), asof = times.length ? Math.max(...times) : 0, d = [], e = [], by = {};
  // asof = latest log time, so the curve does not change with the wall clock.
  for (const r of rows) (by[r.player_id] = by[r.player_id] || []).push(r);
  for (const list of Object.values(by)) { let open = null; for (const r of list) { const t = Date.parse(r.entered_at); if (!Number.isFinite(t)) continue; if (r.status === 'injured' && open == null) open = t; else if (open != null && r.status === 'available') { d.push(Math.max(0, (t - open) / 864e5)); e.push(1); open = null; } } if (open != null) { d.push(Math.max(0, (asof - open) / 864e5)); e.push(0); } }
  return { durations: d, events: e };
}
function survival(tenant) {
  const sp = q.all('SELECT duration_days, returned FROM uncertainty_spells WHERE tenant_id=? ORDER BY id', tenant), km = U.kaplanMeier(sp.map(s => s.duration_days), sp.map(s => s.returned), { minEvents: GATES.min_events_km, level: 0.95 });
  const av = availabilitySpells(tenant), kmAv = U.kaplanMeier(av.durations, av.events, { minEvents: GATES.min_events_km, level: 0.95 });
  return { ...head(tenant), curve: 'Probability still unavailable after t days (Kaplan-Meier, 95% Greenwood interval)', synthetic_spells: km, availability_board: { source: 'availability_log, synthetic sample statuses', spells: av.durations.length, ...kmAv },
    not_shown: 'No cause, severity or player characteristics: one pooled curve is not a prediction for any individual. Censored spells (still unavailable at the last record) are used but their eventual return is unknown. Diagnoses are not stored and no injuries are predicted.' };
}

function forecastPairs(tenant) {
  const rows = q.all('SELECT target, payload, outcome_minutes FROM frozen_forecasts WHERE tenant_id=? AND outcome_minutes IS NOT NULL', tenant), pr = [], oc = [];
  for (const r of rows) { let p; try { p = JSON.parse(r.payload); } catch { continue; } if (p.abstain || typeof p.p_success !== 'number' || !(p.p_success >= 0 && p.p_success <= 1) || !TARGETS[r.target]) continue; pr.push(p.p_success); oc.push(r.outcome_minutes >= TARGETS[r.target].minutes ? 1 : 0); }
  return { probs: pr, outcomes: oc, frozen_with_outcome: rows.length };
}
function reliability(tenant) {
  const fz = forecastPairs(tenant), fzDec = U.brierDecomposition(fz.probs, fz.outcomes, { bins: 5, minN: GATES.min_pairs_brier });
  const sp = q.all('SELECT prob, outcome FROM uncertainty_pairs WHERE tenant_id=? ORDER BY id', tenant), probs = sp.map(s => s.prob), outs = sp.map(s => s.outcome);
  return { ...head(tenant), frozen_forecasts: { source: 'frozen_forecasts with recorded outcomes (synthetic)', pairs: fz.probs.length, ...fzDec }, synthetic_pairs: { source: 'uncertainty_pairs: deterministic synthetic forecast/outcome pairs, built over-confident on purpose', ...U.brierDecomposition(probs, outs, { bins: 10, minN: GATES.min_pairs_brier }) },
    not_shown: 'Reliability bins with few cases are noisy, and a good reliability score says nothing about whether forecasts separate cases (see resolution). The synthetic pairs are over-confident by construction, so their miscalibration shows the diagram working, not any model quality.' };
}

const METRICS = [['m_prog_passes', 'Progressive passes per 90'], ['m_aerials_won', 'Aerials won per 90'], ['m_def_actions', 'Defensive actions per 90'], ['m_final_third_passes', 'Final-third passes per 90'], ['m_av90', 'Action value per 90']];
function drift(tenant) {
  const seasons = q.all('SELECT DISTINCT season FROM player_seasons WHERE tenant_id=? ORDER BY season', tenant).map(s => s.season), base = { ...head(tenant), seasons };
  if (seasons.length < 2) return { ...base, abstain: true, reason: `only ${seasons.length} season in the data; PSI needs two`, rows: [] };
  const ref = seasons[0], cur = seasons[seasons.length - 1];
  const rows = METRICS.map(([col, name]) => { const g = (s) => q.all(`SELECT ${col} AS v FROM player_seasons WHERE tenant_id=? AND season=? AND ${col} IS NOT NULL`, tenant, s).map(r => r.v); const r = U.psi(g(ref), g(cur), { bins: 5, minN: GATES.min_n_psi }); return { metric: col, name, reference_season: ref, current_season: cur, ...r }; });
  return { ...base, abstain: false, reference_season: ref, current_season: cur,
    rows, not_shown: 'PSI says a distribution moved, not why: a different mix of players, competitions or minutes would all show up the same way. The 0.1 and 0.25 bands are a convention, not a test, and 5 quantile bins are coarse.' };
}

function register(router) {
  const P = 'forecast.view';
  router.get('/uncertainty/overview', P, ({ tenant }) => { ensure(tenant); return { ...head(tenant), shrinkage: shrinkage(tenant), conformal: conformal(tenant), survival: survival(tenant), reliability: reliability(tenant), drift: drift(tenant) }; });
  router.get('/uncertainty/shrinkage', P, ({ tenant }) => { ensure(tenant); return shrinkage(tenant); });
  router.get('/uncertainty/conformal', P, ({ tenant }) => { ensure(tenant); return conformal(tenant); });
  router.get('/uncertainty/survival', P, ({ tenant }) => { ensure(tenant); return survival(tenant); });
  router.get('/uncertainty/reliability', P, ({ tenant }) => { ensure(tenant); return reliability(tenant); });
  router.get('/uncertainty/drift', P, ({ tenant }) => { ensure(tenant); return drift(tenant); });
}
module.exports = { register, GATES, shrinkage, conformal, survival, reliability, drift, ensure, availabilitySpells };
