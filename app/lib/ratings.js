'use strict';
// Schedule-adjusted team ratings: Dixon-Coles (1997) attack/defence model, reimplemented from the published method only.
//   Dixon, M.J. and Coles, S.G. (1997), "Modelling association football scores and inefficiencies in the football betting market",
//   Applied Statistics 46(2), 265-280.
// Pure functions, no I/O, no dependencies. Goals are Poisson with log-linear rates, a low-score correction tau for 0-0, 1-0, 0-1, 1-1,
// and an exponential time-decay weight on each match. Fitted by gradient ascent on the weighted log-likelihood (own optimiser, not the paper's).
// Convention here: attack > 0 scores more than an average team; defence > 0 concedes less than an average team (log-goal scale).
//   lambda_home = exp(mu + home_adv + attack_h - defence_a),  lambda_away = exp(mu + attack_a - defence_h).
// Honesty rules: matches with unknown goals are excluded and counted (unknown is never zero); the fit abstains with a reason when the
// data cannot support it; bootstrap intervals describe sampling noise under this model only and are not a validation.
const { rng } = require('./util');

const TAU_FLOOR = 1e-9, RHO_LIM = 0.5;
const isGoals = (v) => Number.isInteger(v) && v >= 0 && v <= 30;

function tauOf(x, y, lam, mu, rho) {
  if (x === 0 && y === 0) return 1 - lam * mu * rho;
  if (x === 0 && y === 1) return 1 + lam * rho;
  if (x === 1 && y === 0) return 1 + mu * rho;
  if (x === 1 && y === 1) return 1 - rho;
  return 1;
}

// Clean and index matches. Returns { teams, rows, excluded } or the raw reasons.
function prepare(matches, asOf) {
  const excluded = { unknown_goals: 0, invalid: 0 }, ok = [];
  for (const m of matches || []) {
    if (!m || m.home == null || m.away == null || m.home === m.away) { excluded.invalid++; continue; }
    if (m.home_goals == null || m.away_goals == null) { excluded.unknown_goals++; continue; }
    if (!isGoals(m.home_goals) || !isGoals(m.away_goals)) { excluded.invalid++; continue; }
    ok.push(m);
  }
  const t = (m) => (m.date ? Date.parse(m.date) : NaN);
  const dates = ok.map(t).filter(Number.isFinite);
  const ref = asOf ? Date.parse(asOf) : (dates.length ? Math.max(...dates) : NaN);
  const teams = [...new Set(ok.flatMap(m => [String(m.home), String(m.away)]))].sort();
  const idx = new Map(teams.map((id, i) => [id, i]));
  const rows = ok.map(m => { const d = t(m); return { h: idx.get(String(m.home)), a: idx.get(String(m.away)), x: m.home_goals, y: m.away_goals, days: Number.isFinite(d) && Number.isFinite(ref) ? Math.max(0, (ref - d) / 864e5) : 0, dated: Number.isFinite(d) }; });
  return { teams, rows, excluded, ref: Number.isFinite(ref) ? new Date(ref).toISOString().slice(0, 10) : null };
}

function connected(n, rows) {
  const p = Array.from({ length: n }, (_, i) => i), find = (i) => { while (p[i] !== i) { p[i] = p[p[i]]; i = p[i]; } return i; };
  for (const r of rows) p[find(r.h)] = find(r.a);
  return new Set(Array.from({ length: n }, (_, i) => find(i))).size === 1;
}

// Weighted penalised log-likelihood (constants dropped) and optional gradient. P = {mu, gamma, rho, a, d}.
function objective(P, rows, w, ridge, g) {
  let ll = 0;
  if (g) { g.mu = 0; g.gamma = 0; g.rho = 0; g.a.fill(0); g.d.fill(0); }
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i], wi = w[i];
    const lam = Math.exp(P.mu + P.gamma + P.a[r.h] - P.d[r.a]), mu = Math.exp(P.mu + P.a[r.a] - P.d[r.h]);
    const tau = tauOf(r.x, r.y, lam, mu, P.rho);
    if (!(tau > TAU_FLOOR)) return -Infinity;
    ll += wi * (Math.log(tau) + r.x * Math.log(lam) - lam + r.y * Math.log(mu) - mu);
    if (g) {
      let gl = r.x - lam, gm = r.y - mu, gr = 0;
      if (r.x === 0 && r.y === 0) { const c = lam * mu / tau; gl -= c * P.rho; gm -= c * P.rho; gr = -c; }
      else if (r.x === 0 && r.y === 1) { gl += lam * P.rho / tau; gr = lam / tau; }
      else if (r.x === 1 && r.y === 0) { gm += mu * P.rho / tau; gr = mu / tau; }
      else if (r.x === 1 && r.y === 1) { gr = -1 / tau; }
      gl *= wi; gm *= wi; gr *= wi;
      g.mu += gl + gm; g.gamma += gl; g.rho += gr; g.a[r.h] += gl; g.d[r.a] -= gl; g.a[r.a] += gm; g.d[r.h] -= gm;
    }
  }
  for (let i = 0; i < P.a.length; i++) { ll -= 0.5 * ridge * (P.a[i] ** 2 + P.d[i] ** 2); if (g) { g.a[i] -= ridge * P.a[i]; g.d[i] -= ridge * P.d[i]; } }
  return ll;
}

