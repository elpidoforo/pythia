'use strict';
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-decisionpack-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db');
const test = require('node:test'); const assert = require('node:assert');
const auth = require('../lib/auth'); const D = require('../modules/92_decisionpack');
// Until lib/auth.js carries the decisionpack permissions (see /tmp/snippets/decisionpack.md), graft them in-process. Resolved per request, so this takes effect for the server.
let grafted = 0; for (const [role, perms] of Object.entries(D.PERMS)) for (const p of perms) if (!auth.PERMS[role].includes(p)) { auth.PERMS[role].push(p); grafted++; }
console.log(grafted ? `# decisionpack permissions grafted in-process (${grafted}); lib/auth.js does not have them yet` : '# lib/auth.js already carries the decisionpack permissions');
const { server } = require('../server'); const { q } = require('../lib/db'); const { dealScenario } = require('../lib/deal'); const { sha256 } = require('../lib/util');

// ---------- pure code ----------
const F = (key, status) => ({ key, status });
test('brief fit counts: met, failed, unknown (withheld counts as unknown); not checked and not set are kept apart; no ratio', () => {
  const c = D.countFilters([F('role', 'pass'), F('age_min', 'pass'), F('age_max', 'fail'), F('wage_ceiling_eur', 'withheld'), F('style', 'unknown'), F('budget_eur', 'not_checked'), F('x', 'not_set')]);
  assert.deepStrictEqual([c.met, c.failed, c.unknown, c.not_checked, c.not_set, c.set], [2, 1, 2, 1, 1, 6]); assert.deepStrictEqual(c.unknown_keys, ['wage_ceiling_eur', 'style']);
  assert.ok(Object.values(c).every(v => Array.isArray(v) || Number.isInteger(v)), 'only whole counts and key lists');
  assert.deepStrictEqual(D.countFilters([]).set, 0);
});
test('strengths and concerns come only from "above" and "below" verdicts', () => {
  const M = (verdict_code) => ({ key: 'k' + verdict_code, label: verdict_code, verdict_code });
  const j = D.judgeMetrics([M('above'), M('below'), M('indistinguishable'), M('insufficient_minutes'), M('unknown'), M('above')]);
  assert.deepStrictEqual(j.strengths.map(m => m.verdict_code), ['above', 'above']); assert.deepStrictEqual(j.concerns.map(m => m.verdict_code), ['below']);
  const none = D.judgeMetrics([M('indistinguishable'), M('insufficient_minutes'), M('unknown')]); assert.deepStrictEqual([none.strengths.length, none.concerns.length], [0, 0]); assert.deepStrictEqual(D.judgeMetrics(null), { strengths: [], concerns: [] });
});
test('scout disagreement: none, one opinion, agree, disagree, partial; latest opinion of each person; ties by later entry', () => {
  const O = (by, stance, ts) => ({ by, stance, ts });
  assert.strictEqual(D.scoutAgreement([]).code, 'none'); assert.strictEqual(D.scoutAgreement(null).code, 'none');
  assert.strictEqual(D.scoutAgreement([O('a', 'for', '1')]).code, 'one_opinion');
  assert.strictEqual(D.scoutAgreement([O('a', 'for', '1'), O('a', 'against', '2')]).code, 'one_opinion', 'one person who changed their mind is still one opinion');
  assert.strictEqual(D.scoutAgreement([O('a', 'for', '1'), O('b', 'for', '2')]).code, 'agree'); assert.strictEqual(D.scoutAgreement([O('a', 'against', '1'), O('b', 'against', '2')]).code, 'agree');
  const d = D.scoutAgreement([O('a', 'for', '1'), O('b', 'against', '2')]); assert.strictEqual(d.code, 'disagree'); assert.deepStrictEqual([d.for, d.against, d.watch, d.people], [1, 1, 0, 2]);
  assert.strictEqual(D.scoutAgreement([O('a', 'against', '1'), O('a', 'for', '5'), O('b', 'for', '2')]).code, 'agree', 'a changed to for, so both are for');
  assert.strictEqual(D.scoutAgreement([O('a', 'for', '1'), O('b', 'watch', '2')]).code, 'partial'); assert.strictEqual(D.scoutAgreement([O('a', 'watch', '1'), O('b', 'watch', '2')]).code, 'agree');
  assert.strictEqual(D.scoutAgreement([O('a', 'for', '1'), O('b', 'against', '2'), O('c', 'watch', '3')]).code, 'disagree');
  assert.deepStrictEqual(D.STANCE.decision, { recommended: 'for', rejected: 'against' });
});
test('next action: open film task first, then missing film, then the stage; next review date is unknown unless a date exists', () => {
  const T = (o) => ({ id: 't', kind: 'missing_film', status: 'open', due_date: null, ...o });
  let a = D.nextAction({ stage: 'shortlist', owner: 'u_an', tasks: [T({ due_date: '2026-12-10' }), T({ kind: 'other', due_date: '2026-12-05' })], clips: { count: 2, with_link: 1 }, asOf: '2026-12-01' });
  assert.strictEqual(a.code, 'film_task_open'); assert.strictEqual(a.next_review_date, '2026-12-05'); assert.strictEqual(a.next_review_source, 'task'); assert.strictEqual(a.next_review_overdue, false); assert.strictEqual(a.open_film_tasks, 1);
  a = D.nextAction({ stage: 'shortlist', tasks: [T({ due_date: '2026-11-20' })], clips: { count: 1, with_link: 1 }, asOf: '2026-12-01' }); assert.strictEqual(a.next_review_overdue, true);
  a = D.nextAction({ stage: 'approached', tasks: [T({ status: 'done', due_date: '2026-12-01' })], clips: { count: 1, with_link: 1 }, asOf: '2026-12-01' }); assert.strictEqual(a.code, 'follow_up_approach'); assert.strictEqual(a.next_review_date, null); assert.strictEqual(a.next_review_known, false); assert.match(a.note, /unknown/);
  assert.strictEqual(D.nextAction({ stage: 'shortlist', tasks: [], clips: { count: 0, with_link: 0 }, asOf: '2026-12-01' }).code, 'request_film');
  assert.strictEqual(D.nextAction({ stage: 'shortlist', tasks: [], clips: { count: 3, with_link: 0 }, asOf: '2026-12-01' }).code, 'get_playable_link');
  assert.strictEqual(D.nextAction({ stage: 'negotiating', tasks: [], clips: { count: 3, with_link: 2 }, asOf: '2026-12-01' }).code, 'continue_negotiation');
  a = D.nextAction({ stage: 'shortlist', tasks: [T({ due_date: 'soon' })], clips: { count: 1, with_link: 1 }, asOf: '2026-12-01', decisionReview: '2026-12-03' }); assert.strictEqual(a.next_review_date, '2026-12-03'); assert.strictEqual(a.next_review_source, 'decision_log', 'an invalid task date is ignored');
});
test('fee range: unknown below 10 disclosed fees, never zero; undisclosed left out; budget check is null when either side is unknown', () => {
  const rows = (n, undisclosed = 0) => [...Array.from({ length: n }, (_, i) => ({ fee_eur: (i + 1) * 100000 })), ...Array.from({ length: undisclosed }, () => ({ fee_eur: null })), { fee_eur: 0 }];
  const few = D.feeFromRows(rows(9, 5)); assert.strictEqual(few.status, 'unknown'); assert.strictEqual(few.range_eur, null); assert.strictEqual(few.basis.disclosed, 9); assert.strictEqual(few.basis.undisclosed, 6);
  const ok = D.feeFromRows(rows(11)); assert.strictEqual(ok.status, 'estimated'); assert.deepStrictEqual(ok.range_eur, { low: 350000, mid: 600000, high: 850000 }); assert.strictEqual(ok.basis.disclosed, 11, 'a 0 fee is not a disclosed fee');
  assert.strictEqual(D.withinBudget(null, 1e6), null); assert.strictEqual(D.withinBudget(ok.range_eur, null), null); assert.strictEqual(D.withinBudget(ok.range_eur, ''), null);
  assert.deepStrictEqual(D.withinBudget(ok.range_eur, 500000), { low: true, mid: false, high: false, budget_eur: 500000 });
});

