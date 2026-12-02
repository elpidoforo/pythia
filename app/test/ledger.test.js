'use strict';
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-ledger-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db');
const test = require('node:test'); const assert = require('node:assert');
const S = require('../lib/stats'); const { server } = require('../server'); const { seedShowcase } = require('../seed/showcase');
let base; test.before(() => new Promise(r => server.listen(0, () => { base = `http://localhost:${server.address().port}/api`; r(); })));
test.after(() => server.close());
const get = async (p) => (await fetch(base + p, { headers: { 'x-pythia-user': 'u_an' } })).json();
const close = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) < tol, `${a} vs ${b}`);

test('interval score follows the Gneiting-Raftery definition', () => {
  close(S.intervalScore(10, 20, 15, 0.1), 10); // inside: width only
  close(S.intervalScore(10, 20, 5, 0.1), 10 + 20 * 5); // below by 5: width + (2/0.1)*5
  close(S.intervalScore(10, 20, 26, 0.2), 10 + 10 * 6);
  assert.strictEqual(S.intervalScore(20, 10, 15, 0.1), null); assert.strictEqual(S.intervalScore(10, 20, NaN, 0.1), null);
});
test('baseline interval and question-open flag; unknown is never zero', () => {
  const v = Array.from({ length: 101 }, (_, i) => i); const b = S.baselineInterval(v, 0.1, 30); assert.deepStrictEqual(b, [5, 95]);
  assert.strictEqual(S.baselineInterval([1, 2, 3], 0.1, 30), null);
  assert.strictEqual(S.leavesQuestionOpen(0, 786, 450), true); assert.strictEqual(S.leavesQuestionOpen(500, 786, 450), false);
  assert.strictEqual(S.leavesQuestionOpen(0, 449, 450), false); assert.strictEqual(S.leavesQuestionOpen(null, 5, 450), null);
});
test('summary abstains with a reason below N rows and computes above it', () => {
  const few = S.summariseIntervals(Array.from({ length: 5 }, () => ({ lo: 0, hi: 100, y: 50, target: 450, p: 0.2, base: [0, 200] })));
  for (const k of ['width', 'crossing', 'p_target', 'coverage', 'interval_score']) { assert.strictEqual(few[k].abstain, true); assert.match(few[k].reason, /need 30/); }
  const rows = Array.from({ length: 40 }, (_, i) => ({ lo: 0, hi: 100 + i, y: i % 2 ? null : 50, target: 450, p: 0.2, base: [0, 300] }));
  const s = S.summariseIntervals(rows); assert.strictEqual(s.width.n, 40); close(s.width.median, 119.5); assert.strictEqual(s.crossing.crossing, 0);
  assert.strictEqual(s.coverage.n, 20); assert.ok(!s.interval_score || s.interval_score.abstain); // 20 scored rows < 30
});
test('ledger: displayed widths, crossing count and medians match the rows; coverage is kept beside them', async () => {
  seedShowcase(); const l = await get('/ledger'), co = l.sections.synthetic_replay.cohorts[0], iq = co.interval_quality;
  assert.strictEqual(l.entries.length, 36); const w = l.entries.map(e => e.interval[1] - e.interval[0]); assert.deepStrictEqual(l.entries.map(e => e.width), w);
  const sorted = [...w].sort((a, b) => a - b); close(iq.width.median, (sorted[17] + sorted[18]) / 2);
  assert.strictEqual(iq.crossing.crossing, l.entries.filter(e => e.leaves_question_open).length);
  assert.strictEqual(iq.crossing.crossing, l.entries.filter(e => e.interval[0] < e.target_minutes && e.target_minutes <= e.interval[1]).length);
  assert.strictEqual(iq.coverage.value, co.scores.coverage); close(iq.p_target.mean, l.entries.reduce((a, e) => a + e.p_model, 0) / 36, 5e-4);
  assert.ok(iq.interval_score.n >= 30 && iq.interval_score.lower_is_better); assert.match(iq.baseline, /5th to 95th/);
  const sc = l.entries.filter(e => e.interval_score_baseline != null); assert.strictEqual(sc.length, iq.interval_score.n);
  close(iq.interval_score.model_mean, +(sc.reduce((a, e) => a + e.interval_score_model, 0) / sc.length).toFixed(1), 0.051);
});
test('row detail recomputes the ledger Brier scores exactly', async () => {
  const l = await get('/ledger'), det = [];
  for (const e of l.entries) det.push(await get('/ledger/' + e.id));
  const brier = (k) => det.reduce((a, d) => a + (d[k] - (d.outcome_minutes >= d.target_minutes ? 1 : 0)) ** 2, 0) / det.length;
  const sc = l.sections.synthetic_replay.cohorts[0].scores; assert.strictEqual(+brier('p_model').toFixed(4), sc.brier_model); assert.strictEqual(+brier('p_baseline').toFixed(4), sc.brier_baseline);
  const d = det[0]; for (const k of ['player_name', 'club_name', 'target_label', 'horizon_days', 'p_model', 'p_baseline', 'outcome_minutes', 'frozen_at']) assert.ok(d[k] != null, k);
  assert.strictEqual(d.is_synthetic, true); assert.strictEqual(d.outcome_source.kind, 'unrecorded'); assert.strictEqual(d.frozen_by, null); // unknown stays unknown
  assert.strictEqual(d.hit, d.outcome_minutes >= d.target_minutes ? 1 : 0);
  assert.strictEqual((await fetch(base + '/ledger/ff_nope', { headers: { 'x-pythia-user': 'u_an' } })).status, 404);
});
test('information cutoff: rebuilt synthetic rows carry a manifest and are proven; nothing is proven without one', async () => {
  const l = await get('/ledger'); for (const e of l.entries) {
    const d = await get('/ledger/' + e.id), c = d.information_cutoff;
    assert.strictEqual(c.status, 'proven'); assert.deepStrictEqual(c.findings, []); assert.strictEqual(c.has_manifest, true);
    assert.strictEqual(d.training.used, d.training.eligible_at_freeze); assert.ok(Date.parse(c.manifest.as_of) <= Date.parse(d.frozen_at));
    assert.ok(c.manifest.seasons.length === 1 && S.seasonEnd(c.manifest.seasons[0].season) <= Date.parse(d.frozen_at));
  }
});
test('cutoffCheck: proven, unproven (legacy) and violated cases; never proven without a manifest', () => {
  const ids = ['a', 'b', 'c'], h = S.manifestHash(ids), f = '2026-01-01T00:00:00Z';
  const man = (o = {}) => ({ as_of: f, training: { n: 3, ids_sha256: h, max_known_at: '2025-11-01T00:00:00.000Z' }, seasons: [{ season: '2024/25' }], ...o });
  const rec = { n: 3, ids_sha256: h };
  const ok = S.cutoffCheck({ frozen_at: f, manifest: man(), recomputed: rec }); assert.strictEqual(ok.status, 'proven'); assert.deepStrictEqual(ok.findings, []);
  const legacy = S.cutoffCheck({ frozen_at: f, trained_on: 10, eligible_at_freeze: 10, season_label: '2024/25' }); assert.strictEqual(legacy.status, 'unproven'); assert.match(legacy.note, /before input manifests existed/);
  assert.notStrictEqual(S.cutoffCheck({ frozen_at: f, manifest: null, recomputed: rec }).status, 'proven');
  const code = (o) => S.cutoffCheck({ frozen_at: f, ...o }).findings.map(x => x.code);
  assert.deepStrictEqual(code({ manifest: man(), recomputed: { n: 3, ids_sha256: S.manifestHash(['a', 'b', 'x']) } }), ['manifest_hash_mismatch']);
  assert.deepStrictEqual(code({ manifest: man(), recomputed: { n: 4, ids_sha256: h } }), ['manifest_hash_mismatch']);
  assert.deepStrictEqual(code({ manifest: man(), recomputed: null }), ['manifest_not_verifiable']);
  assert.deepStrictEqual(code({ manifest: man({ as_of: '2026-02-01T00:00:00Z' }), recomputed: rec }), ['as_of_after_freeze']);
  assert.deepStrictEqual(code({ manifest: man({ training: { n: 3, ids_sha256: h, max_known_at: '2026-03-01T00:00:00.000Z' } }), recomputed: rec }), ['training_rows_after_freeze']);
  assert.deepStrictEqual(code({ manifest: man({ seasons: [{ season: '2025/26' }] }), recomputed: rec }), ['player_season_ends_after_freeze']);
  assert.strictEqual(S.cutoffCheck({ frozen_at: f, trained_on: 12, eligible_at_freeze: 10 }).status, 'violated');
  assert.strictEqual(S.cutoffCheck({ frozen_at: '2026-01-01T00:00:00Z', brief_locked_at: '2026-02-01T00:00:00Z', trained_on: 10, eligible_at_freeze: 10 }).findings[0].code, 'brief_locked_after_freeze');
  assert.strictEqual(S.seasonEnd('2024/25'), Date.parse('2025-06-30T00:00:00Z')); assert.strictEqual(S.seasonEnd('x'), null);
  assert.strictEqual(S.outcomeKnownAt('2025-01-15', 180), Date.parse('2025-01-15T00:00:00Z') + 180 * 864e5); assert.strictEqual(S.outcomeKnownAt(null, 180), null);
});
test('as_of: a transfer dated after the freeze changes neither the forecast nor the manifest hash; later arrival leaves the stored manifest verifiable', async () => {
  const { q } = require('../lib/db'); const fc = require('../modules/30_forecast');
  const asOf = '2025-08-01T00:00:00.000Z', args = ['t_demo', 'A', 'p_003', 'c_gr_k1'];
  const before = fc.forecast(...args, { as_of: asOf }); assert.strictEqual(before.abstain, false);
  const plant = (id, move) => q.run('INSERT INTO transfers VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', id, 't_demo', 'plant', 'CB', move, 'c_gr', 'c_gr', 'c_gr_k1', null, 'undisclosed', 25, 1500, 0.5, 0.5, 4, 5000, 9000, 1, 1);
  plant('x_plant_after', '2025-07-20'); // window still open at as_of (move + 180 d is after it)
  plant('x_plant_future', '2030-01-15');
  const after = fc.forecast(...args, { as_of: asOf }); assert.deepStrictEqual(after, before);
  assert.strictEqual(after.manifest.training.ids_sha256, before.manifest.training.ids_sha256);
  // Same rows included once their window has closed; the hash then changes (the filter works in both directions).
  const later = fc.forecast(...args, { as_of: '2026-03-01T00:00:00.000Z' }); assert.notStrictEqual(later.manifest.training.ids_sha256, before.manifest.training.ids_sha256);
  assert.ok(fc.trainingRows('t_demo', 'A', Date.parse('2026-03-01T00:00:00Z')).rows.some(t => t.id === 'x_plant_after') && !fc.trainingRows('t_demo', 'A', Date.parse(asOf)).rows.some(t => t.id === 'x_plant_after'));
  assert.ok(!fc.trainingRows('t_demo', 'A', Date.now()).rows.some(t => t.id === 'x_plant_future'));
  // A season that has not ended by as_of is not used.
  assert.deepStrictEqual(before.manifest.seasons.map(s => s.season), ['2024/25']);
  assert.strictEqual(fc.forecast('t_demo', 'A', 'p_003', 'c_gr_k1', { as_of: '2025-03-01T00:00:00.000Z' }).abstain, true);
  // Freeze through the API, then let later data arrive: the stored manifest still verifies.
  const post = await fetch(base + '/ledger/freeze', { method: 'POST', headers: { 'x-pythia-user': 'u_an', 'content-type': 'application/json' }, body: JSON.stringify({ player_id: 'p_003', club_id: 'c_gr_k1', target: 'A' }) });
  const fr = await post.json(); assert.strictEqual(post.status, 200, JSON.stringify(fr));
  let d = await get('/ledger/' + fr.id); assert.strictEqual(d.information_cutoff.status, 'proven'); assert.strictEqual(d.information_cutoff.manifest.as_of, fr.frozen_at);
  plant('x_plant_arrives_late', '2028-01-15'); plant('x_plant_backdated_window_open', new Date(Date.now() - 864e5).toISOString().slice(0, 10));
  d = await get('/ledger/' + fr.id); assert.strictEqual(d.information_cutoff.status, 'proven'); assert.deepStrictEqual(d.information_cutoff.findings, []);
  // Tampering with the stored inputs (an old row removed) is detected, not hidden.
  const keep = q.get("SELECT * FROM transfers WHERE id='x_1'"); q.run("DELETE FROM transfers WHERE id='x_1'");
  try { d = await get('/ledger/' + fr.id); assert.strictEqual(d.information_cutoff.status, 'violated'); assert.ok(d.information_cutoff.findings.some(f => f.code === 'manifest_hash_mismatch')); }
  finally { q.run('INSERT INTO transfers VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', ...Object.values(keep)); }
});
test('legacy rows (no manifest) are shown honestly as unproven, and are not rewritten', async () => {
  const { q } = require('../lib/db'); const row = q.get("SELECT * FROM frozen_forecasts WHERE tenant_id='t_demo' LIMIT 1");
  const pl = JSON.parse(row.payload); delete pl.manifest; const payload = JSON.stringify(pl);
  q.run("INSERT INTO frozen_forecasts VALUES('ff_legacy','t_demo',?,?,?,?,?,?,?,?,?)", row.brief_id, row.player_id, row.dest_club_id, row.target, '2026-08-01T00:00:00.000Z', payload, 'legacyhash', null, null);
  const d = await get('/ledger/ff_legacy'); assert.strictEqual(d.information_cutoff.status, 'unproven'); assert.match(d.information_cutoff.label, /before input manifests existed/); assert.strictEqual(d.information_cutoff.has_manifest, false);
  assert.strictEqual(q.get("SELECT payload_hash FROM frozen_forecasts WHERE id='ff_legacy'").payload_hash, 'legacyhash'); q.run("DELETE FROM frozen_forecasts WHERE id='ff_legacy'");
});

