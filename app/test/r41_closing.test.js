'use strict';
// Round 4.1: scout score input, closing choice (comparator excluded, blank start, one current outcome), durable pack-version address, film task as a separate concern class.
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-r41-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db');
const test = require('node:test'); const assert = require('node:assert');
const auth = require('../lib/auth'); const D = require('../modules/92_decisionpack');
for (const [role, perms] of Object.entries(D.PERMS)) for (const p of perms) if (!auth.PERMS[role].includes(p)) auth.PERMS[role].push(p);
const { server } = require('../server'); const { q } = require('../lib/db');
let port; const base = () => `http://localhost:${port}/api`;
const call = async (m, p, u = 'u_an', b) => { const r = await fetch(base() + p, { method: m, headers: { 'x-pythia-user': u, ...(b ? { 'content-type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json().catch(() => null) }; };
const get = (p, u) => call('GET', p, u), post = (p, b, u) => call('POST', p, u, b);
test.before(async () => { await new Promise(r => server.listen(0, () => { port = server.address().port; r(); })); });
test.after(() => { server.close(); });
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const sample = async () => { const o = (await get('/decisionpack', 'u_sd')).body; const pk = o.packs.find(x => x.is_synthetic && x.created_by === 'system'); return (await get('/decisionpack/' + pk.id, 'u_sd')).body; };

test('R4-1 scout score: the form sends a number; the server accepts 0, 50, 61, 75, 100 exactly once and refuses text, blank and out-of-range', async () => {
  const js = read('public/js/app.js'); assert.match(js, /score: n, note/, 'the form sends the parsed number, not the field text'); assert.doesNotMatch(js, /score: \$\('#sc'\)\.value/);
  const brief = q.get('SELECT id FROM briefs WHERE tenant_id=? LIMIT 1', 't_demo').id, players = q.all("SELECT id FROM players WHERE tenant_id='t_demo' AND minor=0 ORDER BY id LIMIT 12").map(r => r.id);
  const url = `/briefs/${brief}/scores`; let i = 0;
  for (const bad of ['50', '', null, undefined, -1, 100.5, 101, NaN, 'abc']) assert.strictEqual((await post(url, { player_id: players[11], score: bad }, 'u_s1')).status, 400, String(bad));
  assert.strictEqual(q.get('SELECT COUNT(*) n FROM scouts_scores WHERE player_id=?', players[11]).n, 0, 'nothing saved by refused input');
  for (const ok of [0, 50, 61, 75, 100]) { const pid = players[i++]; const before = (await get('/players/' + pid, 'u_s1')).body; assert.strictEqual(before.model.hidden, true, 'model hidden before the scout scores'); const r = await post(url, { player_id: pid, score: ok, note: 'Test' }, 'u_s1'); assert.strictEqual(r.status, 200, String(ok)); assert.ok(r.body.model);
    assert.strictEqual(q.get('SELECT score s FROM scouts_scores WHERE player_id=? AND scout_id=?', pid, 'u_s1').s, ok); assert.notStrictEqual((await get('/players/' + pid, 'u_s1')).body.model.hidden, true, 'model revealed after saving');
    assert.strictEqual((await post(url, { player_id: pid, score: ok }, 'u_s1')).status, 409, 'exactly once'); }
  assert.strictEqual((await get('/players/' + players[8], 'u_s1')).body.model.hidden, true, 'another unscored player stays hidden');
});
test('R4-2 closing choice: a comparator is refused (call and candidate); blank draft vs explicit; one current entry, earlier entries superseded', async () => {
  const pack = await sample(), act = pack.finalists.filter(f => f.pack_role !== 'comparator'), cmp = pack.finalists.filter(f => f.pack_role === 'comparator');
  assert.ok(cmp.length >= 1 && act.length >= 1); assert.strictEqual(pack.closing_state, 'blank_draft'); assert.strictEqual(pack.current_closing, null);
  const c = await post(`/decisionpack/${pack.id}/call`, { watch_player_id: cmp[0].player.id, why: 'w', evidence_change: 'e' }, 'u_sd'); assert.strictEqual(c.status, 422); assert.strictEqual(c.body.code, 'comparator_not_selectable');
  const o = await post(`/decisionpack/${pack.id}/outcome`, { outcome: 'return_to_search', reason: 'r', owner: 'o', next_action: 'n', candidate_player_id: cmp[0].player.id }, 'u_sd'); assert.strictEqual(o.status, 422);
  assert.strictEqual((await get('/decisionpack/' + pack.id, 'u_sd')).body.closing_state, 'blank_draft', 'refused requests leave a blank draft');
  assert.strictEqual((await post(`/decisionpack/${pack.id}/call`, { watch_player_id: act[0].player.id, why: 'w', evidence_change: 'e' }, 'u_sd')).status, 200);
  let p = (await get('/decisionpack/' + pack.id, 'u_sd')).body; assert.strictEqual(p.closing_state, 'explicit'); assert.deepStrictEqual([p.current_closing.kind, p.current_closing.seq], ['call', 1]);
  const rs = await post(`/decisionpack/${pack.id}/outcome`, { outcome: 'return_to_search', reason: 'Nobody qualifies', owner: 'Head of recruitment', next_action: 'Rerun the search' }, 'u_sd'); assert.strictEqual(rs.status, 200);
  assert.deepStrictEqual([rs.body.current_closing.kind, rs.body.current_closing.seq], ['outcome', 1], 'the later outcome governs; the call stays in dated history');
  assert.strictEqual(rs.body.outcomes[0].candidate_player_id, null, 'the candidate is optional'); assert.strictEqual(rs.body.outcomes[0].owner, 'Head of recruitment'); assert.strictEqual(rs.body.calls.length, 1);
  assert.strictEqual((await post(`/decisionpack/${pack.id}/outcome`, { outcome: 'request_evidence', reason: 'r', owner: 'o', next_action: 'n' }, 'u_sd')).status, 422, 'request for evidence needs the evidence');
  const re = await post(`/decisionpack/${pack.id}/outcome`, { outcome: 'request_evidence', reason: 'Film missing', owner: 'Analyst', next_action: 'Obtain full match', evidence_needed: 'One full match with permitted use', candidate_player_id: act[0].player.id }, 'u_sd');
  assert.strictEqual(re.status, 200); assert.deepStrictEqual([re.body.current_closing.kind, re.body.current_closing.seq], ['outcome', 2]); assert.strictEqual(re.body.outcomes[1].candidate_player_id, act[0].player.id);
  assert.strictEqual(re.body.hash_verified, true, 'entries never change the saved pack');
});
test('R4-7 a saved pack version has its own address: brief id and version resolve the same pack and hash', async () => {
  const pack = await sample(), r = await get(`/decisionpack/brief/${encodeURIComponent(pack.brief.id)}/v/${pack.version}`, 'u_sd'); assert.strictEqual(r.status, 200);
  assert.deepStrictEqual([r.body.id, r.body.content_hash, r.body.version], [pack.id, pack.content_hash, pack.version]);
  assert.strictEqual((await get(`/decisionpack/brief/${pack.brief.id}/v/9999`, 'u_sd')).status, 404); assert.strictEqual((await get(`/decisionpack/brief/${pack.brief.id}/v/x`, 'u_sd')).status, 422);
  assert.strictEqual((await get(`/decisionpack/brief/${pack.brief.id}/v/${pack.version}`, 'u_hc')).status, 200, 'another authorised user of the workspace sees the same version');
  const js = read('public/js/pages/decisionpack.js'); assert.match(js, /packHref/); assert.match(js, /'\/decisionpack\/brief\/'/); assert.match(js, /location\.hash = packHref/);
});
test('R4-2/R3-07/R3-08 page: nothing pre-selected, comparators not offered, the closing decision is inside the printed sheet', () => {
  const js = read('public/js/pages/decisionpack.js');
  assert.match(js, /<select id="dp-w"><option value="">/); assert.match(js, /<select id="dp-out-kind"><option value="">/); assert.match(js, /filter\(f => roleOf\(f\) !== 'comparator'\)/);
  assert.match(js, /\$\{closingBlock\(p\)\}<\/div>`;/, 'the closing block is inside the sheet'); assert.match(js, /dp-printonly/); assert.match(js, /blank draft, not a decision/); assert.match(js, /Κενό προσχέδιο|κενό προσχέδιο/);
  assert.match(js, /data-closing-identity/); assert.match(js, /does not amend the saved pack|δεν τροποποιούν το αποθηκευμένο πακέτο/);
});
test('R3-05 concern: an open missing-film task is its own missing-evidence concern with owner and due date; performance stays separate', async () => {
  const pack = await sample(); const withTask = pack.finalists.find(f => f.next_action.open_film_tasks > 0); assert.ok(withTask, 'sample has an open film task');
  const head = withTask.concern.items.find(x => x.kind === 'open_film_task'); assert.ok(head, 'the open task is a concern item'); assert.strictEqual(head.class, 'missing_evidence'); assert.ok(head.owner); assert.ok('due_date' in head);
  assert.ok(withTask.concern.code === 'recorded', 'never "none established" while the task is open');
  const body = JSON.parse(q.get('SELECT body FROM decisionpack_packs WHERE id=?', pack.id).body);
  assert.ok(body.finalists.some(f => f.concern.items.some(x => x.kind === 'open_film_task')));
  assert.ok(pack.finalists.every(f => f.concern.items.every(x => ['objection', 'missing_evidence', 'performance'].includes(x.class))));
  const noTasks = (await get('/decisionpack/' + pack.id, 'u_hc')).body.finalists.flatMap(f => f.concern.items).filter(x => x.kind === 'open_film_task'); assert.ok(noTasks.every(x => x.title === null && x.title_withheld === true), 'head coach: title withheld');
});
test('R4-4 chronology: reopening 26 Nov, recommendation 27 Nov, rejection 28 Nov is rejected and NOT reopened later; every concern and eligibility reads the same ordered list', () => {
  const E = require('../lib/eligibility'), L = [{ id: 'r26', state: 'reopened', ts: '2026-11-26T10:00:00.000Z', reason: 'wage revisited', owner: 'u_sd' }, { id: 'rec27', state: 'recommended', ts: '2026-11-27T10:00:00.000Z' }, { id: 'rej28', state: 'rejected', ts: '2026-11-28T09:00:00.000Z', reason: 'wage', actor: 'u_sd', reopens_id: null }];
  assert.strictEqual(E.currentEligibility({ stage: 'shortlist', decisions: L }).state, 'rejected');
  const h = E.rejectionHistory(L); assert.deepStrictEqual(h.map(x => [x.decision_id, x.reopened_later]), [['rej28', false]], 'the 28 Nov rejection is not "later reopened"');
  assert.strictEqual(E.rejectionHistory(L, { asOf: '2026-11-27T23:59:59.999Z' }).length, 0, 'as of 27 Nov the rejection does not exist yet');
  const L2 = [{ id: 'rej25', state: 'rejected', ts: '2026-11-25T09:00:00.000Z', reason: 'x' }, ...L]; assert.deepStrictEqual(E.rejectionHistory(L2).map(x => [x.decision_id, x.reopened_later]), [['rej25', true], ['rej28', false]], 'the 26 Nov reopening resolves the earlier rejection only');
  // a pointer to a rejection does not make a reopening that came BEFORE it count for that rejection
  const L3 = [{ id: 'r26', state: 'reopened', ts: '2026-11-26T10:00:00.000Z', reason: 'r', owner: 'o', reopens_id: 'rej28' }, { id: 'rej28', state: 'rejected', ts: '2026-11-28T09:00:00.000Z', reason: 'w' }];
  assert.strictEqual(E.rejectionHistory(L3)[0].reopened_later, false); assert.strictEqual(E.currentEligibility({ stage: 'shortlist', decisions: L3 }).state, 'rejected');
  for (const r of q.all("SELECT d.id, d.ts, d.reopens_id, (SELECT x.ts FROM decisions x WHERE x.id=d.reopens_id) AS rej_ts FROM decisions d WHERE d.state='reopened' AND d.reopens_id IS NOT NULL")) assert.ok(String(r.ts) > String(r.rej_ts), `reopening ${r.id} follows the rejection it resolves`);
});
test('R4-3 film task closure: a source alone is a lead, not film; film supplied needs this player\'s clip/upload; ending without footage needs a reason; result is shown', async () => {
  const pid = 'p_022', mk = async () => (await post('/assignments', { owner: 'u_an', player_id: pid, due_date: '2026-12-22' }, 'u_sd')).body.id, st = (id, b) => post(`/assignments/${id}/status`, { status: 'done', ...b }, 'u_sd');
  const a = await mk(); assert.ok(a); await post(`/assignments/${a}/evidence`, { kind: 'source', ref_id: 's_demo_events' }, 'u_sd');
  assert.strictEqual((await post(`/assignments/${a}/handover`, { to_owner: 'u_sd' }, 'u_sd')).status, 200, 'a lead can still be handed over');
  for (const b of [{}, { completion: 'film_supplied' }]) { const r = await st(a, b); assert.strictEqual(r.status, 422); assert.strictEqual(r.body.code, 'film_evidence_missing'); }
  assert.strictEqual((await st(a, { completion: 'ended_without_footage' })).status, 422, 'a reason is required'); assert.strictEqual((await st(a, { completion: 'ended_without_footage', completion_reason: '   ' })).status, 422); assert.strictEqual((await st(a, { completion: 'bogus' })).status, 422);
  const stillOpen = q.get('SELECT status FROM assignment_tasks WHERE id=?', a).status; assert.notStrictEqual(stillOpen, 'done');
  const ok = await st(a, { completion: 'ended_without_footage', completion_reason: 'Club confirmed no recording exists for this match' }); assert.strictEqual(ok.status, 200);
  const t = (await get('/assignments/' + a, 'u_sd')).body.task; assert.deepStrictEqual([t.completion_kind, t.completion_reason], ['ended_without_footage', 'Club confirmed no recording exists for this match']);
  const fr = (await get(`/players/${pid}/clips`, 'u_sd')).body.film_requests.find(r => r.id === a); assert.strictEqual(fr.completion_kind, 'ended_without_footage'); assert.strictEqual(fr.status, 'done');
  assert.throws(() => q.run("UPDATE assignment_completions SET kind='film_supplied' WHERE task_id=?", a), /append-only/);
  // film supplied: needs a clip tied to this player
  const clip = q.get("SELECT id FROM clips WHERE tenant_id='t_demo' AND player_id=? LIMIT 1", pid), b2 = await mk();
  if (clip) { await post(`/assignments/${b2}/evidence`, { kind: 'clip', ref_id: clip.id }, 'u_sd'); const PB = require('../modules/96_playback'), ref = q.get('SELECT clip_ref FROM clips WHERE id=?', clip.id).clip_ref, ok = PB.filmStatus('t_demo', ref, { at: new Date().toISOString(), grants: PB.grantsOf('t_demo') }).status === 'playable_authorized'; const r = await st(b2, { completion: 'film_supplied' });
    if (ok) assert.strictEqual(r.status, 200, JSON.stringify(r.body)); else { assert.strictEqual(r.status, 422, 'a clip that is not playable and authorized is not film supplied'); assert.strictEqual(r.body.code, 'film_evidence_missing'); } }
  const other = q.get("SELECT id FROM clips WHERE tenant_id='t_demo' AND player_id<>? LIMIT 1", pid), b3 = await mk(); await post(`/assignments/${b3}/evidence`, { kind: 'clip', ref_id: other.id }, 'u_sd');
  assert.strictEqual((await st(b3, { completion: 'film_supplied' })).body.code, 'film_evidence_missing', 'a clip of another player is not film for this player');
});

test('R4-6 minimum minutes: gates the selected player own minutes per metric; below, at and above the boundary; interval-width behaviour kept; page states scope', async () => {
  const o = (await get('/evidenceprofile/overview', 'u_an')).body; const pl = o.players.find(p => p.metrics_known === 5) || o.players[0];
  const at = async (mm) => (await get(`/evidenceprofile?player_id=${pl.id}&level=0.9&min_minutes=${mm}`, 'u_an')).body;
  const mins = (await at(0)).metrics[0].minutes; assert.ok(mins > 1);
  const below = await at(mins + 1), exact = await at(mins), under = await at(mins - 1);
  for (const m of below.metrics.filter(m => m.minutes === mins)) { assert.strictEqual(m.verdict_code, 'insufficient_minutes'); assert.strictEqual(m.shrunk, null); assert.strictEqual(m.lower, null); }
  for (const m of exact.metrics.filter(m => m.minutes === mins)) assert.notStrictEqual(m.verdict_code, 'insufficient_minutes', 'at the threshold it is allowed');
  for (const m of under.metrics.filter(m => m.minutes === mins)) assert.notStrictEqual(m.verdict_code, 'insufficient_minutes');
  assert.strictEqual(below.min_minutes, mins + 1, 'the required minutes are echoed');
  const other = o.players.find(p => p.id !== pl.id), cmp = (await get(`/evidenceprofile/compare?a=${pl.id}&b=${other.id}&level=0.9&min_minutes=5000`, 'u_an')).body;
  for (const r of cmp.rows) { assert.strictEqual(r.abstain, true); assert.strictEqual(r.a.verdict_code, 'insufficient_minutes'); }
  const js = read('public/js/pages/evidenceprofile.js'); assert.match(js, /data-min-scope="player"/); assert.match(js, /data-min-scope="compare"/); assert.match(js, /oninput/, 'typing applies without waiting for blur');
});

test('R4-8 ledger and forecast: a partial payload cannot throw on .value, and a late forecast response is dropped after leaving the page', () => {
  const app = read('public/js/app.js'), fc = read('public/js/pages/forecast.js');
  assert.match(app, /safeObj/, 'missing interval-quality parts become an abstaining object'); assert.match(app, /!d\.coverage \|\| !d\.interval_width \|\| !d\.baseline_comparison/);
  assert.ok((fc.match(/if \(!live\(\)\)/g) || []).length >= 2, 'forecast and fee handlers stop when the route changed'); assert.match(fc, /PY\.live\(\)/);
});

test('R3-08 print: A4 landscape page rule, welcome modal and top bar hidden in print, closing block text dark', () => {
  const js = read('public/js/pages/decisionpack.js'); assert.match(js, /@page\{size:A4 landscape/); assert.match(js, /#welcome,\.floatbar/); assert.match(js, /\.dp-printonly \*\{color:#111/);
});

test('Round 4.2 pack page: current-decision line comes from the saved closing entry, phone cards keep the detail, print hides the cards', () => {
  const js = read('public/js/pages/decisionpack.js');
  assert.match(js, /data-current-decision/); assert.match(js, /No decision recorded yet\./); assert.match(js, /Pythia does not pick a player/, 'with no entry it says so and does not recommend');
  assert.match(js, /data-phone-cards/); assert.match(js, /Details and evidence/); assert.match(js, /@media \(max-width:720px\)/); assert.match(js, /\.dp-phone\{display:none!important\}/, 'cards are not printed');
  assert.match(js, /ΤΡΕΧΟΥΣΑ|Τρέχουσα απόφαση/); assert.doesNotMatch(js, /[«»]/);
  const app = read('public/js/app.js'); assert.match(app, /scjump/); assert.match(read('public/css/app.css'), /\.scjump/);
});
