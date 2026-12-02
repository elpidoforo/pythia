'use strict';
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-rat-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db');
const test = require('node:test'); const assert = require('node:assert');
const R = require('../lib/ratings'); const { rng } = require('../lib/util');
const { server } = require('../server'); const { q } = require('../lib/db');

// Synthetic league with KNOWN strengths: Poisson goals from the Dixon-Coles rates (no low-score correction in the generator).
function simulate(seed, n, reps, truth, { mu = 0.2, gamma = 0.25 } = {}) {
  const r = rng(seed), pois = (l) => { const L = Math.exp(-l); let k = 0, p = 1; do { k++; p *= r(); } while (p > L); return k - 1; };
  const out = []; let d = 0;
  for (let rep = 0; rep < reps; rep++) for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (i !== j)
    out.push({ home: 'T' + i, away: 'T' + j, home_goals: pois(Math.exp(mu + gamma + truth.a[i] - truth.d[j])), away_goals: pois(Math.exp(mu + truth.a[j] - truth.d[i])), date: new Date(Date.UTC(2025, 0, 1 + (d++ % 300))).toISOString().slice(0, 10) });
  return out;
}
function truthOf(seed, n, sd = 0.25) {
  const r = rng(seed), a = [], d = []; for (let i = 0; i < n; i++) { a.push(r.normal() * sd); d.push(r.normal() * sd); }
  const ma = a.reduce((x, y) => x + y) / n, md = d.reduce((x, y) => x + y) / n; return { a: a.map(v => v - ma), d: d.map(v => v - md) };
}
const corr = (x, y) => { const n = x.length, mx = x.reduce((a, b) => a + b) / n, my = y.reduce((a, b) => a + b) / n; let sxy = 0, sx = 0, sy = 0; for (let i = 0; i < n; i++) { sxy += (x[i] - mx) * (y[i] - my); sx += (x[i] - mx) ** 2; sy += (y[i] - my) ** 2; } return sxy / Math.sqrt(sx * sy); };