function recentre(P) {
  const n = P.a.length; let ma = 0, md = 0;
  for (let i = 0; i < n; i++) { ma += P.a[i]; md += P.d[i]; } ma /= n; md /= n;
  for (let i = 0; i < n; i++) { P.a[i] -= ma; P.d[i] -= md; }
  P.mu += ma - md;
}

// Gradient ascent with backtracking. Warm start via init (a parameter object) for bootstrap refits.
function optimise(n, rows, w, { iterations, ridge, init }) {
  const W = w.reduce((s, v) => s + v, 0) || 1;
  const P = init ? { mu: init.mu, gamma: init.gamma, rho: init.rho, a: Float64Array.from(init.a), d: Float64Array.from(init.d) }
    : { mu: Math.log(Math.max(0.2, rows.reduce((s, r, i) => s + w[i] * (r.x + r.y), 0) / (2 * W))), gamma: 0.2, rho: 0, a: new Float64Array(n), d: new Float64Array(n) };
  const g = { mu: 0, gamma: 0, rho: 0, a: new Float64Array(n), d: new Float64Array(n) };
  let f = objective(P, rows, w, ridge, g), step = 1, it = 0, converged = false;
  for (; it < iterations; it++) {
    let gn = Math.abs(g.mu) + Math.abs(g.gamma) + Math.abs(g.rho); for (let i = 0; i < n; i++) gn = Math.max(gn, Math.abs(g.a[i]), Math.abs(g.d[i]));
    if (gn / W < 1e-9) { converged = true; break; }
    let moved = false;
    for (let tries = 0; tries < 40; tries++) {
      const s = step / W, Q = { mu: P.mu + s * g.mu, gamma: P.gamma + s * g.gamma, rho: Math.max(-RHO_LIM, Math.min(RHO_LIM, P.rho + s * g.rho)), a: P.a.map((v, i) => v + s * g.a[i]), d: P.d.map((v, i) => v + s * g.d[i]) };
      recentre(Q);
      const fq = objective(Q, rows, w, ridge, null);
      if (fq >= f) { const dif = fq - f; Object.assign(P, { mu: Q.mu, gamma: Q.gamma, rho: Q.rho, a: Q.a, d: Q.d }); f = objective(P, rows, w, ridge, g); step *= 1.5; moved = true; if (dif < 1e-13 * W) converged = true; break; }
      step *= 0.5;
    }
    if (!moved || converged) { converged = true; break; }
  }
  return { P, ll: f, iterations: it, converged };
}

const DEFAULTS = { xi: 0.002, iterations: 800, ridge: 0.1, minMatchesPerTeam: 10, minTeams: 4 };

// fitDixonColes(matches, {xi, iterations, ridge, minMatchesPerTeam, minTeams, asOf, bootstrap, seed})
// matches: [{home, away, home_goals, away_goals, date?}]. xi = decay per day (weight exp(-xi * days before the latest match)).
function fitDixonColes(matches, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const { teams, rows, excluded, ref } = prepare(matches, o.asOf);
  const base = { n_matches: rows.length, n_teams: teams.length, excluded };
  if (teams.length < o.minTeams) return { abstain: true, reason: `Only ${teams.length} teams with usable results; at least ${o.minTeams} are needed to separate attack from defence.`, ...base };
  const cnt = new Array(teams.length).fill(0); for (const r of rows) { cnt[r.h]++; cnt[r.a]++; }
  const thin = teams.map((t, i) => ({ team: t, matches: cnt[i] })).filter(x => x.matches < o.minMatchesPerTeam);
  if (thin.length) return { abstain: true, reason: `${thin.length} of ${teams.length} teams have fewer than ${o.minMatchesPerTeam} usable matches (fewest: ${Math.min(...cnt)}). Ratings from so few results would be noise, so none are produced.`, thin_teams: thin.slice(0, 20), ...base };
  if (!connected(teams.length, rows)) return { abstain: true, reason: 'The teams do not form one connected league (some groups never played the others), so their ratings cannot be put on one scale.', ...base };
  const w = rows.map(r => (o.xi > 0 ? Math.exp(-o.xi * r.days) : 1));
  const { P, ll, iterations, converged } = optimise(teams.length, rows, w, { iterations: o.iterations, ridge: o.ridge });
  const opponents = {}; teams.forEach(t => { opponents[t] = {}; });
  for (const r of rows) { opponents[teams[r.h]][teams[r.a]] = (opponents[teams[r.h]][teams[r.a]] || 0) + 1; opponents[teams[r.a]][teams[r.h]] = (opponents[teams[r.a]][teams[r.h]] || 0) + 1; }
  const fit = {
    abstain: false, method: 'Dixon-Coles 1997 (reimplemented from the paper; gradient-ascent fit)', ...base, as_of: ref, xi: o.xi, ridge: o.ridge,
    effective_matches: +w.reduce((s, v) => s + v, 0).toFixed(2), undated_matches: rows.filter(r => !r.dated).length,
    mu: P.mu, home_advantage: P.gamma, rho: P.rho, loglik: ll, iterations, converged,
    teams: Object.fromEntries(teams.map((t, i) => [t, { attack: P.a[i], defence: P.d[i], net: P.a[i] + P.d[i], matches: cnt[i] }])), opponents,
  };
  if (o.bootstrap > 0) fit.intervals = bootstrapIntervals(matches, fit, { n: o.bootstrap, seed: o.seed, ...o });
  return fit;
}

