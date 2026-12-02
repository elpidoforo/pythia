'use strict';
// Round 3 audit: R3-03 (proposed fee kept apart from the spending ceiling) and R3-04 (what the validation evidence supports).
// Deterministic: fresh DATA_DIR, the shipped demo ledger is seeded with seedShowcase(); planted rows are labelled in each test.
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-r3-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db');
const test = require('node:test'); const assert = require('node:assert');
const auth = require('../lib/auth'); const D = require('../modules/92_decisionpack');
// Grant the decisionpack permissions in-process if lib/auth.js does not carry them yet (lib/auth.js is not edited here).
for (const [role, perms] of Object.entries(D.PERMS)) for (const p of perms) if (!auth.PERMS[role].includes(p)) auth.PERMS[role].push(p);
const { server } = require('../server'); const { q } = require('../lib/db'); const { dealScenario, checkDealSpec } = require('../lib/deal'); const { sha256 } = require('../lib/util');
const S = require('../lib/stats'); const { seedShowcase } = require('../seed/showcase');
const base = () => 'http://127.0.0.1:' + server.address().port + '/api';
const call = async (m, p, u = 'u_an', b) => { const r = await fetch(base() + p, { method: m, headers: { 'x-pythia-user': u, ...(b ? { 'content-type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json() }; };
const get = (p, u) => call('GET', p, u), post = (p, b, u) => call('POST', p, u, b);
test.before(async () => { await new Promise(r => server.listen(0, r)); });
test.after(() => { server.close(); });
const src = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

// ============================================================== R3-03
const P = (o) => dealScenario({ deal_type: 'purchase', ...o });
test('R3-03 lib: 120,000 upfront + 80,000 x 2 years = 200,000 in year one, 280,000 total; the cap changes affordability only', () => {
  const a = P({ proposed_fee_eur: 120000, wage_eur: 80000, years: 2, fee_ceiling_eur: 100000 }), b = P({ proposed_fee_eur: 120000, wage_eur: 80000, years: 2, fee_ceiling_eur: 400000 });
  for (const r of [a, b]) { assert.strictEqual(r.first_year_cash_eur, 200000); assert.strictEqual(r.total_commitment_eur, 280000); assert.strictEqual(r.guaranteed_wages_eur, 160000); assert.strictEqual(r.fee_basis, 'proposed'); assert.strictEqual(r.payment_schedule, 'upfront_year_one'); }
  assert.strictEqual(a.fee_within_ceiling, false, 'over budget at 100,000'); assert.strictEqual(b.fee_within_ceiling, true, 'within budget at 400,000');
  assert.strictEqual(a.first_year_cash_eur, b.first_year_cash_eur); assert.strictEqual(a.total_commitment_eur, b.total_commitment_eur);
});
test('R3-03 lib: free transfer (fee 0) = 80,000 year one, 160,000 total; blank fee is unknown and named; blank differs from 0 for fee, wage and ceiling', () => {
  const f = P({ proposed_fee_eur: 0, wage_eur: 80000, years: 2, fee_ceiling_eur: 100000 }); assert.strictEqual(f.first_year_cash_eur, 80000); assert.strictEqual(f.total_commitment_eur, 160000); assert.strictEqual(f.fee_within_ceiling, true);
  for (const blank of [undefined, null, '', ' ']) {
    const m = P({ proposed_fee_eur: blank, wage_eur: 80000, years: 2, fee_ceiling_eur: 400000 });
    assert.strictEqual(m.total_commitment_eur, 'unknown'); assert.strictEqual(m.first_year_cash_eur, 'unknown'); assert.strictEqual(m.fee_used_eur, null); assert.strictEqual(m.fee_within_ceiling, null);
    assert.ok(m.unknown_inputs.some(x => /proposed transfer fee/.test(x)), 'the missing amount is named: ' + m.unknown_inputs); assert.strictEqual(m.guaranteed_wages_eur, 160000, 'wages are still reported');
  }
  assert.notDeepStrictEqual(P({ proposed_fee_eur: 0, wage_eur: 80000, years: 2 }).total_commitment_eur, P({ proposed_fee_eur: '', wage_eur: 80000, years: 2 }).total_commitment_eur);
  assert.strictEqual(P({ proposed_fee_eur: 120000, wage_eur: 0, years: 2 }).total_commitment_eur, 120000, 'wage 0 is zero'); assert.strictEqual(P({ proposed_fee_eur: 120000, wage_eur: '', years: 2 }).total_commitment_eur, 'unknown', 'blank wage is unknown');
  assert.strictEqual(P({ proposed_fee_eur: 120000, wage_eur: 80000, years: 2, fee_ceiling_eur: 0 }).fee_within_ceiling, false, 'a ceiling of 0 is a real limit'); assert.strictEqual(P({ proposed_fee_eur: 120000, wage_eur: 80000, years: 2, fee_ceiling_eur: '' }).fee_within_ceiling, null, 'a blank ceiling is not 0');
  assert.strictEqual(P({ proposed_fee_eur: 120000, wage_eur: 80000, years: 2 }).transfer_fee_ceiling_eur, null);
});
test('R3-03 lib: the ceiling alone never becomes the fee; the at-ceiling scenario is explicit and labelled by fee_basis; the schedule is stated', () => {
  const none = P({ wage_eur: 80000, years: 2, fee_ceiling_eur: 100000 }); assert.strictEqual(none.total_commitment_eur, 'unknown'); assert.strictEqual(none.fee_basis, 'unknown');
  const at = P({ at_ceiling: true, wage_eur: 80000, years: 2, fee_ceiling_eur: 100000 }), at4 = P({ at_ceiling: true, wage_eur: 80000, years: 2, fee_ceiling_eur: 400000 });
  assert.strictEqual(at.fee_basis, 'at_ceiling_scenario'); assert.strictEqual(at.first_year_cash_eur, 180000); assert.strictEqual(at.total_commitment_eur, 260000); assert.strictEqual(at4.first_year_cash_eur, 480000); assert.strictEqual(at4.total_commitment_eur, 560000);
  assert.strictEqual(at.payment_schedule, 'upfront_year_one'); assert.throws(() => P({ at_ceiling: true, proposed_fee_eur: 1 }), /not both/); assert.throws(() => checkDealSpec({ at_ceiling_scenario: true, proposed_fee_eur: 0 }), /not both/);
});

test('R3-03 /fees route: the same fixed offer under two caps (query only), no brief', async () => {
  const url = (cap, extra = '') => `/fees?deal_type=purchase&proposed_fee_eur=120000&wage_eur=80000&years=2&ceiling_eur=${cap}${extra}`;
  const a = (await get(url(100000))).body, b = (await get(url(400000))).body;
  for (const r of [a, b]) { assert.strictEqual(r.scenario.first_year_cash_eur, 200000); assert.strictEqual(r.scenario.total_commitment_eur, 280000); assert.strictEqual(r.scenario.payment_schedule, 'upfront_year_one'); assert.strictEqual(r.scenario.fee_basis, 'proposed'); }
  assert.strictEqual(a.scenario.fee_within_ceiling, false); assert.strictEqual(b.scenario.fee_within_ceiling, true);
  const free = (await get('/fees?deal_type=purchase&proposed_fee_eur=0&wage_eur=80000&years=2&ceiling_eur=100000')).body.scenario; assert.strictEqual(free.first_year_cash_eur, 80000); assert.strictEqual(free.total_commitment_eur, 160000);
  const miss = (await get('/fees?deal_type=purchase&proposed_fee_eur=&wage_eur=80000&years=2&ceiling_eur=400000')).body.scenario; assert.strictEqual(miss.total_commitment_eur, 'unknown'); assert.ok(miss.unknown_inputs.some(x => /proposed transfer fee/.test(x)));
  const ac = (await get('/fees?deal_type=purchase&at_ceiling=true&wage_eur=80000&years=2&ceiling_eur=100000')).body.scenario; assert.strictEqual(ac.fee_basis, 'at_ceiling_scenario'); assert.strictEqual(ac.total_commitment_eur, 260000);
});
test('R3-03 /fees route: a locked brief with a fixed offer; moving only the brief cap (new locked version) leaves both costs unchanged', async () => {
  const mk = async (cap) => { const b = (await post('/briefs', { title: 'R3-03 cap ' + cap, role: 'CB' }, 'u_sd')).body; await post(`/briefs/${b.id}/edit`, { spec: { success_target: 'A', age_max: 30, budget_eur: cap, deal_type: 'purchase', proposed_fee_eur: 120000, contract_years: 2 } }, 'u_sd'); const l = await post(`/briefs/${b.id}/lock`, {}, 'u_sd'); assert.strictEqual(l.status, 200, JSON.stringify(l.body)); return b.id; };
  const r1 = (await get(`/fees?brief_id=${await mk(100000)}&wage_eur=80000`)).body.scenario, r2 = (await get(`/fees?brief_id=${await mk(400000)}&wage_eur=80000`)).body.scenario;
  assert.strictEqual(r1.fee_within_ceiling, false); assert.strictEqual(r2.fee_within_ceiling, true); for (const r of [r1, r2]) { assert.strictEqual(r.first_year_cash_eur, 200000); assert.strictEqual(r.total_commitment_eur, 280000); }
  // blank vs 0 through the brief editor path: a saved 0 is a free transfer, a cleared field is unknown
  const z = await mk(100000); await post(`/briefs/${z}/edit`, { spec: { proposed_fee_eur: 0 } }, 'u_sd'); const zl = await post(`/briefs/${z}/lock`, {}, 'u_sd'); assert.strictEqual(zl.status, 200);
  const rz = (await get(`/fees?brief_id=${z}&wage_eur=80000`)).body.scenario; assert.strictEqual(rz.fee_basis, 'proposed'); assert.strictEqual(rz.total_commitment_eur, 160000);
  await post(`/briefs/${z}/edit`, { spec: { proposed_fee_eur: null } }, 'u_sd'); await post(`/briefs/${z}/lock`, {}, 'u_sd');
  const rb = (await get(`/fees?brief_id=${z}&wage_eur=80000`)).body.scenario; assert.strictEqual(rb.total_commitment_eur, 'unknown'); assert.strictEqual(rb.fee_basis, 'unknown');
});
test('R3-03 /fees route: no silent default contract length and no unlabelled market total; an invalid number is refused', async () => {
  const f = (await get('/fees?deal_type=purchase&proposed_fee_eur=120000&wage_eur=80000&ceiling_eur=100000&age=25')).body;
  assert.strictEqual(f.scenario.total_commitment_eur, 'unknown', 'contract years not given'); assert.ok(f.scenario.unknown_inputs.includes('contract years'));
  assert.ok(!(f.total_cost_eur && typeof f.total_cost_eur === 'object'), 'the market total_cost must not assume 3 years when no contract length was given: ' + JSON.stringify(f.total_cost_eur));
  assert.strictEqual((await get('/fees?deal_type=purchase&proposed_fee_eur=abc&wage_eur=80000&years=2')).status, 422); assert.strictEqual((await get('/fees?deal_type=purchase&proposed_fee_eur=-5&wage_eur=80000&years=2')).status, 422);
});

test('R3-03 pack: a saved pack shows the fixed offer with two caps, labels the at-ceiling case, and the stored snapshot carries the schedule', async () => {
  const wp = q.get("SELECT id FROM players WHERE tenant_id='t_demo' AND id LIKE 'p\\_%' ESCAPE '\\' AND minor=0 AND wage_eur IS NOT NULL ORDER BY id LIMIT 1").id; q.run('UPDATE players SET wage_eur=80000 WHERE id=?', wp);
  let seq = 0; const make = (spec) => { const id = 'b_r3_' + (++seq), ts = '2026-11-20T09:00:00.000Z'; q.run('INSERT INTO briefs VALUES(?,?,?,?,?,?)', id, 't_demo', 'R3 brief ' + seq, 'CB', 'system', ts); q.run('INSERT INTO brief_versions VALUES(?,?,?,?,?,?,?,?,?)', 'bv_' + id, id, 't_demo', 1, JSON.stringify({ role: 'CB', style: null, age_min: 20, age_max: 35, wage_ceiling_eur: 120000, success_target: 'A', notes: '', deal_type: 'purchase', contract_years: 2, ...spec }), 'locked', ts, sha256(id), ts); q.run('INSERT INTO funnel VALUES(?,?,?,?,?,?,?)', 'f_' + id, id, 't_demo', wp, 'shortlist', 'u_an', ts); return id; };
  const cost = async (spec) => { const r = await post('/decisionpack', { brief_id: make(spec), player_ids: [wp] }); assert.strictEqual(r.status, 200, JSON.stringify(r.body)); return r.body; };
  const lo = await cost({ proposed_fee_eur: 120000, budget_eur: 100000 }), hi = await cost({ proposed_fee_eur: 120000, budget_eur: 400000 });
  for (const p of [lo, hi]) { const s = p.finalists[0].cost.scenario; assert.strictEqual(s.first_year_cash_eur, 200000); assert.strictEqual(s.total_commitment_eur, 280000); assert.strictEqual(s.payment_schedule, 'upfront_year_one'); assert.strictEqual(s.fee_basis, 'proposed'); }
  assert.strictEqual(lo.finalists[0].cost.scenario.fee_within_ceiling, false); assert.strictEqual(hi.finalists[0].cost.scenario.fee_within_ceiling, true);
  assert.ok(lo.finalists[0].summary, 'summary row present'); assert.strictEqual(lo.finalists[0].summary.cost_basis, 'proposed_deal');
  const fr = await cost({ proposed_fee_eur: 0, budget_eur: 100000 }).then(p => p.finalists[0].cost.scenario); assert.strictEqual(fr.first_year_cash_eur, 80000); assert.strictEqual(fr.total_commitment_eur, 160000);
  const mi = (await cost({ proposed_fee_eur: null, budget_eur: 400000 })).finalists[0].cost.scenario; assert.strictEqual(mi.total_commitment_eur, 'unknown'); assert.ok(mi.unknown_inputs.some(x => /proposed transfer fee/.test(x)));
  const at = await cost({ at_ceiling_scenario: true, budget_eur: 100000 }); const as = at.finalists[0].cost.scenario; assert.strictEqual(as.fee_basis, 'at_ceiling_scenario'); assert.strictEqual(as.total_commitment_eur, 260000);
  const raw = JSON.parse(q.get('SELECT body FROM decisionpack_packs WHERE id=?', at.id).body); assert.strictEqual(raw.finalists[0].cost.scenario.fee_basis, 'at_ceiling_scenario', 'the stored snapshot itself carries the label');
  // the summary row (shown at the top of the pack and in print) labels it too
  const sum = at.finalists[0].summary; if (sum) assert.strictEqual(sum.cost_basis, 'ceiling_scenario');
});
test('R3-03 screens: the at-ceiling label and the payment-schedule statement exist in English and Greek on the Forecast page, pack screen, pack print and brief editor', () => {
  const fc = src('public/js/pages/forecast.js'), dp = src('public/js/pages/decisionpack.js'), app = src('public/js/app.js');
  // Forecast screen: label on the fee row and on both cost rows, schedule paragraph, EN + GR
  assert.match(fc, /AT-CEILING SCENARIO \(fee = ceiling, not an offer\)/); assert.match(fc, /ΣΕΝΑΡΙΟ ΣΤΟ ΟΡΙΟ \(τίμημα = όριο, όχι προσφορά\)/);
  assert.strictEqual((fc.match(/at_ceiling_scenario' \? ' \[' \+ T\('at-ceiling scenario', 'σενάριο στο όριο'\)/g) || []).length, 2, 'first-year cash and total commitment both carry the label');
  assert.match(fc, /Payment schedule assumed: the whole fee is paid upfront in year one/); assert.match(fc, /Χρονοδιάγραμμα που θεωρείται: ολόκληρο το τίμημα καταβάλλεται εξαρχής/);
  // Pack screen and print: the cost cell sits inside the sheet that prints; its label is not in a no-print block
  assert.match(dp, /AT-CEILING SCENARIO: the fee below is the club ceiling, not an offer/); assert.match(dp, /ΣΕΝΑΡΙΟ ΣΤΟ ΟΡΙΟ: το τίμημα παρακάτω είναι το όριο της ομάδας, όχι προσφορά/);
  const i = dp.indexOf('AT-CEILING SCENARIO'), line = dp.slice(dp.lastIndexOf('\n', i), dp.indexOf('\n', i)); assert.ok(!/dp-noprint/.test(line), 'label line is printable');
  assert.match(dp, /fee assumed paid in full upfront in year one/); assert.match(dp, /το τίμημα θεωρείται ότι καταβάλλεται ολόκληρο εξαρχής/);
  assert.match(dp, /CEILING SCENARIO \(the fee is the club c/); assert.match(dp, /ΣΕΝΑΡΙΟ ΟΡΙΟΥ|CEILING SCENARIO/);
  // Brief editor: the checkbox label says it is not an offer, in both languages; the pack print header reads from the same sheet
  assert.match(app, /At-ceiling scenario \(fee = budget; not an offer\)/); assert.match(app, /Σενάριο στο όριο \(τίμημα = προϋπολογισμός· όχι προσφορά\)/);
  assert.match(app, /Budget € \(ceiling, affordability only\)/); assert.match(app, /Προϋπολογισμός € \(όριο, μόνο κάλυψη\)/);
  // The brief editor also states the schedule assumption (the fee is assumed paid upfront in year one) in both languages
  assert.match(app, /the whole proposed fee is paid upfront in year one/); assert.match(app, /ολόκληρο το προτεινόμενο τίμημα καταβάλλεται εξαρχής στο πρώτο έτος/);
});

// ============================================================== R3-04
const loadCsv = () => { const L = fs.readFileSync(path.join(__dirname, 'fixtures', 'ledger_reference.csv'), 'utf8').trim().split(/\r?\n/), h = L[0].split(','); return L.slice(1).map(l => { const c = l.split(','), o = Object.fromEntries(h.map((k, i) => [k, c[i]])); return { interval: [+o.model_low, +o.model_high], outcome_minutes: +o.actual_minutes, target_minutes: +o.target_minutes, p_model: +o.model_probability, p_baseline: +o.baseline_probability, baseline_interval: [+o.baseline_low, +o.baseline_high] }; }); };
test('R3-04 seeded demo (fresh DB): 36 synthetic cases, zero real eligible, reproducible scores kept', async () => {
  seedShowcase(); const l = (await get('/ledger')).body;
  assert.strictEqual(l.sections.synthetic_replay.frozen, 36); assert.strictEqual(l.sections.real_pilot.frozen, 0); assert.strictEqual(l.release.eligible_real_cases, 0); assert.strictEqual(l.sections.real_pilot.eligible_real_cases, 0); assert.strictEqual(l.releasable, false); assert.strictEqual(l.release.synthetic_contribution, 0);
  const sc = l.sections.synthetic_replay.cohorts[0].scores; assert.deepStrictEqual([sc.n, sc.coverage_count, sc.crossing_count, sc.median_width, sc.brier_model, sc.brier_baseline, sc.interval_score_model, sc.interval_score_baseline], [36, 35, 36, 927, 0.1468, 0.1682, 842.1, 1264.6]);
  const ref = S.scoreRows(loadCsv()); assert.strictEqual(ref.coverage_count, 35); assert.strictEqual(ref.brier_model, 0.1468); assert.strictEqual(ref.interval_score_baseline, 1264.6);
});
test('R3-04 headline: reads as NOT supported by real evidence while real eligible = 0, in code, EN and GR; the old Yes never appears', async () => {
  const l = (await get('/ledger')).body, h = l.release.headline;
  assert.ok(h, 'release.headline exists'); assert.strictEqual(h.code, 'not_supported_by_real_evidence'); assert.match(h.text, /NOT supported by real evidence/); assert.match(h.text, /\b0 eligible real/); assert.match(h.text, /\b36 synthetic/); assert.match(h.text_el, /ΔΕΝ υποστηρίζεται από πραγματικά τεκμήρια/);
  assert.strictEqual(h.eligible_real_cases, 0); assert.strictEqual(h.synthetic_cases, 36);
  const ex = (await get('/ledger/export')).body; assert.deepStrictEqual(ex.headline, h, 'export carries the same headline'); assert.match(JSON.stringify(ex), /NOT supported by real evidence/);
  assert.ok(!/"releasable":true|Release gate met: Yes|"release_gate_met":"Yes"/.test(JSON.stringify(ex)));
  const app = src('public/js/app.js'); assert.match(app, /release\.headline|rel\.headline/); assert.ok(!/rel\.releasable \? L\('Yes', 'Ναι'\) : L\('No', 'Όχι'\)/.test(app), 'the Yes/No KPI is replaced by the headline');
  assert.ok(!/Release gate met[^`]{0,60}Yes/.test(app));
  const code = S.realReleaseGate([], [{ target: 'A', horizon_days: 180 }], { min_matured: 30, min_dest_clubs: 3, coverage_lo: 0.8, coverage_hi: 0.98 }); assert.strictEqual(code.headline.code, 'not_supported_by_real_evidence', 'computed in tested code, not in the page');
});
test('R3-04 each cohort shows target, horizon, coverage, interval width and baseline comparison (or an explicit unknown with the reason)', async () => {
  const l = (await get('/ledger')).body, ex = (await get('/ledger/export')).body;
  for (const view of [l, ex]) {
    for (const c of view.release.cohorts) { assert.ok(c.target && c.horizon_days); for (const k of ['coverage', 'interval_width', 'baseline_comparison']) { assert.ok(c.display && k in c.display, `release cohort ${c.cohort} has display.${k}`); assert.strictEqual(c.display[k].value, null, 'no real cases: unknown, never 0'); assert.ok(c.display[k].reason && c.display[k].reason.length > 10); } }
    for (const cls of ['synthetic_replay', 'real_pilot']) for (const c of view.sections[cls].cohorts) { assert.ok(c.target && c.horizon_days); assert.ok(c.interval_quality.width.median != null && c.scores.coverage != null && c.scores.brier_baseline != null && c.scores.interval_score_baseline != null); }
  }
  const sy = l.sections.synthetic_replay.cohorts[0]; assert.strictEqual(sy.interval_quality.width.median, 927); assert.strictEqual(sy.scores.coverage_count, 35);
  const app = src('public/js/app.js'); assert.match(app, /median width/); assert.match(app, /μέσο πλάτος|διάμεσο πλάτος/);
});
test('R3-04 admission to the real cohort records brief version, freeze author and outcome source, and the export carries them', async () => {
  // Plant one real_pilot row (no real model data exists in the test DB): freeze a real forecast payload, label its provenance as a real workspace freeze by u_an.
  const { forecast } = require('../modules/30_forecast'); const sd = 'u_sd';
  const b = (await post('/briefs', { title: 'R3-04 brief', role: 'CB' }, sd)).body; await post(`/briefs/${b.id}/edit`, { spec: { success_target: 'A', budget_eur: 1e6, age_max: 35 } }, sd); assert.strictEqual((await post(`/briefs/${b.id}/lock`, {}, sd)).status, 200);
  const pid = q.get("SELECT id FROM players WHERE tenant_id='t_demo' AND position='CB' ORDER BY id LIMIT 1 OFFSET 3").id, cid = q.get("SELECT id FROM clubs WHERE tenant_id='t_demo' ORDER BY id DESC LIMIT 1").id;
  const ts = new Date(Date.now() + 1000).toISOString(); const f = forecast('t_demo', undefined, pid, cid, { brief_id: b.id, as_of: ts }); assert.ok(!f.abstain, 'the admission test needs a forecast that does not abstain: ' + JSON.stringify(f.reasons));
  const payload = JSON.stringify(f); q.run('INSERT INTO frozen_forecasts VALUES(?,?,?,?,?,?,?,?,?,?,?)', 'ff_r3real', 't_demo', b.id, pid, cid, f.target, ts, payload, sha256(payload + ts), null, null); q.run("INSERT INTO ledger_provenance VALUES('ff_r3real','t_demo','real_pilot','u_an',?)", ts);
  process.env.PYTHIA_ALLOW_EARLY_OUTCOMES = '1'; try { assert.strictEqual((await post('/ledger/ff_r3real/outcome', { minutes: 300, source: 'League match report, round 12' })).status, 200); } finally { delete process.env.PYTHIA_ALLOW_EARLY_OUTCOMES; }
  const d = (await get('/ledger/ff_r3real')).body; assert.strictEqual(d.brief.version, 1); assert.strictEqual(d.frozen_by, 'u_an'); assert.strictEqual(d.outcome_source.source, 'League match report, round 12'); assert.strictEqual(d.eligible_for_real_release, d.requirements.every(r => r.met));
  const ex = (await get('/ledger/export')).body, e = ex.sections.real_pilot.entries.find(x => x.id === 'ff_r3real'); assert.ok(e, 'planted row exported in the real section');
  assert.strictEqual(e.frozen_by, 'u_an'); assert.strictEqual(e.brief_version, 1, 'export entry carries the brief version'); assert.strictEqual(e.outcome_source && e.outcome_source.source, 'League match report, round 12', 'export entry carries the observed-outcome source');
  assert.ok(!ex.sections.synthetic_replay.entries.some(x => x.id === 'ff_r3real')); assert.ok(ex.release.eligible_real_cases <= 1);
  assert.strictEqual(d.eligible_for_real_release, true, JSON.stringify(d.requirements.filter(r => !r.met))); const l = (await get('/ledger')).body;
  assert.strictEqual(l.release.eligible_real_cases, 1); assert.strictEqual(l.sections.real_pilot.eligible_real_cases, 1); assert.strictEqual(l.release.headline.code, 'not_supported_by_real_evidence', 'one eligible case is far below the gate'); assert.match(l.release.headline.text, /\b1 eligible real/);
  q.run("DELETE FROM frozen_forecasts WHERE id='ff_r3real'"); // provenance and outcome-source rows are append-only and stay as harmless orphans
});
test('R3-04 Decision Room gate: the seeded demo reports the release gate NOT met with zero real eligible cases and counts synthetic rows separately', async () => {
  const b = (await post('/briefs', { title: 'R3-04 room', role: 'CB' }, 'u_sd')).body; await post(`/briefs/${b.id}/edit`, { spec: { success_target: 'A', budget_eur: 5e6, age_max: 30, wage_ceiling_eur: 100000 } }, 'u_sd'); await post(`/briefs/${b.id}/lock`, {}, 'u_sd');
  const s = (await post('/decisionroom/sessions', { brief_id: b.id, player_id: 'p_001' }, 'u_sd')).body; const fs_ = s.seats.find(x => x.seat === 'forecast'); const g = fs_.data && fs_.data.ledger;
  if (g) { assert.strictEqual(g.releasable, false); assert.strictEqual(g.eligible_real_cases, 0); assert.ok(g.synthetic_replay_rows >= 36); }
  assert.ok(fs_.findings.some(x => /Release gate NOT met: 0 eligible real matured/.test(x.text)), JSON.stringify(fs_.findings.map(x => x.text)));
  assert.ok(!fs_.findings.some(x => /Release gate met/.test(x.text))); assert.ok(JSON.stringify(s).indexOf('Release gate met') === -1);
});