test('analytic gradient matches finite differences', () => {
  const rows = [{ h: 0, a: 1, x: 0, y: 0 }, { h: 1, a: 0, x: 1, y: 0 }, { h: 0, a: 1, x: 0, y: 1 }, { h: 1, a: 0, x: 1, y: 1 }, { h: 0, a: 1, x: 3, y: 2 }, { h: 1, a: 0, x: 2, y: 2 }], w = [1, 0.8, 1, 0.5, 1, 0.9];
  const mk = () => ({ mu: 0.1, gamma: 0.2, rho: -0.1, a: Float64Array.from([0.1, -0.1]), d: Float64Array.from([0.05, -0.2]) });
  const g = { mu: 0, gamma: 0, rho: 0, a: new Float64Array(2), d: new Float64Array(2) }; R._objective(mk(), rows, w, 0.1, g);
  const fd = (mut) => { const A = mk(), B = mk(); mut(A, 1e-6); mut(B, -1e-6); return (R._objective(A, rows, w, 0.1) - R._objective(B, rows, w, 0.1)) / 2e-6; };
  assert.ok(Math.abs(g.mu - fd((P, e) => { P.mu += e; })) < 1e-4); assert.ok(Math.abs(g.gamma - fd((P, e) => { P.gamma += e; })) < 1e-4); assert.ok(Math.abs(g.rho - fd((P, e) => { P.rho += e; })) < 1e-4);
  for (let i = 0; i < 2; i++) { assert.ok(Math.abs(g.a[i] - fd((P, e) => { P.a[i] += e; })) < 1e-4); assert.ok(Math.abs(g.d[i] - fd((P, e) => { P.d[i] += e; })) < 1e-4); }
});
test('tau correction values follow the published form', () => {
  assert.strictEqual(R.tauOf(0, 0, 1.5, 1, -0.1), 1 + 0.15); assert.strictEqual(R.tauOf(0, 1, 1.5, 1, -0.1), 1 - 0.15); assert.strictEqual(R.tauOf(1, 0, 1.5, 1, -0.1), 0.9); assert.strictEqual(R.tauOf(1, 1, 1.5, 1, -0.1), 1.1); assert.strictEqual(R.tauOf(2, 1, 1.5, 1, -0.1), 1);
});
test('recovers known synthetic strengths and home advantage within tolerance', () => {
  const truth = truthOf(11, 10), fit = R.fitDixonColes(simulate(12, 10, 16, truth), { xi: 0 });
  assert.strictEqual(fit.abstain, false); assert.ok(fit.converged);
  const ids = truth.a.map((_, i) => 'T' + i), A = ids.map(t => fit.teams[t].attack), D = ids.map(t => fit.teams[t].defence);
  for (let i = 0; i < 10; i++) { assert.ok(Math.abs(A[i] - truth.a[i]) < 0.2, `attack ${i}: ${A[i]} vs ${truth.a[i]}`); assert.ok(Math.abs(D[i] - truth.d[i]) < 0.2, `defence ${i}: ${D[i]} vs ${truth.d[i]}`); }
  assert.ok(corr(A, truth.a) > 0.9 && corr(D, truth.d) > 0.9); assert.ok(Math.abs(fit.home_advantage - 0.25) < 0.1); assert.ok(Math.abs(fit.rho) < 0.1, 'no low-score effect was simulated');
  assert.ok(Math.abs(A.reduce((a, b) => a + b)) < 1e-9 && Math.abs(D.reduce((a, b) => a + b)) < 1e-9, 'ratings are centred');
});
test('more data gives smaller error', () => {
  const truth = truthOf(21, 8), err = (reps) => { const f = R.fitDixonColes(simulate(22, 8, reps, truth), { xi: 0 }); return Math.max(...truth.a.map((v, i) => Math.abs(f.teams['T' + i].attack - v))); };
  assert.ok(err(30) < err(3));
});
test('time decay: recent form weighs more than old form', () => {
  const r = rng(31), pois = (l) => { const L = Math.exp(-l); let k = 0, p = 1; do { k++; p *= r(); } while (p > L); return k - 1; };
  const m = []; let day = 0;
  for (let rep = 0; rep < 14; rep++) for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) if (i !== j) { const early = rep < 7, boost = i === 0 ? (early ? -0.6 : 0.6) : 0; day++;
    m.push({ home: 'T' + i, away: 'T' + j, home_goals: pois(Math.exp(0.2 + 0.2 + boost)), away_goals: pois(Math.exp(0.2 + (j === 0 ? (early ? -0.6 : 0.6) : 0))), date: new Date(Date.UTC(2024, 0, 1 + Math.floor(day / 2))).toISOString().slice(0, 10) }); }
  const flat = R.fitDixonColes(m, { xi: 0 }), decayed = R.fitDixonColes(m, { xi: 0.01 });
  assert.ok(decayed.teams.T0.attack > flat.teams.T0.attack + 0.1, 'T0 improved over time, so decay should rate it higher');
  assert.ok(decayed.effective_matches < flat.effective_matches);
});
test('abstains: too few matches per team, disconnected league, too few teams; never silently', () => {
  const truth = truthOf(41, 8), all = simulate(42, 8, 1, truth);
  const few = R.fitDixonColes(all.slice(0, 20), {}); assert.strictEqual(few.abstain, true); assert.match(few.reason, /fewer than 10/);
  const two = [...simulate(43, 4, 8, truthOf(44, 4))].map(m => m), other = simulate(45, 4, 8, truthOf(46, 4)).map(m => ({ ...m, home: 'U' + m.home.slice(1), away: 'U' + m.away.slice(1) }));
  const dis = R.fitDixonColes([...two, ...other], {}); assert.strictEqual(dis.abstain, true); assert.match(dis.reason, /connected/);
  const bridged = R.fitDixonColes([...two, ...other, { home: 'T0', away: 'U0', home_goals: 1, away_goals: 1 }], {}); assert.strictEqual(bridged.abstain, false, 'one bridging match connects the graph');
  const tiny = R.fitDixonColes(simulate(47, 3, 10, truthOf(48, 3)), {}); assert.strictEqual(tiny.abstain, true); assert.match(tiny.reason, /teams/);
  assert.strictEqual(R.fitDixonColes([], {}).abstain, true);
  assert.strictEqual(R.predictScore(few, 'T0', 'T1').abstain, true); assert.strictEqual(R.opponentFactor(few, 'T0').abstain, true);
});
test('unknown goals are excluded and counted, never zero-filled', () => {
  const truth = truthOf(51, 6), base = simulate(52, 6, 6, truth), fitA = R.fitDixonColes(base, { xi: 0 });
  const withUnknown = [...base, ...Array.from({ length: 30 }, (_, i) => ({ home: 'T0', away: 'T' + (1 + i % 5), home_goals: null, away_goals: null })), { home: 'T0', away: 'T1', home_goals: -1, away_goals: 2 }, { home: 'T2', away: 'T2', home_goals: 1, away_goals: 1 }];
  const fitB = R.fitDixonColes(withUnknown, { xi: 0 });
  assert.strictEqual(fitB.excluded.unknown_goals, 30); assert.strictEqual(fitB.excluded.invalid, 2); assert.strictEqual(fitB.n_matches, fitA.n_matches);
  for (const t of Object.keys(fitA.teams)) assert.ok(Math.abs(fitA.teams[t].attack - fitB.teams[t].attack) < 1e-6, 'unknown scores did not change the fit');
});
test('predictions: probabilities sum to one, stronger side favoured, unknown team abstains', () => {
  const truth = { a: [0.5, 0, 0, 0, 0, -0.5], d: [0.3, 0, 0, 0, 0, -0.3] }, fit = R.fitDixonColes(simulate(61, 6, 20, truth), { xi: 0 });
  const p = R.predictScore(fit, 'T0', 'T5'), q2 = R.predictScore(fit, 'T5', 'T0');
  assert.ok(Math.abs(p.p_home + p.p_draw + p.p_away - 1) < 1e-9); assert.ok(p.p_home > p.p_away); assert.ok(p.p_home > q2.p_home, 'home side with the same quality has an edge');
  assert.ok(p.expected_home_goals > p.expected_away_goals); assert.ok(Math.abs(p.grid.flat().reduce((a, b) => a + b) - 1) < 1e-9);
  assert.strictEqual(R.predictScore(fit, 'T0', 'NOPE').abstain, true);
});
test('predictWithUncertainty: abstains when the intervals overlap, gives rate intervals when the sides are clearly apart, refuses same club', () => {
  const strong = { a: [0.9, 0, 0, 0, 0, -0.9], d: [0.7, 0, 0, 0, 0, -0.7] }, rows = simulate(62, 6, 30, strong), fit = R.fitDixonColes(rows, { xi: 0, bootstrap: 30, seed: 5 });
  const clear = R.predictWithUncertainty(fit, 'T0', 'T5'); assert.notStrictEqual(clear.abstain, true, JSON.stringify(clear.reason)); assert.strictEqual(clear.uncertainty.intervals_overlap, false);
  const u = clear.uncertainty; assert.ok(u.home_goals_rate_interval[0] < clear.expected_home_goals && clear.expected_home_goals < u.home_goals_rate_interval[1]); assert.ok(Math.abs(clear.p_home + clear.p_draw + clear.p_away - 1) < 1e-9);
  const mid = R.predictWithUncertainty(fit, 'T1', 'T2'); assert.strictEqual(mid.abstain, true); assert.strictEqual(mid.code, 'intervals_overlap'); assert.match(mid.reason, /overlap/); assert.ok(!('p_home' in mid)); assert.strictEqual(mid.uncertainty.intervals_overlap, true);
  const same = R.predictWithUncertainty(fit, 'T1', 'T1'); assert.strictEqual(same.abstain, true); assert.strictEqual(same.code, 'same_club');
  const noBoot = R.fitDixonColes(rows, { xi: 0 }); const nb = R.predictWithUncertainty(noBoot, 'T0', 'T5'); assert.strictEqual(nb.abstain, true); assert.strictEqual(nb.code, 'no_intervals');
  assert.strictEqual(R.predictWithUncertainty(fit, 'T0', 'NOPE').abstain, true);
});
test('opponentFactor reflects who a team actually played', () => {
  const truth = { a: [0.6, 0.4, 0, 0, -0.4, -0.6], d: [0.4, 0.2, 0, 0, -0.2, -0.4] }, base = simulate(71, 6, 12, truth);
  // T5 plays the strong sides twice as often as everyone else: its schedule must read as harder than T4's.
  const extra = []; for (let k = 0; k < 8; k++) for (const o of ['T0', 'T1']) extra.push({ home: 'T5', away: o, home_goals: 0, away_goals: 2 }, { home: o, away: 'T5', home_goals: 2, away_goals: 0 });
  const fit = R.fitDixonColes([...base, ...extra], { xi: 0 }), a = R.opponentFactor(fit, 'T5'), b = R.opponentFactor(fit, 'T4');
  assert.ok(a.opp_attack_factor > b.opp_attack_factor); assert.ok(a.opp_defence_factor < b.opp_defence_factor, 'tougher defences faced = lower ease factor'); assert.strictEqual(R.opponentFactor(fit, 'NOPE').abstain, true);
  const even = R.fitDixonColes(base, { xi: 0 }); for (const t of Object.keys(even.teams)) { const f = R.opponentFactor(even, t); assert.ok(f.opp_attack_factor > 0.7 && f.opp_attack_factor < 1.4); }
});
test('bootstrap intervals bracket the point estimate, are reproducible and widen with less data', () => {
  const truth = truthOf(81, 8), big = simulate(82, 8, 10, truth), small = big.slice(0, 160);
  const a = R.fitDixonColes(big, { xi: 0, bootstrap: 40, seed: 5 }), b = R.fitDixonColes(big, { xi: 0, bootstrap: 40, seed: 5 }), c = R.fitDixonColes(small, { xi: 0, bootstrap: 40, seed: 5, minMatchesPerTeam: 5 });
  assert.deepStrictEqual(a.intervals, b.intervals); assert.strictEqual(a.intervals.resamples, 40);
  const width = (f) => Object.values(f.intervals.teams).reduce((s, t) => s + (t.attack[1] - t.attack[0]), 0) / 8;
  assert.ok(width(c) > width(a)); let inside = 0; for (const [t, v] of Object.entries(a.teams)) if (v.attack >= a.intervals.teams[t].attack[0] - 0.05 && v.attack <= a.intervals.teams[t].attack[1] + 0.05) inside++;
  assert.ok(inside >= 7);
  assert.strictEqual(R.bootstrapIntervals([], { abstain: true }), null);
});