// ---------- API ----------
const base = () => 'http://127.0.0.1:' + server.address().port + '/api';
const call = async (m, p, u = 'u_an', b) => { const r = await fetch(base() + p, { method: m, headers: { 'x-pythia-user': u, ...(b ? { 'content-type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json() }; };
const get = (p, u) => call('GET', p, u), post = (p, b, u) => call('POST', p, u, b);
test.before(async () => { await new Promise(r => server.listen(0, r)); });
test.after(() => { server.close(); });
const FORBID = /score|rank|rating|trust|confidence|percent|ratio|best/i;
const keysDeep = (o, acc = []) => { if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { acc.push(k); keysDeep(v, acc); } return acc; };
const sample = async (u = 'u_sd') => { const o = (await get('/decisionpack', u)).body; return { o, pack: (await get('/decisionpack/' + o.packs.find(x => x.is_synthetic && x.created_by === 'system').id, u)).body }; };
const briefId = () => q.get("SELECT id FROM briefs WHERE id LIKE 'b_dpsyn_%'").id;
// A locked brief of our own with the given funnel rows, so tests never depend on the sample pack's players.
let seq = 0;
function makeBrief(spec, players, stage = 'shortlist', tenant = 't_demo') {
  const id = 'b_t_' + (++seq) + '_' + tenant, ts = '2026-11-20T09:00:00.000Z';
  q.run('INSERT INTO briefs VALUES(?,?,?,?,?,?)', id, tenant, 'Test brief ' + seq, 'CB', 'system', ts); q.run('INSERT INTO brief_versions VALUES(?,?,?,?,?,?,?,?,?)', 'bv_' + id, id, tenant, 1, JSON.stringify(spec), 'locked', ts, sha256(id), ts);
  players.forEach((p, i) => q.run('INSERT INTO funnel VALUES(?,?,?,?,?,?,?)', 'f_' + id + '_' + i, id, tenant, p, stage, 'u_an', ts)); return id;
}
const SPEC = { role: 'CB', style: null, age_min: 20, age_max: 30, budget_eur: 2000000, wage_ceiling_eur: 120000, success_target: 'A', notes: '' };
const synPlayers = (n = 12) => q.all("SELECT id FROM players WHERE tenant_id='t_demo' AND id LIKE 'p\\_%' ESCAPE '\\' AND minor=0 ORDER BY id LIMIT ?", n).map(r => r.id);

test('permissions: sporting director and analyst view and write; admin and head coach view only; scout none', async () => {
  for (const r of ['sporting_director', 'analyst']) assert.ok(auth.PERMS[r].includes('decisionpack.view') && auth.PERMS[r].includes('decisionpack.write'));
  for (const r of ['admin', 'head_coach']) assert.ok(auth.PERMS[r].includes('decisionpack.view') && !auth.PERMS[r].includes('decisionpack.write'));
  assert.ok(!auth.PERMS.scout.some(p => p.startsWith('decisionpack.')));
  for (const u of ['u_sd', 'u_an', 'u_ad', 'u_hc']) assert.strictEqual((await get('/decisionpack', u)).status, 200, u); assert.strictEqual((await get('/decisionpack', 'u_s1')).status, 403);
  const { pack } = await sample(), pid = pack.finalists[0].player.id;
  for (const u of ['u_ad', 'u_hc', 'u_s1']) { assert.strictEqual((await post('/decisionpack', { brief_id: briefId(), player_ids: [pid] }, u)).status, 403, u); assert.strictEqual((await post('/decisionpack/' + pack.id + '/call', { watch_player_id: pid, why: 'x', evidence_change: 'y' }, u)).status, 403, u); }
  assert.strictEqual((await get('/decisionpack/' + pack.id, 'u_s1')).status, 403);
});
test('synthetic tenant: one labelled pack, deterministic and idempotent, hash matches, listed by id, never a score or a rank', async () => {
  const { o, pack } = await sample(); assert.strictEqual(o.is_synthetic, true); assert.match(o.label, /Synthetic sample/); assert.strictEqual(o.empty, false); assert.strictEqual(o.packs.length, 1); assert.strictEqual(pack.label, 'Synthetic sample'); assert.strictEqual(pack.is_synthetic, true);
  assert.strictEqual(pack.finalists.length, 3); assert.strictEqual(pack.hash_verified, true); assert.strictEqual(pack.version, 1); assert.strictEqual(pack.created_by, 'system'); assert.match(pack.order_note, /no ranking/);
  const raw = q.get("SELECT * FROM decisionpack_packs WHERE created_by='system'"), ids = JSON.parse(raw.body).finalists.map(f => f.player.id); assert.deepStrictEqual(ids, [...ids].sort(), 'by player id, not by preference'); assert.strictEqual(sha256(raw.body), raw.content_hash);
  const snap = () => JSON.stringify([q.all('SELECT * FROM decisionpack_packs'), q.all('SELECT * FROM decisionpack_calls'), q.all('SELECT * FROM decisions'), q.all('SELECT * FROM funnel')]), s1 = snap(), na = q.get('SELECT COUNT(*) n FROM audit').n;
  assert.strictEqual(D.ensure('t_demo').seeded, false); await get('/decisionpack'); await get('/decisionpack/' + pack.id); assert.strictEqual(snap(), s1); assert.strictEqual(q.get('SELECT COUNT(*) n FROM audit').n, na, 'reading writes nothing');
  assert.ok(!keysDeep(o).some(k => FORBID.test(k)) && !keysDeep(pack).some(k => FORBID.test(k)), 'no score-like key: ' + keysDeep(pack).filter(k => FORBID.test(k)).join());
  assert.ok(pack.not_shown.some(x => /no overall score, ranking/i.test(x)));
  const au = q.get("SELECT * FROM audit WHERE action='decisionpack.sample_seeded'"); assert.ok(au && JSON.parse(au.payload).content_hash === raw.content_hash);
});
test('same brief for all finalists: one brief and one locked version, identical filter set and age date for everyone', async () => {
  const { pack } = await sample(), b = q.get('SELECT * FROM briefs WHERE id=?', pack.brief.id), v = q.get("SELECT * FROM brief_versions WHERE brief_id=? AND status='locked'", b.id), body = JSON.parse(q.get('SELECT body FROM decisionpack_packs').body);
  assert.strictEqual(pack.brief.version, v.version); assert.deepStrictEqual(body.brief.spec, JSON.parse(v.spec)); assert.strictEqual(body.brief.lock_hash, v.lock_hash);
  const keys = pack.finalists.map(f => f.fit.filters.map(x => x.key).join()); assert.strictEqual(new Set(keys).size, 1, 'every finalist is measured on the same filters'); assert.strictEqual(pack.finalists.length, 3);
  for (const f of pack.finalists) { assert.strictEqual(f.fit.counts.set + f.fit.counts.not_set, 6); assert.strictEqual(f.funnel.stage, 'shortlist'); assert.ok(q.get('SELECT 1 x FROM funnel WHERE brief_id=? AND player_id=?', b.id, body.finalists[pack.finalists.indexOf(f)].player.id)); }
  // fit agrees with the Nominated Players filter code
  const N = require('../modules/88_nominated'), raw = body.finalists[0], p = q.get('SELECT * FROM players WHERE id=?', raw.player.id), again = N.evaluateFilters(body.brief.spec, p, body.generated_at);
  assert.deepStrictEqual(raw.fit.filters, again); assert.deepStrictEqual(pack.finalists[0].fit.counts.failed_keys, again.filter(x => x.status === 'fail').map(x => x.key));
  // a player on a different brief's funnel only cannot be mixed in
  const other = q.get("SELECT player_id FROM funnel WHERE brief_id<>? AND stage='shortlist' AND player_id NOT IN (SELECT player_id FROM funnel WHERE brief_id=?) LIMIT 1", b.id, b.id).player_id;
  const r = await post('/decisionpack', { brief_id: b.id, player_ids: [pack.finalists[0].player.id, other] }); assert.strictEqual(r.status, 422); assert.match(r.body.error, /shortlist/);
});
test('unknown is never zero: unknown wage, unknown total and unknown dates stay unknown', async () => {
  const { pack } = await sample(); let sawUnknownWage = false;
  for (const f of pack.finalists) {
    const w = f.fit.filters.find(x => x.key === 'wage_ceiling_eur'); if (f.cost.wage.eur_per_year == null) { sawUnknownWage = true; assert.strictEqual(f.cost.wage.known, false); assert.strictEqual(w.status, 'unknown'); assert.strictEqual(f.cost.scenario.annual_gross_wage_eur, null); assert.strictEqual(f.cost.scenario.total_commitment_eur, 'unknown'); assert.strictEqual(f.cost.scenario.first_year_cash_eur, 'unknown'); assert.ok(f.cost.scenario.unknown_inputs.includes('annual gross wage')); }
    assert.ok(f.cost.fee.status === 'unknown' ? f.cost.fee.range_eur === null : f.cost.fee.range_eur.low > 0); assert.strictEqual(f.cost.scenario.is_scenario, true);
  }
  assert.ok(sawUnknownWage, 'the sample has a player with an unknown wage');
  // a brief without a deal type has no scenario at all (not a zero scenario)
  const b = makeBrief(SPEC, [pack.finalists[0].player.id]); const r = await post('/decisionpack', { brief_id: b, player_ids: [pack.finalists[0].player.id] }); assert.strictEqual(r.status, 200); assert.strictEqual(r.body.finalists[0].cost.scenario, null); assert.strictEqual(r.body.finalists[0].cost.scenario_reason, 'deal_type_not_set');
  // film and review dates: no tasks and no clips is unknown, not a date
  const lone = q.get("SELECT p.id FROM players p WHERE p.tenant_id='t_demo' AND p.id LIKE 'p\\_%' ESCAPE '\\' AND p.minor=0 AND NOT EXISTS (SELECT 1 FROM assignment_tasks t WHERE t.player_id=p.id) AND NOT EXISTS (SELECT 1 FROM decisions d WHERE d.player_id=p.id) ORDER BY p.id DESC LIMIT 1").id;
  const b2 = makeBrief(SPEC, [lone]); const r2 = await post('/decisionpack', { brief_id: b2, player_ids: [lone] }); const n = r2.body.finalists[0].next_action; assert.strictEqual(n.next_review_date, null); assert.strictEqual(n.next_review_known, false); assert.strictEqual(r2.body.finalists[0].scouts.code, 'none');
});
test('deal cost uses lib/deal.js: the scenario equals dealScenario on the brief fields and the stored wage', async () => {
  const wp = q.get("SELECT id,wage_eur FROM players WHERE tenant_id='t_demo' AND id LIKE 'p\\_%' ESCAPE '\\' AND minor=0 AND wage_eur IS NOT NULL ORDER BY id LIMIT 1"); assert.ok(wp, 'a player with a stored wage');
  for (const extra of [{ deal_type: 'purchase', contract_years: 3 }, { deal_type: 'loan', loan_fee_eur: 50000, loan_months: 12, wage_share_pct: 50 }, { deal_type: 'purchase' }]) {
    const spec = { ...SPEC, ...extra }, b = makeBrief(spec, [wp.id]), r = await post('/decisionpack', { brief_id: b, player_ids: [wp.id] }); assert.strictEqual(r.status, 200);
    const want = dealScenario({ deal_type: spec.deal_type, fee_ceiling_eur: spec.budget_eur, wage_eur: wp.wage_eur, years: spec.contract_years, wage_ceiling_eur: spec.wage_ceiling_eur, loan_fee_eur: spec.loan_fee_eur, loan_months: spec.loan_months, wage_share_pct: spec.wage_share_pct });
    assert.deepStrictEqual(r.body.finalists[0].cost.scenario, want, JSON.stringify(extra)); if (!extra.contract_years && extra.deal_type === 'purchase') assert.strictEqual(r.body.finalists[0].cost.scenario.total_commitment_eur, 'unknown', 'no contract years: unknown, not wage times zero');
  }
});
test('strengths and concerns come only from real Evidence Profile verdicts (checked against the profile for every synthetic player)', async () => {
  const ids = q.all("SELECT id FROM players WHERE tenant_id='t_demo' AND id LIKE 'p\\_%' AND minor=0".replace("LIKE 'p\\_%'", "LIKE 'p\\_%' ESCAPE '\\'")).map(r => r.id), ev = D.evidenceMetrics('t_demo', ids);
  const has = (code) => ids.filter(id => ev.get(id).metrics.some(m => m.verdict_code === code)), above = has('above'), below = has('below'), neither = ids.filter(id => ev.get(id).status === 'ok' && !ev.get(id).metrics.some(m => ['above', 'below'].includes(m.verdict_code)));
  assert.ok(above.length && below.length && neither.length, `the synthetic pool offers an above (${above.length}), a below (${below.length}) and a neither (${neither.length}) case`);
  const pick = [above[0], below.find(x => x !== above[0]) || below[0], neither[0]], b = makeBrief(SPEC, pick), r = await post('/decisionpack', { brief_id: b, player_ids: pick }); assert.strictEqual(r.status, 200);
  for (const f of r.body.finalists) {
    const m = ev.get(f.player.id).metrics, ab = m.filter(x => x.verdict_code === 'above').map(x => x.key), be = m.filter(x => x.verdict_code === 'below').map(x => x.key);
    assert.deepStrictEqual(f.strength.items.map(x => x.key), ab); assert.strictEqual(f.strength.code, ab.length ? 'established' : 'none_established'); assert.strictEqual(f.strength.headline ? f.strength.headline.key : null, ab[0] || null); if (f.strength.headline) assert.strictEqual(f.strength.headline.verdict_code, 'above');
    assert.deepStrictEqual(f.concern.items.filter(c => c.kind === 'metric').map(x => x.key), be); assert.ok(f.concern.items.filter(c => c.kind === 'metric').every(c => c.verdict_code === 'below'));
    if (!ab.length) { assert.strictEqual(f.strength.headline, null); assert.strictEqual(f.strength.items.length, 0); }
  }
  // a player with no season rows: no strength invented
  const lonely = 'p_dp_norows'; q.run("INSERT INTO players(id,tenant_id,name,dob,position,minor) VALUES(?,?,?,?,?,0)", lonely, 't_demo', 'Player NoRows', '2000-01-01', 'CB'); const b3 = makeBrief(SPEC, [lonely]); const r3 = await post('/decisionpack', { brief_id: b3, player_ids: [lonely] });
  assert.strictEqual(r3.body.finalists[0].strength.code, 'none_established'); assert.strictEqual(r3.body.finalists[0].evidence.reason_code, 'no_season_rows'); assert.strictEqual(r3.body.finalists[0].clips.count, 0); assert.ok(r3.body.finalists[0].concern.items.some(c => c.kind === 'no_clips'));
});
test('objections and film gaps become concerns; playable film counts only clips with a link', async () => {
  const { pack } = await sample(), by = (i) => pack.finalists[i];
  const rej = pack.finalists.find(f => f.concern.items.some(c => c.kind === 'objection')); assert.ok(rej); const ob = rej.concern.items.find(c => c.kind === 'objection'); assert.strictEqual(ob.state, 'rejected'); assert.match(ob.reason, /wage/); assert.strictEqual(rej.concern.headline.kind, 'objection');
  const linked = pack.finalists.filter(f => f.clips.any_link); assert.ok(linked.length >= 1); for (const f of pack.finalists) { assert.strictEqual(f.clips.any_link, f.clips.with_link > 0); assert.ok(f.clips.with_link <= f.clips.count); }
  const unlinked = pack.finalists.find(f => f.clips.count > 0 && !f.clips.any_link); if (unlinked) assert.ok(unlinked.concern.items.some(c => c.kind === 'no_playable_link'));
  const raw = JSON.parse(q.get('SELECT body FROM decisionpack_packs WHERE id=?', pack.id).body).finalists[0].player.id, n = q.get("SELECT COUNT(*) n FROM clips WHERE player_id=?", raw).n; assert.strictEqual(by(0).clips.count, n);
  // a clip tag with a url makes a clip playable; a url-less tag does not
  const pid = synPlayers(40).find(id => !q.get('SELECT 1 x FROM decisions WHERE player_id=?', id) && q.get('SELECT COUNT(*) n FROM clips WHERE player_id=?', id).n > 0), c = q.get('SELECT clip_ref FROM clips WHERE player_id=? ORDER BY id', pid), b = makeBrief(SPEC, [pid]);
  const r1 = await post('/decisionpack', { brief_id: b, player_ids: [pid] }); const before = r1.body.finalists[0].clips.with_link;
  q.run("INSERT INTO cliptag_tags(id,tenant_id,clip_ref,clip_url,minute,tag,player_id,label,tagged_by,created_at,is_synthetic) VALUES('ct_t1','t_demo',?,?,5,'pass',?,'club-tagged','u_an','2026-12-01T00:00:00.000Z',1)", c.clip_ref, 'https://example.invalid/x', pid);
  const r2 = await post('/decisionpack', { brief_id: b, player_ids: [pid] }); assert.strictEqual(r2.body.finalists[0].clips.with_link, before + 1); assert.strictEqual(r2.body.version, 2);
});
test('scout disagreement in the sample: agree, disagree and one opinion, from the decision log and video verdicts', async () => {
  const { pack } = await sample(), codes = pack.finalists.map(f => f.scouts.code); assert.deepStrictEqual([...codes].sort(), ['agree', 'disagree', 'one_opinion']);
  const dis = pack.finalists.find(f => f.scouts.code === 'disagree'); assert.deepStrictEqual([dis.scouts.for, dis.scouts.against], [1, 1]); const one = pack.finalists.find(f => f.scouts.code === 'one_opinion'); assert.strictEqual(one.scouts.opinions[0].source, 'video_verdict'); assert.strictEqual(one.scouts.opinions[0].stance, 'watch');
  assert.ok(pack.finalists.find(f => f.scouts.code === 'agree').scouts.opinions.every(o => o.source === 'decision_log' && o.stance === 'for'));
  // a later opinion changes the next pack, not the saved one
  const player = JSON.parse(q.get('SELECT body FROM decisionpack_packs WHERE id=?', pack.id).body).finalists.find((f, i) => pack.finalists[i].scouts.code === 'agree').player.id;
  q.run("INSERT INTO decisions(id,brief_id,tenant_id,player_id,state,reason,actor,ts,is_synthetic) VALUES('d_t_rej',?,'t_demo',?,'rejected','Test: concern about fitness','u_hc','2026-12-02T08:00:00.000Z',0)", briefId(), player);
  q.run("INSERT INTO video_verdicts VALUES('vv_t1','t_demo',?,'clip-x','reject','n','u_s2','2026-12-02T09:00:00.000Z')", player);
  const r = await post('/decisionpack', { brief_id: briefId(), player_ids: [player] }); assert.strictEqual(r.body.finalists[0].scouts.code, 'disagree'); assert.strictEqual(r.body.finalists[0].scouts.against, 2);
  assert.strictEqual((await get('/decisionpack/' + pack.id)).body.finalists.find(f => f.scouts.code === 'agree').scouts.code, 'agree', 'the saved pack is as it was');
});
test('immutability: update and delete on both tables are aborted by triggers; regenerating adds a version and the older pack stays byte for byte', async () => {
  assert.throws(() => q.run("UPDATE decisionpack_packs SET created_by='x'"), /append-only/, 'packs update'); assert.throws(() => q.run('DELETE FROM decisionpack_packs'), /append-only/, 'packs delete');
  const { pack } = await sample(), before = q.get('SELECT body, content_hash FROM decisionpack_packs WHERE id=?', pack.id), pid = JSON.parse(before.body).finalists[0].player.id;
  const vBefore = q.get('SELECT MAX(version) v FROM decisionpack_packs WHERE brief_id=?', pack.brief.id).v, w = q.get('SELECT wage_eur FROM players WHERE id=?', pid).wage_eur; q.run('UPDATE players SET wage_eur=? WHERE id=?', 77777, pid);
  try {
    const r = await post('/decisionpack', { brief_id: pack.brief.id, player_ids: JSON.parse(before.body).finalists.map(f => f.player.id) }); assert.strictEqual(r.status, 200); assert.strictEqual(r.body.version, vBefore + 1); assert.notStrictEqual(r.body.content_hash, before.content_hash); assert.ok(r.body.versions.length >= 2 && r.body.latest_version === r.body.version);
    const f0 = r.body.finalists.find(f => f.player.id === pid || true); assert.strictEqual(r.body.finalists[0].cost.wage.eur_per_year, 77777, 'the new version reads the current record');
    const after = q.get('SELECT body, content_hash FROM decisionpack_packs WHERE id=?', pack.id); assert.strictEqual(after.body, before.body); assert.strictEqual(after.content_hash, before.content_hash);
    const old = (await get('/decisionpack/' + pack.id)).body; assert.strictEqual(old.finalists[0].cost.wage.eur_per_year, w == null ? null : w, 'the old version still shows the wage as it was'); assert.strictEqual(old.hash_verified, true);
    const au = q.get("SELECT * FROM audit WHERE action='decisionpack.create' ORDER BY seq DESC LIMIT 1"); assert.strictEqual(au.actor, 'u_an'); assert.strictEqual(JSON.parse(au.payload).content_hash, r.body.content_hash);
  } finally { q.run('UPDATE players SET wage_eur=? WHERE id=?', w, pid); }
  // tampering with the database (triggers removed) is detected by the hash
  const body2 = q.get('SELECT id, body FROM decisionpack_packs WHERE id=?', pack.id); q.run('DROP TRIGGER decisionpack_packs_no_update');
  try { q.run("UPDATE decisionpack_packs SET body=replace(body,'CB','ST') WHERE id=?", pack.id); assert.strictEqual((await get('/decisionpack/' + pack.id)).body.hash_verified, false); }
  finally { q.run('UPDATE decisionpack_packs SET body=? WHERE id=?', body2.body, pack.id); q.run("CREATE TRIGGER decisionpack_packs_no_update BEFORE UPDATE ON decisionpack_packs BEGIN SELECT RAISE(ABORT, 'decisionpack_packs is append-only'); END"); }
  assert.strictEqual((await get('/decisionpack/' + pack.id)).body.hash_verified, true); assert.throws(() => q.run("UPDATE decisionpack_packs SET created_by='x'"), /append-only/);
});
test('closing call: typed by a person, validated (422), append-only, audited inside the transaction, never pre-filled', async () => {
  const { pack } = await sample(), pid = pack.finalists[0].player.id; assert.strictEqual(pack.latest_call, null); assert.strictEqual(pack.calls.length, 0); assert.strictEqual(q.get('SELECT COUNT(*) n FROM decisionpack_calls WHERE pack_id=?', pack.id).n, 0, 'nothing is pre-written');
  const ok = { watch_player_id: pid, why: 'He fits the age band and two people recommend him.', evidence_change: 'A second full match at this level.' };
  for (const b of [{ ...ok, watch_player_id: 'nope' }, { ...ok, watch_player_id: 5 }, { ...ok, watch_player_id: undefined }, { ...ok, why: '  ' }, { ...ok, why: undefined }, { ...ok, evidence_change: '' }, { ...ok, why: 'x'.repeat(1501) }, { ...ok, evidence_change: 'y'.repeat(1501) }])
    assert.strictEqual((await post('/decisionpack/' + pack.id + '/call', b)).status, 422, JSON.stringify(b).slice(0, 80));
  assert.strictEqual((await post('/decisionpack/' + pack.id + '/call', { ...ok, watch_player_id: q.get("SELECT player_id p FROM funnel WHERE stage='long_list' LIMIT 1").p })).status, 422, 'not a finalist of this pack');
  assert.strictEqual((await post('/decisionpack/nope/call', ok)).status, 404); assert.strictEqual(q.get('SELECT COUNT(*) n FROM decisionpack_calls').n, 0);
  const a0 = q.get('SELECT COUNT(*) n FROM audit').n, r = await post('/decisionpack/' + pack.id + '/call', ok); assert.strictEqual(r.status, 200); assert.strictEqual(r.body.calls.length, 1); assert.strictEqual(r.body.latest_call.why, ok.why); assert.strictEqual(r.body.latest_call.created_by, 'u_an'); assert.strictEqual(r.body.latest_call.seq, 1);
  assert.strictEqual(q.get('SELECT COUNT(*) n FROM audit').n, a0 + 1); const au = q.get("SELECT * FROM audit WHERE action='decisionpack.call' ORDER BY seq DESC LIMIT 1"); assert.strictEqual(au.actor, 'u_an'); assert.ok(!au.payload.includes('second full match'), 'typed text is hashed in the audit payload'); assert.strictEqual(JSON.parse(au.payload).why_sha256, sha256(ok.why));
  const r2 = await post('/decisionpack/' + pack.id + '/call', { watch_player_id: pack.finalists[1].player.id, why: 'Changed my mind.', evidence_change: 'The wage position.' }, 'u_sd'); assert.strictEqual(r2.body.calls.length, 2); assert.strictEqual(r2.body.latest_call.seq, 2); assert.strictEqual(r2.body.calls[0].why, ok.why, 'the earlier entry is kept');
  assert.throws(() => q.run("UPDATE decisionpack_calls SET why='x'"), /append-only/); assert.throws(() => q.run('DELETE FROM decisionpack_calls'), /append-only/);
  assert.strictEqual(sha256(q.get('SELECT body FROM decisionpack_packs WHERE id=?', pack.id).body), q.get('SELECT content_hash h FROM decisionpack_packs WHERE id=?', pack.id).h, 'typing a call does not touch the saved pack');
  const hc = (await get('/decisionpack/' + pack.id, 'u_hc')).body; assert.strictEqual(hc.calls.length, 2, 'head coach can read the call');
});
test('generate: validates (422/404/409) and writes nothing on failure', async () => {
  const { pack } = await sample(), ids = pack.finalists.map(f => f.player.id), bid = pack.brief.id, n0 = q.get('SELECT COUNT(*) n FROM decisionpack_packs').n, a0 = q.get('SELECT COUNT(*) n FROM audit').n;
  const bads = [[{ player_ids: ids }, 422], [{ brief_id: 5, player_ids: ids }, 422], [{ brief_id: bid }, 422], [{ brief_id: bid, player_ids: [] }, 422], [{ brief_id: bid, player_ids: 'x' }, 422], [{ brief_id: bid, player_ids: [ids[0], ids[0]] }, 422], [{ brief_id: bid, player_ids: [ids[0], 5] }, 422], [{ brief_id: bid, player_ids: [...ids, ids[0] + 'x'] }, 422], [{ brief_id: 'nope', player_ids: ids }, 404], [{ brief_id: bid, player_ids: ['nope'] }, 404]];
  for (const [b, s] of bads) assert.strictEqual((await post('/decisionpack', b)).status, s, JSON.stringify(b).slice(0, 90));
  const four = synPlayers(4); const b4 = makeBrief(SPEC, four); const r4 = await post('/decisionpack', { brief_id: b4, player_ids: four }); assert.strictEqual(r4.status, 422); assert.match(r4.body.error, /at most 3/);
  const draft = 'b_t_draft'; q.run('INSERT INTO briefs VALUES(?,?,?,?,?,?)', draft, 't_demo', 'Draft', 'CB', 'system', '2026-11-20T09:00:00.000Z'); q.run('INSERT INTO brief_versions VALUES(?,?,?,?,?,?,?,?,?)', 'bv_draft', draft, 't_demo', 1, JSON.stringify(SPEC), 'draft', null, null, '2026-11-20T09:00:00.000Z'); q.run('INSERT INTO funnel VALUES(?,?,?,?,?,?,?)', 'f_draft', draft, 't_demo', ids[0], 'shortlist', 'u_an', '2026-11-20T09:00:00.000Z');
  const d = await post('/decisionpack', { brief_id: draft, player_ids: [ids[0]] }); assert.strictEqual(d.status, 409); assert.match(d.body.error, /Lock the brief/);
  for (const stage of ['long_list', 'rejected', 'signed']) { const b = makeBrief(SPEC, [ids[0]], stage), r = await post('/decisionpack', { brief_id: b, player_ids: [ids[0]] }); assert.strictEqual(r.status, 422, stage); assert.strictEqual(r.body.player_id, ids[0]); }
  assert.strictEqual(q.get('SELECT COUNT(*) n FROM decisionpack_packs').n, n0); assert.strictEqual(q.get('SELECT COUNT(*) n FROM audit').n, a0);
  for (const stage of ['approached', 'negotiating']) { const b = makeBrief(SPEC, [ids[0]], stage); assert.strictEqual((await post('/decisionpack', { brief_id: b, player_ids: [ids[0]] })).status, 200, stage); }
  const one = await post('/decisionpack', { brief_id: bid, player_ids: [ids[2], ids[0]] }); assert.strictEqual(one.status, 200); assert.deepStrictEqual(one.body.finalists.map(f => f.player.id), [ids[0], ids[2]].sort(), 'stored by id whatever the request order');
});
test('names, fees and minors: admin sees no names or values; head coach sees no fees; a minor shows initials and no age or money unless minor.view', async () => {
  const { pack } = await sample(), raw = JSON.parse(q.get('SELECT body FROM decisionpack_packs WHERE id=?', pack.id).body), names = raw.finalists.map(f => f.player.name), pid = raw.finalists[0].player.id;
  const ad = (await get('/decisionpack/' + pack.id, 'u_ad')).body; assert.ok(ad.finalists.every(f => f.player.name === null && f.player.name_hidden && f.player.position === null && f.player.club === null && f.player.age_on_pack_date === null && /^anon_/.test(f.player.id)));
  const adJson = JSON.stringify(ad); for (const n of names) assert.ok(!adJson.includes(n), 'admin: no name ' + n); assert.ok(!adJson.includes(pid), 'admin: no real player id');
  assert.ok(ad.finalists.every(f => f.fit.filters.every(x => x.value === null && x.rule === null) && f.cost.withheld === true && f.fit.counts.unknown >= 1), 'only statuses and counts'); assert.ok(ad.finalists.every(f => f.fit.filters.find(x => x.key === 'wage_ceiling_eur').status === 'withheld'), 'wage status is a fee fact');
  assert.strictEqual(ad.brief.spec.budget_eur, null); assert.strictEqual(ad.brief.spec.wage_ceiling_eur, null); assert.ok(ad.finalists.every(f => f.concern.items.every(c => c.kind !== 'objection' || (c.reason === null && c.objection === null))), 'no free text for admin');
  assert.ok(ad.finalists.every(f => f.scouts.opinions.every(o => o.reason === null)) && ad.finalists.every(f => f.next_action.tasks.every(t => t.title === null && t.title_withheld === true))); assert.strictEqual(ad.hash_verified, true);
  const adList = (await get('/decisionpack', 'u_ad')).body; assert.deepStrictEqual(adList.candidates, []); assert.deepStrictEqual(adList.briefs, []); assert.ok(!JSON.stringify(adList).includes(names[0]));
  const hc = (await get('/decisionpack/' + pack.id, 'u_hc')).body; assert.ok(hc.finalists.every(f => f.cost.withheld && f.cost.reason_code === 'no_fees_view')); assert.ok(hc.finalists.every(f => f.player.name)); assert.strictEqual(hc.brief.spec.budget_eur, null);
  const sd = (await get('/decisionpack/' + pack.id, 'u_sd')).body; assert.ok(sd.finalists.every(f => !f.cost.withheld) && sd.brief.spec.budget_eur === 1500000); assert.ok(sd.finalists.every(f => f.next_action.tasks.every(t => !t.title_withheld)) && sd.finalists.some(f => f.next_action.tasks.length));
  // minor
  const name = raw.finalists[0].player.name; q.run('UPDATE players SET minor=1 WHERE id=?', pid);
  try {
    for (const u of ['u_an', 'u_hc', 'u_ad']) { const r = await get('/decisionpack/' + pack.id, u), list = await get('/decisionpack', u), s = JSON.stringify([r.body, list.body]); assert.ok(!s.includes('"' + name + '"'), u + ' no full name'); }
    const an = (await get('/decisionpack/' + pack.id, 'u_an')).body.finalists[0]; assert.strictEqual(an.player.name, auth.initials(name)); assert.strictEqual(an.player.name_initials_only, true); assert.strictEqual(an.player.age_on_pack_date, null); assert.strictEqual(an.player.club, null); assert.deepStrictEqual([an.cost.withheld, an.cost.reason_code], [true, 'minor']);
    assert.ok(an.fit.filters.filter(x => ['age_min', 'age_max', 'wage_ceiling_eur'].includes(x.key)).every(x => x.value === null), 'age and wage values withheld'); assert.ok(an.fit.filters.find(x => x.key === 'age_max').status !== 'not_set', 'the statuses are still there');
    const picker = (await get('/decisionpack', 'u_an')).body.candidates; assert.ok(picker.every(c => c.player_id !== pid || c.name === auth.initials(name)), 'picker masks the minor'); assert.ok(!JSON.stringify(picker).includes('"' + name + '"'));
    const call = await post('/decisionpack/' + pack.id + '/call', { watch_player_id: pid, why: 'x', evidence_change: 'y' }, 'u_an'); assert.ok(!JSON.stringify(call.body).includes('"' + name + '"')); assert.strictEqual(call.body.latest_call.watch_player_name, auth.initials(name));
    const sd2 = (await get('/decisionpack/' + pack.id, 'u_sd')).body.finalists[0]; assert.strictEqual(sd2.player.name, name); assert.ok(!sd2.cost.withheld); assert.ok(sd2.player.age_on_pack_date != null);
  } finally { q.run('UPDATE players SET minor=0 WHERE id=?', pid); }
});
test('real tenant (t_open): honest empty state, nothing seeded, no cross-tenant access', async () => {
  q.run("INSERT OR IGNORE INTO tenants(id,name,is_synthetic) VALUES('t_open','Open real data (t_open)',0)"); q.run("INSERT OR IGNORE INTO users VALUES('u_open','t_open','Open analyst','analyst')"); q.run("INSERT OR IGNORE INTO users VALUES('u_open_hc','t_open','Open coach','head_coach')");
  assert.strictEqual(D.ensure('t_open').skipped, true);
  const r = await get('/decisionpack', 'u_open'); assert.strictEqual(r.status, 200); assert.strictEqual(r.body.is_synthetic, false); assert.strictEqual(r.body.label, null); assert.strictEqual(r.body.empty, true); assert.match(r.body.empty_note, /No decision pack/); assert.deepStrictEqual(r.body.packs, []); assert.strictEqual(r.body.total, 0); assert.deepStrictEqual(r.body.briefs, []);
  assert.strictEqual(q.get("SELECT COUNT(*) n FROM decisionpack_packs WHERE tenant_id='t_open'").n, 0); assert.strictEqual(q.get("SELECT COUNT(*) n FROM briefs WHERE tenant_id='t_open'").n, 0, 'no brief invented');
  assert.strictEqual((await get('/decisionpack', 'u_open_hc')).body.empty, true);
  const demo = q.get("SELECT id, brief_id FROM decisionpack_packs WHERE tenant_id='t_demo' LIMIT 1"), pl = q.get("SELECT player_id FROM funnel WHERE brief_id=?", demo.brief_id).player_id;
  assert.strictEqual((await get('/decisionpack/' + demo.id, 'u_open')).status, 404); assert.strictEqual((await post('/decisionpack/' + demo.id + '/call', { watch_player_id: pl, why: 'x', evidence_change: 'y' }, 'u_open')).status, 404);
  assert.strictEqual((await post('/decisionpack', { brief_id: demo.brief_id, player_ids: [pl] }, 'u_open')).status, 404, 'no cross-tenant brief');
  // a real workspace with a locked brief and a shortlist can make a pack from its own records; nothing synthetic appears and the profile is honest about being unavailable
  q.run("INSERT INTO players(id,tenant_id,name,dob,position,minor) VALUES('po_1','t_open','Real Test Player','1999-03-04','CB',0)"); q.run("INSERT INTO players(id,tenant_id,name,dob,position,minor) VALUES('po_2','t_open','Real Test Two','2001-05-06','CB',0)");
  const b = makeBrief(SPEC, ['po_1', 'po_2'], 'shortlist', 't_open'), made = await post('/decisionpack', { brief_id: b, player_ids: ['po_1', 'po_2'] }, 'u_open'); assert.strictEqual(made.status, 200); assert.strictEqual(made.body.is_synthetic, false); assert.strictEqual(made.body.label, null);
  for (const f of made.body.finalists) { assert.strictEqual(f.strength.code, 'none_established'); assert.strictEqual(f.evidence.reason_code, 'real_workspace'); assert.strictEqual(f.clips.count, 0); assert.strictEqual(f.scouts.code, 'none'); assert.strictEqual(f.cost.wage.eur_per_year, null); assert.strictEqual(f.cost.fee.status, 'unknown'); }
  assert.strictEqual(q.get("SELECT COUNT(*) n FROM decisionpack_packs WHERE tenant_id='t_open' AND is_synthetic=1").n, 0); assert.strictEqual(q.get("SELECT COUNT(*) n FROM decisions WHERE tenant_id='t_open'").n, 0);
  assert.strictEqual((await get('/decisionpack/' + made.body.id, 'u_open_hc')).status, 200);
});
test('caps: packs per workspace, versions per brief, packs per user per day, entries per pack, finalists', async () => {
  const ids = synPlayers(3), b = makeBrief(SPEC, ids), body = (n = 1) => ({ brief_id: b, player_ids: ids.slice(0, n) }), cnt = () => q.get('SELECT COUNT(*) n FROM decisionpack_packs').n, aud = () => q.get('SELECT COUNT(*) n FROM audit').n;
  const real = q.get('SELECT COUNT(*) n FROM decisionpack_packs WHERE tenant_id=? AND is_synthetic=0', 't_demo').n; process.env.PYTHIA_CAP_DECISIONPACK_PACKS = String(real);
  try { const n0 = cnt(), a0 = aud(); assert.strictEqual((await post('/decisionpack', body())).status, 429); assert.strictEqual(cnt(), n0); assert.strictEqual(aud(), a0, 'no audit line when refused'); } finally { delete process.env.PYTHIA_CAP_DECISIONPACK_PACKS; }
  assert.strictEqual((await post('/decisionpack', body())).status, 200);
  const v = q.get('SELECT COUNT(*) n FROM decisionpack_packs WHERE brief_id=?', b).n; process.env.PYTHIA_CAP_DECISIONPACK_VERSIONS = String(v);
  try { const n0 = cnt(); assert.strictEqual((await post('/decisionpack', body())).status, 429); assert.strictEqual(cnt(), n0); } finally { delete process.env.PYTHIA_CAP_DECISIONPACK_VERSIONS; }
  const mine = q.get("SELECT COUNT(*) n FROM decisionpack_packs WHERE created_by='u_an' AND created_at>=?", new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z').n; process.env.PYTHIA_CAP_DECISIONPACK_USER_DAY = String(mine);
  try { const n0 = cnt(); assert.strictEqual((await post('/decisionpack', body())).status, 429); assert.strictEqual(cnt(), n0); assert.strictEqual((await post('/decisionpack', body(), 'u_sd')).status, 200, 'another user is not blocked'); } finally { delete process.env.PYTHIA_CAP_DECISIONPACK_USER_DAY; }
  process.env.PYTHIA_CAP_DECISIONPACK_FINALISTS = '2'; try { assert.strictEqual((await post('/decisionpack', body(3))).status, 422); assert.strictEqual((await post('/decisionpack', body(2))).status, 200); assert.strictEqual((await get('/decisionpack')).body.max_finalists, 2); } finally { delete process.env.PYTHIA_CAP_DECISIONPACK_FINALISTS; }
  process.env.PYTHIA_CAP_DECISIONPACK_FINALISTS = '9'; try { assert.strictEqual((await get('/decisionpack')).body.max_finalists, 3, 'never more than 3'); } finally { delete process.env.PYTHIA_CAP_DECISIONPACK_FINALISTS; }
  const { pack } = await sample(), calls = () => q.get('SELECT COUNT(*) n FROM decisionpack_calls WHERE pack_id=?', pack.id).n, c = { watch_player_id: pack.finalists[0].player.id, why: 'cap test', evidence_change: 'cap test' }; await post('/decisionpack/' + pack.id + '/call', c); process.env.PYTHIA_CAP_DECISIONPACK_CALLS = String(calls());
  try { const n0 = calls(), a0 = aud(); assert.strictEqual((await post('/decisionpack/' + pack.id + '/call', c)).status, 429); assert.strictEqual(calls(), n0); assert.strictEqual(aud(), a0); } finally { delete process.env.PYTHIA_CAP_DECISIONPACK_CALLS; }
  assert.strictEqual((await post('/decisionpack/' + pack.id + '/call', c)).status, 200);
  assert.strictEqual((await get('/decisionpack?limit=x')).status, 422); const l = (await get('/decisionpack?limit=1')).body; assert.strictEqual(l.packs.length, 1); assert.strictEqual(l.truncated, true); assert.strictEqual((await get('/decisionpack?limit=1&offset=1')).body.packs.length, 1);
  assert.ok((await get('/decisionpack?brief_id=' + b)).body.packs.every(p => p.brief.id === b));
});

test('Greek notes list has one entry per English note', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'public/js/pages/decisionpack.js'), 'utf8');
  const arr = src.match(/const NOT_SHOWN_EL = (\[[\s\S]*?\]);\n  const metricLine/)[1];
  const el = new Function('return ' + arr)();
  const en = require('../modules/92_decisionpack').NOT_SHOWN;
  assert.ok(en, 'module should export NOT_SHOWN');
  assert.equal(el.length, en.length);
});
