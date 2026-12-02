'use strict';
const test = require('node:test'); const assert = require('node:assert');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-as-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db');
const auth = require('../lib/auth');
const { server } = require('../server'); const { q } = require('../lib/db'); const audit = require('../lib/audit'); const A = require('../modules/87_assignments');
let base; test.before(() => new Promise(r => server.listen(0, () => { base = `http://localhost:${server.address().port}/api`; r(); })));
test.after(() => server.close());
const call = async (p, o = {}, user = 'u_an') => { const r = await fetch(base + p, { method: o.method || (o.body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', 'x-pythia-user': user }, body: o.body ? JSON.stringify(o.body) : undefined }); return { status: r.status, body: await r.json() }; };
const auditCount = (action) => q.get('SELECT COUNT(*) AS n FROM audit WHERE tenant_id=? AND action=?', 't_demo', action).n;

// ---------- pure computation ----------
test('overdue: due date before the clock on an active task; the stored status is kept and the boundary day is not late', () => {
  const t = (status, due) => ({ status, due_date: due });
  const e = A.effective(t('open', '2026-11-25'), '2026-12-01'); assert.strictEqual(e.status, 'overdue'); assert.strictEqual(e.base_status, 'open'); assert.strictEqual(e.days_overdue, 6); assert.strictEqual(e.overdue, true);
  assert.strictEqual(A.effective(t('in_progress', '2026-11-30'), '2026-12-01').days_overdue, 1);
  assert.strictEqual(A.effective(t('open', '2026-12-01'), '2026-12-01').overdue, false, 'due today is not overdue');
  assert.strictEqual(A.effective(t('open', '2026-12-02'), '2026-12-01').status, 'open');
  assert.strictEqual(A.effective(t('done', '2020-01-01'), '2026-12-01').overdue, false, 'done is never overdue');
  const h = A.effective(t('handed_over', '2026-11-25'), '2026-12-01'); assert.strictEqual(h.status, 'overdue'); assert.strictEqual(h.base_status, 'handed_over'); assert.strictEqual(h.days_overdue, 6, 'a handed-over task is active and can be overdue');
  assert.strictEqual(A.effective(t('open', '2026-02-28'), '2026-03-01').days_overdue, 1, 'month boundary');
});
test('unknown due date is unknown, not zero and not overdue; an unknown clock never produces overdue', () => {
  for (const due of [null, undefined, '', 'soon', '2026-13-40']) { const e = A.effective({ status: 'open', due_date: due }, '2026-12-01'); assert.strictEqual(e.due_known, false); assert.strictEqual(e.due_date, null); assert.strictEqual(e.days_overdue, null); assert.strictEqual(e.overdue, false); assert.strictEqual(e.status, 'open'); assert.strictEqual(e.overdue_unknown, true); }
  const e = A.effective({ status: 'open', due_date: '2020-01-01' }, null); assert.strictEqual(e.overdue, false); assert.strictEqual(e.clock_known, false); assert.strictEqual(e.overdue_unknown, true);
  assert.ok(A.validDate('2024-02-29') && !A.validDate('2026-02-29') && !A.validDate('2026-1-1'));
});
test('workload counts per owner come from code: overdue counted once, unknown due separate, zeros only for real zeros', () => {
  const tasks = [{ owner: 'a', status: 'open', due_date: '2026-11-01' }, { owner: 'a', status: 'open', due_date: '2026-12-30' }, { owner: 'a', status: 'in_progress', due_date: null }, { owner: 'a', status: 'done', due_date: null }, { owner: 'b', status: 'handed_over', due_date: '2026-11-01' }];
  const w = A.workload(tasks, '2026-12-01', ['a', 'b', 'c'], [{ from_owner: 'b' }, { from_owner: 'b' }]), by = Object.fromEntries(w.by_owner.map(r => [r.owner, r]));
  assert.deepStrictEqual([by.a.open, by.a.in_progress, by.a.overdue, by.a.done, by.a.active, by.a.total, by.a.due_unknown], [1, 1, 1, 1, 3, 4, 1]);
  assert.deepStrictEqual([by.b.handed_over, by.b.overdue, by.b.handed_out, by.b.active], [0, 1, 2, 1], 'a handed-over task past its due date is counted as overdue only, and as active'); assert.strictEqual(by.c.total, 0);
  assert.strictEqual(w.totals.total, 5); assert.strictEqual(w.totals.overdue, 2); assert.strictEqual(w.totals.due_unknown, 1);
  const nc = A.workload(tasks, null, ['a']); assert.strictEqual(nc.totals.overdue, 0, 'no clock: nothing is called overdue'); assert.strictEqual(nc.as_of, null);
});
test('uploadRights: restricted is shareable only when a linked source allows export; unknown means not allowed', () => {
  assert.strictEqual(A.uploadRights({ restricted: 0 }, null).allowed, true);
  assert.deepStrictEqual(['no_rights_source', false], [A.uploadRights({ restricted: 1, source_id: null }, null).code, A.uploadRights({ restricted: 1, source_id: null }, null).allowed]);
  assert.strictEqual(A.uploadRights({ restricted: 1, source_id: 's' }, null).code, 'rights_source_missing');
  assert.strictEqual(A.uploadRights({ restricted: 1, source_id: 's' }, { name: 'X', export_allowed: 0 }).allowed, false);
  assert.match(A.uploadRights({ restricted: 1, source_id: 's' }, { name: 'X', export_allowed: 1 }).reason, /allows sharing/);
});

// ---------- permissions ----------
test('permissions: sporting_director and analyst read and write; admin reads only; scout and head coach have no access', async () => {
  for (const role of ['sporting_director', 'analyst']) assert.ok(auth.PERMS[role].includes('assignments.view') && auth.PERMS[role].includes('assignments.write'));
  assert.ok(auth.PERMS.admin.includes('assignments.view') && !auth.PERMS.admin.includes('assignments.write'));
  for (const role of ['scout', 'head_coach']) assert.ok(!auth.PERMS[role].some(p => p.startsWith('assignments.')));
  for (const u of ['u_sd', 'u_an', 'u_ad']) assert.strictEqual((await call('/assignments/overview', {}, u)).status, 200, u);
  for (const u of ['u_s1', 'u_hc']) assert.strictEqual((await call('/assignments/overview', {}, u)).status, 403, u);
  const w = { owner: 'u_an', player_id: 'p_001' };
  assert.strictEqual((await call('/assignments', { body: w }, 'u_ad')).status, 403); assert.strictEqual((await call('/assignments', { body: w }, 'u_s1')).status, 403);
  assert.strictEqual((await call('/assignments/uploads', { body: { reference: 'x', restricted: true } }, 'u_ad')).status, 403);
  assert.strictEqual((await call('/assignments/asg_syn_01/handover', { body: { to_owner: 'u_sd' } }, 'u_ad')).status, 403);
});

// ---------- synthetic sample ----------
test('synthetic tenant gets deterministic sample tasks, labelled; ensure is idempotent', async () => {
  const { body } = await call('/assignments/overview'); assert.strictEqual(body.is_synthetic, true); assert.match(body.label, /Synthetic sample/); assert.strictEqual(body.tasks.length, 8); assert.ok(body.tasks.every(t => t.is_synthetic && /Synthetic sample/.test(t.label)));
  assert.strictEqual(body.empty, false); assert.deepStrictEqual(body.clock, { as_of: '2026-12-01', source: 'latest_data' });
  assert.strictEqual(A.ensure('t_demo'), false); const n = q.get('SELECT COUNT(*) AS n FROM assignment_tasks').n; A.ensure('t_demo'); assert.strictEqual(q.get('SELECT COUNT(*) AS n FROM assignment_tasks').n, n); assert.strictEqual(auditCount('assignments.seed'), 1);
  const by = Object.fromEntries(body.tasks.map(t => [t.id, t]));
  assert.strictEqual(by.asg_syn_01.status, 'overdue'); assert.strictEqual(by.asg_syn_01.base_status, 'open'); assert.strictEqual(by.asg_syn_01.days_overdue, 6); assert.strictEqual(by.asg_syn_05.status, 'overdue');
  assert.strictEqual(by.asg_syn_03.due_known, false); assert.strictEqual(by.asg_syn_03.due_date, null); assert.strictEqual(by.asg_syn_03.status, 'open'); assert.strictEqual(by.asg_syn_06.status, 'handed_over'); assert.strictEqual(by.asg_syn_07.status, 'done');
  const w = Object.fromEntries(body.workload.by_owner.map(r => [r.owner, r]));
  assert.deepStrictEqual([w.u_an.open, w.u_an.in_progress, w.u_an.overdue, w.u_an.done, w.u_an.active, w.u_an.total, w.u_an.handed_out], [2, 1, 1, 1, 4, 5, 1]);
  assert.deepStrictEqual([w.u_sd.open, w.u_sd.overdue, w.u_sd.handed_over, w.u_sd.due_unknown, w.u_sd.active, w.u_sd.total], [1, 1, 1, 1, 3, 3], "handed_over counts as active");
  const later = (await call('/assignments/overview?as_of=2026-12-11')).body; assert.ok(later.tasks.find(t => t.id === 'asg_syn_02').overdue, 'caller clock moves the overdue line'); assert.strictEqual((await call('/assignments/overview?as_of=tomorrow')).status, 422);
  const d = (await call('/assignments/asg_syn_06')).body.task; assert.strictEqual(d.handovers.length, 1); assert.strictEqual(d.handovers[0].from_owner, 'u_an'); assert.strictEqual(d.handovers[0].to_owner, 'u_sd'); assert.ok(d.handovers[0].evidence.length >= 2);
  assert.strictEqual((await call('/assignments/nope')).status, 404);
});

// ---------- handover validation and history ----------
test('handover validation: owner, due date and at least one evidence reference are required (422), nothing changes on refusal', async () => {
  const before = q.get('SELECT COUNT(*) AS n FROM assignment_handovers').n, hv = (id, b, u = 'u_an') => call(`/assignments/${id}/handover`, { body: b }, u);
  let r = await hv('asg_syn_08', { to_owner: 'u_sd' }); assert.strictEqual(r.status, 422); assert.match(r.body.error, /evidence/);          // no evidence
  r = await hv('asg_syn_04', {}); assert.strictEqual(r.status, 422); assert.match(r.body.error, /owner/);                                   // no owner
  r = await hv('asg_syn_04', { to_owner: 'nobody' }); assert.strictEqual(r.status, 422);
  r = await hv('asg_syn_04', { to_owner: 'u_s1' }); assert.strictEqual(r.status, 422, 'a scout cannot take the task'); r = await hv('asg_syn_04', { to_owner: 'u_an' }); assert.strictEqual(r.status, 422, 'same owner');
  r = await hv('asg_syn_04', { to_owner: 'u_sd', due_date: '31/12/2026' }); assert.strictEqual(r.status, 422);
  assert.strictEqual((await call('/assignments/asg_syn_03/evidence', { body: { kind: 'player', ref_id: 'p_003' } })).status, 200);
  r = await hv('asg_syn_03', { to_owner: 'u_an' }, 'u_sd'); assert.strictEqual(r.status, 422); assert.match(r.body.error, /due date/);                // evidence but no due date anywhere
  r = await hv('asg_syn_07', { to_owner: 'u_sd' }); assert.strictEqual(r.status, 422, 'done tasks are not handed over');
  assert.strictEqual(q.get('SELECT COUNT(*) AS n FROM assignment_handovers').n, before); assert.strictEqual(q.get("SELECT owner FROM assignment_tasks WHERE id='asg_syn_04'").owner, 'u_an');
  assert.ok(auditCount('assignments.handover_refused') >= 5, 'refusals are audit-logged');
});
test('handover appends history with the evidence at that time; history is append-only, also against direct SQL', async () => {
  assert.strictEqual((await call('/assignments/asg_syn_04/evidence', { body: { kind: 'source', ref_id: 's_club_video' } })).status, 200); // a player reference alone is not film
  let r = await call('/assignments/asg_syn_04/handover', { body: { to_owner: 'u_sd', note: 'Chase the club for the film', due_date: '2026-12-09' } }); assert.strictEqual(r.status, 200); assert.strictEqual(r.body.seq, 1); assert.strictEqual(r.body.status, 'handed_over');
  assert.strictEqual(r.body.evidence.length, 2);
  assert.strictEqual((await call('/assignments/asg_syn_04/evidence', { body: { kind: 'source', ref_id: 's_demo_events' } }, 'u_sd')).status, 200);
  r = await call('/assignments/asg_syn_04/handover', { body: { to_owner: 'u_an', note: 'Back to you' } }, 'u_sd'); assert.strictEqual(r.status, 200); assert.strictEqual(r.body.seq, 2); assert.strictEqual(r.body.due_date, '2026-12-09', 'due date carries over when not given');
  const t = (await call('/assignments/asg_syn_04')).body.task; assert.strictEqual(t.owner, 'u_an'); assert.strictEqual(t.handovers.length, 2);
  assert.deepStrictEqual(t.handovers.map(h => [h.seq, h.from_owner, h.to_owner]), [[1, 'u_an', 'u_sd'], [2, 'u_sd', 'u_an']]);
  assert.strictEqual(t.handovers[0].evidence.length, 2, 'the first record keeps the evidence of that time'); assert.strictEqual(t.handovers[1].evidence.length, 3);
  assert.throws(() => q.run("UPDATE assignment_handovers SET note='edited' WHERE task_id='asg_syn_04'"), /append-only/); assert.throws(() => q.run("DELETE FROM assignment_handovers WHERE task_id='asg_syn_04'"), /append-only/);
  assert.throws(() => q.run("UPDATE assignment_evidence SET ref_id='x' WHERE task_id='asg_syn_04'"), /append-only/); assert.throws(() => q.run("DELETE FROM assignment_evidence WHERE task_id='asg_syn_04'"), /append-only/);
  assert.strictEqual((await call('/assignments/asg_syn_04')).body.task.handovers[0].note, 'Chase the club for the film');
  const ent = q.all("SELECT action FROM audit WHERE tenant_id='t_demo' AND entity_id='asg_syn_04'").map(a => a.action); assert.ok(ent.filter(a => a === 'assignments.handover').length === 2 && ent.includes('assignments.evidence'));
});
test('evidence must be an existing row of this workspace; computed and system statuses cannot be set by hand', async () => {
  for (const b of [{ kind: 'player', ref_id: 'p_nope' }, { kind: 'clip', ref_id: 'invented' }, { kind: 'quote', ref_id: 'p_001' }, { kind: 'player' }, { kind: 'player', ref_id: 'sq_01x' }]) assert.strictEqual((await call('/assignments/asg_syn_08/evidence', { body: b })).status, 422, JSON.stringify(b));
  assert.strictEqual((await call('/assignments/asg_syn_08/evidence', { body: { kind: 'player', ref_id: 'p_008' } })).status, 200); assert.strictEqual((await call('/assignments/asg_syn_08/evidence', { body: { kind: 'player', ref_id: 'p_008' } })).status, 422, 'no duplicate');
  assert.strictEqual((await call('/assignments/asg_syn_07/evidence', { body: { kind: 'player', ref_id: 'p_001' } })).status, 422, 'done task');
  for (const s of ['overdue', 'handed_over', 'banana']) assert.strictEqual((await call('/assignments/asg_syn_08/status', { body: { status: s } })).status, 422, s);
  assert.strictEqual((await call('/assignments/asg_syn_08/status', { body: { status: 'in_progress' } })).body.status, 'in_progress'); assert.strictEqual((await call('/assignments/asg_syn_07/status', { body: { status: 'open' } })).status, 422, 'done is final');
});
test('create: a missing-film task needs a player and a real club-side owner; no due date is stored as unknown', async () => {
  assert.strictEqual((await call('/assignments', { body: { owner: 'u_an' } })).status, 422); assert.strictEqual((await call('/assignments', { body: { owner: 'u_s1', player_id: 'p_001' } })).status, 422); assert.strictEqual((await call('/assignments', { body: { owner: 'u_an', player_id: 'nope' } })).status, 422);
  assert.strictEqual((await call('/assignments', { body: { owner: 'u_an', player_id: 'p_001', due_date: '2026-02-30' } })).status, 422); assert.strictEqual((await call('/assignments', { body: { kind: 'other', owner: 'u_an' } })).status, 422, 'other needs a title');
  const r = await call('/assignments', { body: { owner: 'u_an', player_id: 'p_002' } }); assert.strictEqual(r.status, 200); assert.strictEqual(r.body.due_known, false);
  const t = (await call('/assignments/' + r.body.id)).body.task; assert.strictEqual(t.due_date, null); assert.strictEqual(t.due_known, false); assert.strictEqual(t.status, 'open'); assert.strictEqual(t.overdue, false); assert.strictEqual(t.is_synthetic, false);
  assert.ok(q.get("SELECT 1 AS x FROM audit WHERE action='assignments.create' AND entity_id=?", r.body.id));
});

// ---------- restricted uploads ----------
test('restricted uploads stay in the club queue: visible to club roles only, with the reason', async () => {
  for (const u of ['u_sd', 'u_an']) { const r = await call('/assignments/queue', {}, u); assert.strictEqual(r.status, 200); assert.ok(r.body.count >= 3); assert.ok(r.body.uploads.every(x => x.rights.restricted && x.rights.reason)); assert.ok(r.body.uploads.find(x => x.id === 'asu_syn_02').rights.code === 'no_rights_source'); }
  assert.strictEqual((await call('/assignments/queue', {}, 'u_ad')).status, 403); assert.strictEqual((await call('/assignments/queue', {}, 'u_s1')).status, 403);
  const adm = (await call('/assignments/overview', {}, 'u_ad')).body; assert.strictEqual(adm.club_queue, null); assert.match(adm.queue_hidden_reason, /club-side roles/); assert.ok(!JSON.stringify(adm).includes('syn-upload-restricted'), 'restricted references never reach admin');
  const an = (await call('/assignments/overview')).body; assert.ok(an.club_queue.length >= 3); assert.ok(an.shared_uploads.every(u => !u.rights.restricted));
  const reg = await call('/assignments/uploads', { body: { reference: 'my-film.mp4', restricted: true } }); assert.strictEqual(reg.status, 200); assert.strictEqual(reg.body.location, 'club_queue'); assert.strictEqual(reg.body.rights.allowed, false);
  assert.ok((await call('/assignments/queue')).body.uploads.some(u => u.id === reg.body.id)); assert.strictEqual((await call('/assignments/uploads', { body: { reference: 'x' } })).status, 422, 'restricted flag must be explicit');
  assert.strictEqual((await call('/assignments/uploads', { body: { reference: 'x', restricted: false, source_id: 'nope' } })).status, 422);
  const open = await call('/assignments/uploads', { body: { reference: 'open.mp4', restricted: false } }); assert.strictEqual(open.body.location, 'shared_uploads');
});
test('a restricted upload is not copied into task evidence unless rights allow; the refusal shows the reason and is audited', async () => {
  const blocked = auditCount('assignments.evidence_blocked');
  for (const [up, code] of [['asu_syn_01', 'rights_forbid'], ['asu_syn_02', 'no_rights_source']]) { const r = await call('/assignments/asg_syn_02/evidence', { body: { kind: 'upload', ref_id: up } }); assert.strictEqual(r.status, 422); assert.strictEqual(r.body.code, code); assert.match(r.body.error, /club queue/); }
  assert.strictEqual(auditCount('assignments.evidence_blocked'), blocked + 2); assert.strictEqual(q.get("SELECT COUNT(*) AS n FROM assignment_evidence WHERE ref_id IN ('asu_syn_01','asu_syn_02')").n, 0);
  assert.strictEqual((await call('/assignments/asg_syn_02/evidence', { body: { kind: 'upload', ref_id: 'asu_syn_03' } })).status, 200, 'linked source allows sharing'); assert.strictEqual((await call('/assignments/asg_syn_02/evidence', { body: { kind: 'upload', ref_id: 'asu_syn_04' } })).status, 200);
});
test('rights are re-checked at handover: an upload whose source stopped allowing sharing is withheld and not copied into the history', async () => {
  const id = (await call('/assignments', { body: { owner: 'u_an', player_id: 'p_005', due_date: '2026-12-20' } })).body.id;
  assert.strictEqual((await call(`/assignments/${id}/evidence`, { body: { kind: 'upload', ref_id: 'asu_syn_03' } })).status, 200);
  q.run("UPDATE sources SET export_allowed=0 WHERE id='s_club_video' AND tenant_id='t_demo'");
  try {
    let r = await call(`/assignments/${id}/handover`, { body: { to_owner: 'u_sd' } }); assert.strictEqual(r.status, 422, 'the only evidence is now withheld'); assert.strictEqual(r.body.withheld[0].code, 'rights_forbid'); assert.match(r.body.withheld[0].reason, /club queue/);
    assert.strictEqual((await call(`/assignments/${id}/evidence`, { body: { kind: 'player', ref_id: 'p_005' } })).status, 200);
    r = await call(`/assignments/${id}/handover`, { body: { to_owner: 'u_sd' } }); assert.strictEqual(r.status, 422, 'a player reference is not film'); assert.strictEqual(r.body.code, 'film_evidence_missing');
    assert.strictEqual((await call(`/assignments/${id}/evidence`, { body: { kind: 'source', ref_id: 's_demo_events' } })).status, 200);
    r = await call(`/assignments/${id}/handover`, { body: { to_owner: 'u_sd' } }); assert.strictEqual(r.status, 200); assert.strictEqual(r.body.withheld.length, 1); assert.ok(r.body.evidence.every(e => e.kind !== 'upload'));
    const h = (await call('/assignments/' + id)).body.task.handovers[0]; assert.ok(!JSON.stringify(h.evidence).includes('asu_syn_03')); assert.ok(!JSON.stringify(h.evidence).includes('syn-upload')); assert.strictEqual(h.withheld[0].code, 'rights_forbid'); assert.ok(!JSON.stringify(h.withheld).includes('syn-upload'));
  } finally { q.run("UPDATE sources SET export_allowed=1 WHERE id='s_club_video' AND tenant_id='t_demo'"); }
});

// ---------- real tenant, audit ----------
test('real tenant t_open shows an honest empty state and never receives sample data', async () => {
  q.run("INSERT OR IGNORE INTO tenants(id,name,is_synthetic) VALUES('t_open','Open real data (t_open)',0)"); q.run("INSERT OR IGNORE INTO users VALUES('u_open_an','t_open','Open analyst','analyst')");
  assert.strictEqual(A.ensure('t_open'), false);
  const { status, body } = await call('/assignments/overview', {}, 'u_open_an'); assert.strictEqual(status, 200);
  assert.strictEqual(body.empty, true); assert.deepStrictEqual(body.tasks, []); assert.strictEqual(body.is_synthetic, false); assert.strictEqual(body.label, null); assert.match(body.empty_reason, /no sample data is added/);
  assert.deepStrictEqual(body.club_queue, []); assert.deepStrictEqual(body.clock, { as_of: null, source: 'none' }); assert.strictEqual(body.workload.totals.total, 0); assert.strictEqual(body.workload.totals.overdue, 0);
  assert.strictEqual(q.get("SELECT COUNT(*) AS n FROM assignment_tasks WHERE tenant_id='t_open'").n + q.get("SELECT COUNT(*) AS n FROM assignment_uploads WHERE tenant_id='t_open'").n, 0);
  assert.strictEqual((await call('/assignments/asg_syn_01', {}, 'u_open_an')).status, 404, 'tenants do not see each other');
});
test('every write is in the audit chain, and the chain still verifies', () => {
  for (const a of ['assignments.seed', 'assignments.create', 'assignments.evidence', 'assignments.evidence_blocked', 'assignments.handover', 'assignments.handover_refused', 'assignments.status', 'assignments.upload']) assert.ok(auditCount(a) >= 1, a);
  assert.deepStrictEqual(audit.verify('t_demo'), { ok: true });
});

// ---------- review fixes: rights of linked sources, player.view gate, caps ----------
const forbidding = () => q.get("SELECT id,name FROM sources WHERE tenant_id='t_demo' AND export_allowed=0 ORDER BY id LIMIT 1");
test('uploadRights: a linked source decides even when the upload is not flagged restricted', () => {
  assert.strictEqual(A.uploadRights({ restricted: 0, source_id: null }, null).restricted, false);
  const f = A.uploadRights({ restricted: 0, source_id: 's' }, { name: 'X', export_allowed: 0 }); assert.deepStrictEqual([f.restricted, f.allowed, f.code], [true, false, 'rights_forbid']);
  const m = A.uploadRights({ restricted: 0, source_id: 's' }, null); assert.deepStrictEqual([m.restricted, m.allowed, m.code], [true, false, 'rights_source_missing']);
  const ok = A.uploadRights({ restricted: 0, source_id: 's' }, { name: 'X', export_allowed: 1 }); assert.deepStrictEqual([ok.restricted, ok.allowed], [false, true]);
});
test('registering restricted=false against a source that forbids sharing is refused (422); a legacy conflicting row is treated as restricted', async () => {
  const src = forbidding(); assert.ok(src); const n = q.get('SELECT COUNT(*) n FROM assignment_uploads').n;
  const r = await call('/assignments/uploads', { body: { reference: 'sneaky.mp4', restricted: false, source_id: src.id } }); assert.strictEqual(r.status, 422); assert.match(r.body.error, /conflicts/); assert.strictEqual(q.get('SELECT COUNT(*) n FROM assignment_uploads').n, n);
  assert.strictEqual((await call('/assignments/uploads', { body: { reference: 'honest.mp4', restricted: true, source_id: src.id } })).body.location, 'club_queue');
  q.run("INSERT INTO assignment_uploads VALUES('asu_legacy_1','t_demo','legacy-unrestricted-forbidden',NULL,0,?,NULL,'u_an','2026-12-01T10:00:00.000Z',0)", src.id);
  assert.ok((await call('/assignments/queue')).body.uploads.some(u => u.id === 'asu_legacy_1' && u.rights.allowed === false));
  const e = await call('/assignments/asg_syn_08/evidence', { body: { kind: 'upload', ref_id: 'asu_legacy_1' } }); assert.strictEqual(e.status, 422); assert.strictEqual(e.body.code, 'rights_forbid');
});
test('admin (no player.view): no player names in tasks, evidence, handover history or the player list; ids and counts remain', async () => {
  const o = (await call('/assignments/overview', {}, 'u_ad')).body; assert.deepStrictEqual(o.players, []); assert.strictEqual(o.players_hidden, true); assert.ok(o.tasks.every(t => t.player_name === null)); assert.ok(o.tasks.some(t => t.player_id)); assert.ok(o.workload.totals.total >= 8);
  const d = (await call('/assignments/asg_syn_06', {}, 'u_ad')).body.task; assert.strictEqual(d.player_name, null); assert.ok(d.evidence.filter(e => e.kind === 'player').every(e => e.label === null)); assert.ok(d.handovers[0].evidence.filter(e => e.kind === 'player').every(e => e.label === null));
  const names = q.all("SELECT name FROM players WHERE tenant_id='t_demo'").map(p => p.name); const txt = JSON.stringify(o) + JSON.stringify(d); assert.ok(!names.some(n => txt.includes(n)), 'no player name anywhere in the admin payload');
  const an = (await call('/assignments/asg_syn_06')).body.task; assert.ok(an.player_name); assert.ok((await call('/assignments/overview')).body.players.length > 0);
});
test('caps: tasks, uploads, handovers per task give 429 and write nothing; overview says when it is truncated', async () => {
  const nt = q.get('SELECT COUNT(*) n FROM assignment_tasks').n; process.env.PYTHIA_CAP_ASSIGNMENTS = String(nt);
  try { assert.strictEqual((await call('/assignments', { body: { owner: 'u_an', player_id: 'p_012' } })).status, 429); assert.strictEqual(q.get('SELECT COUNT(*) n FROM assignment_tasks').n, nt); } finally { delete process.env.PYTHIA_CAP_ASSIGNMENTS; }
  const nu = q.get('SELECT COUNT(*) n FROM assignment_uploads').n; process.env.PYTHIA_CAP_ASSIGNMENT_UPLOADS = String(nu);
  try { assert.strictEqual((await call('/assignments/uploads', { body: { reference: 'x.mp4', restricted: true } })).status, 429); assert.strictEqual(q.get('SELECT COUNT(*) n FROM assignment_uploads').n, nu); } finally { delete process.env.PYTHIA_CAP_ASSIGNMENT_UPLOADS; }
  const id = (await call('/assignments', { body: { owner: 'u_an', player_id: 'p_012', due_date: '2026-12-30' } })).body.id; assert.strictEqual((await call(`/assignments/${id}/evidence`, { body: { kind: 'source', ref_id: 's_demo_events' } })).status, 200);
  assert.strictEqual((await call(`/assignments/${id}/handover`, { body: { to_owner: 'u_sd' } })).status, 200); process.env.PYTHIA_CAP_HANDOVERS_PER_TASK = '1';
  try { const r = await call(`/assignments/${id}/handover`, { body: { to_owner: 'u_an' } }, 'u_sd'); assert.strictEqual(r.status, 429); assert.strictEqual(q.get('SELECT COUNT(*) n FROM assignment_handovers WHERE task_id=?', id).n, 1); assert.strictEqual(q.get('SELECT owner FROM assignment_tasks WHERE id=?', id).owner, 'u_sd'); } finally { delete process.env.PYTHIA_CAP_HANDOVERS_PER_TASK; }
  const full = (await call('/assignments/overview')).body; assert.strictEqual(full.truncated, false); process.env.PYTHIA_CAP_ASSIGNMENT_OVERVIEW_ROWS = '3';
  try { const t = (await call('/assignments/overview')).body; assert.strictEqual(t.truncated, true); assert.strictEqual(t.tasks.length, 3); assert.strictEqual(t.total_tasks, full.total_tasks); assert.strictEqual(t.workload.totals.total, full.workload.totals.total, 'workload covers all tasks'); assert.match(t.truncated_note, /capped/); } finally { delete process.env.PYTHIA_CAP_ASSIGNMENT_OVERVIEW_ROWS; }
});

// ---------- validation fixes: AS-1 handover rights, AS-2 film evidence ----------
test('AS-1: only the current owner or a sporting director may hand a task over; others get 403 with a reason and nothing changes', async () => {
  const id = (await call('/assignments', { body: { owner: 'u_sd', player_id: 'p_020', due_date: '2026-12-22' } }, 'u_sd')).body.id;
  assert.strictEqual((await call(`/assignments/${id}/evidence`, { body: { kind: 'source', ref_id: 's_demo_events' } }, 'u_sd')).status, 200);
  const before = q.get('SELECT COUNT(*) AS n FROM assignment_handovers').n;
  const r = await call(`/assignments/${id}/handover`, { body: { to_owner: 'u_an' } }, 'u_an'); // analyst, not the owner
  assert.strictEqual(r.status, 403); assert.match(r.body.error, /current owner or a sporting director/);
  assert.strictEqual(q.get('SELECT COUNT(*) AS n FROM assignment_handovers').n, before); assert.strictEqual(q.get('SELECT owner FROM assignment_tasks WHERE id=?', id).owner, 'u_sd');
  assert.strictEqual((await call(`/assignments/${id}/handover`, { body: { to_owner: 'u_an' } }, 'u_sd')).status, 200); // owner (and SD) may
  // another analyst-side owner can hand over their own task; a sporting director may hand over a task they do not own
  assert.strictEqual((await call(`/assignments/${id}/handover`, { body: { to_owner: 'u_sd' } }, 'u_an')).status, 200);
  const id2 = (await call('/assignments', { body: { owner: 'u_an', player_id: 'p_021', due_date: '2026-12-22' } })).body.id;
  await call(`/assignments/${id2}/evidence`, { body: { kind: 'source', ref_id: 's_demo_events' } });
  assert.strictEqual((await call(`/assignments/${id2}/handover`, { body: { to_owner: 'u_sd' } }, 'u_sd')).status, 200);
});
test('AS-2: for a missing-film task a player reference alone is not evidence; a clip, upload or source reference is', async () => {
  const id = (await call('/assignments', { body: { owner: 'u_an', player_id: 'p_022', due_date: '2026-12-22' } })).body.id;
  await call(`/assignments/${id}/evidence`, { body: { kind: 'player', ref_id: 'p_022' } });
  const r = await call(`/assignments/${id}/handover`, { body: { to_owner: 'u_sd' } }); assert.strictEqual(r.status, 422); assert.strictEqual(r.body.code, 'film_evidence_missing'); assert.match(r.body.error, /clip, upload or source/);
  assert.strictEqual(q.get('SELECT status FROM assignment_tasks WHERE id=?', id).status, 'open');
  const dn = await call(`/assignments/${id}/status`, { body: { status: 'done' } }); assert.strictEqual(dn.status, 422); assert.strictEqual(dn.body.code, 'film_evidence_missing');
  await call(`/assignments/${id}/evidence`, { body: { kind: 'source', ref_id: 's_demo_events' } });
  assert.strictEqual((await call(`/assignments/${id}/handover`, { body: { to_owner: 'u_sd' } })).status, 200);
  // a task of kind other is not about film: a player reference is enough there
  const o = (await call('/assignments', { body: { kind: 'other', title: 'Check terms', owner: 'u_an', due_date: '2026-12-22' } })).body.id;
  await call(`/assignments/${o}/evidence`, { body: { kind: 'player', ref_id: 'p_022' } });
  assert.strictEqual((await call(`/assignments/${o}/handover`, { body: { to_owner: 'u_sd' } })).status, 200);
});
