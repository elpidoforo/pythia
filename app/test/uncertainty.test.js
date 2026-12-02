'use strict';
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-unc-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db');
const test = require('node:test'); const assert = require('node:assert');
const U = require('../lib/uncertainty'); const { server } = require('../server'); const { q } = require('../lib/db');
const close = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) < tol, `${a} vs ${b}`);

test('beta CDF and quantile match closed forms', () => {
  close(U.betaCdf(0.3, 2, 1), 0.09); close(U.betaCdf(0.2, 1, 3), 1 - 0.8 ** 3); close(U.betaCdf(0.5, 2, 2), 0.5); close(U.betaCdf(0.25, 1, 1), 0.25);
  close(U.betaQuantile(0.05, 1, 1), 0.05); close(U.betaQuantile(0.5, 2, 2), 0.5, 1e-9); close(U.betaQuantile(0.9, 2, 1), Math.sqrt(0.9), 1e-9);
  assert.strictEqual(U.betaCdf(0, 2, 2), 0); assert.strictEqual(U.betaCdf(1, 2, 2), 1); assert.throws(() => U.betaCdf(0.5, 0, 1));
});
test('normal quantile helper: z for 95% is 1.95996', () => { close(U.zOf(0.95), 1.959964, 1e-5); close(U.erf(1), 0.8427007929, 1e-9); });

test('beta prior by method of moments: hand-computed values', () => {
  // 4 players, 10 trials each, 0/2/6/8 successes: pooled 0.4; var(p)=0.13333; h=0.1; rho=(0.55556-0.1)/0.9=0.50617; a+b=0.97561; a=0.390244; b=0.585366
  const p = U.fitBetaPrior([0, 2, 6, 8], [10, 10, 10, 10], { minPlayers: 4 });
  assert.strictEqual(p.abstain, false); close(p.prior_mean, 0.4); close(p.rho, 0.5061728395, 1e-9); close(p.a, 0.3902439024, 1e-9); close(p.b, 0.5853658537, 1e-9);
  // Player 3/10: posterior Beta(3.390244, 7.585366), mean 0.308889
  const s = U.betaBinomialShrink({ successes: 3, trials: 10 }, p, { minTrials: 10, level: 0.9 });
  close(s.posterior_mean, 3.3902439 / 10.9756098, 1e-6); assert.ok(s.lower < s.posterior_mean && s.posterior_mean < s.upper); assert.ok(s.lower > 0 && s.upper < 1);
  close(U.betaCdf(s.upper, s.post_a, s.post_b) - U.betaCdf(s.lower, s.post_a, s.post_b), 0.9, 1e-9); close(s.weight_on_data, 10 / (10 + 0.9756098), 1e-6);
});
test('shrinkage pulls thin records further than thick ones and stays between raw and prior mean', () => {
  const p = U.fitBetaPrior([0, 2, 6, 8, 5, 4, 3, 7], [10, 10, 10, 10, 10, 10, 10, 10]);
  const thin = U.betaBinomialShrink({ successes: 5, trials: 5 }, p, { minTrials: 5 }), thick = U.betaBinomialShrink({ successes: 50, trials: 50 }, p, { minTrials: 5 });
  assert.ok(thin.posterior_mean < thick.posterior_mean && thick.posterior_mean < 1 && thin.posterior_mean > p.prior_mean);
  assert.ok(thin.weight_on_data < thick.weight_on_data); assert.ok(thin.upper - thin.lower > thick.upper - thick.lower, 'fewer trials give a wider interval');
});
test('shrinkage abstains: few trials, no spread, too few players, missing data, 0 trials', () => {
  const p = U.fitBetaPrior([0, 2, 6, 8], [10, 10, 10, 10], { minPlayers: 4 });
  const few = U.betaBinomialShrink({ successes: 1, trials: 3 }, p, { minTrials: 10 }); assert.strictEqual(few.abstain, true); assert.match(few.reason, /only 3 trials/); close(few.raw, 1 / 3);
  assert.strictEqual(U.betaBinomialShrink({ successes: 0, trials: 0 }, p).raw, null);
  const flat = U.fitBetaPrior([1, 2, 3, 4], [10, 10, 10, 10], { minPlayers: 4 }); assert.strictEqual(flat.abstain, true); assert.match(flat.reason, /binomial noise/);
  assert.strictEqual(U.betaBinomialShrink({ successes: 5, trials: 50 }, flat).abstain, true); assert.match(U.betaBinomialShrink({ successes: 5, trials: 50 }, flat).reason, /prior unfit/);
  assert.match(U.fitBetaPrior([1, 2], [10, 10]).reason, /need 8/); assert.strictEqual(U.fitBetaPrior([0, 0, 0, 0, 0, 0, 0, 0], new Array(8).fill(10)).abstain, true);
  assert.strictEqual(U.betaBinomialShrink({ successes: null, trials: 10 }, p).abstain, true); assert.throws(() => U.betaBinomialShrink({ successes: 11, trials: 10 }, p));
  assert.strictEqual(U.fitBetaPrior([1, 0, 1, 0, 1, 0, 1, 0], new Array(8).fill(1)).abstain, true);
});

