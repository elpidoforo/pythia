'use strict';
const test = require('node:test'); const assert = require('node:assert');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-ta-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db');
const { server } = require('../server'); const audit = require('../lib/audit'); const { q } = require('../lib/db');
let base; test.before(() => new Promise(r => server.listen(0, () => { base = `http://localhost:${server.address().port}/api`; r(); })));
test.after(() => server.close());
const call = async (p, o = {}, user = 'u_an') => { const r = await fetch(base + p, { method: o.method || (o.body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', 'x-pythia-user': user }, body: o.body ? JSON.stringify(o.body) : undefined }); return { status: r.status, body: await r.json() }; };
const M = (w) => ['m_prog_passes', 'm_aerials_won', 'm_def_actions', 'm_final_third_passes', 'm_av90'].map((key, i) => ({ key, direction: 'higher', weight: w[i] ?? 0 }));

test('seed is once-only and labelled synthetic', async () => {
  const profs = (await call('/roleprofiles')).body; assert.strictEqual(profs.length, 1); assert.strictEqual(profs[0].is_synthetic, true); assert.match(profs[0].name, /Synthetic sample/); assert.strictEqual(profs[0].evidence_label, 'proposed for our product');
  const n = q.get('SELECT COUNT(*) AS n FROM opp_observations').n, c = q.get('SELECT COUNT(*) AS n FROM coach_observations').n;
  require('../modules/65_roleprofiles').register({ get() {}, post() {}, del() {} }); require('../modules/66_opposition').register({ get() {}, post() {}, del() {} }); require('../modules/67_coachevidence').register({ get() {}, post() {}, del() {} });
  assert.strictEqual(q.get('SELECT COUNT(*) AS n FROM rp_profiles').n, 1); assert.strictEqual(q.get('SELECT COUNT(*) AS n FROM opp_observations').n, n); assert.strictEqual(q.get('SELECT COUNT(*) AS n FROM coach_observations').n, c);
});
test('role profile ranking: weighted z, threshold and missing metrics are insufficient, never zero', async () => {
  q.run("UPDATE player_seasons SET m_aerials_won=NULL WHERE player_id='p_001' AND season='2025/26'");
  q.run("UPDATE player_seasons SET minutes=100, m_prog_passes=99 WHERE player_id='p_002' AND season='2025/26'");
  const r = (await call('/roleprofiles/preview', { body: { metrics: M([50, 50, 0, 0, 0]), min_minutes: 900 } })).body;
  assert.strictEqual(r.evidence_label, 'proposed for our product'); assert.strictEqual(r.is_synthetic, true);
  const ins = Object.fromEntries(r.insufficient.map(x => [x.player_id, x]));
  assert.ok(ins.p_001.reasons[0].includes('missing metric: m_aerials_won')); assert.ok(ins.p_002.reasons[0].includes('below'));
  assert.ok(!r.ranked.find(x => ['p_001', 'p_002'].includes(x.player_id)), 'insufficient players are not scored');
  for (let i = 1; i < r.ranked.length; i++) assert.ok(r.ranked[i - 1].score >= r.ranked[i].score);
  const top = r.ranked[0]; assert.ok(Math.abs(top.score - (top.z.m_prog_passes + top.z.m_aerials_won) / 2) < 0.01);
  // a metric with weight 0 is not required: p_001 becomes scorable when aerials weight is 0
  const r2 = (await call('/roleprofiles/preview', { body: { metrics: M([100]), min_minutes: 900 } })).body; assert.ok(r2.ranked.find(x => x.player_id === 'p_001'));
  // direction lower flips the sign
  const lo = (await call('/roleprofiles/preview', { body: { metrics: [{ key: 'm_prog_passes', direction: 'lower', weight: 10 }], min_minutes: 900 } })).body;
  const hi = (await call('/roleprofiles/preview', { body: { metrics: [{ key: 'm_prog_passes', direction: 'higher', weight: 10 }], min_minutes: 900 } })).body;
  assert.strictEqual(lo.ranked[0].player_id, hi.ranked[hi.ranked.length - 1].player_id);
});
test('ranking abstains when the eligible pool is tiny', async () => {
  const r = (await call('/roleprofiles/preview', { body: { metrics: M([100]), min_minutes: 4000 } })).body; assert.strictEqual(r.abstain, true); assert.strictEqual(r.ranked.length, 0); assert.match(r.abstain_reason, /needed/);
});
test('role profile validation, versioning, lock and audit', async () => {
  assert.strictEqual((await call('/roleprofiles/preview', { body: { metrics: M([0]) } })).status, 422);
  assert.strictEqual((await call('/roleprofiles', { body: { name: 'X', metrics: [{ key: 'bogus', weight: 5 }] } })).status, 422);
  const p = (await call('/roleprofiles', { body: { name: 'Stopper', metrics: M([0, 60, 40]), min_minutes: 900 } })).body; assert.strictEqual(p.current.status, 'draft');
  const l = (await call(`/roleprofiles/${p.id}/lock`, { body: {} }, 'u_sd')).body; assert.strictEqual(l.current.status, 'locked'); assert.ok(l.current.lock_hash);
  assert.strictEqual((await call(`/roleprofiles/${p.id}/lock`, { body: {} }, 'u_sd')).status, 409);
  const e = (await call(`/roleprofiles/${p.id}/edit`, { body: { metrics: M([0, 10, 90]), min_minutes: 1200 } })).body;
  assert.strictEqual(e.versions.length, 2); assert.strictEqual(e.versions[0].status, 'locked'); assert.strictEqual(e.versions[0].metrics[1].weight, 60); assert.strictEqual(e.versions[1].min_minutes, 1200);
  const rk1 = (await call(`/roleprofiles/${p.id}/rank?version=1`)).body, rk2 = (await call(`/roleprofiles/${p.id}/rank?version=2`)).body; assert.strictEqual(rk1.min_minutes, 900); assert.strictEqual(rk2.min_minutes, 1200);
  assert.ok(q.all("SELECT action FROM audit WHERE entity_id=?", p.id).map(a => a.action).join().includes('roleprofile.lock'));
});
test('role profile permissions', async () => {
  assert.strictEqual((await call('/roleprofiles', { body: { name: 'N', metrics: M([10]) } }, 'u_s1')).status, 403);
  assert.strictEqual((await call('/roleprofiles', {}, 'u_s1')).status, 200);
  const id = (await call('/roleprofiles')).body[0].id; assert.strictEqual((await call(`/roleprofiles/${id}/lock`, { body: {} }, 'u_an')).status === 403, true, 'analyst cannot lock');
  assert.strictEqual((await call('/roleprofiles', {}, 'u_ad')).status, 403);
});
test('opposition pack: verified first, unverified flagged, lineup not estimated', async () => {
  const pk = (await call('/opposition/opp_x/pack')).body;
  assert.strictEqual(pk.built_only_from, 'analyst-entered observations'); assert.strictEqual(pk.lineup_likelihood.status, 'not estimated'); assert.strictEqual(pk.lineup_likelihood.estimate, null); assert.ok(pk.lineup_likelihood.reason.length > 20);
  assert.ok(pk.patterns.verified.every(o => o.verified)); assert.ok(pk.patterns.unverified.every(o => !o.verified && /UNVERIFIED/.test(o.flag))); assert.strictEqual(pk.counts.total, pk.counts.verified + pk.counts.unverified);
  const zsum = Object.values(pk.zones).reduce((a, z) => a + z.verified + z.unverified, 0); assert.strictEqual(zsum, [...pk.patterns.verified, ...pk.patterns.unverified].reduce((a, o) => a + o.zones.length, 0));
});
test('opposition observations need labels, match ref, valid zones; verify needs a clip', async () => {
  const ok = { pattern: 'Switches play quickly', phase: 'build-up', zones: ['def-left'], match_ref: 'SYN-M9', evidence_label: 'proposed for our product' };
  assert.strictEqual((await call('/opposition/opp_y/observations', { body: { ...ok, evidence_label: 'rumour' } })).status, 422);
  assert.strictEqual((await call('/opposition/opp_y/observations', { body: { ...ok, zones: ['moon'] } })).status, 422);
  assert.strictEqual((await call('/opposition/opp_y/observations', { body: { ...ok, match_ref: '' } })).status, 422);
  assert.strictEqual((await call('/opposition/opp_y/observations', { body: ok }, 'u_s1')).status, 403);
  const a = (await call('/opposition/opp_y/observations', { body: ok })).body; assert.strictEqual(a.verified, false);
  assert.strictEqual((await call(`/opposition/observations/${a.id}/verify`, { body: { verified: true } })).status, 422);
  const b = (await call('/opposition/opp_y/observations', { body: { ...ok, clip_ref: 'SYN-clip-9' } })).body;
  assert.strictEqual((await call(`/opposition/observations/${b.id}/verify`, { body: { verified: true } })).status, 200);
  const pk = (await call('/opposition/opp_y/pack')).body; assert.ok(pk.patterns.verified.find(o => o.id === b.id)); assert.ok(pk.patterns.unverified.find(o => o.id === a.id));
  assert.strictEqual((await call('/opposition/opp_y/fields', { body: { key: 'free_kick', value: 'Short routine', evidence_label: 'nonsense' } })).status, 422);
  assert.strictEqual((await call('/opposition/opp_y/fields', { body: { key: 'free_kick', value: 'Short routine', evidence_label: 'unknown' } })).status, 200);
  assert.strictEqual((await call('/opposition/opp_y/pack')).body.fields.free_kick.evidence_label, 'unknown');
  assert.strictEqual((await call(`/opposition/observations/${a.id}`, { method: 'DELETE' })).status, 200);
});
test('coach evidence: score only with two independent sources; unknown labels and duplicate sources do not count; no verdict', async () => {
  const c = (await call('/coach-evidence', { body: { name: 'Coach Z', kind: 'candidate' } })).body.coach.id;
  const obs = (criterion, source_ref, label = 'proposed for our product', rating = 4) => call(`/coach-evidence/${c}/observations`, { body: { criterion, observation: 'seen', evidence_label: label, source_ref, rating } });
  const get = async (k) => (await call(`/coach-evidence/${c}`)).body.criteria.find(x => x.key === k);
  assert.strictEqual((await obs('pressing', '')).status, 422); assert.strictEqual((await obs('pressing', 'm1', 'rumour')).status, 422); assert.strictEqual((await obs('pressing', 'm1', 'unknown', 9)).status, 422); assert.strictEqual((await obs('bogus', 'm1')).status, 422);
  await obs('pressing', 'M1'); let k = await get('pressing'); assert.strictEqual(k.score, 'insufficient'); assert.strictEqual(k.independent_sources, 1);
  await obs('pressing', ' m1 '); k = await get('pressing'); assert.strictEqual(k.score, 'insufficient', 'same source counted once');
  await obs('pressing', 'M2', 'unknown', 5); k = await get('pressing'); assert.strictEqual(k.score, 'insufficient', 'unknown label does not count');
  await obs('pressing', 'M3', 'club-confirmed', 2); k = await get('pressing'); assert.strictEqual(k.score, 3); assert.strictEqual(k.independent_sources, 2); assert.strictEqual(k.evidence_strength, 0.5);
  await obs('youth_minutes', 'r1', 'club-confirmed', null); await obs('youth_minutes', 'r2', 'club-confirmed', null); k = await get('youth_minutes'); assert.strictEqual(k.score, 'insufficient'); assert.match(k.insufficient_reason, /rating/);
  const sheet = (await call(`/coach-evidence/${c}`)).body; assert.strictEqual(sheet.verdict, null); assert.match(sheet.verdict_note, /No automated verdict/);
  assert.strictEqual((await call(`/coach-evidence/${c}/observations`, { body: {} }, 'u_s1')).status, 403);
});
test('coach comparison and seed labelling', async () => {
  const cmp = (await call('/coach-evidence/compare?a=coach_a&b=coach_b')).body; assert.strictEqual(cmp.verdict, null); assert.strictEqual(cmp.a.is_synthetic, true);
  assert.strictEqual(cmp.a.criteria.find(c => c.key === 'build_up_style').score, 4); assert.strictEqual(cmp.b.criteria.find(c => c.key === 'build_up_style').score, 2.5);
  assert.strictEqual(cmp.a.criteria.find(c => c.key === 'youth_minutes').score, 'insufficient');
  assert.strictEqual((await call('/coach-evidence/compare?a=coach_a')).status, 400);
});
test('all writes are audited and the chain stays intact', async () => {
  const acts = new Set(q.all("SELECT action FROM audit WHERE tenant_id='t_demo'").map(a => a.action));
  for (const a of ['roleprofile.create', 'roleprofile.lock', 'roleprofile.edit', 'opposition.observe', 'opposition.verify', 'opposition.field', 'opposition.delete_observation', 'coach.create', 'coach.observe']) assert.ok(acts.has(a), a);
  assert.strictEqual(audit.verify('t_demo').ok, true);
});