// Percentile bootstrap: resample matches with replacement, refit warm-started from the full fit, take the 5th/95th percentiles.
// Describes sampling noise under the model only. It says nothing about model error or future matches.
function bootstrapIntervals(matches, fit, { n = 100, seed = 7, level = 0.9, xi, ridge, iterations } = {}) {
  if (!fit || fit.abstain) return null;
  const o = { xi: xi ?? fit.xi, ridge: ridge ?? fit.ridge, iterations: Math.min(iterations || 800, 200) };
  const { teams, rows } = prepare(matches, fit.as_of), r = rng(seed >>> 0), N = rows.length;
  const init = { mu: fit.mu, gamma: fit.home_advantage, rho: fit.rho, a: teams.map(t => fit.teams[t].attack), d: teams.map(t => fit.teams[t].defence) };
  const att = teams.map(() => []), def = teams.map(() => []), ha = []; let used = 0;
  for (let b = 0; b < n; b++) {
    const s = Array.from({ length: N }, () => rows[Math.floor(r() * N)]);
    const w = s.map(x => (o.xi > 0 ? Math.exp(-o.xi * x.days) : 1));
    const res = optimise(teams.length, s, w, { iterations: o.iterations, ridge: o.ridge, init });
    if (!Number.isFinite(res.ll)) continue; used++;
    teams.forEach((_, i) => { att[i].push(res.P.a[i]); def[i].push(res.P.d[i]); }); ha.push(res.P.gamma);
  }
  const lo = (1 - level) / 2, q = (v, p) => { const a = [...v].sort((x, y) => x - y), i = (a.length - 1) * p, f = Math.floor(i), c = Math.ceil(i); return a[f] + (a[c] - a[f]) * (i - f); };
  const iv = (v) => (v.length >= 10 ? [q(v, lo), q(v, 1 - lo)] : null);
  return { level, resamples: used, note: 'Bootstrap over matches, same model. Sampling noise only; it ignores model error and does not validate the ratings.',
    home_advantage: iv(ha), teams: Object.fromEntries(teams.map((t, i) => [t, { attack: iv(att[i]), defence: iv(def[i]) }])) };
}

function rates(fit, home, away) {
  const h = fit.teams[home], a = fit.teams[away];
  if (!h || !a) return null;
  return { lam: Math.exp(fit.mu + fit.home_advantage + h.attack - a.defence), mu: Math.exp(fit.mu + a.attack - h.defence) };
}
const pois = (k, l) => { let p = Math.exp(-l); for (let i = 1; i <= k; i++) p *= l / i; return p; };

// Score-line probabilities with the low-score correction; truncated at maxGoals and renormalised (truncation mass is reported).
function predictScore(fit, home, away, { maxGoals = 8 } = {}) {
  if (!fit || fit.abstain) return { abstain: true, reason: (fit && fit.reason) || 'No fitted ratings.' };
  const rt = rates(fit, home, away);
  if (!rt) return { abstain: true, reason: `No rating for ${!fit.teams[home] ? home : away}: the team is not in the fitted league.` };
  const grid = []; let tot = 0;
  for (let x = 0; x <= maxGoals; x++) { grid.push([]); for (let y = 0; y <= maxGoals; y++) { const p = Math.max(0, tauOf(x, y, rt.lam, rt.mu, fit.rho)) * pois(x, rt.lam) * pois(y, rt.mu); grid[x].push(p); tot += p; } }
  let ph = 0, pd = 0, pa = 0, best = [0, 0, -1];
  for (let x = 0; x <= maxGoals; x++) for (let y = 0; y <= maxGoals; y++) { const p = grid[x][y] / tot; grid[x][y] = p; if (x > y) ph += p; else if (x === y) pd += p; else pa += p; if (p > best[2]) best = [x, y, p]; }
  return { home, away, expected_home_goals: rt.lam, expected_away_goals: rt.mu, p_home: ph, p_draw: pd, p_away: pa, most_likely: { home_goals: best[0], away_goals: best[1], p: best[2] }, truncated_mass: 1 - tot, grid };
}

