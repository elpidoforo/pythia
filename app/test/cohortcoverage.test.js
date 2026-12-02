'use strict';
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const vm = require('node:vm');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-cohortcov-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db'); delete process.env.PYTHIA_COHORT_MIN_N;
const test = require('node:test'); const assert = require('node:assert');
const auth = require('../lib/auth'); const M = require('../modules/95_cohortcoverage'); const C = require('../lib/cohort');
// Until lib/auth.js carries the cohortcoverage permissions (see /tmp/snippets/cohortcoverage.md), graft them in-process.
let grafted = 0; for (const [role, perms] of Object.entries(M.PERMS)) for (const p of perms) if (!auth.PERMS[role].includes(p)) { auth.PERMS[role].push(p); grafted++; }
console.log(grafted ? `# cohortcoverage permissions grafted in-process (${grafted}); lib/auth.js does not have them yet` : '# lib/auth.js already carries the cohortcoverage permissions');
const { server } = require('../server'); const { q } = require('../lib/db');

// ---------- pure code ----------
const COH = { competition: 'League X', season: '2025/26', age_group: 'Senior', gender: 'women' };
const peers = (vals, cohort = COH, metric = 'm') => vals.map((v, i) => ({ id: 'p' + i, cohort, values: { [metric]: v } }));
test('min_n: default 10, configurable 2 to 200, anything else throws', () => {
  assert.strictEqual(C.DEFAULT_MIN_N, 10); assert.strictEqual(C.minN(undefined), 10); assert.strictEqual(C.minN(''), 10); assert.strictEqual(C.minN('7'), 7); assert.strictEqual(C.minN(200), 200); assert.strictEqual(C.minN(2), 2);
  for (const bad of [1, 0, -3, 201, 3.5, 'abc', '3.5', NaN, {}]) assert.throws(() => C.minN(bad), RangeError, String(bad));
});
test('a cohort with one peer returns the sample size, percentile null, the reason and a task for observation', () => {
  const r = C.lookup(peers([5]), 'p0', 'm'); assert.strictEqual(r.n_peers, 1); assert.strictEqual(r.n_known, 1); assert.strictEqual(r.percentile, null); assert.strictEqual(r.rank, null); assert.strictEqual(r.withheld, true);
  assert.strictEqual(r.reason, 'withheld: cohort too small'); assert.strictEqual(r.task.code, 'one_peer'); assert.strictEqual(r.task.params.need, 9);
  assert.strictEqual(r.task.text, 'One observed player so far for League X, 2025/26, Senior, women on m. Observe at least 9 more (target 10 in total) before any percentile is read.');
});
test('boundary: 9 known peers are withheld, 10 are shown; the gate counts known values only', () => {
  const nine = C.lookup(peers([1, 2, 3, 4, 5, 6, 7, 8, 9]), 'p4', 'm'); assert.strictEqual(nine.percentile, null); assert.strictEqual(nine.withheld, true); assert.strictEqual(nine.task.code, 'few_peers');
  const ten = C.lookup(peers([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), 'p4', 'm'); assert.strictEqual(ten.withheld, false); assert.strictEqual(ten.percentile, 45); assert.strictEqual(ten.rank, 6); assert.strictEqual(ten.rank_of, 10); assert.strictEqual(ten.task, null);
  const tenWithNull = C.lookup(peers([1, 2, 3, 4, 5, 6, 7, 8, 9, null]), 'p4', 'm'); assert.strictEqual(tenWithNull.n_peers, 10); assert.strictEqual(tenWithNull.n_known, 9); assert.strictEqual(tenWithNull.n_excluded, 1); assert.strictEqual(tenWithNull.withheld, true, '10 peers but 9 known is withheld');
  assert.match(tenWithNull.task.text, /1 player\(s\) with no value on this metric are not counted\./);
});
test('unknown is excluded and counted, never zero; a stored 0 is a value', () => {
  const base = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], a = C.lookup(peers(base), 'p9', 'm'), b = C.lookup(peers([...base, null, undefined, '', NaN, 'x', Infinity]), 'p9', 'm');
  assert.strictEqual(b.n_known, 10); assert.strictEqual(b.n_excluded, 6); assert.strictEqual(b.percentile, a.percentile); assert.strictEqual(b.rank, a.rank, 'unknowns are not ranked below anyone');
  const z = C.lookup(peers([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]), 'p0', 'm'); assert.strictEqual(z.n_known, 10); assert.strictEqual(z.value, 0); assert.strictEqual(z.percentile, 5); assert.strictEqual(z.rank, 10);
  assert.strictEqual(C.known(0), 0); assert.strictEqual(C.known(null), null); assert.strictEqual(C.known(''), null); assert.strictEqual(C.known(true), null); assert.strictEqual(C.known([1]), null);
  const u = C.lookup(peers([null, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), 'p0', 'm'); assert.strictEqual(u.percentile, null); assert.strictEqual(u.rank, null); assert.strictEqual(u.value, null); assert.strictEqual(u.withheld, false); assert.strictEqual(u.reason_code, 'player_value_unknown'); assert.strictEqual(u.task, null);
});
test('percentile is the mid-rank within the one cohort; ties share a rank; configurable minimum', () => {
  const t = C.lookup(peers([1, 2, 2, 2, 5, 6, 7, 8, 9, 10]), 'p2', 'm'); assert.strictEqual(t.percentile, 25); assert.strictEqual(t.rank, 7);
  const top = C.lookup(peers([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), 'p9', 'm'); assert.strictEqual(top.percentile, 95); assert.strictEqual(top.rank, 1);
  const five = C.lookup(peers([1, 2, 3, 4, 5]), 'p4', 'm', { min_n: 5 }); assert.strictEqual(five.withheld, false); assert.strictEqual(five.percentile, 90); assert.strictEqual(C.lookup(peers([1, 2, 3, 4, 5]), 'p4', 'm', { min_n: 6 }).withheld, true);
  assert.throws(() => C.lookup(peers([1, 2]), 'p0', 'm', { min_n: 1 }), RangeError); assert.throws(() => C.lookup(peers([1, 2]), 'nobody', 'm'), /not in this cohort/);
});
test('never compare across cohorts: mixed peers throw, coverage groups them separately', () => {
  const other = { ...COH, age_group: 'U19' }, mixed = [...peers([1, 2, 3]), ...peers([4, 5], other).map((p, i) => ({ ...p, id: 'q' + i }))];
  assert.throws(() => C.sample(mixed, 'm'), /never compare across cohorts/); assert.throws(() => C.lookup(mixed, 'p0', 'm'), /never compare across cohorts/);
  const cov = C.coverage(mixed, [{ key: 'm' }]); assert.strictEqual(cov.rows.length, 2); assert.deepStrictEqual(cov.rows.map(r => r.n_peers).sort(), [2, 3]); assert.strictEqual(cov.totals.peers, 5);
  assert.throws(() => C.cohortKey({ competition: 'A', season: '', age_group: 'U', gender: 'w' }), TypeError);
  assert.strictEqual(C.cohortKey({ competition: ' League  X ', season: '2025/26', age_group: 'Senior', gender: 'Women' }), C.cohortKey(COH), 'key ignores case and spacing');
});
test('observation task templates are fixed; sufficient cohorts get none; no score fields exist', () => {
  const s = (n_known, n_excluded = 0) => ({ n_known, n_excluded, min_n: 10, sufficient: n_known >= 10 });
  assert.strictEqual(C.observationTask(s(10), 'c', 'm'), null);
  const z = C.observationTask(s(0), 'C', 'M'); assert.strictEqual(z.code, 'no_values'); assert.strictEqual(z.text, 'No usable M values are recorded for C. Observe at least 10 players of this cohort before any percentile is read.');
  const f = C.observationTask(s(4), 'C', 'M'); assert.strictEqual(f.code, 'few_peers'); assert.strictEqual(f.text, '4 observed players so far for C on M. Observe at least 6 more (target 10 in total) before any percentile is read.');
  assert.deepStrictEqual(Object.keys(C.TEMPLATES).sort(), ['few_peers', 'no_values', 'one_peer']);
  const keys = Object.keys(C.lookup(peers([1]), 'p0', 'm')); assert.ok(keys.every(k => !/score|rating|trust/i.test(k)), keys.join());
});

// ---------- API ----------
const base = () => 'http://127.0.0.1:' + server.address().port + '/api';
const call = async (m, p, u = 'u_an', b) => { const r = await fetch(base() + p, { method: m, headers: { 'x-pythia-user': u, ...(b ? { 'content-type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json() }; };
const get = (p, u) => call('GET', p, u), post = (p, b, u) => call('POST', p, u, b);
test.before(async () => { await new Promise(r => server.listen(0, r)); });
test.after(() => { server.close(); });
const cohortOf = (o, age, season = '2025/26', comp = /League A/) => o.cohorts.find(c => c.age_group === age && c.season === season && comp.test(c.competition));

test('permissions: sporting director and analyst view and write; admin and head coach view only; scout none', async () => {
  for (const r of ['sporting_director', 'analyst']) assert.ok(auth.PERMS[r].includes('cohortcoverage.view') && auth.PERMS[r].includes('cohortcoverage.write'));
  for (const r of ['admin', 'head_coach']) assert.ok(auth.PERMS[r].includes('cohortcoverage.view') && !auth.PERMS[r].includes('cohortcoverage.write'));
  assert.ok(!auth.PERMS.scout.some(p => p.startsWith('cohortcoverage.')));
  for (const u of ['u_sd', 'u_an', 'u_ad', 'u_hc']) assert.strictEqual((await get('/cohortcoverage', u)).status, 200, u);
  for (const p of ['/cohortcoverage', '/cohortcoverage/tasks', '/cohortcoverage/cohort/x', '/cohortcoverage/player/x']) assert.strictEqual((await get(p, 'u_s1')).status, 403, p);
  const o = (await get('/cohortcoverage')).body; for (const u of ['u_ad', 'u_hc', 'u_s1']) assert.strictEqual((await post('/cohortcoverage/tasks', { cohort_id: cohortOf(o, 'U17').cohort_id, metric: 'prog_passes' }, u)).status, 403, u);
});
test('demo tenant: invented women\'s cohorts labelled Synthetic sample, sample sizes 14, 10, 9, 3 and 1; minimum 10 stated', async () => {
  const o = (await get('/cohortcoverage')).body; assert.strictEqual(o.is_synthetic, true); assert.match(o.label, /Synthetic sample/); assert.strictEqual(o.empty, false); assert.strictEqual(o.min_n, 10); assert.strictEqual(o.min_n_source, 'default');
  assert.deepStrictEqual(o.cohorts.map(c => c.n_peers).sort((a, b) => b - a), [14, 10, 9, 3, 1]); assert.ok(o.cohorts.every(c => c.gender === 'women' && c.is_synthetic && /^Synthetic Women's/.test(c.competition)));
  assert.strictEqual(o.totals.peers, 37); assert.ok(o.not_shown.some(s => /never compared across cohorts|never compared/.test(s)));
  const st = (c) => Object.fromEntries(c.metrics.map(m => [m.key, [m.n_known, m.status]]));
  assert.deepStrictEqual(st(cohortOf(o, 'Senior')), { prog_passes: [14, 'shown'], def_actions: [12, 'shown'], aerials_won: [12, 'shown'] });
  assert.deepStrictEqual(st(cohortOf(o, 'Senior', '2024/25')), { prog_passes: [10, 'shown'], def_actions: [9, 'withheld'], aerials_won: [8, 'withheld'] }, 'ten peers but fewer known on a metric: withheld');
  assert.deepStrictEqual(st(cohortOf(o, 'U19')).prog_passes, [9, 'withheld']); assert.deepStrictEqual(st(cohortOf(o, 'U17')).prog_passes, [3, 'withheld']); assert.deepStrictEqual(st(cohortOf(o, 'Senior', '2025/26', /Cup B/)).prog_passes, [1, 'withheld']);
  const w = cohortOf(o, 'U17').metrics[0]; assert.strictEqual(w.reason, 'withheld: cohort too small');
  assert.deepStrictEqual((await get('/cohortcoverage')).body, o, 'deterministic and idempotent'); assert.strictEqual(q.get("SELECT COUNT(*) n FROM cohort_peers WHERE tenant_id='t_demo'").n, 37);
  assert.ok(q.all('SELECT is_synthetic FROM cohort_peers').every(r => r.is_synthetic === 1)); assert.ok(q.all('SELECT DISTINCT tenant_id FROM cohort_peers').every(r => r.tenant_id === 't_demo'));
});
test('min_n is configurable per request and validated; the value and its source are stated', async () => {
  const o9 = (await get('/cohortcoverage?min_n=9')).body; assert.strictEqual(o9.min_n, 9); assert.strictEqual(o9.min_n_source, 'chosen on this page'); assert.strictEqual(cohortOf(o9, 'U19').metrics[0].status, 'shown');
  const o15 = (await get('/cohortcoverage?min_n=15')).body; assert.ok(cohortOf(o15, 'Senior').metrics.every(m => m.status === 'withheld'), 'a 14-peer cohort is withheld at minimum 15');
  for (const bad of ['1', '0', '201', 'abc', '2.5']) assert.strictEqual((await get('/cohortcoverage?min_n=' + bad)).status, 422, bad);
});
test('cohort detail: sample sizes, withheld tasks from fixed templates, never another cohort', async () => {
  const o = (await get('/cohortcoverage')).body, d = (await get('/cohortcoverage/cohort/' + cohortOf(o, 'U17').cohort_id)).body;
  assert.strictEqual(d.n_peers, 3); assert.ok(d.peers.length === 3); assert.ok(d.metrics_summary.every(m => m.status === 'withheld' && m.task && m.task.code === 'few_peers' && m.task.params.min_n === 10));
  const big = (await get('/cohortcoverage/cohort/' + cohortOf(o, 'Senior').cohort_id)).body; assert.strictEqual(big.metrics_summary[0].task, null); assert.strictEqual(big.metrics_summary[0].status, 'shown');
  assert.strictEqual((await get('/cohortcoverage/cohort/co_nope')).status, 404);
  const hc = (await get('/cohortcoverage/cohort/' + cohortOf(o, 'Senior').cohort_id, 'u_ad')).body; assert.strictEqual(hc.peers_hidden, true); assert.deepStrictEqual(hc.peers, []); assert.strictEqual(hc.n_peers, 14, 'admin sees counts');
});
test('player lookup: percentile only inside a big enough cohort; one-peer cohort gives n and a task; minors by initials; admin refused', async () => {
  const o = (await get('/cohortcoverage')).body, senior = (await get('/cohortcoverage/cohort/' + cohortOf(o, 'Senior').cohort_id)).body, one = (await get('/cohortcoverage/cohort/' + cohortOf(o, 'Senior', '2025/26', /Cup B/).cohort_id)).body;
  const r = (await get('/cohortcoverage/player/' + senior.peers[0].id)).body, pp = r.results.find(x => x.key === 'prog_passes'); assert.strictEqual(r.cohort.n_peers, 14); assert.strictEqual(pp.withheld, false); assert.ok(pp.percentile >= 0 && pp.percentile <= 100); assert.ok(pp.rank >= 1 && pp.rank <= 14); assert.match(r.compared_with, /No other cohort is used/);
  const lone = (await get('/cohortcoverage/player/' + one.peers[0].id)).body; for (const x of lone.results.filter(x => x.value != null)) { assert.strictEqual(x.n_known, 1); assert.strictEqual(x.percentile, null); assert.strictEqual(x.rank, null); assert.strictEqual(x.withheld, true); assert.strictEqual(x.reason, 'withheld: cohort too small'); assert.strictEqual(x.task.code, 'one_peer'); }
  const u17 = (await get('/cohortcoverage/cohort/' + cohortOf(o, 'U17').cohort_id, 'u_sd')).body, u17an = (await get('/cohortcoverage/cohort/' + cohortOf(o, 'U17').cohort_id, 'u_an')).body;
  assert.ok(u17.peers.every(p => !p.name_initials_only && /[a-z]{2}/.test(p.name)), 'sporting director may view minors'); assert.ok(u17an.peers.every(p => p.name_initials_only && /^([A-Z]\. )*[A-Z]\.$/.test(p.name)), 'analyst sees initials: ' + u17an.peers.map(p => p.name));
  assert.strictEqual((await get('/cohortcoverage/player/' + u17an.peers[0].id, 'u_an')).body.player.name_initials_only, true);
  assert.strictEqual((await get('/cohortcoverage/player/' + senior.peers[0].id, 'u_ad')).status, 403, 'admin has no player.view'); assert.strictEqual((await get('/cohortcoverage/player/nope')).status, 404);
  const none = (await get('/cohortcoverage/player/' + senior.peers[0].id + '?min_n=15')).body; assert.ok(none.results.every(x => x.percentile === null && x.withheld === true), 'min_n 15 withholds a 14-peer cohort');
  const keys = JSON.stringify(Object.keys(r)) + JSON.stringify(Object.keys(r.results[0])); assert.ok(!/score|rating|trust/i.test(keys), keys);
});
test('observation task: created through Assignments, linked, audited; refused when enough peers, duplicate, bad input', async () => {
  const o = (await get('/cohortcoverage')).body, u17 = cohortOf(o, 'U17').cohort_id, big = cohortOf(o, 'Senior').cohort_id, before = q.get("SELECT COUNT(*) n FROM assignment_tasks WHERE tenant_id='t_demo'").n, auditBefore = q.get("SELECT COUNT(*) n FROM audit WHERE tenant_id='t_demo' AND action='cohortcoverage.task_created'").n;
  assert.strictEqual((await post('/cohortcoverage/tasks', { cohort_id: big, metric: 'prog_passes' })).status, 422, 'no task for a big enough cohort'); assert.strictEqual((await post('/cohortcoverage/tasks', { cohort_id: u17, metric: 'goals' })).status, 422);
  assert.strictEqual((await post('/cohortcoverage/tasks', { cohort_id: 'co_nope', metric: 'prog_passes' })).status, 404); assert.strictEqual((await post('/cohortcoverage/tasks', { cohort_id: u17, metric: 'prog_passes', due_date: '2026-02-30' })).status, 422); assert.strictEqual((await post('/cohortcoverage/tasks', { cohort_id: u17, metric: 'prog_passes', owner: 'u_s1' })).status, 422, 'scout cannot own');
  assert.strictEqual(q.get("SELECT COUNT(*) n FROM assignment_tasks WHERE tenant_id='t_demo'").n, before, 'refusals wrote nothing');
  const t = await post('/cohortcoverage/tasks', { cohort_id: u17, metric: 'prog_passes', due_date: '2026-12-20' }); assert.strictEqual(t.status, 200); assert.strictEqual(t.body.template_code, 'few_peers'); assert.match(t.body.title, /^Observe Progressive passes \/90: Synthetic Women's League A, 2025\/26, U17, women$/);
  const row = q.get('SELECT * FROM assignment_tasks WHERE id=?', t.body.task_id); assert.strictEqual(row.tenant_id, 't_demo'); assert.strictEqual(row.kind, 'other'); assert.strictEqual(row.owner, 'u_an'); assert.strictEqual(row.due_date, '2026-12-20'); assert.match(row.note, /Observe at least 7 more \(target 10 in total\)/);
  assert.strictEqual(q.get('SELECT tenant_id FROM cohort_tasks WHERE id=?', t.body.id).tenant_id, 't_demo'); assert.strictEqual(q.get("SELECT COUNT(*) n FROM audit WHERE tenant_id='t_demo' AND action='cohortcoverage.task_created'").n, auditBefore + 1);
  assert.strictEqual((await post('/cohortcoverage/tasks', { cohort_id: u17, metric: 'prog_passes' })).status, 409, 'duplicate open task');
  const l = (await get('/cohortcoverage/tasks')).body; assert.strictEqual(l.tasks.length, 1); assert.strictEqual(l.tasks[0].status, 'open'); assert.strictEqual(l.tasks[0].n_known_at_creation, 3);
  assert.throws(() => q.run("UPDATE cohort_tasks SET metric='x'"), /append-only/); assert.throws(() => q.run('DELETE FROM cohort_peers'), /append-only/);
  assert.ok(require('../lib/audit').verify('t_demo').ok, 'audit chain intact');
});
test('caps: PYTHIA_CAP_COHORT_TASKS and _USER_DAY refuse with 429 and write nothing; PYTHIA_CAP_COHORT_ROWS truncates with a flag', async () => {
  const o = (await get('/cohortcoverage')).body, c = cohortOf(o, 'U19').cohort_id, n = () => q.get("SELECT COUNT(*) n FROM cohort_tasks WHERE tenant_id='t_demo'").n, a0 = q.get("SELECT COUNT(*) n FROM assignment_tasks WHERE tenant_id='t_demo'").n;
  process.env.PYTHIA_CAP_COHORT_TASKS = '1'; try { const r = await post('/cohortcoverage/tasks', { cohort_id: c, metric: 'prog_passes', min_n: 10 }); assert.strictEqual(r.status, 429); assert.match(r.body.error || JSON.stringify(r.body), /limit/); } finally { delete process.env.PYTHIA_CAP_COHORT_TASKS; }
  process.env.PYTHIA_CAP_COHORT_USER_DAY = '1'; try { assert.strictEqual((await post('/cohortcoverage/tasks', { cohort_id: c, metric: 'prog_passes' })).status, 429); } finally { delete process.env.PYTHIA_CAP_COHORT_USER_DAY; }
  assert.strictEqual(n(), 1); assert.strictEqual(q.get("SELECT COUNT(*) n FROM assignment_tasks WHERE tenant_id='t_demo'").n, a0, 'nothing written on refusal');
  process.env.PYTHIA_CAP_COHORT_ROWS = '2'; try { const r = (await get('/cohortcoverage')).body; assert.strictEqual(r.cohorts.length, 2); assert.strictEqual(r.truncated, true); assert.strictEqual(r.totals.cohorts, 5, 'totals still count every cohort'); } finally { delete process.env.PYTHIA_CAP_COHORT_ROWS; }
  process.env.PYTHIA_CAP_COHORT_PEERS = '5'; try { const r = (await get('/cohortcoverage')).body; assert.strictEqual(r.peers_truncated, true); } finally { delete process.env.PYTHIA_CAP_COHORT_PEERS; }
});
test('real tenant (t_open): honest empty state naming the missing licensed Cyprus women\'s sample; nothing seeded; tenants stay apart', async () => {
  q.run("INSERT OR IGNORE INTO tenants(id,name,is_synthetic) VALUES('t_open','Open real data (t_open)',0)"); q.run("INSERT OR IGNORE INTO users VALUES('u_open','t_open','Open analyst','analyst')");
  assert.strictEqual(M.ensure('t_open').skipped, true); const o = (await get('/cohortcoverage', 'u_open')).body;
  assert.strictEqual(o.is_synthetic, false); assert.strictEqual(o.label, null); assert.strictEqual(o.empty, true); assert.deepStrictEqual(o.cohorts, []); assert.match(o.empty_note, /No licensed Cyprus women's player sample is held/); assert.match(o.empty_note, /Nothing is invented/); assert.strictEqual(o.missing_sample, "licensed Cyprus women's sample");
  assert.strictEqual(q.get("SELECT COUNT(*) n FROM cohort_peers WHERE tenant_id='t_open'").n, 0); assert.strictEqual(o.min_n, 10, 'the minimum is stated even when empty');
  assert.strictEqual((await get('/cohortcoverage/tasks', 'u_open')).body.tasks.length, 0);
  const demoCohort = cohortOf((await get('/cohortcoverage')).body, 'U17').cohort_id; assert.strictEqual((await get('/cohortcoverage/cohort/' + demoCohort, 'u_open')).status, 404, 'cohort ids do not cross tenants');
  assert.strictEqual((await post('/cohortcoverage/tasks', { cohort_id: demoCohort, metric: 'prog_passes' }, 'u_open')).status, 404); assert.strictEqual((await get('/cohortcoverage/player/cp_syn_4_01_t_demo', 'u_open')).status, 404);
});
test('env PYTHIA_COHORT_MIN_N sets the default and is stated as such; an invalid value is ignored', async () => {
  process.env.PYTHIA_COHORT_MIN_N = '12'; try { const o = (await get('/cohortcoverage')).body; assert.strictEqual(o.min_n, 12); assert.strictEqual(o.min_n_source, 'set by PYTHIA_COHORT_MIN_N'); } finally { delete process.env.PYTHIA_COHORT_MIN_N; }
  process.env.PYTHIA_COHORT_MIN_N = 'zzz'; try { assert.strictEqual((await get('/cohortcoverage')).body.min_n, 10); } finally { delete process.env.PYTHIA_COHORT_MIN_N; }
});

// ---------- Greek: page-local T(en, el) and a Greek entry for every server explanation string ----------
function loadPage() {
  const PY = { greek: {}, lang: () => 'el', register() {}, shell() {}, head() { return ''; }, syn: '', userName: (x) => x };
  const el = () => ({ appendChild() {}, set id(v) {}, set rel(v) {}, set href(v) {}, style: {} }), document = { getElementById: () => ({}), createElement: el, head: el(), querySelectorAll: () => [] };
  const ctx = vm.createContext({ PY, document, window: {}, console }); vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'pages', 'cohortcoverage.js'), 'utf8'), ctx); return PY.greek.cohortcoverage;
}
test('Greek: every server explanation string and reason code has a Greek entry; the page carries the Greek task templates', async () => {
  const tr = loadPage(), GREEK = /[Ͱ-Ͽ]/, strings = new Set(), codes = new Set(), KEYS = /^(not_shown|notes|note|evidence_label|reason|empty_note|peers_note|compared_with)$/;
  const walk = (o, inKey) => { if (typeof o === 'string') { if (inKey) strings.add(o); return; } if (Array.isArray(o)) return o.forEach(x => walk(x, inKey)); if (o && typeof o === 'object') for (const k of Object.keys(o)) { if (k === 'reason_code' && typeof o[k] === 'string') codes.add(o[k]); if (k === 'reason' && typeof o.reason_code === 'string') continue; if (k === 'text') continue; walk(o[k], inKey || KEYS.test(k)); } };
  const o = (await get('/cohortcoverage')).body; walk(o); walk((await get('/cohortcoverage?min_n=3')).body); const d = (await get('/cohortcoverage/cohort/' + cohortOf(o, 'U17').cohort_id)).body; walk(d); walk((await get('/cohortcoverage/cohort/' + cohortOf(o, 'U17').cohort_id, 'u_ad')).body);
  const pl = (await get('/cohortcoverage/player/' + d.peers[0].id)).body; walk(pl); const senior = (await get('/cohortcoverage/cohort/' + cohortOf(o, 'Senior').cohort_id)).body; walk((await get('/cohortcoverage/player/' + senior.peers[3].id)).body);
  walk((await get('/cohortcoverage', 'u_open')).body); walk({ empty_note: M.MISSING });
  assert.ok(strings.size >= 8, 'collected ' + strings.size + ' strings'); const missing = [...strings].filter(s => { const g = tr(s); return g === s || !GREEK.test(g); }); assert.deepStrictEqual(missing, [], 'English text without Greek in cohortcoverage.js');
  assert.deepStrictEqual([...codes].filter(c => !tr.codes[c]), []); assert.ok(codes.has('withheld_too_small'));
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'pages', 'cohortcoverage.js'), 'utf8'); for (const k of Object.keys(C.TEMPLATES)) assert.ok(new RegExp('\\b' + k + ':\\s*\\(p\\)').test(src), 'Greek template for ' + k);
  assert.match(src, /const T = \(en, el\) =>/); assert.ok(!/[«»]/.test(src + fs.readFileSync(path.join(__dirname, '..', 'modules', '95_cohortcoverage.js'), 'utf8')), 'no guillemets');
});