test('conformal: finite-sample quantile index and abstention', () => {
  const res = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const c = U.conformalInterval(res.slice().reverse(), 100, 0.2); // n=10, k=ceil(11*0.8)=9 -> 9th smallest = 9
  assert.strictEqual(c.k, 9); assert.strictEqual(c.half_width, 9); assert.strictEqual(c.lower, 91); assert.strictEqual(c.upper, 109); close(c.nominal, 0.8);
  assert.strictEqual(U.conformalInterval(res, 0, 0.1).half_width, 10); // k = ceil(11*0.9)=10
  assert.strictEqual(U.conformalInterval(res, 0, 0.5).half_width, 6); // ceil(11*0.5)=6
  const no = U.conformalInterval([1, 2, 3, 4, 5, 6, 7, 8, 9], 0, 0.1); assert.strictEqual(no.abstain, true); assert.match(no.reason, /ceil\(1\/alpha\) = 10/);
  assert.strictEqual(U.conformalInterval([], 0, 0.1).abstain, true); assert.strictEqual(U.conformalInterval(res, NaN, 0.1).abstain, true); assert.throws(() => U.conformalInterval(res, 0, 1)); assert.throws(() => U.conformalInterval(res, 0, 0));
  assert.strictEqual(U.conformalInterval([-3, 1, 2, 2, 2, 2, 2, 2, 2, 2], 0, 0.1).half_width, 3, 'signs are ignored');
});
test('conformal coverage is at least 1-alpha on exchangeable data (simulation, fixed seed)', () => {
  const { rng } = require('../lib/util'); const r = rng(5); let cov = 0, tot = 0;
  for (let rep = 0; rep < 300; rep++) { const cal = Array.from({ length: 19 }, () => Math.abs(r.normal())), ci = U.conformalInterval(cal, 0, 0.1); for (let j = 0; j < 20; j++) { tot++; if (Math.abs(r.normal()) <= ci.half_width) cov++; } }
  assert.ok(cov / tot > 0.86, 'coverage ' + cov / tot); // theory: n/(n+1) = 0.95 for n=19,alpha=.1 => k=19
  const e = U.empiricalCoverage([{ lower: 0, upper: 1 }, { lower: 0, upper: 1 }, { abstain: true }], [0.5, 2, 0.1]); assert.deepStrictEqual(e, { n: 2, covered: 1, coverage: 0.5 });
  assert.strictEqual(U.empiricalCoverage([], []).coverage, null);
});

