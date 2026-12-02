'use strict';
// Round 3 (R3-01, R3-02, R3-10): chronological eligibility as of the pack cut-off, verdict-to-clip evidence, and neutral wording for scout views.
// Written as an audit of the code at commit cbd2fff: each test names the acceptance sentence it checks; the ones that failed first are marked GAP.
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-r3-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db');
const test = require('node:test'); const assert = require('node:assert');
const E = require('../lib/eligibility'); const D = require('../modules/92_decisionpack'); const X = require('../modules/97_eligibility');
const { server } = require('../server'); const { q } = require('../lib/db'); const { sha256 } = require('../lib/util');
let port; const base = () => `http://localhost:${port}/api`;
const call = async (m, p, u = 'u_an', b) => { const r = await fetch(base() + p, { method: m, headers: { 'x-pythia-user': u, ...(b ? { 'content-type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json() }; };
const get = (p, u) => call('GET', p, u), post = (p, b, u) => call('POST', p, u, b);
test.before(async () => { await new Promise(r => server.listen(0, () => { port = server.address().port; r(); })); });
test.after(() => { server.close(); });
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const SPEC = { role: 'CB', style: null, age_min: 20, age_max: 30, budget_eur: 2000000, wage_ceiling_eur: 120000, success_target: 'A', notes: '' };
let seq = 0;
function makeBrief(players, stage = 'shortlist') {
  const id = 'b_r3_' + (++seq), ts = '2026-11-20T09:00:00.000Z';
  q.run('INSERT INTO briefs VALUES(?,?,?,?,?,?)', id, 't_demo', 'R3 brief ' + seq, 'CB', 'system', ts); q.run('INSERT INTO brief_versions VALUES(?,?,?,?,?,?,?,?,?)', 'bv_' + id, id, 't_demo', 1, JSON.stringify(SPEC), 'locked', ts, sha256(id), ts);
  players.forEach((p, i) => q.run('INSERT INTO funnel VALUES(?,?,?,?,?,?,?)', 'f_' + id + '_' + i, id, 't_demo', p, stage, 'u_an', ts)); return id;
}
const syn = (n, off = 40) => q.all("SELECT id FROM players WHERE tenant_id='t_demo' AND id LIKE 'p\\_%' ESCAPE '\\' AND minor=0 ORDER BY id LIMIT ? OFFSET ?", n, off).map(r => r.id);
let dseq = 0;
const dec = (br, pid, state, ts, o = {}) => { const id = o.id || 'd_r3_' + (++dseq); q.run('INSERT INTO decisions(id,brief_id,tenant_id,player_id,state,reason,actor,ts,owner,reopens_id,evidence_kind,evidence_ref,is_synthetic) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,0)', id, br, 't_demo', pid, state, o.reason === undefined ? 'Test: ' + state : o.reason, o.actor || 'u_sd', ts, o.owner || null, o.reopens_id || null, state === 'recommended' ? 'player' : null, state === 'recommended' ? pid : null); return id; };
const Dn = (id, state, ts, o = {}) => ({ id, state, ts, reason: 'Test', owner: state === 'reopened' ? 'u_sd' : null, actor: 'u_sd', ...o });

// ================= R3-01 pure =================
test('R3-01 tie-break is explicit, exported and deterministic: same timestamp, the later insertion wins; input order is the insertion order', () => {
  assert.ok(typeof E.TIE_BREAK === 'string' && /timestamp/i.test(E.TIE_BREAK) && /insertion/i.test(E.TIE_BREAK), 'documented in the lib');
  const T = '2026-11-28T09:00:00.000Z', rej = Dn('r', 'rejected', T), reo = Dn('o', 'reopened', T);
  assert.strictEqual(E.currentEligibility({ stage: 'shortlist', decisions: [reo, rej] }).state, 'rejected', 'rejection inserted after the reopening wins');
  assert.strictEqual(E.currentEligibility({ stage: 'shortlist', decisions: [rej, reo] }).state, 'reopened', 'reopening inserted after the rejection wins');
});
test('R3-01 GAP: one ordered list gives the state AND the later-reopened annotation: reopened 26th, recommended 27th, rejected 28th is rejected and the 28th rejection is not reopened', () => {
  const ds = [Dn('r0', 'rejected', '2026-11-20T09:00:00.000Z'), Dn('o1', 'reopened', '2026-11-26T09:00:00.000Z', { reopens_id: 'r0' }), Dn('rec', 'recommended', '2026-11-27T09:00:00.000Z'), Dn('r1', 'rejected', '2026-11-28T09:00:00.000Z')];
  assert.strictEqual(E.currentEligibility({ stage: 'shortlist', decisions: ds }).state, 'rejected');
  const h = E.rejectionHistory(ds), by = (id) => h.find(x => x.decision_id === id);
  assert.strictEqual(by('r0').reopened_later, true); assert.strictEqual(by('r0').reopened_by.decision_id, 'o1');
  assert.strictEqual(by('r1').reopened_later, false, 'the 28th rejection was never reopened');
});
test('R3-01 GAP: a reopening is read by its date, not by its pointer: a reopening dated 26th that points at the 28th rejection does not reopen it', () => {
  const ds = [Dn('r1', 'rejected', '2026-11-28T09:00:00.000Z'), Dn('o1', 'reopened', '2026-11-26T09:00:00.000Z', { reopens_id: 'r1' })];
  assert.strictEqual(E.currentEligibility({ stage: 'shortlist', decisions: ds }).state, 'rejected');
  assert.strictEqual(E.rejectionHistory(ds).find(x => x.decision_id === 'r1').reopened_later, false);
});
test('R3-01 GAP: a recorded reopening on the 29th with owner and reason restores eligibility from that date; without owner or reason it does not; as-of the 28th it is still rejected', () => {
  const base = [Dn('r1', 'rejected', '2026-11-28T09:00:00.000Z')], reo = Dn('o2', 'reopened', '2026-11-29T09:00:00.000Z', { reopens_id: 'r1' });
  const now = E.currentEligibility({ stage: 'shortlist', decisions: [...base, reo] }); assert.strictEqual(now.state, 'reopened'); assert.strictEqual(now.since, '2026-11-29T09:00:00.000Z'); assert.strictEqual(now.owner, 'u_sd'); assert.ok(now.reason);
  const asOf28 = E.currentEligibility({ stage: 'shortlist', decisions: [...base, reo], asOf: '2026-11-28T12:00:00.000Z' }); assert.strictEqual(asOf28.state, 'rejected', 'a pack created on the 28th keeps its historical state');
  assert.strictEqual(E.currentEligibility({ stage: 'shortlist', decisions: [...base, reo], asOf: '2026-11-29T09:00:00.000Z' }).state, 'reopened', 'cut-off is inclusive');
  assert.notStrictEqual(E.currentEligibility({ stage: 'shortlist', decisions: [...base, { ...reo, owner: null }] }).state, 'reopened');
  assert.strictEqual(E.rejectionHistory([...base, reo], { asOf: '2026-11-28T12:00:00.000Z' }).find(x => x.decision_id === 'r1').reopened_later, false, 'the annotation is as-of too');
  assert.strictEqual(E.rejectionHistory([...base, reo]).find(x => x.decision_id === 'r1').reopened_later, true);
  assert.strictEqual(E.rejectionHistory([...base, { ...reo, owner: null }]).find(x => x.decision_id === 'r1').reopened_later, false, 'an incomplete reopening restores nothing, so it is not "later reopened"');
});

// ================= R3-01 API =================
const comparatorPack = async (br, c1, other) => post('/decisionpack', { brief_id: br, player_ids: [other, c1], comparator_ids: [c1] }, 'u_sd');
test('R3-01 C1 case (already passing) in a saved pack: rejected 28th after a reopening on the 26th; the pack says rejected and does NOT annotate the 28th rejection as later reopened', async () => {
  const [other, c1] = syn(2, 41), br = makeBrief([other, c1]);
  const r0 = dec(br, c1, 'rejected', '2026-11-20T09:00:00.000Z'); dec(br, c1, 'reopened', '2026-11-26T09:00:00.000Z', { reopens_id: r0, owner: 'u_sd' }); dec(br, c1, 'recommended', '2026-11-27T09:00:00.000Z'); const r1 = dec(br, c1, 'rejected', '2026-11-28T09:00:00.000Z');
  const r = await comparatorPack(br, c1, other); assert.strictEqual(r.status, 200);
  const f = r.body.finalists.find(x => x.player.id === c1); assert.strictEqual(f.eligibility.state, 'rejected'); assert.strictEqual(f.pack_role, 'comparator');
  const ob = f.concern.items.filter(c => c.kind === 'objection'), o1 = ob.find(x => x.decision_id === r1), o0 = ob.find(x => x.decision_id === r0);
  assert.strictEqual(o1.superseded, false, 'the 28th rejection was not reopened'); assert.strictEqual(o0.superseded, true, 'the 20th rejection was');
  const sel = (await get('/decisionpack', 'u_sd')).body.candidates.find(c => c.brief_id === br && c.player_id === c1); assert.strictEqual(sel.eligibility.state, 'rejected'); assert.strictEqual(sel.stage, 'shortlist'); assert.strictEqual(sel.eligibility.stage_conflict, true);
});
test('R3-01 GAP: seeded-style pointer that disagrees with the dates (reopening dated before the rejection it points at): the pack does not say "later reopened"', async () => {
  const [other, c1] = syn(2, 43), br = makeBrief([other, c1]);
  const r1 = dec(br, c1, 'rejected', '2026-11-28T09:00:00.000Z'); dec(br, c1, 'reopened', '2026-11-26T10:00:00.000Z', { reopens_id: r1, owner: 'u_sd' });
  const f = (await comparatorPack(br, c1, other)).body.finalists.find(x => x.player.id === c1);
  assert.strictEqual(f.eligibility.state, 'rejected'); assert.strictEqual(f.concern.items.find(c => c.decision_id === r1).superseded, false);
});
test('R3-01 GAP: as-of evaluation of a new pack: a pack cut off on the 28th does not see the 29th reopening; a pack cut off on the 29th does; the cut-off and tie-break are written into the pack', () => {
  const [other, c1] = syn(2, 45), br = makeBrief([other, c1]), brief = { id: br, title: 't', version: 1, lock_hash: 'x', locked_at: 'x', spec: SPEC };
  const r1 = dec(br, c1, 'rejected', '2026-11-28T09:00:00.000Z'); dec(br, c1, 'reopened', '2026-11-29T09:00:00.000Z', { reopens_id: r1, owner: 'u_sd' });
  const at28 = D.buildBody('t_demo', brief, [other, c1], '2026-11-28T12:00:00.000Z', false, new Set([c1])), at29 = D.buildBody('t_demo', brief, [other, c1], '2026-11-29T12:00:00.000Z', false, new Set());
  const a = at28.finalists.find(f => f.player.id === c1), b = at29.finalists.find(f => f.player.id === c1);
  assert.strictEqual(a.eligibility.state, 'rejected'); assert.strictEqual(a.concern.items.find(c => c.decision_id === r1).superseded, false); assert.strictEqual(a.funnel.latest_decision.state, 'rejected');
  assert.strictEqual(b.eligibility.state, 'reopened'); assert.strictEqual(b.concern.items.find(c => c.decision_id === r1).superseded, true); assert.strictEqual(b.funnel.latest_decision.state, 'reopened');
  assert.strictEqual(at28.eligibility_as_of, '2026-11-28T12:00:00.000Z'); assert.strictEqual(at28.eligibility_tie_break, E.TIE_BREAK);
});
test('R3-01 GAP: the pack selector shows the unresolved funnel-versus-decision conflict, in both languages (source check)', () => {
  const js = read('public/js/pages/decisionpack.js'), pk = js.slice(js.indexOf('function picker'), js.indexOf('function picker') + 4200);
  assert.match(pk, /stage_conflict/, 'the selector reads the conflict flag'); assert.match(pk, /Funnel stage/i); assert.match(pk, /Στάδιο χοάνης/);
});
test('R3-01 GAP: a rejected comparator is excluded from the action list: reference only, no film, owner or deal actions, and the next action says so', async () => {
  const [other, c1] = syn(2, 47), br = makeBrief([other, c1]); dec(br, c1, 'rejected', '2026-11-28T09:00:00.000Z');
  const f = (await comparatorPack(br, c1, other)).body.finalists.find(x => x.player.id === c1);
  assert.strictEqual(f.summary.actionable, 'no'); assert.ok(f.summary.missing.length >= 1 && f.summary.missing.every(m => m.action === 'reference_only'), JSON.stringify(f.summary.missing.map(m => m.action)));
  assert.strictEqual(f.next_action.code, 'reference_only');
  const js = read('public/js/pages/decisionpack.js'); assert.match(js, /reference_only: \['[^']+', '[^']+'\]/, 'ACTION label in both languages');
  const act = (await comparatorPack(br, c1, other)).body.finalists.find(x => x.player.id === other); assert.notStrictEqual(act.next_action.code, 'reference_only');
});
test('R3-01 the rejected comparator is labelled in both languages and in the print markup (already passing, kept as a regression)', () => {
  const js = read('public/js/pages/decisionpack.js'); assert.match(js, /COMPARATOR/); assert.match(js, /ΣΥΓΚΡΙΤΗΣ/); assert.match(js, /data-pack-role="comparator"/); assert.match(js, /\.dp-cmp\{outline/);
});

// ================= R3-02 =================
let pseq = 0;
function b1() { // a fresh player with four own clips (clips 1-4) and one clip that belongs to another player ("clip 2" of the live test)
  const ids = syn(200, 60).filter(id => !q.get('SELECT 1 x FROM decisions WHERE player_id=?', id) && !q.get('SELECT 1 x FROM video_verdicts WHERE player_id=?', id) && !q.get('SELECT 1 x FROM clips WHERE player_id=?', id));
  const n = ++pseq, p = ids[n], other = ids[n + 30], mk = (pid, k) => { const ref = `r3-clip-${n}-${k}`; q.run("INSERT INTO clips(id,tenant_id,player_id,clip_ref,match_id,minute,tag,length_s,has_video,is_synthetic) VALUES(?,?,?,?,NULL,?,'pass',30,0,1)", 'c_' + ref, 't_demo', pid, ref, 10 + k); return ref; };
  const own = [1, 2, 3, 4].map(k => mk(p, k)), foreign = mk(other, 9);
  return { p, own, foreign };
}
const vv = (id, p, clip, verdict, scout, ts) => q.run('INSERT INTO video_verdicts VALUES(?,?,?,?,?,?,?,?)', id, 't_demo', p, clip, verdict, 'Test note ' + id, scout, ts);
test('R3-02 B1: clips 3 and 4 cannot inherit a qualifying opinion from clip 2 (a verdict on another player\'s clip); it is listed as excluded evidence with a reason and kept in the record', async () => {
  const { p, own, foreign } = b1(), br = makeBrief([p]); vv('vv_r3_c2', p, foreign, 'watch', 'u_s2', '2026-11-29T09:00:00.000Z');
  const f = (await post('/decisionpack', { brief_id: br, player_ids: [p] }, 'u_sd')).body.finalists[0];
  assert.strictEqual(f.scouts.code, 'none'); assert.strictEqual(f.scouts.people, 0); assert.strictEqual(f.scouts.opinions.length, 0);
  assert.strictEqual(f.scouts.excluded_count, 1); assert.strictEqual(f.scouts.excluded[0].clip_ref, foreign); assert.strictEqual(f.scouts.excluded[0].excluded_reason, 'clip_not_tied_to_player'); assert.strictEqual(q.get("SELECT COUNT(*) n FROM video_verdicts WHERE id='vv_r3_c2'").n, 1);
  assert.ok(!f.scouts.opinions.some(o => own.includes(o.clip_ref)), 'no own clip carries the foreign verdict');
});
test('R3-02 B1: a separate valid Scout 2 verdict on its own clip qualifies and the pack identifies the clip; the excluded one stays excluded; unusable verdicts are removed BEFORE classification', async () => {
  const { p, own, foreign } = b1(), br = makeBrief([p]);
  vv('vv_r3_x', p, foreign, 'reject', 'u_s2', '2026-11-30T09:00:00.000Z'); vv('vv_r3_ok', p, own[1], 'watch', 'u_s2', '2026-11-29T09:00:00.000Z'); dec(br, p, 'recommended', '2026-11-27T09:00:00.000Z');
  const f = (await post('/decisionpack', { brief_id: br, player_ids: [p] }, 'u_sd')).body.finalists[0], s = f.scouts;
  const ok = s.opinions.find(o => o.source === 'video_verdict'); assert.strictEqual(ok.clip_ref, own[1], 'the pack names the clip so the director can verify it'); assert.strictEqual(ok.stance, 'watch');
  assert.strictEqual(s.excluded_count, 1); assert.strictEqual(s.excluded[0].clip_ref, foreign);
  assert.strictEqual(s.against, 0, 'the unusable reject was not classified'); assert.strictEqual(s.code, 'partial'); assert.strictEqual(s.view.key, 'for+watch');
});
test('R3-02 GAP: stored URL, authorized playback and the missing-film task are three separate facts in the pack; a placeholder .invalid link adds zero playable clips', async () => {
  const { p } = b1(), br = makeBrief([p]);
  q.run("INSERT INTO cliptag_tags(id,tenant_id,clip_ref,clip_url,minute,tag,player_id,label,tagged_by,created_at,is_synthetic) VALUES('ct_r3_1','t_demo','r3-clip-link',?,12,'pass',?,'club-tagged','u_an','2026-11-26T09:00:00.000Z',1)", 'https://example.invalid/synthetic-sample-clip', p);
  q.run('INSERT OR IGNORE INTO assignment_tasks VALUES(?,?,?,?,?,?,?,?,NULL,?,?,?,1,?)', 'asg_r3_1', 't_demo', 'missing_film', 'R3 find film', p, 'u_an', '2026-12-10', 'in_progress', 'u_an', '2026-11-28T09:00:00.000Z', '2026-11-28T09:00:00.000Z', 'Synthetic sample');
  const c = (await post('/decisionpack', { brief_id: br, player_ids: [p] }, 'u_sd')).body.finalists[0].clips;
  assert.strictEqual(c.playable, 0); assert.ok(Number.isInteger(c.stored_link) && c.stored_link >= 0, 'stored URL count is its own field'); assert.ok(c.stored_link >= 1, 'the .invalid link is a stored URL');
  assert.strictEqual(c.open_film_tasks, 1, 'the missing-film task is its own field');
  const placeholder = c.refs.find(r => r.clip_ref === 'r3-clip-link'); assert.strictEqual(placeholder.film_status, 'demonstration_placeholder');
  const js = read('public/js/pages/decisionpack.js'); assert.match(js, /stored_link/); assert.match(js, /open_film_tasks/);
});
test('R3-02 GAP: the pack page shows the clip reference next to every qualifying verdict and the reason next to every excluded one, in both languages (source check)', () => {
  const js = read('public/js/pages/decisionpack.js'), sc = js.slice(js.indexOf('function scoutCell'), js.indexOf('function actionCell'));
  assert.match(sc, /o\.clip_ref/, 'qualifying verdict shows its clip'); assert.match(sc, /excluded_reason/, 'excluded verdict shows why'); assert.match(sc, /Clip|clip/); assert.match(sc, /Κλιπ|κλιπ/);
});
test('R3-02 saved packs stay as they were (regression): a verdict counted in a legacy pack is marked at read time, not rewritten', () => {
  assert.match(read('modules/92_decisionpack.js'), /legacy_not_tied/);
});

// ================= R3-10 =================
const SV = require('../lib/scoutviews');
test('R3-10 GAP: explicit expected labels for for/against, for/watch, against/watch, watch/watch, both languages, reviewed wording, never "same direction" for against versus watch', () => {
  const ex = { 'for+against': { show: true }, 'for+watch': { show: true }, 'against+watch': { show: true }, 'watch+watch': { show: true } };
  for (const [k, e] of Object.entries(ex)) { const l = SV.LABELS[k]; assert.ok(l, k + ' has an explicit label'); assert.ok(l.en && l.el && l.en !== l.el, k + ' has English and Greek'); assert.strictEqual(l.show_stances, e.show, k + ' shows the two stances'); assert.ok(l.reviewed_by === null || typeof l.reviewed_by === 'string'); }
  for (const k of Object.keys(SV.LABELS)) { assert.doesNotMatch(SV.LABELS[k].en, /same direction/i, k); assert.doesNotMatch(SV.LABELS[k].el, /ίδια κατεύθυνση/i, k); assert.doesNotMatch(SV.LABELS[k].en + SV.LABELS[k].el, /[«»]/); }
  assert.match(SV.LABELS["against+watch"].en, /not agreement/i); assert.doesNotMatch(SV.LABELS["against+watch"].en, /^Agree/); assert.match(SV.LABELS['against+watch'].en, /defer/i); assert.match(SV.LABELS['for+watch'].en, /defer/i); assert.match(SV.LABELS['watch+watch'].en, /neither|no one|nobody/i);
});
test('R3-10 classify: sets of stances map to the table; watch means deferred and is never counted as agreement; order and repeats do not matter', () => {
  const c = (...s) => SV.classify(s);
  assert.strictEqual(c('for', 'against').key, 'for+against'); assert.strictEqual(c('against', 'for').key, 'for+against'); assert.strictEqual(c('watch', 'for', 'for').key, 'for+watch'); assert.strictEqual(c('against', 'watch').key, 'against+watch'); assert.strictEqual(c('watch', 'watch').key, 'watch+watch');
  assert.strictEqual(c('for', 'for').key, 'for+for'); assert.strictEqual(c('against', 'against').key, 'against+against'); assert.strictEqual(c('for', 'against', 'watch').key, 'for+against+watch');
  assert.strictEqual(c().key, 'none'); assert.strictEqual(c('for').key, 'one'); assert.strictEqual(c('watch').key, 'one');
  assert.strictEqual(c('against', 'watch').agreement, false); assert.strictEqual(c('watch', 'watch').agreement, false); assert.strictEqual(c('for', 'for').agreement, true);
});
test('R3-10 GAP: the pending club question is a visible, unanswered note, present whenever a watch stance is involved', () => {
  assert.ok(SV.PENDING_QUESTION.en && SV.PENDING_QUESTION.el); assert.match(SV.PENDING_QUESTION.en, /deferred/i); assert.match(SV.PENDING_QUESTION.en, /weakly positive/i); assert.match(SV.PENDING_QUESTION.en, /club/i);
  assert.strictEqual(SV.classify(['against', 'watch']).pending_question, true); assert.strictEqual(SV.classify(['for', 'against']).pending_question, false);
  const js = read('public/js/pages/decisionpack.js'); assert.match(js, /pending_question/);
});
test('R3-10 GAP: scoutAgreement carries the table label; watch/watch is no longer "agree"; for+watch and against+watch are partial with their own labels', () => {
  const O = (by, stance, ts) => ({ by, stance, ts });
  assert.strictEqual(D.scoutAgreement([O('a', 'watch', '1'), O('b', 'watch', '2')]).code, 'deferred'); assert.strictEqual(D.scoutAgreement([O('a', 'watch', '1'), O('b', 'watch', '2')]).view.key, 'watch+watch');
  const aw = D.scoutAgreement([O('a', 'against', '1'), O('b', 'watch', '2')]); assert.strictEqual(aw.code, 'partial'); assert.strictEqual(aw.view.key, 'against+watch'); assert.strictEqual(aw.view.show_stances, true);
  assert.strictEqual(D.scoutAgreement([O('a', 'for', '1'), O('b', 'watch', '2')]).view.key, 'for+watch'); assert.strictEqual(D.scoutAgreement([O('a', 'for', '1'), O('b', 'against', '2')]).view.key, 'for+against');
  assert.strictEqual(D.scoutAgreement([O('a', 'for', '1'), O('b', 'for', '2')]).code, 'agree');
});
test('R3-10 GAP: the F1 case (against and keep watching) in a new pack: not "same direction", two stances shown, pending note present; the page and the print share the same rule', async () => {
  const { p, own } = b1(), br = makeBrief([p]); dec(br, p, 'rejected', '2026-11-27T09:00:00.000Z', { actor: 'u_sd' }); dec(br, p, 'reopened', '2026-11-27T10:00:00.000Z', { actor: 'u_sd', owner: 'u_sd' }); vv('vv_r3_f1', p, own[0], 'watch', 'u_s1', '2026-11-28T09:00:00.000Z'); dec(br, p, 'rejected', '2026-11-28T10:00:00.000Z', { actor: 'u_an' });
  const act = b1().p; q.run('INSERT INTO funnel VALUES(?,?,?,?,?,?,?)', 'f_r3_act' + seq, br, 't_demo', act, 'shortlist', 'u_an', '2026-11-20T09:00:00.000Z');
  const pack = (await post('/decisionpack', { brief_id: br, player_ids: [act, p], comparator_ids: [p] }, 'u_sd')); assert.strictEqual(pack.status, 200); const s = pack.body.finalists.find(x => x.player.id === p).scouts;
  assert.strictEqual(s.view.key, 'against+watch'); assert.doesNotMatch(JSON.stringify(s.view), /same direction/i); assert.strictEqual(s.view.pending_question, true); assert.ok(s.view.en && s.view.el);
  const js = read('public/js/pages/decisionpack.js'); assert.doesNotMatch(js, /same direction, different strength/); assert.doesNotMatch(js, /ίδια κατεύθυνση, διαφορετική ένταση/);
  const sc = js.slice(js.indexOf('function scoutCell'), js.indexOf('function actionCell')); assert.match(sc, /\.view/); assert.match(sc, /show_stances/);
});
test('R3-10 a saved pack that said "same direction" is not rewritten; the read shows the table label and a dated correction (regression of the append-only rule)', async () => {
  const [o] = [(await get('/decisionpack', 'u_sd')).body.packs.find(x => x.is_synthetic)], before = q.get('SELECT content_hash, body FROM decisionpack_packs WHERE id=?', o.id);
  const full = (await get('/decisionpack/' + o.id, 'u_sd')).body; assert.strictEqual(sha256(before.body), before.content_hash); assert.strictEqual(full.hash_verified, true);
  for (const f of full.finalists) { assert.ok(f.scouts.view, 'every finalist of an older pack gets the table label at read time'); if (f.scouts.view.reclassified) assert.ok(f.scouts.view.dated); }
});
