'use strict';
process.env.PYTHIA_ALLOW_EARLY_OUTCOMES = '1';
const test = require('node:test'); const assert = require('node:assert');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db');
const { server } = require('../server'); const audit = require('../lib/audit'); const { q } = require('../lib/db'); const S = require('../lib/stats');
let base; test.before(() => new Promise(r => server.listen(0, () => { base = `http://localhost:${server.address().port}/api`; r(); })));
test.after(() => server.close());
const call = async (p, o = {}, user = 'u_sd') => { const r = await fetch(base + p, { method: o.method || (o.body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', 'x-pythia-user': user }, body: o.body ? JSON.stringify(o.body) : undefined }); return { status: r.status, body: await r.json() }; };
let brief;
test('brief cannot lock with unresolved success target', async () => {
  brief = (await call('/briefs', { body: { title: 'CB' } })).body;
  const r = await call(`/briefs/${brief.id}/lock`, { body: {} }); assert.strictEqual(r.status, 422); assert.ok(r.body.missing.includes('success_target'));
});
test('locked brief is versioned, never mutated; club list needs lock', async () => {
  assert.strictEqual((await call(`/briefs/${brief.id}/club-list`, { body: { clubs: ['c_gr_k1'] } })).status, 409);
  await call(`/briefs/${brief.id}/edit`, { body: { spec: { success_target: 'A', budget_eur: 1e6, age_max: 28 } } });
  const l = (await call(`/briefs/${brief.id}/lock`, { body: {} })).body; assert.strictEqual(l.current.status, 'locked');
  const e = (await call(`/briefs/${brief.id}/edit`, { body: { spec: { budget_eur: 2e6 } } })).body;
  assert.strictEqual(e.versions.length, 2); assert.strictEqual(e.versions[0].status, 'locked'); assert.strictEqual(JSON.parse(JSON.stringify(e.versions[0].spec)).budget_eur, 1e6);
  assert.strictEqual((await call(`/briefs/${brief.id}/club-list`, { body: { clubs: ['c_gr_k1'] } })).status, 200);
});
test('roles are enforced', async () => {
  assert.strictEqual((await call('/briefs', { body: { title: 'x' } }, 'u_s1')).status, 403);
  assert.strictEqual((await call('/ledger', {}, 'u_hc')).status, 403);
});
test('scout cannot see model until own score submitted; spread opens arbitration', async () => {
  assert.strictEqual((await call('/players/p_001', {}, 'u_s1')).body.model.hidden, true);
  await call(`/briefs/${brief.id}/scores`, { body: { player_id: 'p_001', score: 80 } }, 'u_s1');
  assert.ok(typeof (await call('/players/p_001', {}, 'u_s1')).body.model.score === 'number');
  assert.strictEqual((await call(`/briefs/${brief.id}/scores`, { body: { player_id: 'p_001', score: 10 } }, 'u_s1')).status, 409);
  await call(`/briefs/${brief.id}/scores`, { body: { player_id: 'p_001', score: 40 } }, 'u_s2');
  assert.strictEqual((await call(`/briefs/${brief.id}/arbitration`)).body.length, 1);
});
test('flags need a valid evidence label; rejection needs a reason; funnel needs owner', async () => {
  assert.strictEqual((await call('/players/p_001/flags', { body: { detail: 'x', evidence_label: 'rumour' } }, 'u_s1')).status, 422);
  assert.strictEqual((await call(`/briefs/${brief.id}/decisions`, { body: { player_id: 'p_001', state: 'rejected' } })).status, 422);
  assert.strictEqual((await call(`/briefs/${brief.id}/funnel`, { body: { player_id: 'p_001', stage: 'shortlist' } }, 'u_an')).status, 422);
});
test('forecast abstains with thin evidence, otherwise gives interval and baseline', async () => {
  const f = (await call('/forecast?target=A&player_id=p_001&club_id=c_gr_k1')).body;
  assert.strictEqual(f.is_synthetic, true); assert.ok(f.abstain === true || (f.interval_90[0] <= f.predicted_minutes && f.predicted_minutes <= f.interval_90[1] && 'baseline_p_success' in f));
  q.run("DELETE FROM transfers WHERE to_comp_id='c_nl'"); const g = (await call('/forecast?target=A&player_id=p_001&club_id=c_nl_k1')).body; assert.strictEqual(g.abstain, true);
});
test('unknown wage is not zero; ceiling kept separate from market range', async () => {
  const f = (await call('/fees?age=25&ceiling_eur=1000000')).body; assert.ok(f.wage_status.startsWith('unknown')); assert.strictEqual(f.wage_eur_per_year, null); assert.strictEqual(f.total_cost_eur, 'unknown: wage not provided'); assert.ok(f.market_range_eur.mid !== f.club_ceiling_eur);
});
test('ledger withholds scores below gate (no fake zeros)', async () => {
  const fz = await call('/ledger/freeze', { body: { target: 'A', player_id: 'p_001', club_id: 'c_gr_k1' } }, 'u_an'); assert.strictEqual(fz.status, 200);
  await call(`/ledger/${fz.body.id}/outcome`, { body: { minutes: 300 } }, 'u_an');
  const l = (await call('/ledger')).body; assert.strictEqual(l.releasable, false); assert.strictEqual(l.release.cohorts[0].scores, null); assert.match(l.release.cohorts[0].scores_note, /Withheld/);
  assert.strictEqual((await call(`/ledger/${fz.body.id}/outcome`, { body: { minutes: 1 } }, 'u_an')).status, 409);
});
test('unknown-licence sources are not exportable; export withholds them', async () => {
  const s = (await call('/sources', { body: { name: 'Mystery feed', kind: 'licensed' } }, 'u_ad')).body;
  assert.strictEqual(q.get('SELECT export_allowed AS e FROM sources WHERE id=?', s.id).e, 0);
  const x = (await call('/export/players')).body; assert.ok(x.withheld_sources.includes('Mystery feed')); assert.ok(x.rows.every(r => r.source_id === 's_demo_events'));
});
test('identity resolver holds ambiguous/unmatched', async () => {
  const r = (await call('/identity/resolve', { body: { records: [{ name: 'Nobody Known' }, { name: 'Player A1' }] } }, 'u_an')).body;
  assert.strictEqual(r[0].status, 'held'); assert.strictEqual(r[1].status, 'matched');
});
test('audit chain verifies and detects tampering', () => {
  assert.strictEqual(audit.verify('t_demo').ok, true);
  q.run("UPDATE audit SET payload='{\"x\":1}' WHERE seq=(SELECT MIN(seq) FROM audit WHERE action='brief.create')");
  assert.strictEqual(audit.verify('t_demo').ok, false);
});
test('stats: conformal half-width and ridge', () => {
  assert.strictEqual(S.conformalHalfWidth([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.1), 10);
  const w = S.ridge([[1, 0], [1, 1], [1, 2], [1, 3]], [1, 3, 5, 7], 0); assert.ok(Math.abs(w[1] - 2) < 1e-6);
});

test('ledger refuses an outcome before the window has elapsed, and scores reject unknown input', async () => {
  process.env.PYTHIA_ALLOW_EARLY_OUTCOMES = '0';
  const fz = await call('/ledger/freeze', { body: { target: 'A', player_id: 'p_002', club_id: 'c_gr_k1' } }, 'u_an');
  if (fz.status === 200) assert.strictEqual((await call(`/ledger/${fz.body.id}/outcome`, { body: { minutes: 300 } }, 'u_an')).status, 409);
  process.env.PYTHIA_ALLOW_EARLY_OUTCOMES = '1';
  assert.strictEqual((await call('/briefs/nonexistent/scores', { body: { player_id: 'p_001', score: 10 } }, 'u_s1')).status, 404);
  assert.strictEqual((await call(`/briefs/${brief.id}/scores`, { body: { player_id: 'p_003', score: null } }, 'u_s1')).status, 400);
  assert.strictEqual((await call('/players/p_001', {}, 'u_s2')).body.player.wage_eur, undefined);
});

test('Greek: the nine newer pages have menu blurbs and nav labels in both languages, and the six analytic pages use the page-local T(en, el) helper', () => {
  const fs2 = require('node:fs'), path2 = require('node:path'), root = path2.join(__dirname, '..', 'public', 'js'), app = fs2.readFileSync(path2.join(root, 'app.js'), 'utf8');
  const blurbs = eval('(' + app.match(/const TOOL_BLURBS = (\{[\s\S]*?\n\});/)[1] + ')'), nav = eval('(' + app.match(/const NAV_LABELS = (\{[\s\S]*?\}) \};/)[1] + ' }' + ')');
  const keys = ['uncertainty', 'linkage', 'scoutai', 'ratings', 'similar', 'cliptag', 'signedreports', 'assignments', 'nominated'];
  for (const k of keys) {
    const b = blurbs[k]; assert.ok(b && b.en && b.el && b.s, 'blurb for ' + k); assert.match(b.el, /[Α-Ωα-ω]/, 'Greek blurb for ' + k); assert.ok(nav.el[k] && /[Α-Ωα-ω]/.test(nav.el[k]), 'NAV_LABELS.el for ' + k);
    for (const l of ['en', 'el']) { const first = b[l].split(/[.:·]/)[0].trim(); assert.ok(first.length >= 12 && first.length <= 42, `${k} ${l} menu hint length ${first.length}`); }
    assert.ok(!/Platform tool/i.test(b.en));
  }
  for (const k of ['uncertainty', 'linkage', 'scoutai', 'ratings', 'similar', 'cliptag']) {
    const src = fs2.readFileSync(path2.join(root, 'pages', k + '.js'), 'utf8');
    assert.ok(/const T = \(en, el\) => \(PY\.lang\(\) === 'el' \? el : en\);/.test(src), k + ' has the local T helper'); assert.ok((src.match(/T\('/g) || []).length >= 15, k + ' uses T(en, el) throughout');
    assert.ok((src.match(/[Α-Ωα-ω]/g) || []).length > 300, k + ' carries Greek text'); assert.ok(!/[«»]/.test(src), k + ' has no guillemets');
  }
});