test('Kaplan-Meier with censoring and Greenwood: hand-computed', () => {
  // times 2(e) 3(e) 3(c) 5(e) 8(c): S=0.8, 0.6, 0.3 ; Greenwood sum = 1/20, +1/12, +1/2 -> se(5)=0.3*sqrt(0.633333)=0.238747
  const k = U.kaplanMeier([2, 3, 3, 5, 8], [1, 1, 0, 1, 0], { minEvents: 3 });
  assert.strictEqual(k.abstain, false); assert.deepStrictEqual(k.steps.map(s => s.at_risk), [5, 4, 2, 1]); assert.deepStrictEqual(k.steps.map(s => s.censored), [0, 1, 0, 1]);
  close(k.steps[0].survival, 0.8); close(k.steps[1].survival, 0.6); close(k.steps[2].survival, 0.3); close(k.steps[0].se, 0.8 * Math.sqrt(0.05)); close(k.steps[2].se, 0.3 * Math.sqrt(0.05 + 1 / 12 + 0.5));
  close(k.steps[0].lower, 0.8 - 1.959964 * 0.8 * Math.sqrt(0.05), 1e-5); assert.strictEqual(k.steps[0].upper, 1, 'clipped to 1'); assert.strictEqual(k.steps[2].lower, 0, 'clipped to 0');
  assert.strictEqual(k.median_time, 5); assert.strictEqual(k.events, 3); assert.strictEqual(k.censored, 2); close(k.last_survival, 0.3);
});
test('Kaplan-Meier: censoring changes the curve, no-censoring equals the empirical survival, undefined variance is unknown not zero', () => {
  const plain = U.kaplanMeier([1, 2, 3, 4], [1, 1, 1, 1], { minEvents: 4 }); assert.deepStrictEqual(plain.steps.map(s => +s.survival.toFixed(6)), [0.75, 0.5, 0.25, 0]);
  assert.strictEqual(plain.steps[3].se, null); assert.strictEqual(plain.steps[3].lower, null); assert.strictEqual(plain.steps[3].upper, null); assert.strictEqual(plain.median_time, 2);
  const cens = U.kaplanMeier([1, 2, 3, 4], [1, 0, 1, 1], { minEvents: 3 }); close(cens.steps[2].survival, 0.75 * (1 - 1 / 2)); // at t=3: 2 at risk, 1 event
  const never = U.kaplanMeier([5, 6, 7], [1, 0, 0], { minEvents: 1 }); assert.strictEqual(never.median_time, null); assert.match(never.median_note, /unknown, not zero/);
  const tie = U.kaplanMeier([2, 2], [1, 0], { minEvents: 1 }); close(tie.steps[0].survival, 0.5, 1e-12); assert.strictEqual(tie.steps[0].at_risk, 2);
});
test('Kaplan-Meier abstains below the event gate and rejects mismatched input', () => {
  const a = U.kaplanMeier([1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 0, 0, 0, 0, 0, 0, 0, 0], { minEvents: 5 }); assert.strictEqual(a.abstain, true); assert.match(a.reason, /only 1 observed events/); assert.strictEqual(a.censored, 8);
  assert.strictEqual(U.kaplanMeier([], [], {}).abstain, true); assert.throws(() => U.kaplanMeier([1], [1, 0]));
});

