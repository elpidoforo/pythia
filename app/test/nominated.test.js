'use strict';
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-nom-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db');
const test = require('node:test'); const assert = require('node:assert');
const { server } = require('../server'); const { q } = require('../lib/db'); const audit = require('../lib/audit'); const auth = require('../lib/auth'); const N = require('../modules/88_nominated');
const iso = (d) => new Date(Date.UTC(2026, 8, d, 9)).toISOString();

// ---------- pure code ----------
const SPEC = { role: 'CB', style: null, age_min: 20, age_max: 28, budget_eur: 1500000, wage_ceiling_eur: 100000 };
const P = (o) => ({ id: 'x', position: 'CB', role: 'stopper', dob: '2000-06-15', wage_eur: 50000, ...o });
const byKey = (f) => Object.fromEntries(f.map(x => [x.key, x]));
test('filters: each filter is reported pass, fail or unknown with its value and rule', () => {
  const on = '2026-09-07T09:00:00.000Z';
  let f = byKey(N.evaluateFilters(SPEC, P({}), on)); assert.strictEqual(f.role.status, 'pass'); assert.strictEqual(f.age_min.status, 'pass'); assert.strictEqual(f.age_max.status, 'pass'); assert.strictEqual(f.wage_ceiling_eur.status, 'pass');
  assert.strictEqual(f.style.status, 'not_set'); assert.strictEqual(f.budget_eur.status, 'not_checked'); assert.strictEqual(f.budget_eur.why, 'fee_not_per_player');
  assert.deepStrictEqual(N.summarise(Object.values(f)), { verdict: 'pass', passed: ['role', 'age_min', 'age_max', 'wage_ceiling_eur'], failed: [], unknown: [], n_set: 4 });
  f = byKey(N.evaluateFilters(SPEC, P({ position: 'FB', dob: '1990-01-01', wage_eur: 250000 }), on));
  assert.deepStrictEqual(['role', 'age_max', 'wage_ceiling_eur'].map(k => f[k].status), ['fail', 'fail', 'fail']); assert.strictEqual(f.age_min.status, 'pass'); assert.strictEqual(f.wage_ceiling_eur.value, 250000); assert.strictEqual(f.wage_ceiling_eur.rule, 100000);
  assert.deepStrictEqual(N.summarise(Object.values(f)).failed, ['role', 'age_max', 'wage_ceiling_eur']); assert.strictEqual(N.summarise(Object.values(f)).verdict, 'fail');
  f = byKey(N.evaluateFilters(SPEC, P({ dob: '2010-01-01' }), on)); assert.strictEqual(f.age_min.status, 'fail');
});
test('filters: missing data is unknown, never pass and never fail', () => {
  const on = '2026-09-07T09:00:00.000Z', f = byKey(N.evaluateFilters(SPEC, P({ wage_eur: null, dob: null }), on));
  assert.strictEqual(f.wage_ceiling_eur.status, 'unknown'); assert.strictEqual(f.wage_ceiling_eur.why, 'wage_unknown'); assert.strictEqual(f.age_min.status, 'unknown'); assert.strictEqual(f.age_max.status, 'unknown'); assert.strictEqual(f.age_max.value, null);
  const s = N.summarise(Object.values(f)); assert.strictEqual(s.verdict, 'unknown'); assert.deepStrictEqual(s.failed, []); assert.deepStrictEqual(s.unknown, ['age_min', 'age_max', 'wage_ceiling_eur']);
  // a real fail outranks unknowns; a wage of 0 is a value, not missing
  assert.strictEqual(N.summarise(N.evaluateFilters(SPEC, P({ position: 'ST', wage_eur: null }), on)).verdict, 'fail');
  assert.strictEqual(byKey(N.evaluateFilters(SPEC, P({ wage_eur: 0 }), on)).wage_ceiling_eur.status, 'pass');
  assert.strictEqual(N.summarise(N.evaluateFilters({ role: null }, P({}), on)).verdict, 'no_filters');
  assert.strictEqual(byKey(N.evaluateFilters(SPEC, P({}), on, { hideWage: true })).wage_ceiling_eur.status, 'withheld');
});
test('cadence: abstains under 3 responses with a reason, median and count from 3', () => {
  const rows = [['A', 1, 2], ['A', 1, 4], ['A', 1, 9], ['B', 1, 3], ['B', 1, 5], ['C', 1, null]].map(([club, a, b]) => ({ club, nominated_at: iso(a), responded_at: b == null ? null : iso(b) }));
  const c = N.cadence(rows), A = c.by_club.find(x => x.club === 'A'), B = c.by_club.find(x => x.club === 'B'), C = c.by_club.find(x => x.club === 'C');
  assert.strictEqual(A.abstain, false); assert.strictEqual(A.responded, 3); assert.strictEqual(A.median_days, 3); assert.strictEqual(A.min_days, 1); assert.strictEqual(A.max_days, 8);
  assert.strictEqual(B.abstain, true); assert.strictEqual(B.median_days, null); assert.match(B.reason, /Only 2 responses.*at least 3/); assert.strictEqual(C.abstain, true); assert.strictEqual(C.pending, 1); assert.strictEqual(C.responded, 0);
  assert.strictEqual(c.overall.abstain, false); assert.strictEqual(c.overall.responded, 5); assert.strictEqual(c.overall.median_days, 3); assert.strictEqual(c.overall.pending, 1);
  const even = N.cadence([1, 2, 4, 10].map(d => ({ club: 'E', nominated_at: iso(1), responded_at: iso(1 + d) }))).by_club[0]; assert.strictEqual(even.median_days, 3);
  const none = N.cadence([]); assert.strictEqual(none.overall.abstain, true); assert.deepStrictEqual(none.by_club, []);
  // a response dated before the nomination or unparseable is counted invalid, not as zero days
  const bad = N.cadence([{ club: 'Z', nominated_at: iso(5), responded_at: iso(1) }, { club: 'Z', nominated_at: iso(5), responded_at: 'nope' }, ...[1, 2, 3].map(d => ({ club: 'Z', nominated_at: iso(5), responded_at: iso(5 + d) }))]).by_club[0];
  assert.strictEqual(bad.invalid, 2); assert.strictEqual(bad.responded, 3); assert.strictEqual(bad.median_days, 2);
});

