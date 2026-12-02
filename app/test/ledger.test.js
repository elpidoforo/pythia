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
  seedShowcase(); const l = await get('/ledger'), iq = l.interval_quality;
  assert.strictEqual(l.entries.length, 36); const w = l.entries.map(e => e.interval[1] - e.interval[0]); assert.deepStrictEqual(l.entries.map(e => e.width), w);
  const sorted = [...w].sort((a, b) => a - b); close(iq.width.median, (sorted[17] + sorted[18]) / 2);
  assert.strictEqual(iq.crossing.crossing, l.entries.filter(e => e.leaves_question_open).length);
  assert.strictEqual(iq.crossing.crossing, l.entries.filter(e => e.interval[0] < e.target_minutes && e.target_minutes <= e.interval[1]).length);
  assert.strictEqual(iq.coverage.value, l.scores.interval_coverage); close(iq.p_target.mean, l.entries.reduce((a, e) => a + e.p_model, 0) / 36, 5e-4);
  assert.ok(iq.interval_score.n >= 30 && iq.interval_score.lower_is_better); assert.match(iq.baseline, /5th to 95th/);
  const sc = l.entries.filter(e => e.interval_score_baseline != null); assert.strictEqual(sc.length, iq.interval_score.n);
  close(iq.interval_score.model_mean, +(sc.reduce((a, e) => a + e.interval_score_model, 0) / sc.length).toFixed(1), 0.051);
});
test('row detail recomputes the ledger Brier scores exactly', async () => {
  const l = await get('/ledger'), det = [];
  for (const e of l.entries) det.push(await get('/ledger/' + e.id));
  const brier = (k) => det.reduce((a, d) => a + (d[k] - (d.outcome_minutes >= d.target_minutes ? 1 : 0)) ** 2, 0) / det.length;
  assert.strictEqual(+brier('p_model').toFixed(4), l.scores.brier_model); assert.strictEqual(+brier('p_baseline').toFixed(4), l.scores.brier_baseline);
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