// predictWithUncertainty: predictScore plus an honest check against the bootstrap intervals. The log scoring rate of each side is
// bounded by adding the interval ends of its parts (attack, opponent defence, and home advantage for the home side). Adding the ends
// assumes the worst case for how the parts move together, so the bounds are deliberately wide. If the two sides' rate intervals overlap,
// the data cannot separate the two teams and the function abstains with the reason instead of returning a win probability.
// Baseline goals (mu) is held at its fitted value: the bootstrap does not re-estimate it separately. Sampling noise under the model only.
function predictWithUncertainty(fit, home, away, opts = {}) {
  if (home != null && home === away) return { abstain: true, reason: 'Home and away are the same club.', code: 'same_club' };
  const p = predictScore(fit, home, away, opts); if (p.abstain) return p;
  const bi = fit.intervals; if (!bi || !bi.teams || !bi.teams[home] || !bi.teams[away] || !bi.home_advantage || !bi.teams[home].attack || !bi.teams[home].defence || !bi.teams[away].attack || !bi.teams[away].defence)
    return { abstain: true, reason: 'No bootstrap intervals for these teams, so the uncertainty of a prediction cannot be stated and none is given.', code: 'no_intervals' };
  const H = bi.teams[home], A = bi.teams[away], ha = bi.home_advantage;
  const homeLog = [fit.mu + ha[0] + H.attack[0] - A.defence[1], fit.mu + ha[1] + H.attack[1] - A.defence[0]], awayLog = [fit.mu + A.attack[0] - H.defence[1], fit.mu + A.attack[1] - H.defence[0]];
  const rate = (v) => [Math.exp(v[0]), Math.exp(v[1])], overlap = homeLog[0] <= awayLog[1] && awayLog[0] <= homeLog[1];
  const uncertainty = { level: bi.level, resamples: bi.resamples, home_goals_rate_interval: rate(homeLog), away_goals_rate_interval: rate(awayLog), intervals_overlap: overlap, note: 'Worst-case combination of bootstrap intervals; sampling noise under the model only, baseline goals held fixed.' };
  if (overlap) return { abstain: true, code: 'intervals_overlap', reason: `The ${Math.round(bi.level * 100)}% intervals for the two sides' scoring rates overlap (home ${rate(homeLog).map(v => v.toFixed(2)).join(' to ')}, away ${rate(awayLog).map(v => v.toFixed(2)).join(' to ')} goals), so these ratings cannot separate the teams and no win probability is given.`, uncertainty };
  return { ...p, uncertainty };
}

// How hard was a team's schedule? Mean opponent quality over the fixtures actually played, relative to the league average.
//   opp_attack_factor  > 1: faced stronger attacks than the league average.
//   opp_defence_factor > 1: faced leakier defences than the league average (an easier schedule for attacking numbers).
// Uses the fixtures the fit saw (fit.opponents). Home advantage is not part of this factor.
function opponentFactor(fit, teamId) {
  if (!fit || fit.abstain) return { abstain: true, reason: (fit && fit.reason) || 'No fitted ratings.' };
  const t = fit.teams[teamId], opp = fit.opponents && fit.opponents[teamId];
  if (!t || !opp) return { abstain: true, reason: `No rating for ${teamId}.` };
  const all = Object.values(fit.teams), meanAll = (f) => all.reduce((s, x) => s + f(x), 0) / all.length;
  let n = 0, sa = 0, sd = 0;
  for (const [o, c] of Object.entries(opp)) { const x = fit.teams[o]; n += c; sa += c * Math.exp(x.attack); sd += c * Math.exp(-x.defence); }
  if (!n) return { abstain: true, reason: `${teamId} has no fixtures in the fit.` };
  return { n_fixtures: n, opp_attack_factor: (sa / n) / meanAll(x => Math.exp(x.attack)), opp_defence_factor: (sd / n) / meanAll(x => Math.exp(-x.defence)) };
}

module.exports = { _objective: objective, fitDixonColes, bootstrapIntervals, predictScore, predictWithUncertainty, opponentFactor, tauOf, DEFAULTS };
