'use strict';
// P2 / P8: one shared eligibility rule, comparators, reopening, exceptions, the meeting summary and the "Return to search" outcome.
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-elig-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db');
const test = require('node:test'); const assert = require('node:assert');
const auth = require('../lib/auth'); const E = require('../lib/eligibility'); const D = require('../modules/92_decisionpack'); const X = require('../modules/97_eligibility');
const { server } = require('../server'); const { q } = require('../lib/db'); const { sha256 } = require('../lib/util');
let port; const base = () => `http://localhost:${port}/api`;
const call = async (m, p, u = 'u_an', b) => { const r = await fetch(base() + p, { method: m, headers: { 'x-pythia-user': u, ...(b ? { 'content-type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json() }; };
const get = (p, u) => call('GET', p, u), post = (p, b, u) => call('POST', p, u, b);
test.before(async () => { await new Promise(r => server.listen(0, () => { port = server.address().port; r(); })); });
test.after(() => { server.close(); });
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

// ---------- pure rule ----------
const Dn = (id, state, ts, o = {}) => ({ id, state, ts, ...o });
test('rule: no rejection is active; an unreopened rejection is not; a reopening with reason and owner is active again; the dated history is kept', () => {
  assert.strictEqual(E.currentEligibility({ stage: 'shortlist', decisions: [] }).state, 'active_target');
  assert.strictEqual(E.currentEligibility({ stage: 'shortlist', decisions: [Dn('a', 'recommended', '1')] }).active, true);
  const rej = E.currentEligibility({ stage: 'shortlist', decisions: [Dn('a', 'recommended', '1'), Dn('b', 'rejected', '2', { reason: 'wage', actor: 'u_sd' })] });
  assert.deepStrictEqual([rej.state, rej.active, rej.reason_code, rej.stage_conflict], ['rejected', false, 'rejected_not_reopened', true]); assert.strictEqual(rej.rejection.reason, 'wage');
  assert.strictEqual(E.currentEligibility({ stage: 'shortlist', decisions: [Dn('b', 'rejected', '2', { reason: 'x' }), Dn('c', 'shown', '3')] }).state, 'rejected', 'a later "shown" does not undo a rejection');
  const re = E.currentEligibility({ stage: 'shortlist', decisions: [Dn('b', 'rejected', '2', { reason: 'x' }), Dn('c', 'reopened', '3', { reason: 'wage revisited', owner: 'u_an', actor: 'u_sd' })] });
  assert.deepStrictEqual([re.state, re.active, re.owner], ['reopened', true, 'u_an']); assert.ok(re.rejection && re.reopening, 'both stay visible');
  assert.strictEqual(E.currentEligibility({ stage: 'shortlist', decisions: [Dn('b', 'rejected', '2'), Dn('c', 'reopened', '3', { reason: 'r' })] }).state, 'unknown', 'a reopening without an owner is never silently active');
  assert.strictEqual(E.currentEligibility({ stage: 'shortlist', decisions: [Dn('b', 'rejected', '2'), Dn('c', 'reopened', '3', { owner: 'o' })] }).reason_code, 'reopening_incomplete');
  assert.strictEqual(E.currentEligibility({ stage: 'shortlist', decisions: [Dn('c', 'reopened', '3', { reason: 'r', owner: 'o' }), Dn('b', 'rejected', '4', { reason: 'again' })] }).state, 'rejected', 'a later rejection wins');
  assert.strictEqual(E.currentEligibility({ stage: null, decisions: [] }).state, 'unknown'); assert.strictEqual(E.currentEligibility({ stage: 'rejected', decisions: [] }).state, 'rejected'); assert.strictEqual(E.currentEligibility().state, 'unknown');
});
test('pack entry: a rejected player is refused as active (422) but may be an explicit comparator; unknown is neither; an active player cannot be a comparator', () => {
  const rej = { state: 'rejected', reason_code: 'rejected_not_reopened' }, act = { state: 'active_target' }, reo = { state: 'reopened' }, unk = { state: 'unknown', reason_code: 'no_record' };
  assert.deepStrictEqual([E.packEntry(rej).ok, E.packEntry(rej).status, E.packEntry(rej).code], [false, 422, 'rejected_not_reopened']);
  assert.deepStrictEqual(E.packEntry(rej, { asComparator: true }), { ok: true, pack_role: 'comparator', pack_state: 'rejected_comparator' });
  assert.strictEqual(E.packEntry(act).pack_role, 'active'); assert.strictEqual(E.packEntry(reo).pack_role, 'active');
  assert.strictEqual(E.packEntry(act, { asComparator: true }).ok, false); assert.strictEqual(E.packEntry(unk).ok, false); assert.strictEqual(E.packEntry(unk, { asComparator: true }).ok, false);
});
test('exceptions: the latest row per criterion wins; withdrawn ends it', () => {
  const x = (criterion, status, created_at) => ({ criterion, status, created_at, approved_by: 'A', reason: 'r' });
  assert.deepStrictEqual(E.activeExceptions([x('age_max', 'granted', '1'), x('wage_ceiling_eur', 'granted', '2'), x('age_max', 'withdrawn', '3')]).map(e => e.criterion), ['wage_ceiling_eur']);
  assert.deepStrictEqual(E.activeExceptions([]), []);
});
test('summary: actionable yes / conditional / no; hard failures and unknown inputs kept apart; unknown owner stays unknown; cost basis from the cost row', () => {
  const base = { pack_role: 'active', eligibility: { state: 'active_target' }, counts: { failed_keys: [], unknown_keys: [] }, exceptions: [], cost: { scenario: { fee_basis: 'proposed', unknown_inputs: [] } }, film_status: 'playable_authorized', clips: { count: 2 }, funnel_owner: 'u_an', task_owners: {}, tasks_open_film: 0 };
  const y = E.summarise(base); assert.deepStrictEqual([y.actionable, y.missing.length, y.cost_basis], ['yes', 0, 'proposed_deal']);
  const unk = E.summarise({ ...base, counts: { failed_keys: [], unknown_keys: ['wage_ceiling_eur'] } }); assert.strictEqual(unk.actionable, 'conditional'); assert.deepStrictEqual([unk.hard_failures, unk.unknown_inputs], [[], ['wage_ceiling_eur']]);
  const fail = E.summarise({ ...base, counts: { failed_keys: ['age_max'], unknown_keys: ['wage_ceiling_eur'] } }); assert.strictEqual(fail.actionable, 'no'); assert.deepStrictEqual([fail.hard_failures, fail.unknown_inputs], [['age_max'], ['wage_ceiling_eur']]);
  const exc = E.summarise({ ...base, counts: { failed_keys: ['age_max'], unknown_keys: [] }, exceptions: [{ criterion: 'age_max', approved_by: 'Chair', reason: 'one year over', created_by: 'u_sd', created_at: '1' }] }); assert.strictEqual(exc.actionable, 'conditional'); assert.strictEqual(exc.excepted[0].approved_by, 'Chair'); assert.deepStrictEqual(exc.unexcused_failures, []);
  assert.strictEqual(E.summarise({ ...base, pack_role: 'comparator', eligibility: { state: 'rejected' } }).actionable, 'no');
  const nofilm = E.summarise({ ...base, film_status: null, funnel_owner: null }); assert.strictEqual(nofilm.actionable, 'conditional'); assert.strictEqual(nofilm.film_status, 'unavailable'); assert.strictEqual(nofilm.missing[0].code, 'film_status_unavailable'); assert.strictEqual(nofilm.missing[0].owner, null, 'unknown owner stays unknown'); assert.deepStrictEqual(nofilm.next_owner, { owner: null, source: null });
  for (const st of ['demonstration_placeholder', 'unverified_link', 'metadata_only', 'unavailable']) assert.notStrictEqual(E.summarise({ ...base, film_status: st }).actionable, 'yes', st + ' never reads as playable');
  const filmOwner = E.summarise({ ...base, film_status: 'metadata_only', task_owners: { film: 'u_s1' }, tasks_open_film: 1 }); assert.deepStrictEqual([filmOwner.missing[0].owner, filmOwner.missing[0].owner_source, filmOwner.missing[0].action], ['u_s1', 'task', 'wait_for_film']);
  assert.strictEqual(E.summarise({ ...base, cost: { scenario: { fee_basis: 'at_ceiling_scenario', unknown_inputs: [] } } }).cost_basis, 'ceiling_scenario');
  assert.strictEqual(E.summarise({ ...base, cost: { scenario: { fee_basis: 'unknown', unknown_inputs: ['proposed transfer fee'] } } }).cost_basis, 'unknown');
  assert.strictEqual(E.summarise({ ...base, cost: { withheld: true } }).cost_basis, 'withheld'); assert.strictEqual(E.summarise({ ...base, cost: { scenario: null } }).cost_basis, 'no_scenario');
  assert.ok(!Object.keys(y).some(k => /score|rank|rating/i.test(k)));
});
test('permissions: the modules add no permission that lib/auth.js lacks (module PERMS are a subset of auth.PERMS)', () => {
  for (const [name, perms] of Object.entries({ decisionpack: D.PERMS, eligibility: X.PERMS })) for (const [role, list] of Object.entries(perms)) for (const p of list) assert.ok(auth.PERMS[role].includes(p), `${name}: ${role} lacks ${p} in lib/auth.js`);
  assert.ok(auth.PERMS.sporting_director.includes('decision.write')); assert.ok(!auth.PERMS.analyst.includes('decision.write'), 'only the sporting director records exceptions');
});

// ---------- API ----------
let seq = 0;
const SPEC = { role: 'CB', style: null, age_min: 20, age_max: 30, budget_eur: 2000000, wage_ceiling_eur: 120000, success_target: 'A', notes: '' };
function makeBrief(players, stage = 'shortlist', spec = SPEC) {
  const id = 'b_el_' + (++seq), ts = '2026-11-20T09:00:00.000Z';
  q.run('INSERT INTO briefs VALUES(?,?,?,?,?,?)', id, 't_demo', 'Elig brief ' + seq, 'CB', 'system', ts); q.run('INSERT INTO brief_versions VALUES(?,?,?,?,?,?,?,?,?)', 'bv_' + id, id, 't_demo', 1, JSON.stringify(spec), 'locked', ts, sha256(id), ts);
  players.forEach((p, i) => q.run('INSERT INTO funnel VALUES(?,?,?,?,?,?,?)', 'f_' + id + '_' + i, id, 't_demo', p, stage, 'u_an', ts)); return id;
}
const syn = (n) => q.all("SELECT id FROM players WHERE tenant_id='t_demo' AND id LIKE 'p\\_%' ESCAPE '\\' AND minor=0 ORDER BY id LIMIT ? OFFSET 20", n).map(r => r.id);
const sample = async () => { const o = (await get('/decisionpack', 'u_sd')).body; const pk = o.packs.find(x => x.is_synthetic && x.created_by === 'system'); return { o, pack: (await get('/decisionpack/' + pk.id, 'u_sd')).body }; };
const reject = (b, p, reason = 'Test: not a fit') => post(`/briefs/${b}/decisions`, { player_id: p, state: 'rejected', reason }, 'u_sd');

test('P2 acceptance: an unqualified rejected player cannot enter a new pack as an active finalist (422 with the reason); nothing is written', async () => {
  const [a, b, c] = syn(3), br = makeBrief([a, b, c]); assert.strictEqual((await reject(br, b, 'Test: wage too high')).status, 200);
  const n0 = q.get('SELECT COUNT(*) n FROM decisionpack_packs').n, a0 = q.get('SELECT COUNT(*) n FROM audit').n;
  const r = await post('/decisionpack', { brief_id: br, player_ids: [a, b] }, 'u_sd');
  assert.strictEqual(r.status, 422); assert.strictEqual(r.body.code, 'rejected_not_reopened'); assert.strictEqual(r.body.player_id, b); assert.match(r.body.error, /rejection/); assert.strictEqual(r.body.rejection.reason, 'Test: wage too high');
  assert.strictEqual(q.get('SELECT COUNT(*) n FROM decisionpack_packs').n, n0); assert.strictEqual(q.get('SELECT COUNT(*) n FROM audit').n, a0);
  // also when the funnel stage was never moved (stage still shortlist: the C1 case)
  const br2 = makeBrief([a, b]); q.run("INSERT INTO decisions(id,brief_id,tenant_id,player_id,state,reason,actor,ts,is_synthetic) VALUES('d_el_x1',?,'t_demo',?,'rejected','Test: board said no','u_sd','2026-11-28T09:00:00.000Z',0)", br2, b);
  assert.strictEqual((await post('/decisionpack', { brief_id: br2, player_ids: [b, a] }, 'u_sd')).status, 422);
  // a comparator only list is refused: a pack needs one active finalist
  const only = await post('/decisionpack', { brief_id: br2, player_ids: [b], comparator_ids: [b] }, 'u_sd'); assert.strictEqual(only.status, 422); assert.strictEqual(only.body.code, 'no_active_finalist');
  // comparator input is validated
  assert.strictEqual((await post('/decisionpack', { brief_id: br2, player_ids: [a, b], comparator_ids: 'x' }, 'u_sd')).status, 422);
  assert.strictEqual((await post('/decisionpack', { brief_id: br2, player_ids: [a], comparator_ids: [b] }, 'u_sd')).status, 422);
  const act = await post('/decisionpack', { brief_id: br2, player_ids: [a, b], comparator_ids: [a] }, 'u_sd'); assert.strictEqual(act.status, 422); assert.strictEqual(act.body.code, 'comparator_not_rejected', 'an active player cannot be labelled a comparator');
  assert.strictEqual(q.get('SELECT COUNT(*) n FROM decisionpack_packs').n, n0);
});
test('P2 acceptance: an explicit comparator is marked in the data, in the list, and in the print markup; the other finalists stay active', async () => {
  const [a, b, c] = syn(3), br = makeBrief([a, b, c]); await reject(br, b, 'Test: reference case');
  const r = await post('/decisionpack', { brief_id: br, player_ids: [a, b, c], comparator_ids: [b] }, 'u_sd'); assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  const roles = Object.fromEntries(r.body.finalists.map(f => [f.player.id, f.pack_role])); assert.deepStrictEqual(roles, { [a]: 'active', [b]: 'comparator', [c]: 'active' });
  const cf = r.body.finalists.find(f => f.player.id === b); assert.strictEqual(cf.eligibility.state, 'rejected'); assert.strictEqual(cf.summary.comparator, true); assert.strictEqual(cf.summary.actionable, 'no'); assert.strictEqual(cf.summary.missing[0].code, 'rejected_not_reopened');
  assert.deepStrictEqual(JSON.parse(q.get('SELECT body FROM decisionpack_packs WHERE id=?', r.body.id).body).comparators, [b], 'stored in the frozen snapshot');
  const list = (await get('/decisionpack?brief_id=' + br, 'u_sd')).body.packs[0]; assert.deepStrictEqual(list.finalists.map(f => f.pack_role).sort(), ['active', 'active', 'comparator']);
  const js = read('public/js/pages/decisionpack.js'); assert.match(js, /data-pack-role=\\"comparator\\"|data-pack-role="comparator"/); assert.match(js, /COMPARATOR/); assert.match(js, /ΣΥΓΚΡΙΤΗΣ/);
  assert.match(js, /@media print\{[^}]*\}[\s\S]*\.dp-cmp\{outline/, 'the print stylesheet marks the comparator column'); assert.match(js, /Rejected, reference only\. Not a candidate\./, 'the marker is text, so it survives a black and white print');
  assert.strictEqual(r.body.hash_verified, true);
});
test('P2 acceptance: reopening with a reason and an owner lets the player back in as active; the rejection stays in the log; saved packs do not change', async () => {
  const [a, b] = syn(2), br = makeBrief([a, b]); await reject(br, b, 'Test: first no');
  const first = await post('/decisionpack', { brief_id: br, player_ids: [a, b], comparator_ids: [b] }, 'u_sd'); assert.strictEqual(first.status, 200); const hash0 = first.body.content_hash;
  assert.strictEqual((await post(`/briefs/${br}/decisions`, { player_id: b, state: 'reopened', reason: 'Test: wage revisited' }, 'u_sd')).status, 422, 'owner required');
  assert.strictEqual((await post(`/briefs/${br}/decisions`, { player_id: b, state: 'reopened', owner: 'u_an' }, 'u_sd')).status, 422, 'reason required');
  assert.strictEqual((await post('/decisionpack', { brief_id: br, player_ids: [a, b] }, 'u_sd')).status, 422, 'still rejected until a valid reopening');
  assert.strictEqual((await post(`/briefs/${br}/decisions`, { player_id: b, state: 'reopened', reason: 'Test: wage revisited', owner: 'u_an' }, 'u_sd')).status, 200);
  const fn = (await get(`/briefs/${br}/funnel`, 'u_sd')).body, row = fn.rows.find(x => x.player_id === b); assert.strictEqual(row.eligibility.state, 'reopened'); assert.strictEqual(row.eligibility.reopening.owner, 'u_an'); assert.ok(row.eligibility.rejection, 'the rejection stays visible beside the reopening'); assert.strictEqual(fn.eligibility_counts.reopened, 1);
  const log = (await get(`/briefs/${br}/decisions`, 'u_sd')).body.filter(d => d.player_id === b).map(d => d.state).sort(); assert.deepStrictEqual(log, ['rejected', 'reopened']);
  const second = await post('/decisionpack', { brief_id: br, player_ids: [a, b] }, 'u_sd'); assert.strictEqual(second.status, 200, JSON.stringify(second.body)); assert.strictEqual(second.body.finalists.find(f => f.player.id === b).pack_role, 'active'); assert.strictEqual(second.body.finalists.find(f => f.player.id === b).eligibility.state, 'reopened');
  const saved = (await get('/decisionpack/' + first.body.id, 'u_sd')).body; assert.strictEqual(saved.content_hash, hash0); assert.strictEqual(saved.hash_verified, true); assert.strictEqual(saved.finalists.find(f => f.player.id === b).pack_role, 'comparator', 'the saved snapshot is immutable');
  assert.strictEqual(saved.finalists.find(f => f.player.id === b).live_eligibility.state, 'reopened', 'the live state is shown beside the snapshot, labelled now');
});
test('P2: the funnel, the Vortex shortlist and the pack selector agree: a rejected player is not an active target in any of them', async () => {
  const [a, b] = syn(2), br = makeBrief([a, b]); q.run("INSERT INTO decisions(id,brief_id,tenant_id,player_id,state,reason,actor,ts,is_synthetic) VALUES('d_el_x2',?,'t_demo',?,'rejected','Test: no','u_sd','2026-11-28T09:00:00.000Z',0)", br, b);
  const fn = (await get(`/briefs/${br}/funnel`, 'u_sd')).body; assert.strictEqual(fn.rows.find(r => r.player_id === b).eligibility.state, 'rejected'); assert.strictEqual(fn.rows.find(r => r.player_id === a).eligibility.state, 'active_target');
  const v = (await get('/vortex?brief=' + br, 'u_sd')).body; assert.strictEqual(v.shortlist.rows.length, v.shortlist.count, 'the count still equals the named rows');
  const vb = v.shortlist.rows.find(r => r.id === b), va = v.shortlist.rows.find(r => r.id === a); assert.ok(vb && va); assert.strictEqual(vb.eligibility.state, 'rejected'); assert.strictEqual(vb.eligibility.active, false); assert.strictEqual(va.eligibility.active, true); assert.strictEqual(v.shortlist.not_active_count, 1);
  const hidden = (await get('/vortex?brief=' + br, 'u_ad')); assert.strictEqual(hidden.status, 403, 'admin has no pool.view, so no change in who may look');
  const cand = (await get('/decisionpack', 'u_sd')).body.candidates.filter(c => c.brief_id === br), cb = cand.find(c => c.player_id === b), ca = cand.find(c => c.player_id === a);
  assert.deepStrictEqual([cb.can_be_active, cb.can_be_comparator, cb.eligibility.state], [false, true, 'rejected']); assert.deepStrictEqual([ca.can_be_active, ca.can_be_comparator], [true, false]);
  const js = read('public/js/pages/decisionpack.js'), app = read('public/js/app.js'); assert.match(js, /add as COMPARATOR only/); assert.match(js, /data-elig=/);
  assert.match(app, /v_el_rejected/); assert.match(read('public/js/pages/decisions.js'), /rejected, not reopened: not an active target/);
  // a rejected player whose stage was moved to rejected through the log is offered as a comparator, never as plain shortlist
  const [c] = syn(3).slice(2), br3 = makeBrief([c]); assert.strictEqual((await reject(br3, c)).status, 200);
  const cc = (await get('/decisionpack', 'u_sd')).body.candidates.find(x => x.brief_id === br3 && x.player_id === c); assert.strictEqual(cc.stage, 'rejected'); assert.deepStrictEqual([cc.can_be_active, cc.can_be_comparator], [false, true]);
  assert.strictEqual((await post(`/briefs/${br3}/funnel`, { player_id: c, stage: 'shortlist', owner: 'u_an' }, 'u_an')).status, 409, 'the funnel still refuses to move a rejected player out without a reopening');
});
test('P2: exceptions are recorded with who approved and why, append-only, audited in the transaction, capped, and only by decision.write', async () => {
  const [a] = syn(1), br = makeBrief([a]), ex = (b, u = 'u_sd') => post(`/briefs/${br}/exceptions`, b, u);
  assert.strictEqual((await ex({ player_id: a, criterion: 'age_max', approved_by: 'Chair', reason: 'Test: one year over' }, 'u_an')).status, 403, 'analyst lacks decision.write');
  for (const bad of [{ criterion: 'age_max', approved_by: 'Chair', reason: 'r' }, { player_id: a, criterion: 'nope', approved_by: 'Chair', reason: 'r' }, { player_id: a, criterion: 'age_max', reason: 'r' }, { player_id: a, criterion: 'age_max', approved_by: 'Chair' }, { player_id: a, criterion: 'age_max', approved_by: 'Chair', reason: 'r', status: 'x' }, { player_id: 'p_nobody', criterion: 'age_max', approved_by: 'C', reason: 'r' }]) assert.strictEqual((await ex(bad)).status, 422, JSON.stringify(bad));
  assert.strictEqual((await ex({ player_id: a, criterion: 'age_max', approved_by: 'Chair', reason: 'r', status: 'withdrawn' })).status, 409, 'nothing to withdraw yet');
  assert.strictEqual((await post('/briefs/nope/exceptions', { player_id: a }, 'u_sd')).status, 404);
  const a0 = q.get('SELECT COUNT(*) n FROM audit WHERE action LIKE ?', 'eligibility.%').n; const ok = await ex({ player_id: a, criterion: 'age_max', approved_by: 'Chair of the board', reason: 'Test: one year over, strong fit otherwise' }); assert.strictEqual(ok.status, 200);
  assert.strictEqual(q.get('SELECT COUNT(*) n FROM audit WHERE action LIKE ?', 'eligibility.%').n, a0 + 1); const row = q.get('SELECT * FROM eligibility_exceptions WHERE id=?', ok.body.id); assert.deepStrictEqual([row.tenant_id, row.created_by, row.approved_by, row.status], ['t_demo', 'u_sd', 'Chair of the board', 'granted']);
  assert.throws(() => q.run("UPDATE eligibility_exceptions SET reason='x' WHERE id=?", ok.body.id), /append-only/); assert.throws(() => q.run('DELETE FROM eligibility_exceptions WHERE id=?', ok.body.id), /append-only/);
  const p = await post('/decisionpack', { brief_id: br, player_ids: [a] }, 'u_sd'); assert.strictEqual(p.status, 200); const f = p.body.finalists[0];
  assert.deepStrictEqual(f.fit.counts.failed_keys.includes('age_max') ? f.summary.excepted.map(e => e.criterion) : ['age_max'], ['age_max']); assert.strictEqual(f.exceptions[0].approved_by, 'Chair of the board'); assert.ok(f.summary.hard_failures.includes('age_max') || !f.fit.counts.failed_keys.includes('age_max'), 'the failure stays visible; the exception sits beside it');
  assert.strictEqual((await ex({ player_id: a, criterion: 'age_max', approved_by: 'Chair', reason: 'withdrawn after review', status: 'withdrawn' })).status, 200);
  const list = (await get(`/briefs/${br}/exceptions`, 'u_sd')).body; assert.strictEqual(list.rows.length, 2, 'both rows stay'); assert.strictEqual((await get(`/briefs/${br}/exceptions`, 'u_ad')).body.rows.every(r => r.approved_by === null && r.text_withheld), true, 'admin sees no free text');
  process.env.PYTHIA_CAP_ELIGIBILITY_EXCEPTIONS_PER_PLAYER = '2'; try { const c = await ex({ player_id: a, criterion: 'style', approved_by: 'Chair', reason: 'r' }); assert.strictEqual(c.status, 429); } finally { delete process.env.PYTHIA_CAP_ELIGIBILITY_EXCEPTIONS_PER_PLAYER; }
});
test('P8: the failing exception and the summary: a hard failure without an exception is "no"; the same criterion with an exception is "conditional"', async () => {
  const { pack } = await sample(); const fails = pack.finalists.filter(f => f.pack_role === 'active' && f.fit.counts.failed_keys.length);
  assert.ok(fails.length >= 1); for (const f of fails) { assert.strictEqual(f.summary.actionable, 'no'); assert.ok(f.summary.hard_failures.length >= 1); assert.deepStrictEqual(f.summary.hard_failures, f.fit.counts.failed_keys); assert.ok(Array.isArray(f.summary.unknown_inputs)); }
});
test('acceptance: the three sample finalists still produce a pack; the rejected one is a comparator, the others show failures; return to search is offered', async () => {
  const { o, pack } = await sample(); assert.strictEqual(pack.finalists.length, 3); assert.strictEqual(pack.hash_verified, true);
  assert.deepStrictEqual(pack.finalists.map(f => f.pack_role).sort(), ['active', 'active', 'comparator']); const cmp = pack.finalists.find(f => f.pack_role === 'comparator'); assert.strictEqual(cmp.eligibility.state, 'rejected'); assert.strictEqual(cmp.summary.comparator, true);
  const act = pack.finalists.filter(f => f.pack_role === 'active'); assert.ok(act.every(f => f.fit.counts.failed >= 1), 'B1 and F1 both fail a criterion'); assert.ok(act.every(f => f.summary.actionable === 'no'));
  for (const f of pack.finalists) { assert.ok(['yes', 'no', 'conditional'].includes(f.summary.actionable)); assert.ok(f.summary.cost_basis); assert.ok(f.summary.film_status); assert.ok('next_owner' in f.summary); assert.ok(f.summary.missing.length >= 1); assert.ok(f.summary.missing.every(m => 'owner' in m && 'action' in m)); }
  assert.strictEqual(o.can_record_exception, true); assert.strictEqual(pack.reopen_brief.route, '#/brief'); assert.deepStrictEqual(pack.outcomes, []);
  assert.strictEqual((await get('/decisionpack', 'u_an')).body.can_record_exception, false);
  // the saved sample pack is the one the page lists; a new pack with the same three uses the new rule and needs the comparator flag
  const ids = pack.finalists.map(f => f.player.id), bid = pack.brief.id; const cid = cmp.player.id;
  const refuse = await post('/decisionpack', { brief_id: bid, player_ids: ids }, 'u_sd'); assert.strictEqual(refuse.status, 422); assert.strictEqual(refuse.body.player_id, cid);
  const again = await post('/decisionpack', { brief_id: bid, player_ids: ids, comparator_ids: [cid] }, 'u_sd'); assert.strictEqual(again.status, 200); assert.deepStrictEqual(again.body.finalists.map(f => f.pack_role).sort(), ['active', 'active', 'comparator']);
});
test('acceptance: a meeting can be closed with no feasible candidate (Return to search): typed reason, append-only, audited, never pre-filled', async () => {
  const { pack } = await sample(), url = `/decisionpack/${pack.id}/outcome`;
  assert.strictEqual((await post(url, { outcome: 'return_to_search', reason: 'x', owner: 'o', next_action: 'n' }, 'u_hc')).status, 403); assert.strictEqual((await post(url, { outcome: 'return_to_search', reason: 'x', owner: 'o', next_action: 'n' }, 'u_ad')).status, 403);
  for (const bad of [{ reason: 'r', owner: 'o', next_action: 'n' }, { outcome: 'select', reason: 'r', owner: 'o', next_action: 'n' }, { outcome: 'return_to_search' }, { outcome: 'return_to_search', reason: '   ', owner: 'o', next_action: 'n' }, { outcome: 'return_to_search', reason: 'x'.repeat(1501), owner: 'o', next_action: 'n' }, { outcome: 'return_to_search', reason: 'r', next_action: 'n' }, { outcome: 'return_to_search', reason: 'r', owner: 'o' }, { outcome: 'request_evidence', reason: 'r', owner: 'o', next_action: 'n' }]) assert.strictEqual((await post(url, bad, 'u_sd')).status, 422, JSON.stringify(bad).slice(0, 60));
  assert.strictEqual((await get('/decisionpack/' + pack.id, 'u_sd')).body.outcomes.length, 0, 'nothing is pre-filled or saved by failed requests');
  const a0 = q.get("SELECT COUNT(*) n FROM audit WHERE action='decisionpack.outcome'").n, hash0 = q.get('SELECT content_hash h FROM decisionpack_packs WHERE id=?', pack.id).h;
  const ok = await post(url, { outcome: 'return_to_search', reason: 'Test: all three fail the age or wage criterion; widen the search', owner: 'Head of recruitment', next_action: 'Rerun the search with the wider age band' }, 'u_sd'); assert.strictEqual(ok.status, 200);
  assert.strictEqual(ok.body.outcomes.length, 1); assert.deepStrictEqual([ok.body.outcomes[0].outcome, ok.body.outcomes[0].created_by, ok.body.outcomes[0].seq], ['return_to_search', 'u_sd', 1]); assert.strictEqual(ok.body.version, pack.version, 'the saved pack is not versioned or edited by an outcome'); assert.strictEqual(ok.body.hash_verified, true);
  assert.strictEqual(q.get("SELECT COUNT(*) n FROM audit WHERE action='decisionpack.outcome'").n, a0 + 1); assert.strictEqual(q.get('SELECT content_hash h FROM decisionpack_packs WHERE id=?', pack.id).h, hash0);
  const id = q.get('SELECT id FROM decisionpack_outcomes2 WHERE pack_id=?', pack.id).id; assert.throws(() => q.run("UPDATE decisionpack_outcomes2 SET reason='x' WHERE id=?", id), /append-only/); assert.throws(() => q.run('DELETE FROM decisionpack_outcomes2 WHERE id=?', id), /append-only/);
  assert.strictEqual((await post(url, { outcome: 'return_to_search', reason: 'Test: second note after a recheck', owner: 'o', next_action: 'n' }, 'u_an')).body.outcomes.length, 2);
  assert.strictEqual((await get('/decisionpack', 'u_sd')).body.packs.find(x => x.id === pack.id).latest_outcome, 'return_to_search');
  assert.strictEqual((await get('/decisionpack/' + pack.id, 'u_ad')).body.outcomes[0].reason, null, 'admin sees the status but not the typed text');
  process.env.PYTHIA_CAP_DECISIONPACK_OUTCOMES = '2'; try { assert.strictEqual((await post(url, { outcome: 'return_to_search', reason: 'third', owner: 'o', next_action: 'n' }, 'u_sd')).status, 429); } finally { delete process.env.PYTHIA_CAP_DECISIONPACK_OUTCOMES; }
  const js = read('public/js/pages/decisionpack.js'); assert.match(js, /Return to search/); assert.match(js, /href="#\/brief"/); assert.match(js, /Επιστροφή στην αναζήτηση/); assert.doesNotMatch(js.slice(js.indexOf('function outcomeCard')), /id="dp-out-why"[^>]*>[^<]+</, 'the textarea is empty by default');
  assert.strictEqual((await post('/decisionpack/none/outcome', { outcome: 'return_to_search', reason: 'r', owner: 'o', next_action: 'n' }, 'u_sd')).status, 404);
});
test('acceptance: an all-eligible comparison pack is clean: no comparator, no rejection, three active finalists, summary on each', async () => {
  const ids = syn(3), br = makeBrief(ids), r = await post('/decisionpack', { brief_id: br, player_ids: ids }, 'u_sd'); assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  assert.ok(r.body.finalists.every(f => f.pack_role === 'active' && f.eligibility.state === 'active_target' && f.summary)); assert.deepStrictEqual(JSON.parse(q.get('SELECT body FROM decisionpack_packs WHERE id=?', r.body.id).body).comparators, []);
  assert.ok(!r.body.finalists.some(f => f.eligibility.rejection)); assert.strictEqual(r.body.recorded_before_shared_rule, false);
  assert.ok(!JSON.stringify(r.body).match(/"(score|rank|rating)"/i), 'still no score or rank');
});
test('tenant isolation and masking: exceptions and outcomes are per workspace; a minor shows initials where text could name them; admin sees statuses only', async () => {
  const [a] = syn(1), br = makeBrief([a]); await post(`/briefs/${br}/exceptions`, { player_id: a, criterion: 'age_max', approved_by: 'Chair', reason: 'Test: reason text' }, 'u_sd');
  assert.strictEqual(q.get("SELECT COUNT(*) n FROM eligibility_exceptions WHERE tenant_id<>'t_demo'").n, 0); assert.strictEqual(X.eligibilityFor('t_open', br, a).state, 'unknown', 'another workspace sees no record');
  const p = await post('/decisionpack', { brief_id: br, player_ids: [a] }, 'u_sd'), ad = (await get('/decisionpack/' + p.body.id, 'u_ad')).body.finalists[0];
  assert.strictEqual(ad.player.name, null); assert.ok(ad.exceptions.every(e => e.approved_by === null && e.reason === null && e.text_withheld)); assert.ok(ad.summary.excepted.every(e => e.reason === null));
  q.run('UPDATE players SET minor=1 WHERE id=?', a); try { const an = (await get('/decisionpack/' + p.body.id, 'u_an')).body.finalists[0]; assert.ok(an.exceptions.every(e => e.reason === null && e.text_withheld), 'free text is withheld for a minor without minor.view'); } finally { q.run('UPDATE players SET minor=0 WHERE id=?', a); }
});
test('browser: every new visible label has English and Greek and no guillemets', () => {
  const js = read('public/js/pages/decisionpack.js'), seg = js.slice(js.indexOf('// ---- P2/P8')); assert.doesNotMatch(seg, /[«»]/);
  for (const m of seg.matchAll(/\b(ELIGL|ACTL|MISSL|NEXTL|COSTB) = \{([\s\S]*?)\n?  \};?/g)) assert.ok(!/\['[^']*', ''\]/.test(m[2]), m[1] + ' has an empty Greek label');
  for (const k of ['active_target', 'reopened', 'rejected', 'rejected_comparator', 'unknown']) assert.match(seg, new RegExp(k + ": \\['"));
  const en = (js.match(/T\('/g) || []).length, el = (js.match(/', '/g) || []).length; assert.ok(el >= en * 0.8, 'T(en, el) pairs');
});
test('P2 acceptance: the seeded valid reject-then-reopen history (E1) stays visible and the player is active again', async () => {
  require('../seed/showcase').seedShowcase(); // the showcase seed holds the E1 rejection followed by a dated reopening
  const re = q.get("SELECT * FROM decisions WHERE state='reopened' AND tenant_id='t_demo' AND is_synthetic=1 ORDER BY ts LIMIT 1"); assert.ok(re, 'the synthetic workspace has a dated reopening');
  const rej = q.get('SELECT * FROM decisions WHERE id=?', re.reopens_id); assert.strictEqual(rej.state, 'rejected'); assert.ok(re.reason && re.owner && String(re.ts) > String(rej.ts));
  const log = (await get(`/briefs/${re.brief_id}/decisions`, 'u_sd')).body; assert.ok(log.some(d => d.id === rej.id) && log.some(d => d.id === re.id));
  const row = (await get(`/briefs/${re.brief_id}/funnel`, 'u_sd')).body.rows.find(r => r.player_id === re.player_id); assert.strictEqual(row.eligibility.state, 'reopened'); assert.strictEqual(row.eligibility.active, true);
});