test('reliability bins: placement, empty bins are null, 1.0 lands in the last bin', () => {
  const b = U.reliabilityBins([0, 0.05, 0.15, 0.95, 1], [0, 1, 0, 1, 1], 10);
  assert.strictEqual(b.length, 10); assert.strictEqual(b[0].n, 2); close(b[0].mean_pred, 0.025); close(b[0].obs_freq, 0.5); assert.strictEqual(b[1].n, 1); assert.strictEqual(b[9].n, 2); close(b[9].obs_freq, 1);
  assert.strictEqual(b[4].n, 0); assert.strictEqual(b[4].mean_pred, null); assert.strictEqual(b[4].obs_freq, null);
  assert.throws(() => U.reliabilityBins([1.2], [1])); assert.throws(() => U.reliabilityBins([0.5], [2])); assert.throws(() => U.reliabilityBins([0.5], [1, 0]));
});
test('Brier decomposition: hand-computed (REL .0025, RES .0625, UNC .25, BS .19)', () => {
  const d = U.brierDecomposition([0.2, 0.2, 0.2, 0.2, 0.8, 0.8, 0.8, 0.8], [0, 0, 0, 1, 1, 1, 1, 0], { minN: 8 });
  assert.strictEqual(d.abstain, false); close(d.brier, 0.19); close(d.reliability, 0.0025); close(d.resolution, 0.0625); close(d.uncertainty, 0.25); close(d.binning_residual, 0, 1e-12); close(d.base_rate, 0.5); close(d.brier_skill_vs_base_rate, 1 - 0.19 / 0.25);
});
test('Brier decomposition: perfect forecasts, constant base-rate forecasts, residual shows binning loss, abstains when small', () => {
  const perfect = U.brierDecomposition([0, 0, 1, 1], [0, 0, 1, 1], { minN: 4 }); close(perfect.brier, 0); close(perfect.reliability, 0); close(perfect.resolution, 0.25); close(perfect.uncertainty, 0.25);
  const flat = U.brierDecomposition([0.5, 0.5, 0.5, 0.5], [0, 1, 0, 1], { minN: 4 }); close(flat.brier, 0.25); close(flat.resolution, 0); close(flat.reliability, 0); close(flat.brier_skill_vs_base_rate, 0);
  const mixed = U.brierDecomposition([0.21, 0.29, 0.22, 0.28], [0, 1, 0, 0], { minN: 4, bins: 10 }); close(mixed.brier, mixed.reliability - mixed.resolution + mixed.uncertainty + mixed.binning_residual); assert.ok(Math.abs(mixed.binning_residual) > 1e-6, 'within-bin spread is reported, not hidden');
  const small = U.brierDecomposition([0.5, 0.5], [0, 1]); assert.strictEqual(small.abstain, true); assert.match(small.reason, /need 50/); assert.strictEqual(small.n, 2);
  const allOne = U.brierDecomposition([0.9, 0.8, 0.7, 0.9], [1, 1, 1, 1], { minN: 4 }); assert.strictEqual(allOne.brier_skill_vs_base_rate, null, 'skill undefined when base rate is 0 or 1');
});

test('PSI: hand-computed with explicit edge, symmetry, identical samples, floor and abstention', () => {
  // reference [1,2,3,4] vs edge 2.5 -> .5/.5 ; current [1,1,1,4] -> .75/.25 ; PSI = .25 ln 1.5 + .25 ln 2 = 0.274653
  const a = U.psi([1, 2, 3, 4], [1, 1, 1, 4], { minN: 4, edges: [2.5] }); close(a.psi, 0.25 * Math.log(1.5) + 0.25 * Math.log(2), 1e-12); assert.strictEqual(a.band, 'large shift'); assert.strictEqual(U.psi([1, 2, 3, 4], [1, 2, 3, 3], { minN: 4, edges: [2.5] }).psi, 0); assert.strictEqual(a.bins.length, 2);
  close(U.psi([1, 1, 1, 4], [1, 2, 3, 4], { minN: 4, edges: [2.5] }).psi, a.psi, 1e-12); // PSI is symmetric in its two samples for fixed edges
  const same = Array.from({ length: 100 }, (_, i) => i); close(U.psi(same, same, { minN: 30 }).psi, 0, 1e-12); assert.strictEqual(U.psi(same, same, { minN: 30 }).band, 'stable');
  const shifted = U.psi(same, same.map(v => v + 60), { minN: 30 }); assert.strictEqual(shifted.band, 'large shift'); assert.ok(shifted.floored_bins >= 1, 'empty bins are floored and counted');
  const sum = a.bins.reduce((s, b) => s + b.contribution, 0); close(sum, a.psi, 1e-12);
});
test('PSI abstains: small samples, constant reference, and ignores non-numbers', () => {
  const s = U.psi([1, 2, 3], [1, 2, 3]); assert.strictEqual(s.abstain, true); assert.match(s.reason, /at least 30/);
  const c = U.psi(new Array(40).fill(5), Array.from({ length: 40 }, (_, i) => i)); assert.strictEqual(c.abstain, true); assert.match(c.reason, /constant/);
  const withNull = U.psi([...Array.from({ length: 40 }, (_, i) => i), null, NaN], Array.from({ length: 40 }, (_, i) => i)); assert.strictEqual(withNull.abstain, false); assert.strictEqual(withNull.n_reference, 40);
});

