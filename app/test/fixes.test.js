'use strict';
// Validation fixes (A-2..A-10): funnel permission flag, brief range checks, 400 on missing parameters, evidence label, and static checks
// on the browser files (chart dash, unassigned colour and label, friendly 403, brief selector, bilingual keys).
const test = require('node:test'); const assert = require('node:assert');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-fx-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db');
const { server } = require('../server'); const { q } = require('../lib/db');
let base; test.before(() => new Promise(r => server.listen(0, () => { base = `http://localhost:${server.address().port}/api`; r(); })));
test.after(() => server.close());
const call = async (p, o = {}, user = 'u_sd') => { const r = await fetch(base + p, { method: o.method || (o.body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', 'x-pythia-user': user }, body: o.body ? JSON.stringify(o.body) : undefined }); return { status: r.status, body: await r.json() }; };
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('A-2: the funnel response says whether the viewer may move players (pool.edit)', async () => {
  const b = (await call('/briefs', { body: { title: 'Fx brief' } })).body;
  assert.strictEqual((await call(`/briefs/${b.id}/funnel`, {}, 'u_an')).body.can.move, true);
  assert.strictEqual((await call(`/briefs/${b.id}/funnel`, {}, 'u_sd')).body.can.move, false);
  assert.strictEqual((await call(`/briefs/${b.id}/funnel`, { body: { player_id: 'p_001', stage: 'long_list', owner: 'x' } }, 'u_sd')).status, 403);
  assert.match(read('public/js/app.js'), /canMove/); // the page hides the form when can.move is false
});

test('A-10: brief ranges are checked (422); unknown stays null; a valid edit still works', async () => {
  const b = (await call('/briefs', { body: { title: 'Range brief' } })).body;
  for (const spec of [{ budget_eur: -5 }, { age_max: 61 }, { age_max: 200 }, { wage_ceiling_eur: -1 }, { age_min: 30, age_max: 25 }, { budget_eur: 'lots' }]) assert.strictEqual((await call(`/briefs/${b.id}/edit`, { body: { spec } })).status, 422, JSON.stringify(spec));
  assert.strictEqual((await call('/briefs', { body: { title: 'Bad', budget_eur: -1 } })).status, 422);
  assert.strictEqual((await call('/briefs', { body: { title: 'Bad', age_max: 99 } })).status, 422);
  const ok = await call(`/briefs/${b.id}/edit`, { body: { spec: { budget_eur: 0, age_max: 60, wage_ceiling_eur: null } } }); assert.strictEqual(ok.status, 200); assert.strictEqual(ok.body.current.spec.budget_eur, 0); assert.strictEqual(ok.body.current.spec.wage_ceiling_eur, null);
  const un = await call(`/briefs/${b.id}/edit`, { body: { spec: { budget_eur: null } } }); assert.strictEqual(un.status, 200); assert.strictEqual(un.body.current.spec.budget_eur, null);
});

test('A-10: /forecast and /translation without parameters are 400, not 500', async () => {
  assert.strictEqual((await call('/forecast')).status, 400); assert.strictEqual((await call('/forecast?target=A')).status, 400); assert.strictEqual((await call('/forecast?target=Z&player_id=p_001&club_id=c_gr_k1')).status, 400);
  assert.strictEqual((await call('/translation')).status, 400); assert.strictEqual((await call('/translation?from=c_x')).status, 400);
  assert.strictEqual((await call('/forecast?target=A&player_id=p_001&club_id=c_gr_k1')).status, 200);
});

test('A-10: scouting flags use the same evidence label as elsewhere; the old short label still works', async () => {
  const f = await call('/players/p_001/flags', { body: { kind: 'k', evidence_label: 'proposed for our product', detail: 'd' } }, 'u_s1'); assert.strictEqual(f.status, 200, JSON.stringify(f.body));
  const old = await call('/players/p_001/flags', { body: { kind: 'k2', evidence_label: 'proposed', detail: 'd' } }, 'u_s1'); assert.strictEqual(old.status, 200);
  assert.deepStrictEqual(q.all("SELECT DISTINCT evidence_label FROM flags WHERE kind IN ('k','k2')").map(r => r.evidence_label), ['proposed for our product']);
  assert.match(read('public/js/app.js'), /'proposed for our product', 'unknown'\]\.map/);
});

test('A-3: a 403 for a missing permission is shown as a plain EN/EL message, with the permission in small text', async () => {
  const r = await call('/forecast?target=A&player_id=p_001&club_id=c_gr_k1', {}, 'u_s1'); assert.strictEqual(r.status, 403); assert.match(r.body.error, /^Role scout lacks permission forecast\.view$/);
  const js = read('public/js/app.js'); assert.match(js, /denied_t/); assert.match(js, /e\.status = r\.status/);
  const en = /denied_t: '([^']+)'/.exec(js), el = /denied_t: '([^']+)'/g; const all = [...js.matchAll(el)]; assert.strictEqual(all.length, 2, 'English and Greek'); assert.ok(en[1].length > 10);
});

test('A-4: the ledger line is not cut off by a fixed dash length', () => {
  const css = read('public/css/app.css'), js = read('public/js/app.js');
  assert.doesNotMatch(css, /stroke-dasharray:\s*1200/); assert.match(css, /\.cline\{stroke-dasharray:1;stroke-dashoffset:1/); assert.match(js, /pathLength="1" class="cline"/);
});

test('A-5: unassigned has a colour in Vortex and Home, and a label in EN and EL (no raw key shown)', () => {
  const js = read('public/js/app.js');
  assert.ok([...js.matchAll(/st_unassigned: '([^']+)'/g)].length === 2); assert.match(js, /const col = \{ unassigned: '#/); assert.match(js, /STAGES_COL = \{ unassigned: '#/);
});

test('A-6: Vortex counts external centre-backs only, Home counts all centre-backs; both labels say so and no data changes', async () => {
  const v = (await call('/vortex')).body, players = (await call('/players')).body, own = q.get("SELECT COUNT(*) AS n FROM players WHERE position='CB' AND id LIKE 'sq\\_%' ESCAPE '\\'").n;
  assert.strictEqual(v.dots.length + own, players.length, 'the difference is exactly the own-squad centre-backs');
  const js = read('public/js/app.js'); assert.match(js, /k_pool: 'Centre-backs in demo pool \(own squad included\)'/); assert.match(js, /v_scope:/); assert.match(js, /f_scope:/);
});

test('A-7: Brief, Scouting and Funnel share a brief selector that survives reload', () => {
  const js = read('public/js/app.js');
  assert.strictEqual((js.match(/const b = pickBrief\(briefs\)/g) || []).length, 3); assert.strictEqual((js.match(/\$\{briefPicker\(briefs, b\)\}/g) || []).length, 3); assert.match(js, /pythia_brief/);
  assert.doesNotMatch(js, /briefs\.find\(x => x\.id === state\.brief\) \|\| briefs\[0\]/);
});

test('user names are shown instead of ids on the three newer pages', () => {
  for (const f of ['signedreports', 'assignments', 'nominated']) assert.match(read(`public/js/pages/${f}.js`), /PY\.userName\(/, f);
  assert.doesNotMatch(read('public/js/pages/signedreports.js'), /esc\(r\.author\)/); assert.match(read('public/js/app.js'), /u_system/);
});

test('no guillemets in the changed interface code', () => {
  for (const f of ['public/js/app.js', 'public/css/app.css', 'public/js/pages/signedreports.js', 'public/js/pages/assignments.js', 'public/js/pages/nominated.js']) assert.ok(!/[«»]/.test(read(f)), f);
});

test('every module PERMS export is granted in lib/auth.js to the stated roles', () => {
  const auth = require('../lib/auth');
  for (const f of ['86_signedreports', '87_assignments', '88_nominated', '89_claimrec', '90_evidenceprofile', '91_leaguebridge', '92_decisionpack', '93_observation', '94_youthformat', '95_cohortcoverage', '96_playback']) {
    const mp = require('../modules/' + f).PERMS; if (!mp) continue;
    for (const [role, perms] of Object.entries(mp)) for (const p of perms) assert.ok(auth.PERMS[role].includes(p), `${role} lacks ${p} (${f})`);
    for (const list of Object.values(auth.PERMS)) assert.ok(list.every(Boolean), 'no empty permission entries');
  }
});