// ---------- API ----------
const base = () => 'http://127.0.0.1:' + server.address().port + '/api';
const call = async (m, p, u = 'u_an', b) => { const r = await fetch(base() + p, { method: m, headers: { 'x-pythia-user': u, ...(b ? { 'content-type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json() }; };
const get = (p, u) => call('GET', p, u), post = (p, b, u) => call('POST', p, u, b);
test.before(async () => { await new Promise(r => server.listen(0, r)); });
test.after(() => { server.close(); });

test('permissions: sporting director and analyst view and write, admin views only, others have no access', async () => {
  assert.ok(auth.PERMS.sporting_director.includes('nominated.view') && auth.PERMS.sporting_director.includes('nominated.write'));
  assert.ok(auth.PERMS.analyst.includes('nominated.view') && auth.PERMS.analyst.includes('nominated.write'));
  assert.ok(auth.PERMS.admin.includes('nominated.view') && !auth.PERMS.admin.includes('nominated.write'));
  assert.ok(auth.PERMS.head_coach.includes('nominated.view') && !auth.PERMS.head_coach.includes('nominated.write')); // NM-1: the coach who asks can read the answer
  assert.ok(!auth.PERMS.scout.some(p => p.startsWith('nominated.')));
  assert.strictEqual((await get('/nominated', 'u_sd')).status, 200); assert.strictEqual((await get('/nominated', 'u_an')).status, 200); assert.strictEqual((await get('/nominated', 'u_ad')).status, 200);
  assert.strictEqual((await get('/nominated', 'u_s1')).status, 403); assert.strictEqual((await get('/nominated', 'u_hc')).status, 200);
  const n = (await get('/nominated', 'u_an')).body.nominations.find(x => x.status === 'pending');
  assert.strictEqual((await post('/nominated/' + n.id + '/respond', { decision: 'assess', assessment: 'x' }, 'u_ad')).status, 403);
  assert.strictEqual((await post('/nominated/' + n.id + '/respond', { decision: 'assess', assessment: 'x' }, 'u_s1')).status, 403);
  assert.strictEqual((await post('/nominated', { brief_id: n.brief.id, player_id: n.player.id, club: 'Z' }, 'u_hc')).status, 403);
  const adm = (await get('/nominated', 'u_ad')).body; assert.strictEqual(adm.can_write, false); assert.deepStrictEqual(adm.players, []);
  const aw = adm.nominations.flatMap(x => x.filters).filter(f => f.key === 'wage_ceiling_eur' && f.status !== 'not_set'); assert.ok(aw.length && aw.every(f => f.status === 'withheld' && f.value === null), 'admin has no fees.view: wage is withheld');
  assert.ok(adm.nominations.every(x => x.score.hidden), 'admin has no player.view: score hidden');
});
test('synthetic tenant: deterministic idempotent sample, labelled, with every filter outcome and cadence', async () => {
  const a = (await get('/nominated')).body; assert.strictEqual(a.is_synthetic, true); assert.match(a.label, /Synthetic sample/); assert.strictEqual(a.empty, false); assert.strictEqual(a.nominations.length, 14);
  assert.ok(a.nominations.every(n => n.is_synthetic && /Synthetic sample/.test(n.club_reason)));
  const before = JSON.stringify(q.all('SELECT * FROM nominations ORDER BY id')), nb = q.get('SELECT COUNT(*) n FROM briefs').n, na = q.get('SELECT COUNT(*) n FROM audit').n;
  assert.strictEqual(N.ensure('t_demo').seeded, false); await get('/nominated'); assert.strictEqual(JSON.stringify(q.all('SELECT * FROM nominations ORDER BY id')), before); assert.strictEqual(q.get('SELECT COUNT(*) n FROM briefs').n, nb); assert.strictEqual(q.get('SELECT COUNT(*) n FROM audit').n, na);
  const verdicts = new Set(a.nominations.map(n => n.search_result.verdict)); assert.ok(verdicts.has('fail') && verdicts.has('pass') && verdicts.has('unknown'), [...verdicts].join());
  assert.ok(a.nominations.filter(n => n.exception).every(n => n.search_result.failed.length && n.exception.club_reason && n.exception.recorded_only));
  assert.ok(a.nominations.filter(n => !n.search_result.failed.length).every(n => n.exception === null));
  const c = a.cadence, club = (k) => c.by_club.find(x => x.club === k); const names = c.by_club.map(x => x.club); assert.strictEqual(names.length, 4);
  assert.ok(c.by_club.some(x => !x.abstain && x.median_days != null && x.responded >= 3) && c.by_club.some(x => x.abstain && x.reason)); assert.strictEqual(c.overall.responded, 9); assert.strictEqual(c.overall.pending, 5); assert.deepStrictEqual([club(names[0]).median_days, club(names[1]).median_days, club(names[2]).abstain, club(names[3]).abstain], [3.5, 7, true, true]); assert.strictEqual(club(names[3]).responded, 0);
  assert.match(a.evidence_label, /proposed for our product/); assert.ok(a.not_shown.length >= 4);
  // deterministic: wiping the sample rows and rebuilding gives identical nominations and responses
  const snap = () => JSON.stringify([q.all('SELECT * FROM nominations ORDER BY id'), q.all('SELECT * FROM nomination_responses ORDER BY id')]), s1 = snap();
  q.run('DELETE FROM nomination_responses'); q.run('DELETE FROM nominations'); assert.strictEqual(N.ensure('t_demo').seeded, true); assert.strictEqual(snap(), s1);
});
test('filter breakdown is exact for a nominated player and matches the brief spec', async () => {
  const a = (await get('/nominated')).body, brief = a.briefs.find(b => b.id === 'b_nomsyn_t_demo'); assert.ok(brief.filters_set.includes('age_max') && brief.filters_set.includes('wage_ceiling_eur'));
  const spec = JSON.parse(q.get('SELECT spec FROM brief_versions WHERE brief_id=?', brief.id).spec);
  for (const n of a.nominations) {
    const p = q.get('SELECT * FROM players WHERE id=?', n.player.id), f = Object.fromEntries(n.filters.map(x => [x.key, x]));
    assert.strictEqual(f.role.status, p.position === spec.role ? 'pass' : 'fail');
    if (p.wage_eur == null) assert.strictEqual(f.wage_ceiling_eur.status, 'unknown'); else assert.strictEqual(f.wage_ceiling_eur.status, p.wage_eur <= spec.wage_ceiling_eur ? 'pass' : 'fail');
    const age = (Date.parse(n.nominated_at) - Date.parse(p.dob)) / 3.15576e10; assert.strictEqual(f.age_max.status, age <= spec.age_max ? 'pass' : 'fail'); assert.strictEqual(f.age_min.status, age >= spec.age_min ? 'pass' : 'fail');
    assert.deepStrictEqual(n.search_result.failed, n.filters.filter(x => x.status === 'fail').map(x => x.key));
  }
});
test('nominate, respond and audit: the exception is recorded beside the result; filters, score and search result do not change', async () => {
  const a = (await get('/nominated')).body, brief = 'b_nomsyn_t_demo';
  const failing = q.all("SELECT id FROM players WHERE position='CB' AND dob>'2012' ").map(x => x.id).concat(q.all("SELECT id FROM players WHERE position<>'CB' LIMIT 1").map(x => x.id))[0];
  assert.ok(failing); const need = await post('/nominated', { brief_id: brief, player_id: failing, club: 'Club Test FC' });
  assert.strictEqual(need.status, 422); assert.match(need.body.error || need.body.message || JSON.stringify(need.body), /stated reason/);
  const made = await post('/nominated', { brief_id: brief, player_id: failing, club: 'Club Test FC', reason: 'We think he can play centre-back.' }); assert.strictEqual(made.status, 200);
  const n = made.body; assert.strictEqual(n.status, 'pending'); assert.strictEqual(n.search_result.verdict, 'fail'); assert.ok(n.exception && n.exception.analyst_assessment === null && n.exception.decision === null && n.exception.club_reason === 'We think he can play centre-back.'); assert.strictEqual(n.club_reason, 'We think he can play centre-back.');
  assert.strictEqual((await post('/nominated', { brief_id: brief, player_id: failing, club: 'Club Test FC', reason: 'again' })).status, 409);
  const snap = (x) => JSON.stringify({ f: x.filters, s: x.search_result, m: x.score, e: x.evidence_label });
  const pre = snap(n), scoreRow = JSON.stringify(q.all('SELECT * FROM player_seasons WHERE player_id=?', failing)), nf = q.get('SELECT COUNT(*) c FROM scouts_scores').c;
  assert.strictEqual((await post('/nominated/' + n.id + '/respond', { decision: 'maybe', assessment: 'x' })).status, 422); assert.strictEqual((await post('/nominated/' + n.id + '/respond', { decision: 'assess', assessment: '  ' })).status, 422);
  const r = await post('/nominated/' + n.id + '/respond', { decision: 'assess', assessment: 'Assessed as an exception: position differs, to be watched on video.' }, 'u_sd'); assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.status, 'assessed'); assert.strictEqual(r.body.response.decision, 'assess'); assert.strictEqual(r.body.response.decided_by, 'u_sd'); assert.ok(Date.parse(r.body.response.decided_at) >= Date.parse(n.nominated_at));
  assert.strictEqual(r.body.exception.analyst_assessment, 'Assessed as an exception: position differs, to be watched on video.'); assert.strictEqual(r.body.exception.decision, 'assess'); assert.strictEqual(r.body.exception.decided_by, 'u_sd'); assert.strictEqual(r.body.exception.recorded_only, true);
  assert.strictEqual(snap(r.body), pre, 'filters, search result, score and evidence label are unchanged by the exception');
  assert.strictEqual(snap((await get('/nominated')).body.nominations.find(x => x.id === n.id)), pre); assert.strictEqual(JSON.stringify(q.all('SELECT * FROM player_seasons WHERE player_id=?', failing)), scoreRow); assert.strictEqual(q.get('SELECT COUNT(*) c FROM scouts_scores').c, nf);
  assert.ok(r.body.evidence_label && /proposed for our product/.test(r.body.evidence_label));
  assert.strictEqual((await post('/nominated/' + n.id + '/respond', { decision: 'decline', assessment: 'changed my mind' })).status, 409); assert.strictEqual(q.get('SELECT decision FROM nomination_responses WHERE nomination_id=?', n.id).decision, 'assess');
  const ev = q.all("SELECT * FROM audit WHERE action LIKE 'nominated.%' AND payload LIKE ? ORDER BY seq", '%' + n.id + '%'); assert.deepStrictEqual(ev.map(e => e.action), ['nominated.create', 'nominated.assess']); assert.strictEqual(ev[0].actor, 'u_an'); assert.strictEqual(ev[1].actor, 'u_sd');
  const pl = JSON.parse(ev[1].payload); assert.strictEqual(pl.had_exception, true); assert.ok(pl.failed.length && pl.assessment_sha256.length === 64); assert.strictEqual(audit.verify('t_demo').ok, true);
  // decline works too, and a missing nomination or brief is a 404
  const second = (await post('/nominated', { brief_id: brief, player_id: failing, club: 'Club Other FC', reason: 'Second club, same player.' })).body, d = await post('/nominated/' + second.id + '/respond', { decision: 'decline', assessment: 'Fails the position filter and no video support.' }); assert.strictEqual(d.body.status, 'declined');
  assert.strictEqual((await post('/nominated/nope/respond', { decision: 'assess', assessment: 'x' })).status, 404); assert.strictEqual((await post('/nominated', { brief_id: 'nope', player_id: failing, club: 'X' })).status, 404); assert.strictEqual((await post('/nominated', { brief_id: brief, player_id: 'nope', club: 'X' })).status, 404);
  assert.strictEqual((await post('/nominated', { brief_id: brief, player_id: failing, club: '' })).status, 422); assert.strictEqual((await get('/nominated?brief_id=nope')).status, 404);
});
test('a passing nomination needs no reason and has no exception; unknown data is not a fail', async () => {
  const a = (await get('/nominated')).body, brief = 'b_nomsyn_t_demo', spec = JSON.parse(q.get('SELECT spec FROM brief_versions WHERE brief_id=?', brief).spec);
  const free = q.all("SELECT * FROM players WHERE position='CB' AND id LIKE 'p\\_%' ESCAPE '\\' AND id NOT IN (SELECT player_id FROM nominations) ORDER BY id").find(p => { const f = N.evaluateFilters(spec, p, new Date().toISOString()); return N.summarise(f).verdict === 'pass'; });
  assert.ok(free, 'a passing candidate exists'); const r = await post('/nominated', { brief_id: brief, player_id: free.id, club: 'Club Pass FC' }); assert.strictEqual(r.status, 200); assert.strictEqual(r.body.search_result.verdict, 'pass'); assert.strictEqual(r.body.exception, null);
  q.run("UPDATE players SET wage_eur=NULL WHERE id=?", free.id); const again = (await get('/nominated')).body.nominations.find(x => x.id === r.body.id); assert.strictEqual(again.filters.find(f => f.key === 'wage_ceiling_eur').status, 'unknown'); assert.strictEqual(again.search_result.verdict, 'unknown'); assert.deepStrictEqual(again.search_result.failed, []);
});
test('real tenant (t_open): honest empty state, no sample written, no briefs invented', async () => {
  q.run("INSERT OR IGNORE INTO tenants(id,name,is_synthetic) VALUES('t_open','Open real data (t_open)',0)"); q.run("INSERT INTO users VALUES('u_open','t_open','Open analyst','analyst')");
  assert.strictEqual(N.ensure('t_open').skipped, true);
  const r = await get('/nominated', 'u_open'); assert.strictEqual(r.status, 200); assert.strictEqual(r.body.is_synthetic, false); assert.strictEqual(r.body.label, null); assert.strictEqual(r.body.empty, true); assert.match(r.body.empty_note, /No nominations/); assert.deepStrictEqual(r.body.nominations, []); assert.deepStrictEqual(r.body.briefs, []);
  assert.strictEqual(r.body.cadence.overall.abstain, true); assert.match(r.body.cadence.overall.reason, /at least 3/); assert.deepStrictEqual(r.body.cadence.by_club, []);
  assert.strictEqual(q.get("SELECT COUNT(*) n FROM nominations WHERE tenant_id='t_open'").n, 0); assert.strictEqual(q.get("SELECT COUNT(*) n FROM briefs WHERE tenant_id='t_open'").n, 0);
  assert.strictEqual((await post('/nominated', { brief_id: 'b_nomsyn_t_demo', player_id: 'p_001', club: 'X', reason: 'y' }, 'u_open')).status, 404, 'no cross-tenant nomination');
});

// ---------- review fixes ----------
test('POST input types: brief_id and player_id must be strings (422), not a crash', async () => {
  for (const b of [{ brief_id: 5, player_id: 'p_001', club: 'X' }, { brief_id: { a: 1 }, player_id: 'p_001', club: 'X' }, { brief_id: 'b_nomsyn_t_demo', player_id: ['p_001'], club: 'X' }, { brief_id: 'b_nomsyn_t_demo', player_id: 12, club: 'X' }, { brief_id: 'b_nomsyn_t_demo', club: 'X' }, { player_id: 'p_001', club: 'X' }])
    assert.strictEqual((await post('/nominated', b)).status, 422, JSON.stringify(b));
});
test('club names are normalised: trim, collapsed spaces, case-insensitive uniqueness (also for Greek letters)', async () => {
  const brief = 'b_nomsyn_t_demo', pid = q.get("SELECT id FROM players WHERE tenant_id='t_demo' ORDER BY id LIMIT 1 OFFSET 41").id;
  const a = await post('/nominated', { brief_id: brief, player_id: pid, club: '  Club   Norm  FC ', reason: 'Normalisation test.' }); assert.strictEqual(a.status, 200); assert.strictEqual(a.body.club, 'Club Norm FC'); assert.strictEqual(q.get('SELECT club_key FROM nominations WHERE id=?', a.body.id).club_key, 'club norm fc');
  for (const club of ['club norm fc', 'CLUB NORM FC', ' club  NORM fc  ']) assert.strictEqual((await post('/nominated', { brief_id: brief, player_id: pid, club, reason: 'dup' })).status, 409, club);
  const g = await post('/nominated', { brief_id: brief, player_id: pid, club: 'Ομάδα Άλφα', reason: 'Greek name.' }); assert.strictEqual(g.status, 200); assert.strictEqual((await post('/nominated', { brief_id: brief, player_id: pid, club: 'ΟΜΆΔΑ ΆΛΦΑ', reason: 'dup' })).status, 409);
  assert.throws(() => q.run("INSERT INTO nominations(id,tenant_id,brief_id,brief_version,player_id,club,club_reason,nominated_by,nominated_at,is_synthetic,club_key) VALUES('x','t_demo',?,1,?,'Club Norm FC 2','r','u_an','2026-01-01T00:00:00.000Z',0,'club norm fc')", brief, pid), /UNIQUE/, 'the database index backs the code check');
});
test('admin (no player.view): player name and current club are hidden, id and position stay', async () => {
  const adm = (await get('/nominated', 'u_ad')).body; assert.ok(adm.nominations.length > 0); assert.ok(adm.nominations.every(n => n.player.name === null && n.player.current_club === null && n.player.name_hidden === true && n.player.id));
  const names = q.all("SELECT name FROM players WHERE tenant_id='t_demo'").map(p => p.name), txt = JSON.stringify(adm.nominations); assert.ok(!names.some(n => txt.includes(n)));
  const an = (await get('/nominated')).body.nominations[0]; assert.ok(an.player.name); assert.strictEqual(an.player.name_hidden, false);
});
test('caps and paging: nomination cap gives 429; list limit/offset default 200, max 500; truncated flag; cadence covers all', async () => {
  const brief = 'b_nomsyn_t_demo', n = q.get("SELECT COUNT(*) n FROM nominations WHERE tenant_id='t_demo'").n, pid = q.get("SELECT id FROM players WHERE tenant_id='t_demo' ORDER BY id LIMIT 1 OFFSET 42").id; process.env.PYTHIA_CAP_NOMINATED = String(n);
  try { assert.strictEqual((await post('/nominated', { brief_id: brief, player_id: pid, club: 'Cap FC', reason: 'x' })).status, 429); assert.strictEqual(q.get("SELECT COUNT(*) n FROM nominations WHERE tenant_id='t_demo'").n, n); } finally { delete process.env.PYTHIA_CAP_NOMINATED; }
  const all = (await get('/nominated')).body; assert.strictEqual(all.limit, 200); assert.strictEqual(all.total, n); assert.strictEqual(all.truncated, false);
  const p1 = (await get('/nominated?limit=5')).body; assert.strictEqual(p1.nominations.length, 5); assert.strictEqual(p1.truncated, true); assert.strictEqual(p1.cadence.overall.responded, all.cadence.overall.responded);
  const p2 = (await get('/nominated?limit=5&offset=5')).body; assert.ok(!p2.nominations.some(x => p1.nominations.find(y => y.id === x.id)));
  assert.strictEqual((await get('/nominated?limit=9999')).body.limit, 500); assert.strictEqual((await get('/nominated?limit=x')).status, 422); assert.strictEqual((await get('/nominated?offset=-1')).status, 422);
});

test('SR-2 for nominations: a minor shows initials only unless the role has minor.view', async () => {
  const n = (await get('/nominated', 'u_an')).body.nominations[0], pid = n.player.id, full = n.player.name;
  q.run('UPDATE players SET minor=1 WHERE id=?', pid);
  try {
    const an = (await get('/nominated', 'u_an')).body, a = an.nominations.find(x => x.player.id === pid); assert.strictEqual(a.player.name, auth.initials(full)); assert.strictEqual(a.player.name_initials_only, true);
    assert.ok(!JSON.stringify(an).includes('"' + full + '"'), 'neither the list nor the picker carries the full name');
    const hc = (await get('/nominated', 'u_hc')).body.nominations.find(x => x.player.id === pid); assert.strictEqual(hc.player.name, auth.initials(full));
    assert.strictEqual((await get('/nominated', 'u_sd')).body.nominations.find(x => x.player.id === pid).player.name, full);
  } finally { q.run('UPDATE players SET minor=0 WHERE id=?', pid); }
});