let base; test.before(() => new Promise(r => server.listen(0, () => { base = `http://localhost:${server.address().port}/api`; r(); }))); test.after(() => server.close());
const get = async (p, user = 'u_sd') => { const r = await fetch(base + p, { headers: { 'x-pythia-user': user } }); return { status: r.status, body: await r.json() }; };
test('API: overview is synthetic, labelled, deterministic, every row has tenant_id, and abstains where it should', async () => {
  const a = await get('/uncertainty/overview'); assert.strictEqual(a.status, 200); const o = a.body; assert.strictEqual(o.is_synthetic, true); assert.match(o.label, /Synthetic sample/);
  const duel = o.shrinkage.sets[0], shots = o.shrinkage.sets[1]; assert.strictEqual(duel.prior.abstain, false); assert.ok(duel.players.some(p => !p.abstain) && duel.players.some(p => p.abstain && p.shrunk === null));
  for (const p of duel.players.filter(p => !p.abstain)) { assert.ok(p.lower <= p.shrunk && p.shrunk <= p.upper); const lo = Math.min(p.raw_rate, duel.prior.prior_mean), hi = Math.max(p.raw_rate, duel.prior.prior_mean); assert.ok(p.shrunk >= lo - 1e-9 && p.shrunk <= hi + 1e-9, 'shrunk lies between raw and prior mean'); }
  assert.strictEqual(shots.prior.abstain, true, 'simulated conversion has no between-player spread; the method refuses to invent one');
  assert.strictEqual(o.conformal.abstain, false); assert.ok(o.conformal.coverage.n >= 20 && o.conformal.coverage.coverage >= 0.7);
  assert.strictEqual(o.survival.synthetic_spells.abstain, false); assert.strictEqual(o.survival.availability_board.abstain, true);
  assert.strictEqual(o.reliability.frozen_forecasts.abstain, true); assert.strictEqual(o.reliability.synthetic_pairs.abstain, false); assert.ok(o.reliability.synthetic_pairs.reliability > 0);
  assert.strictEqual(o.drift.rows.length, 5); assert.ok(o.drift.rows.every(r => r.abstain || typeof r.psi === 'number'));
  assert.ok(o.shrinkage.not_shown && o.conformal.not_shown && o.survival.not_shown && o.reliability.not_shown && o.drift.not_shown);
  for (const t of ['uncertainty_spells', 'uncertainty_pairs', 'uncertainty_counts']) { assert.ok(q.get(`SELECT COUNT(*) n FROM ${t}`).n > 0); assert.strictEqual(q.get(`SELECT COUNT(*) n FROM ${t} WHERE tenant_id IS NULL OR tenant_id<>'t_demo' OR is_synthetic<>1 OR label<>'Synthetic sample'`).n, 0); }
  const n1 = q.get('SELECT COUNT(*) n FROM uncertainty_spells').n, b = await get('/uncertainty/overview'); assert.strictEqual(q.get('SELECT COUNT(*) n FROM uncertainty_spells').n, n1, 'seed is once-only'); assert.deepStrictEqual(b.body, o);
  for (const p of ['shrinkage', 'conformal', 'survival', 'reliability', 'drift']) assert.strictEqual((await get('/uncertainty/' + p)).status, 200);
});
test('API: roles without forecast.view are refused', async () => { const u = q.get("SELECT id FROM users WHERE role='scout' LIMIT 1"); if (u) assert.strictEqual((await get('/uncertainty/overview', u.id)).status, 403); assert.strictEqual((await get('/uncertainty/overview', 'u_sd')).status, 200); });
test('API: availability spells are built from the sample log (regression: a comment once swallowed the loop)', async () => {
  const o = (await get('/uncertainty/survival')).body, av = o.availability_board;
  assert.ok(av.spells > 0, 'spells non-empty from the sample availability log'); assert.strictEqual(av.abstain, true, 'still abstains: too few events, with a reason'); assert.ok(av.reason);
  const { availabilitySpells } = (() => { const m = require('../modules/80_uncertainty'); return { availabilitySpells: m.availabilitySpells }; })();
  assert.strictEqual(typeof availabilitySpells, 'function'); const s = availabilitySpells('t_demo'); assert.ok(s.durations.length > 0 && s.durations.length === s.events.length);
});