// ---------- API ----------
const get = (p) => new Promise((res, rej) => { require('node:http').get({ port: server.address().port, path: '/api' + p }, (r) => { let b = ''; r.on('data', c => b += c); r.on('end', () => res({ status: r.statusCode, body: JSON.parse(b) })); }).on('error', rej); });
test('GET /ratings/overview: synthetic League A fitted, labelled, with adjustment that keeps raw values', async () => {
  await new Promise(r => server.listen(0, r));
  const { status, body } = await get('/ratings/overview'); assert.strictEqual(status, 200);
  assert.strictEqual(body.synthetic.is_synthetic, true); assert.match(body.synthetic.label, /Synthetic sample/); assert.strictEqual(body.synthetic.abstain, false);
  assert.strictEqual(body.synthetic.n_teams, 8); assert.strictEqual(body.synthetic.n_matches, 56); assert.ok(body.synthetic.teams.every(t => t.attack_interval && t.attack_interval.length === 2));
  assert.ok(body.synthetic.teams.every(t => t.defence_interval && t.opp_attack_factor > 0)); assert.ok(body.not_shown.length >= 4); assert.strictEqual(body.real.is_synthetic, false);
  const pa = body.synthetic.player_adjustment; assert.strictEqual(pa.abstain, false); assert.ok(pa.players.length > 5);
  assert.ok(pa.players.some(p => p.metrics.m_prog_passes.raw == null && p.metrics.m_prog_passes.adjusted === null), 'a player with unknown metrics stays unknown, not zero');
  for (const p of pa.players.filter(x => x.metrics.m_prog_passes.raw != null)) {
    const row = q.get("SELECT m_prog_passes,m_def_actions FROM player_seasons WHERE tenant_id='t_demo' AND player_id=? AND season='2025/26'", p.player_id);
    assert.strictEqual(p.metrics.m_prog_passes.raw, row.m_prog_passes, 'raw value is shown unchanged'); assert.strictEqual(p.metrics.m_def_actions.adjusted, null, 'defensive metric left unknown, not zero');
    assert.ok(Math.abs(p.metrics.m_prog_passes.adjusted - row.m_prog_passes / p.opp_defence_factor) < 0.01); assert.strictEqual(p.metrics.m_prog_passes.factor, p.opp_defence_factor);
  }
  const pr = await get('/ratings/predict?home=c_cy1_k1&away=c_cy1_k2'); assert.strictEqual(pr.status, 200); assert.strictEqual(pr.body.is_synthetic, true);
  if (pr.body.abstain) { assert.ok(pr.body.reason.length > 20); assert.ok(pr.body.code === 'intervals_overlap' || pr.body.code === 'no_intervals'); assert.ok(!('p_home' in pr.body), 'no probability when the intervals cannot separate the teams'); }
  else { assert.ok(Math.abs(pr.body.p_home + pr.body.p_draw + pr.body.p_away - 1) < 1e-9); assert.match(pr.body.label, /Synthetic sample/); assert.strictEqual(pr.body.uncertainty.intervals_overlap, false); }
  assert.strictEqual((await get('/ratings/predict?home=c_cy1_k1&away=c_cy1_k1')).status, 422); assert.strictEqual((await get('/ratings/predict?home=c_cy1_k1')).status, 422);
  assert.strictEqual((await get('/ratings/predict?home=c_cy1_k1&away=nobody')).body.abstain, true);
});
test('real t_open fixtures are fitted separately and abstain honestly when too few', async () => {
  const none = (await get('/ratings/overview')).body.real; assert.strictEqual(none.present, false);
  q.run("INSERT OR IGNORE INTO tenants(id,name,is_synthetic) VALUES('t_open','Open real data (t_open)',0)");
  const ins = (i, h, a, hg, ag) => q.run("INSERT INTO open_fixtures(tenant_id,source,source_id,dataset,competition,season,round,match_date,kickoff,home,away,home_goals,away_goals,status,has_events,licence,attribution,ingested_at) VALUES('t_open','openfootball',?,?,?,?,?,?,?,?,?,?,?,?,0,'CC0','test attribution','2026-01-01')", 'x' + i, 'cy.1', 'Test league', '2025-26', 'R1', '2025-09-0' + (1 + i % 9), '18:00', h, a, hg, ag, hg == null ? 'scheduled' : 'played');
  let i = 0; for (const [h, a] of [['Aa', 'Bb'], ['Cc', 'Dd'], ['Bb', 'Cc'], ['Dd', 'Aa']]) ins(i++, h, a, 1, 0); ins(i++, 'Aa', 'Cc', null, null);
  const body = (await get('/ratings/overview')).body; assert.strictEqual(body.real.present, true); const g = body.real.groups[0];
  assert.strictEqual(g.abstain, true); assert.match(g.reason, /fewer than 10/); assert.strictEqual(g.licence, 'CC0'); assert.strictEqual(g.n_fixtures, 5);
  assert.ok(!JSON.stringify(body.synthetic).includes('Aa'), 'real and synthetic never mixed');
});
test.after(() => { server.close(); });
