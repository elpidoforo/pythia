'use strict';
const test = require('node:test'); const assert = require('node:assert');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-dr-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db');
const { server } = require('../server'); const audit = require('../lib/audit'); const { q } = require('../lib/db'); const dr = require('../modules/77_decisionroom');
let base; test.before(() => new Promise(r => server.listen(0, () => { base = `http://localhost:${server.address().port}/api`; r(); })));
test.after(() => server.close());
const call = async (p, o = {}, user = 'u_sd') => { const r = await fetch(base + p, { method: o.method || (o.body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', 'x-pythia-user': user }, body: o.body ? JSON.stringify(o.body) : undefined }); return { status: r.status, body: await r.json() }; };
const rep = (seat, stance, extra = {}) => ({ seat, name: seat, stance, findings: extra.findings || [], missing: extra.missing || [], data: {} });
const seven = (st) => dr.SEATS.map((s, i) => rep(s, st[i] || 'support'));

test('chair rules: block => do_not_proceed, 2 concerns => hold, 1 concern => conditions, all support => proceed', () => {
  const blk = seven(['support', 'block']); blk[1].findings = [{ text: 'identity held', flag: 'block' }];
  const v = dr.chair(blk, {}); assert.strictEqual(v.recommendation, 'do_not_proceed'); assert.deepStrictEqual(v.rules_fired, ['R1']); assert.ok(v.reasons.some(r => /identity held/.test(r)));
  assert.strictEqual(dr.chair(seven(['concern', 'concern']), {}).recommendation, 'hold');
  assert.strictEqual(dr.chair(seven(['concern']), {}).recommendation, 'proceed_with_conditions');
  assert.strictEqual(dr.chair(seven([]), {}).recommendation, 'proceed');
  const withMissing = seven([]); withMissing[3].missing = ['wage unknown']; const m = dr.chair(withMissing, {}); assert.strictEqual(m.recommendation, 'proceed_with_conditions'); assert.deepStrictEqual(m.unresolved, ['finance: wage unknown']);
  assert.strictEqual(dr.chair(seven(['abstain', 'abstain', 'abstain', 'abstain']), {}).recommendation, 'hold');
  assert.strictEqual(dr.chair(seven(['abstain', 'abstain', 'abstain', 'abstain', 'block']), {}).recommendation, 'do_not_proceed'); // block outranks thin evidence
});

let brief, sess;
test('no result when data is missing: hold with unresolved items; unknown is never zero', async () => {
  brief = (await call('/briefs', { body: { title: 'CB test' } })).body; // no target, budget or wage ceiling
  q.run("INSERT INTO players VALUES('p_empty','t_demo','Player Empty','2000-01-01','CB','stopper','R','c_gr_k1',NULL,NULL,'unknown','unknown',0)");
  const r = await call('/decisionroom/sessions', { body: { brief_id: brief.id, player_id: 'p_empty' } }); assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.verdict.recommendation, 'hold'); assert.ok(r.body.verdict.unresolved.length >= 4);
  const seat = Object.fromEntries(r.body.seats.map(s => [s.seat, s]));
  for (const k of ['scouting', 'data', 'forecast', 'rights', 'medical']) { assert.strictEqual(seat[k].stance, 'abstain', k); assert.ok(seat[k].missing.length, k); }
  assert.strictEqual(seat.finance.data.wage_eur, null); assert.strictEqual(seat.finance.data.total_cost, 'unknown'); assert.ok(seat.finance.missing.some(m => /wage/i.test(m)));
  assert.ok(r.body.seats.every(s => ['support', 'concern', 'block', 'abstain'].includes(s.stance) && Array.isArray(s.findings) && Array.isArray(s.missing)));
  assert.ok(r.body.seats.flatMap(s => s.findings).every(f => f.text && f.evidence_ref && f.evidence_label));
});

test('full session on a demo player: seven seats, awaiting approval, numbers from code', async () => {
  await call(`/briefs/${brief.id}/edit`, { body: { spec: { success_target: 'A', budget_eur: 5e6, age_max: 30, wage_ceiling_eur: 100000 } } });
  await call(`/briefs/${brief.id}/lock`, { body: {} });
  await call(`/briefs/${brief.id}/scores`, { body: { player_id: 'p_001', score: 70 } }, 'u_s1'); await call(`/briefs/${brief.id}/scores`, { body: { player_id: 'p_001', score: 40 } }, 'u_s2');
  sess = (await call('/decisionroom/sessions', { body: { brief_id: brief.id, player_id: 'p_001' } })).body;
  assert.strictEqual(sess.seats.length, 7); assert.strictEqual(sess.verdict.status, 'awaiting_approval'); assert.strictEqual(sess.can_decide, true); assert.strictEqual(sess.is_synthetic, true);
  const sc = sess.seats.find(s => s.seat === 'scouting'); assert.strictEqual(sc.data.spread, 30); assert.strictEqual(sc.data.mean, 55); assert.strictEqual(sc.data.arbitration, 'open'); assert.strictEqual(sc.stance, 'concern');
  assert.ok(sess.seats.find(s => s.seat === 'forecast').findings.some(f => /Release gate NOT met/.test(f.text)));
  assert.match(sess.notice, /not an AI model/); assert.ok(sess.verdict.confidence_note.length > 20);
  const md = sess.seats.find(s => s.seat === 'medical'); assert.ok(md.findings[0].text.startsWith('Club-approved availability status only')); assert.ok(md.stance !== 'support' || md.findings.some(f => /Current status: available/.test(f.text)));
  const ext = (await call('/decisionroom/sessions', { body: { brief_id: brief.id, player_id: 'p_empty' } })).body.seats.find(s => s.seat === 'medical'); assert.strictEqual(ext.stance, 'abstain'); assert.ok(ext.missing.some(m => /external|not yet entered/.test(m)));
});

test('block rule end to end: restricted licence blocks, verdict is do_not_proceed', async () => {
  q.run("INSERT INTO sources VALUES('s_nocom','t_demo','No-commercial feed','licensed','licensed','no',0,NULL,'test')");
  q.run("UPDATE player_seasons SET source_id='s_nocom' WHERE player_id='p_002' AND tenant_id='t_demo'");
  const r = (await call('/decisionroom/sessions', { body: { brief_id: brief.id, player_id: 'p_002' } })).body;
  assert.strictEqual(r.seats.find(s => s.seat === 'rights').stance, 'block'); assert.strictEqual(r.verdict.recommendation, 'do_not_proceed');
  assert.ok(r.verdict.reasons.some(x => /Rights \(block\)/.test(x)));
});

test('finance: fee range vs ceiling; unknown wage stays unknown', async () => {
  const tight = (await call('/briefs', { body: { title: 'tight', budget_eur: 1000 } })).body;
  const r = (await call('/decisionroom/sessions', { body: { brief_id: tight.id, player_id: 'p_003' } })).body, f = r.seats.find(s => s.seat === 'finance');
  assert.strictEqual(f.stance, 'block'); assert.ok(f.data.market_range_eur.low > 1000);
  const p = q.get("SELECT wage_eur FROM players WHERE id='p_003'"); if (p.wage_eur == null) assert.ok(f.missing.some(m => /wage/i.test(m)));
});

test('awaiting approval; decisions need a reason and decision.write; one decision only', async () => {
  const id = sess.session.id;
  assert.strictEqual((await call(`/decisionroom/sessions/${id}/approve`, { body: { reason: 'ok' } }, 'u_an')).status, 403);
  assert.strictEqual((await call(`/decisionroom/sessions/${id}/approve`, { body: { reason: 'ok' } }, 'u_hc')).status, 403);
  assert.strictEqual((await call(`/decisionroom/sessions/${id}/approve`, { body: {} })).status, 422);
  assert.strictEqual((await call(`/decisionroom/sessions/${id}/approve`, { body: { reason: '   ' } })).status, 422);
  assert.strictEqual((await call(`/decisionroom/sessions/${id}`)).body.verdict.status, 'awaiting_approval');
  assert.strictEqual((await call(`/decisionroom/sessions/${id}`, {}, 'u_an')).body.can_decide, false);
  const ap = (await call(`/decisionroom/sessions/${id}/approve`, { body: { reason: 'Reviewed all seats; accept hold-with-conditions.' } })).body;
  assert.strictEqual(ap.verdict.status, 'approved'); assert.strictEqual(ap.verdict.decided_by, 'u_sd'); assert.strictEqual(ap.history.length, 2); assert.strictEqual(ap.history[0].status, 'awaiting_approval');
  assert.strictEqual((await call(`/decisionroom/sessions/${id}/reject`, { body: { reason: 'again' } })).status, 409);
});

test('override needs a reason and a different recommendation; it is recorded in the audit chain', async () => {
  const r = (await call('/decisionroom/sessions', { body: { brief_id: brief.id, player_id: 'p_002' } })).body, id = r.session.id; assert.strictEqual(r.verdict.recommendation, 'do_not_proceed');
  assert.strictEqual((await call(`/decisionroom/sessions/${id}/override`, { body: { recommendation: 'proceed_with_conditions' } })).status, 422);
  assert.strictEqual((await call(`/decisionroom/sessions/${id}/override`, { body: { reason: 'x' } })).status, 422);
  assert.strictEqual((await call(`/decisionroom/sessions/${id}/override`, { body: { reason: 'same', recommendation: 'do_not_proceed' } })).status, 422);
  assert.strictEqual((await call(`/decisionroom/sessions/${id}/override`, { body: { reason: 'nope', recommendation: 'proceed' } }, 'u_an')).status, 403);
  const o = (await call(`/decisionroom/sessions/${id}/override`, { body: { reason: 'Licence for this feed was renewed in writing; evidence on file.', recommendation: 'proceed_with_conditions' } })).body;
  assert.strictEqual(o.verdict.status, 'overridden'); assert.strictEqual(o.verdict.recommendation, 'do_not_proceed'); assert.strictEqual(o.verdict.final_recommendation, 'proceed_with_conditions');
  const a = q.get("SELECT * FROM audit WHERE action='decisionroom.override' ORDER BY seq DESC LIMIT 1"); assert.ok(a); assert.match(a.payload, /Licence for this feed/); assert.match(a.payload, /do_not_proceed/);
  const rj = (await call('/decisionroom/sessions', { body: { brief_id: brief.id, player_id: 'p_001' } })).body;
  assert.strictEqual((await call(`/decisionroom/sessions/${rj.session.id}/reject`, { body: { reason: 'Scouts disagree; revisit.' } })).body.verdict.status, 'rejected');
});

test('roles, listing, demo run, audit chain intact', async () => {
  assert.strictEqual((await call('/decisionroom/sessions', {}, 'u_s1')).status, 403);
  assert.strictEqual((await call('/decisionroom/sessions', { body: { brief_id: brief.id, player_id: 'p_001' } }, 'u_hc')).status, 403);
  assert.strictEqual((await call('/decisionroom/sessions', { body: { player_id: 'p_001' } })).status, 400);
  assert.strictEqual((await call('/decisionroom/sessions', { body: { brief_id: brief.id, player_id: 'nope' } })).status, 404);
  assert.strictEqual((await call('/decisionroom/sessions', { body: { brief_id: brief.id, player_id: 'p_001', club_id: 'nope' } })).status, 404);
  const d = await call('/decisionroom/demo', { body: {} }, 'u_an'); assert.strictEqual(d.status, 200); assert.strictEqual(d.body.verdict.status, 'awaiting_approval'); assert.strictEqual(d.body.is_synthetic, true);
  const l = (await call('/decisionroom/sessions')).body; assert.ok(l.sessions.length >= 6); assert.strictEqual(l.rules.length, 6);
  assert.ok(q.get("SELECT COUNT(*) AS n FROM audit WHERE action LIKE 'decisionroom.%'").n >= 10);
  assert.deepStrictEqual(audit.verify('t_demo'), { ok: true });
});