// ---- P4: synthetic replay and real pilot evidence are separate; the real release gate is earned only by eligible real records ----
const fs2 = require('node:fs');
function loadCsv() {
  const L = fs2.readFileSync(path.join(__dirname, 'fixtures', 'ledger_reference.csv'), 'utf8').trim().split(/\r?\n/), h = L[0].split(',');
  return L.slice(1).map(l => { const c = l.split(','), o = Object.fromEntries(h.map((k, i) => [k, c[i]])); return { interval: [+o.model_low, +o.model_high], outcome_minutes: +o.actual_minutes, target_minutes: +o.target_minutes, p_model: +o.model_probability, p_baseline: +o.baseline_probability, baseline_interval: [+o.baseline_low, +o.baseline_high] }; });
}
test('reference CSV (36 rows) reproduces the independent numbers with lib/stats.js', () => {
  const rows = loadCsv(); assert.strictEqual(rows.length, 36); const s = S.scoreRows(rows);
  assert.strictEqual(s.abstain, false); assert.strictEqual(s.coverage_count, 35); assert.strictEqual(s.crossing_count, 36); assert.strictEqual(s.reached_target, 14); assert.strictEqual(s.median_width, 927);
  assert.strictEqual(s.brier_model, 0.1468); assert.strictEqual(s.brier_baseline, 0.1682); assert.strictEqual(s.interval_score_model, 842.1); assert.strictEqual(s.interval_score_baseline, 1264.6);
  assert.ok(s.brier_vs_baseline < 0 && s.interval_score_vs_baseline < 0); // relative to the baseline, lower is better
  assert.strictEqual(S.scoreRows(rows.slice(0, 10)).abstain, true); // below the minimum, no figure
});
const base7 = { origin: 'real_pilot', target: 'A', horizon_days: 180, frozen_at: '2026-01-01T00:00:00Z', brief_ctx: { version: 2, locked_at: '2025-12-01T00:00:00Z' }, cutoff_status: 'proven', frozen_by: 'u_an', outcome_minutes: 300, outcome_source: 'League match report 2026-07' };
test('realEligibility: all seven requirements, each failure with a reason; synthetic and unknown never eligible', () => {
  const ok = S.realEligibility(base7); assert.strictEqual(ok.eligible, true); assert.strictEqual(ok.cohort, 'A|180'); assert.strictEqual(ok.requirements.length, 7);
  const bad = (o) => S.realEligibility({ ...base7, ...o }), fail = (o) => bad(o).requirements.filter(r => !r.met).map(r => r.key + ':' + r.code);
  assert.deepStrictEqual(fail({ brief_ctx: null }), ['brief_version:brief_version_missing']);
  assert.deepStrictEqual(fail({ brief_ctx: { version: 2, locked_at: '2026-02-01T00:00:00Z' } }), ['brief_version:brief_version_after_freeze']);
  assert.deepStrictEqual(fail({ cutoff_status: 'unproven' }), ['cutoff:cutoff_unproven']); assert.deepStrictEqual(fail({ cutoff_status: 'violated' }), ['cutoff:cutoff_violated']); assert.deepStrictEqual(fail({ cutoff_status: null }), ['cutoff:cutoff_not_evaluated']);
  assert.deepStrictEqual(fail({ frozen_by: null }), ['attribution:author_unknown']); assert.deepStrictEqual(fail({ outcome_minutes: null }), ['outcome:outcome_pending']);
  assert.deepStrictEqual(fail({ outcome_source: null }), ['outcome_source:outcome_source_missing']); assert.deepStrictEqual(fail({ outcome_source: '  ' }), ['outcome_source:outcome_source_missing']);
  assert.deepStrictEqual(fail({ target: null }), ['cohort:cohort_unknown']);
  assert.ok(bad({ origin: 'synthetic_replay' }).requirements.length > 0 && !bad({ origin: 'synthetic_replay' }).eligible); assert.strictEqual(bad({ origin: 'synthetic_replay' }).requirements[0].code, 'synthetic');
  assert.strictEqual(bad({ origin: 'unknown' }).eligible, false); assert.strictEqual(bad({ origin: 'unknown' }).requirements[0].code, 'origin_unknown');
  for (const r of bad({ brief_ctx: null, frozen_by: null }).requirements.filter(r => !r.met)) assert.ok(r.reason.length > 10);
});
test('realReleaseGate: 36 synthetic cases pass arithmetic yet add zero; one eligible real record counts only in its matching cohort', () => {
  const G = { min_matured: 30, min_dest_clubs: 3, coverage_lo: 0.8, coverage_hi: 0.98 }, cohorts = [{ target: 'A', horizon_days: 180 }, { target: 'B', horizon_days: 365 }];
  const syn = loadCsv().map((r, i) => ({ ...r, evidence_class: 'synthetic_replay', eligible: false, cohort: 'A|180', dest_club_id: 'c' + (i % 6) }));
  assert.strictEqual(S.scoreRows(syn).abstain, false); // the arithmetic of the demo cases is fine
  let g = S.realReleaseGate(syn, cohorts, G); assert.strictEqual(g.releasable, false); assert.strictEqual(g.eligible_real_cases, 0); assert.strictEqual(g.synthetic_contribution, 0); assert.deepStrictEqual(g.cohorts.map(c => c.eligible_real_cases), [0, 0]);
  const real = { ...syn[0], evidence_class: 'real_pilot', eligible: true, cohort: 'A|180' };
  g = S.realReleaseGate([...syn, real], cohorts, G); assert.deepStrictEqual(g.cohorts.map(c => c.eligible_real_cases), [1, 0]); assert.strictEqual(g.releasable, false); assert.strictEqual(g.cohorts[0].gate_met, false); assert.match(g.cohorts[0].scores_note, /Withheld/);
  g = S.realReleaseGate([{ ...real, cohort: 'B|365' }], cohorts, G); assert.deepStrictEqual(g.cohorts.map(c => c.eligible_real_cases), [0, 1]); // counted in its own cohort only
  g = S.realReleaseGate([{ ...real, eligible: false }], cohorts, G); assert.deepStrictEqual(g.cohorts.map(c => [c.real_records, c.eligible_real_cases]), [[1, 0], [0, 0]]); // missing provenance keeps it out
  // Enough eligible real cases in one cohort do release that cohort only, and never from synthetic rows.
  const many = loadCsv().map((r, i) => ({ ...r, evidence_class: 'real_pilot', eligible: true, cohort: 'A|180', dest_club_id: 'c' + (i % 6) }));
  g = S.realReleaseGate([...many, ...syn], cohorts, G); assert.strictEqual(g.cohorts[0].eligible_real_cases, 36); assert.strictEqual(g.cohorts[0].releasable, true); assert.strictEqual(g.cohorts[1].releasable, false); assert.deepStrictEqual(g.released_cohorts, ['A|180']);
});
test('API: demo rows are synthetic_replay, headline is not earned, export keeps the classes apart; legacy rows are unknown', async () => {
  const { q } = require('../lib/db'); const l = await get('/ledger');
  assert.strictEqual(l.releasable, false); assert.strictEqual(l.release.synthetic_contribution, 0); assert.strictEqual(l.release.eligible_real_cases, 0);
  const nSyn = l.sections.synthetic_replay.frozen; assert.ok(nSyn >= 36); assert.strictEqual(l.sections.real_pilot.frozen, 0); assert.strictEqual(l.sections.synthetic_replay.counts_toward_release, false);
  assert.ok(l.entries.every(e => e.evidence_class === 'synthetic_replay' && e.eligible === false && e.requirements.find(r => r.key === 'provenance').code === 'synthetic'));
  assert.strictEqual(l.sections.synthetic_replay.cohorts[0].scores.brier_beats_baseline !== undefined, true); // demo scores remain available
  const row = q.get("SELECT * FROM frozen_forecasts WHERE tenant_id='t_demo' LIMIT 1");
  q.run("INSERT INTO frozen_forecasts VALUES('ff_legacy2','t_demo',?,?,?,?,?,?,?,?,?)", row.brief_id, row.player_id, row.dest_club_id, row.target, '2026-08-01T00:00:00.000Z', row.payload, 'h2', 100, '2026-09-01T00:00:00.000Z');
  try {
    const l2 = await get('/ledger'), e = l2.entries.find(x => x.id === 'ff_legacy2'); assert.strictEqual(e.evidence_class, 'unknown'); assert.strictEqual(e.frozen_by, null); assert.strictEqual(l2.releasable, false);
    assert.strictEqual(l2.sections.unknown.frozen, 1); assert.strictEqual(l2.sections.synthetic_replay.frozen, nSyn);
    const d = await get('/ledger/ff_legacy2'); assert.strictEqual(d.evidence_class, 'unknown'); assert.strictEqual(d.eligible_for_real_release, false); assert.strictEqual(d.frozen_by, null);
    const ex = await get('/ledger/export'); assert.strictEqual(ex.format, 'pythia-validation-ledger/1'); assert.deepStrictEqual(Object.keys(ex.sections), ['synthetic_replay', 'real_pilot', 'unknown']);
    assert.strictEqual(ex.sections.synthetic_replay.entries.length, nSyn); assert.strictEqual(ex.sections.unknown.entries.length, 1); assert.strictEqual(ex.sections.real_pilot.entries.length, 0);
    assert.ok(ex.sections.synthetic_replay.entries.every(x => x.evidence_class === 'synthetic_replay')); assert.strictEqual(ex.release.releasable, false);
    assert.strictEqual((await fetch(base + '/ledger/export', { headers: { 'x-pythia-user': 'u_hc' } })).status, 403);
  } finally { q.run("DELETE FROM frozen_forecasts WHERE id='ff_legacy2'"); }
  assert.throws(() => q.run("UPDATE ledger_provenance SET origin='real_pilot'"), /append-only/); // history cannot be rewritten
});
test('API: a real (non-synthetic) workspace freezes real_pilot rows with author; outcome needs a source; the record is eligible only with all requirements', async () => {
  const { q } = require('../lib/db');
  // Insert a real_pilot row directly (the real workspace has no model data in the test DB), then walk the requirements through the detail route.
  const row = q.get("SELECT * FROM frozen_forecasts WHERE tenant_id='t_demo' LIMIT 1");
  q.run("INSERT INTO frozen_forecasts VALUES('ff_real1','t_demo',?,?,?,?,?,?,?,?,?)", row.brief_id, row.player_id, row.dest_club_id, row.target, '2026-08-01T00:00:00.000Z', row.payload, 'h3', null, null);
  q.run("INSERT INTO ledger_provenance VALUES('ff_real1','t_demo','real_pilot',NULL,'2026-08-01T00:00:00.000Z')");
  try {
    let d = await get('/ledger/ff_real1'); const failing = d.requirements.filter(r => !r.met).map(r => r.key);
    assert.strictEqual(d.eligible_for_real_release, false); for (const k of ['brief_version', 'attribution', 'outcome', 'outcome_source']) assert.ok(failing.includes(k), k);
    assert.ok(d.requirements.filter(r => !r.met).every(r => r.reason && r.code)); assert.strictEqual(d.requirements.find(r => r.key === 'provenance').met, true);
    // the outcome route demands a source for a real pilot row
    const post = (b) => fetch(base + '/ledger/ff_real1/outcome', { method: 'POST', headers: { 'x-pythia-user': 'u_an', 'content-type': 'application/json' }, body: JSON.stringify(b) });
    process.env.PYTHIA_ALLOW_EARLY_OUTCOMES = '1'; assert.strictEqual((await post({ minutes: 200 })).status, 400);
    assert.strictEqual((await post({ minutes: 200, source: 'League match report' })).status, 200); delete process.env.PYTHIA_ALLOW_EARLY_OUTCOMES;
    d = await get('/ledger/ff_real1'); assert.strictEqual(d.outcome_source.kind, 'recorded_source'); assert.strictEqual(d.requirements.find(r => r.key === 'outcome_source').met, true);
    assert.strictEqual(d.requirements.find(r => r.key === 'outcome').met, true); assert.strictEqual(d.eligible_for_real_release, false); // still no brief version and no recorded author: unknown stays out
    const l = await get('/ledger'); assert.strictEqual(l.release.cohorts[0].real_records, 1); assert.strictEqual(l.release.cohorts[0].eligible_real_cases, 0);
  } finally { q.run("DELETE FROM frozen_forecasts WHERE id='ff_real1'"); } // provenance rows are append-only and stay (orphans are harmless)
});
