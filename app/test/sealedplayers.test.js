'use strict';
// P6 sealed player shortlist. Synthetic workspace only: every player and club here is invented by the seed.
const test = require('node:test'); const assert = require('node:assert');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-sealed-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db');
const { server } = require('../server'); const { q } = require('../lib/db'); const S = require('../lib/sealedplayers'); const auth = require('../lib/auth');
let base; test.before(() => new Promise(r => server.listen(0, () => { base = `http://localhost:${server.address().port}/api`; r(); })));
test.after(() => server.close());
const call = async (p, o = {}, user = 'u_sd') => { const r = await fetch(base + p, { method: o.method || (o.body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', 'x-pythia-user': user }, body: o.body ? JSON.stringify(o.body) : undefined }); return { status: r.status, body: await r.json() }; };

test('permissions sealedplayers.view and .write exist in lib/auth.js for the right roles', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'auth.js'), 'utf8');
  for (const p of ['sealedplayers.view', 'sealedplayers.write']) assert.ok(src.includes(`'${p}'`), `${p} must be written in lib/auth.js`);
  assert.ok(auth.PERMS.sporting_director.includes('sealedplayers.view') && auth.PERMS.sporting_director.includes('sealedplayers.write'));
  assert.ok(auth.PERMS.analyst.includes('sealedplayers.view') && auth.PERMS.analyst.includes('sealedplayers.write'));
  assert.ok(auth.PERMS.head_coach.includes('sealedplayers.view') && !auth.PERMS.head_coach.includes('sealedplayers.write'));
  assert.ok(auth.PERMS.admin.includes('sealedplayers.view') && !auth.PERMS.admin.includes('sealedplayers.write'));
  assert.ok(!auth.PERMS.scout.some(p => p.startsWith('sealedplayers.')));
});

test('pure comparison: prelist A,B and final B,C gives one overlap and one new name C', () => {
  const players = [{ id: 'A', name: 'Alpha Test' }, { id: 'B', name: 'Beta Test' }, { id: 'C', name: 'Gamma Test' }];
  const entries = [{ name: 'alpha test' }, { name: 'BETA  test' }].map((e, i) => ({ pos: i + 1, entered_name: e.name, ...S.resolveEntry(e, players) }));
  const c = S.compare(entries, ['B', 'C']);
  assert.deepStrictEqual(c.existing, ['B']); assert.deepStrictEqual(c.introduced, ['C']); assert.deepStrictEqual(c.dropped, ['A']); assert.strictEqual(c.counts.unresolved, 0); assert.strictEqual(c.introduced_may_include_unresolved, false);
});
test('matching is exact: accents and case fold, ambiguous and unmatched stay unresolved, a wrong id never falls back to the name', () => {
  const players = [{ id: 'g1', name: 'Νίκος Παπάς' }, { id: 'x1', name: 'Same Name' }, { id: 'x2', name: 'same  name' }];
  assert.strictEqual(S.resolveEntry({ name: 'ΝΙΚΟΣ ΠΑΠΑΣ' }, players).player_id, 'g1');
  assert.strictEqual(S.resolveEntry({ name: 'Same Name' }, players).resolution, 'ambiguous'); assert.deepStrictEqual(S.resolveEntry({ name: 'Same Name' }, players).candidates, ['x1', 'x2']);
  assert.strictEqual(S.resolveEntry({ name: 'Nobody Here' }, players).resolution, 'unmatched');
  assert.strictEqual(S.resolveEntry({ name: 'Νίκος Παπάς', player_id: 'nope' }, players).resolution, 'unmatched');
  const c = S.compare([{ pos: 1, resolution: 'ambiguous', player_id: null }, { pos: 2, resolution: 'player_id', player_id: 'g1' }], ['g1', 'x1']);
  assert.deepStrictEqual(c.existing, ['g1']); assert.deepStrictEqual(c.introduced, ['x1']); assert.strictEqual(c.counts.unresolved, 1); assert.strictEqual(c.introduced_may_include_unresolved, true); assert.strictEqual(c.dropped.length, 0);
});
test('csv escaping guards formulas and quotes', () => { assert.strictEqual(S.csvCell('=1+1'), "'=1+1"); assert.strictEqual(S.csvCell('a,"b"'), '"a,""b"""'); assert.strictEqual(S.csvCell(null), ''); });

// ---- API on the synthetic demo workspace ----
let pa, pb, pc, pd; const BRIEF = 'b_p6_test';
test('setup: a locked brief with a funnel of B and C and sealing before any shortlist activity', () => {
  const ps = q.all("SELECT id FROM players WHERE tenant_id='t_demo' AND id LIKE 'p\\_%' ESCAPE '\\' AND minor=0 ORDER BY id LIMIT 4").map(r => r.id); [pa, pb, pc, pd] = ps; assert.strictEqual(ps.length, 4);
  q.run('INSERT INTO briefs VALUES(?,?,?,?,?,?)', BRIEF, 't_demo', 'P6 test brief (synthetic)', 'CB', 'system', '2026-11-01T09:00:00.000Z');
  q.run('INSERT INTO brief_versions VALUES(?,?,?,?,?,?,?,?,?)', 'bv_p6', BRIEF, 't_demo', 1, JSON.stringify({ role: 'CB', budget_eur: 1, age_max: 30, success_target: 'A' }), 'locked', '2026-11-01T09:00:00.000Z', 'h', '2026-11-01T09:00:00.000Z');
});
test('sealing needs a locked brief, a source note and the write permission', async () => {
  const name = (id) => q.get('SELECT name FROM players WHERE id=?', id).name;
  assert.strictEqual((await call('/briefs/b_nope/sealed-players', { body: { entries: [{ name: 'x' }], source_note: 'club list' } })).status, 404);
  const draft = (await call('/briefs', { body: { title: 'draft only', role: 'CB' } })).body;
  assert.strictEqual((await call(`/briefs/${draft.id}/sealed-players`, { body: { entries: [{ name: 'x' }], source_note: 'club list May' } })).status, 409);
  assert.strictEqual((await call(`/briefs/${BRIEF}/sealed-players`, { body: { entries: [{ name: name(pa) }] } })).status, 422, 'source note required');
  assert.strictEqual((await call(`/briefs/${BRIEF}/sealed-players`, { body: { entries: [], source_note: 'club list May' } })).status, 422);
  assert.strictEqual((await call(`/briefs/${BRIEF}/sealed-players`, { body: { entries: [{ name: name(pa) }], source_note: 'club list May' } }, 'u_hc')).status, 403);
  assert.strictEqual((await call(`/briefs/${BRIEF}/sealed-players`, { body: { entries: [{ name: name(pa) }], source_note: 'club list May' } }, 'u_ad')).status, 403);
});
test('acceptance: club prelists A and B, final is B and C => 1 overlap, 1 new (C); unmatched kept apart; version 2 preserves version 1', async () => {
  const name = (id) => q.get('SELECT name FROM players WHERE id=?', id).name;
  const r1 = await call(`/briefs/${BRIEF}/sealed-players`, { body: { entries: [{ name: name(pa).toUpperCase() }, { player_id: pb }, { name: 'Invented Unmatched Person' }], source_note: 'Club statement, list dated 2026-10-30 (test)' } });
  assert.strictEqual(r1.status, 200); assert.strictEqual(r1.body.version, 1); assert.strictEqual(r1.body.unresolved, 1); assert.deepStrictEqual(r1.body.resolutions, ['exact_name', 'player_id', 'unmatched']);
  const fx = (p, st) => q.run('INSERT INTO funnel VALUES(?,?,?,?,?,?,?)', 'f_' + p, BRIEF, 't_demo', p, st, 'u_an', new Date().toISOString());
  fx(pb, 'shortlist'); fx(pc, 'shortlist'); fx(pd, 'rejected');
  const d = (await call(`/briefs/${BRIEF}/sealed-players`)).body, c = d.comparison;
  assert.strictEqual(c.counts.existing, 1); assert.strictEqual(c.counts.introduced, 1); assert.strictEqual(c.existing[0].player_id, pb); assert.strictEqual(c.introduced[0].player_id, pc);
  assert.strictEqual(c.dropped.length, 1); assert.strictEqual(c.dropped[0].player_id, pa); assert.strictEqual(c.unresolved.length, 1); assert.strictEqual(c.unresolved[0].entered_name, 'Invented Unmatched Person');
  assert.strictEqual(c.introduced_may_include_unresolved, true); assert.strictEqual(c.introduced[0].viewing.state, 'not_recorded');
  assert.strictEqual(c.sealed_after_shortlist_activity, false, 'sealed before any funnel or decision row existed... then funnel rows were added after');
  // a second seal is a new version; version 1 is unchanged and still readable
  const r2 = await call(`/briefs/${BRIEF}/sealed-players`, { body: { entries: [{ player_id: pb }, { player_id: pc }], source_note: 'Club correction, list dated 2026-11-02 (test)' } });
  assert.strictEqual(r2.body.version, 2);
  const v1 = (await call(`/briefs/${BRIEF}/sealed-players?version=1`)).body; assert.strictEqual(v1.comparison.version, 1); assert.strictEqual(v1.comparison.counts.sealed_entries, 3); assert.strictEqual(v1.versions.length, 2);
  assert.ok(v1.chain.every(x => x.chain_ok)); assert.strictEqual(v1.versions[1].prev_hash, v1.versions[0].list_hash);
  const v2 = (await call(`/briefs/${BRIEF}/sealed-players`)).body.comparison; assert.strictEqual(v2.counts.existing, 2); assert.strictEqual(v2.counts.introduced, 0); assert.strictEqual(v2.counts.unresolved, 0);
  assert.strictEqual((await call(`/briefs/${BRIEF}/sealed-players?version=9`)).status, 404);
});
test('stored versions are append-only and the supplier-club list route is untouched', async () => {
  assert.throws(() => q.run("UPDATE sealed_player_lists SET source_note='x'"), /append-only/); assert.throws(() => q.run('DELETE FROM sealed_player_entries'), /append-only/);
  const cl = await call(`/briefs/${BRIEF}/club-list`, { body: { clubs: ['c_cy1_k01'] } }); assert.strictEqual(cl.status, 200);
  assert.strictEqual(q.get('SELECT COUNT(*) AS n FROM sealed_player_lists WHERE brief_id=?', BRIEF).n, 2, 'the club list seal did not create a player list');
  assert.strictEqual(q.get('SELECT COUNT(*) AS n FROM club_lists WHERE brief_id=?', BRIEF).n, 1);
});
test('viewing: yes needs a linked existing record dated after the seal; nothing is invented; history is kept', async () => {
  // reset to the 3-entry version context: version 2 now contains C, so reseal a list without C to make C introduced again
  await call(`/briefs/${BRIEF}/sealed-players`, { body: { entries: [{ player_id: pa }, { player_id: pb }], source_note: 'Club list, third statement (test)' } });
  const c = (await call(`/briefs/${BRIEF}/sealed-players`)).body.comparison; assert.deepStrictEqual(c.introduced.map(x => x.player_id), [pc]);
  const url = `/briefs/${BRIEF}/sealed-players/viewings`;
  assert.strictEqual((await call(url, { body: { player_id: pb, prompted: 'no' } })).status, 422, 'not an introduced name');
  assert.strictEqual((await call(url, { body: { player_id: pc, prompted: 'yes' } })).status, 422, 'yes needs a record');
  assert.strictEqual((await call(url, { body: { player_id: pc, prompted: 'yes', refs: [{ kind: 'verdict', id: 'vv_made_up' }] } })).status, 422, 'a made-up record is refused');
  q.run('INSERT INTO video_verdicts VALUES(?,?,?,?,?,?,?,?)', 'vv_old', 't_demo', pc, 'clip-x', 'watch', 'test', 'u_s1', '2000-01-01T00:00:00.000Z');
  assert.strictEqual((await call(url, { body: { player_id: pc, prompted: 'yes', refs: [{ kind: 'verdict', id: 'vv_old' }] } })).status, 422, 'a record older than the seal cannot be a prompted viewing');
  q.run('INSERT INTO video_verdicts VALUES(?,?,?,?,?,?,?,?)', 'vv_new', 't_demo', pc, 'clip-y', 'watch', 'test', 'u_s1', new Date(Date.now() + 1000).toISOString());
  const cand = (await call(`/briefs/${BRIEF}/sealed-players`)).body.comparison.introduced[0]; assert.deepStrictEqual(cand.candidate_records.map(r => r.id), ['vv_new']); assert.strictEqual(cand.viewing.state, 'not_recorded');
  const ok = await call(url, { body: { player_id: pc, prompted: 'yes', refs: [{ kind: 'verdict', id: 'vv_new' }], note: 'test' } }); assert.strictEqual(ok.status, 200);
  assert.strictEqual((await call(url, { body: { player_id: pc, prompted: 'no' } })).status, 200, 'a later correction is a new row');
  const after = (await call(`/briefs/${BRIEF}/sealed-players`)).body.comparison; assert.strictEqual(after.introduced[0].viewing.state, 'no'); assert.strictEqual(after.introduced[0].viewing.history, 2); assert.strictEqual(after.viewings_recorded, 1);
  assert.strictEqual((await call(url, { body: { player_id: pc, prompted: 'no' } }, 'u_hc')).status, 403);
  assert.throws(() => q.run("UPDATE sealed_player_viewings SET note='x'"), /append-only/); assert.throws(() => q.run('DELETE FROM sealed_player_viewings'), /append-only/);
  assert.ok(q.get("SELECT 1 AS x FROM audit WHERE action='sealedplayers.viewing' AND tenant_id='t_demo'")); assert.ok(q.get("SELECT 1 AS x FROM audit WHERE action='sealedplayers.seal' AND tenant_id='t_demo'"));
});
test('export: CSV and JSON of existing, introduced, dropped and unresolved; admin gets no names; audited', async () => {
  const x = (await call(`/briefs/${BRIEF}/sealed-players/export?version=1`)).body;
  assert.deepStrictEqual(x.columns.slice(0, 3), ['version', 'sealed_at', 'status']); const st = x.rows.map(r => r.status).sort(); assert.deepStrictEqual(st, ['existing', 'introduced', 'sealed_not_on_final', 'unresolved']);
  assert.ok(x.csv.split('\r\n')[0].startsWith('version,sealed_at,status')); assert.strictEqual(x.csv.trim().split('\r\n').length, 5); assert.ok(x.names_included);
  assert.strictEqual(x.rows.find(r => r.status === 'unresolved').entered_name, 'Invented Unmatched Person');
  const adm = (await call(`/briefs/${BRIEF}/sealed-players/export?version=1`, {}, 'u_ad')).body;
  assert.strictEqual(adm.names_included, false); assert.ok(adm.rows.every(r => r.name === '' && r.entered_name === '')); assert.ok(adm.rows.filter(r => r.player_id).every(r => /^anon_/.test(r.player_id)));
  assert.ok(!JSON.stringify(adm).includes('Invented Unmatched Person'));
  assert.strictEqual((await call(`/briefs/${BRIEF}/sealed-players/export`, {}, 'u_hc')).status, 403, 'head coach has no export permission');
  assert.ok(q.get("SELECT 1 AS x FROM audit WHERE action='sealedplayers.export'"));
});
test('admin and head coach see the comparison; admin sees no names or typed text', async () => {
  const a = (await call(`/briefs/${BRIEF}/sealed-players?version=1`, {}, 'u_ad')); assert.strictEqual(a.status, 200);
  const s = JSON.stringify(a.body); assert.ok(!s.includes('Invented Unmatched Person')); assert.ok(a.body.comparison.existing.every(p => p.name === null && /^anon_/.test(p.player_id)));
  assert.strictEqual(a.body.comparison.counts.existing, 1);
  assert.strictEqual((await call(`/briefs/${BRIEF}/sealed-players`, {}, 'u_hc')).status, 200); assert.strictEqual((await call(`/briefs/${BRIEF}/sealed-players`, {}, 'u_s1')).status, 403);
});
test('a list sealed after shortlist activity is flagged; entry, version and user-day caps refuse with nothing written', async () => {
  const B2 = 'b_p6_late'; q.run('INSERT INTO briefs VALUES(?,?,?,?,?,?)', B2, 't_demo', 'late seal (synthetic)', 'CB', 'system', '2026-11-01T09:00:00.000Z');
  q.run('INSERT INTO brief_versions VALUES(?,?,?,?,?,?,?,?,?)', 'bv_p6b', B2, 't_demo', 1, '{}', 'locked', '2026-11-01T09:00:00.000Z', 'h', '2026-11-01T09:00:00.000Z');
  q.run('INSERT INTO funnel VALUES(?,?,?,?,?,?,?)', 'f_late', B2, 't_demo', pa, 'shortlist', 'u_an', '2020-01-01T00:00:00.000Z');
  assert.strictEqual((await call(`/briefs/${B2}/sealed-players`, { body: { entries: [{ player_id: pa }], source_note: 'late statement' } })).status, 200);
  assert.strictEqual((await call(`/briefs/${B2}/sealed-players`)).body.comparison.sealed_after_shortlist_activity, true);
  process.env.PYTHIA_CAP_SEALEDPLAYERS_ENTRIES = '1';
  assert.strictEqual((await call(`/briefs/${B2}/sealed-players`, { body: { entries: [{ player_id: pa }, { player_id: pb }], source_note: 'two entries' } })).status, 422); delete process.env.PYTHIA_CAP_SEALEDPLAYERS_ENTRIES;
  process.env.PYTHIA_CAP_SEALEDPLAYERS_VERSIONS = '1'; const n = q.get('SELECT COUNT(*) AS n FROM sealed_player_lists').n;
  assert.strictEqual((await call(`/briefs/${B2}/sealed-players`, { body: { entries: [{ player_id: pa }], source_note: 'over cap' } })).status, 429); assert.strictEqual(q.get('SELECT COUNT(*) AS n FROM sealed_player_lists').n, n); delete process.env.PYTHIA_CAP_SEALEDPLAYERS_VERSIONS;
  process.env.PYTHIA_CAP_SEALEDPLAYERS_USER_DAY = '0'; assert.strictEqual((await call(`/briefs/${B2}/sealed-players`, { body: { entries: [{ player_id: pa }], source_note: 'over day cap' } })).status, 429); delete process.env.PYTHIA_CAP_SEALEDPLAYERS_USER_DAY;
  assert.ok(q.all('SELECT tenant_id FROM sealed_player_lists').every(r => r.tenant_id === 't_demo'));
});
test('the synthetic sample exists, is labelled, and a real workspace starts empty', async () => {
  const idx = (await call('/sealedplayers')).body; assert.strictEqual(idx.is_synthetic, true); assert.match(idx.label, /Synthetic sample/);
  const syn = q.get("SELECT * FROM sealed_player_lists WHERE tenant_id='t_demo' AND is_synthetic=1"); assert.ok(syn); assert.match(syn.source_note, /Synthetic sample/);
  const c = (await call(`/briefs/${syn.brief_id}/sealed-players`)).body.comparison; assert.strictEqual(c.counts.existing, 2); assert.strictEqual(c.counts.introduced, 1); assert.strictEqual(c.counts.dropped, 1); assert.strictEqual(c.counts.unresolved, 1); assert.strictEqual(c.introduced[0].viewing.state, 'not_recorded');
  assert.ok(q.all('SELECT * FROM sealed_player_lists WHERE tenant_id<>?', 't_demo').length === 0);
  const col = require('../lib/collectors'); assert.strictEqual(col.ensure('sealedplayers_synth', 't_open').skipped, true);
});
