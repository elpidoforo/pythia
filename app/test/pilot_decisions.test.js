'use strict';
// Pilot review items 2, 3 and 4: funnel and decision log reconciliation, recommendation evidence, video verdict clip ties, request film.
const test = require('node:test'); const assert = require('node:assert');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-pd-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db');
const { server } = require('../server'); const { q } = require('../lib/db'); const { seedShowcase } = require('../seed/showcase');
let base; test.before(() => new Promise(r => server.listen(0, () => { base = `http://localhost:${server.address().port}/api`; seedShowcase(); r(); })));
test.after(() => server.close());
const call = async (p, o = {}, user = 'u_sd') => { const r = await fetch(base + p, { method: o.method || (o.body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', 'x-pythia-user': user }, body: o.body ? JSON.stringify(o.body) : undefined }); return { status: r.status, body: await r.json().catch(() => null) }; };
const brief = () => q.get("SELECT id FROM briefs WHERE tenant_id='t_demo' ORDER BY rowid LIMIT 1").id;
const funnelRow = async (b, pid) => (await call(`/briefs/${b}/funnel`)).body.rows.find(r => r.player_id === pid);

test('rejecting updates the funnel and the latest decision; leaving rejected needs a reopening', async () => {
  const b = brief(), pid = 'p_010';
  assert.strictEqual((await call(`/briefs/${b}/funnel`, { body: { player_id: pid, stage: 'negotiating', owner: 'u_an' } }, 'u_an')).status, 200);
  assert.strictEqual((await call(`/briefs/${b}/decisions`, { body: { player_id: pid, state: 'rejected' } })).status, 422, 'a rejection needs a reason');
  const rej = await call(`/briefs/${b}/decisions`, { body: { player_id: pid, state: 'rejected', reason: 'Wage above the ceiling (test)' } }); assert.strictEqual(rej.status, 200);
  let row = await funnelRow(b, pid);
  assert.strictEqual(row.stage, 'rejected'); assert.strictEqual(row.latest_decision.state, 'rejected'); assert.strictEqual(row.latest_decision.reason, 'Wage above the ceiling (test)'); assert.ok(row.latest_decision.ts); assert.strictEqual(row.reconciliation, 'ok');
  const mv = await call(`/briefs/${b}/funnel`, { body: { player_id: pid, stage: 'negotiating', owner: 'u_an' } }, 'u_an'); assert.strictEqual(mv.status, 409); assert.strictEqual(mv.body.code, 'reopen_required');

  // reopening: owner and reason required, only after a rejection
  assert.strictEqual((await call(`/briefs/${b}/decisions`, { body: { player_id: pid, state: 'reopened', reason: 'Wage revised' } })).status, 422, 'owner required');
  assert.strictEqual((await call(`/briefs/${b}/decisions`, { body: { player_id: pid, state: 'reopened', owner: 'u_an' } })).status, 422, 'reason required');
  assert.strictEqual((await call(`/briefs/${b}/decisions`, { body: { player_id: pid, state: 'reopened', owner: 'u_an', reason: 'x', stage: 'rejected' } })).status, 422, 'cannot reopen into rejected');
  const re = await call(`/briefs/${b}/decisions`, { body: { player_id: pid, state: 'reopened', owner: 'u_an', reason: 'Agent revised the wage below the ceiling (test)', stage: 'negotiating' } }); assert.strictEqual(re.status, 200);
  row = await funnelRow(b, pid);
  assert.strictEqual(row.stage, 'negotiating'); assert.strictEqual(row.owner, 'u_an'); assert.strictEqual(row.latest_decision.state, 'reopened'); assert.strictEqual(row.latest_decision.owner, 'u_an'); assert.strictEqual(row.reconciliation, 'ok');
  const log = (await call(`/briefs/${b}/decisions`)).body.filter(d => d.player_id === pid);
  assert.deepStrictEqual(log.map(d => d.state), ['reopened', 'rejected'], 'both decisions are preserved, newest first');
  assert.strictEqual(log[0].reopens_id, rej.body.id); assert.strictEqual(log[1].reason, 'Wage above the ceiling (test)');
  assert.strictEqual((await call(`/briefs/${b}/decisions`, { body: { player_id: pid, state: 'reopened', owner: 'u_an', reason: 'again' } })).status, 409, 'a player that is not rejected cannot be reopened');
  assert.ok(q.get("SELECT 1 AS x FROM audit WHERE action='decision.reopened' AND entity_id=?", pid));
});

test('the decision log is append-only', () => {
  assert.throws(() => q.run("UPDATE decisions SET reason='edited' WHERE tenant_id='t_demo'"), /append-only/);
  assert.throws(() => q.run("DELETE FROM decisions WHERE tenant_id='t_demo'"), /append-only/);
});

test('a recommendation needs one reason and one resolvable evidence reference', async () => {
  const b = brief(), clip = q.get("SELECT id FROM clips WHERE tenant_id='t_demo' AND player_id='p_020'");
  const post = (extra) => call(`/briefs/${b}/decisions`, { body: { player_id: 'p_020', state: 'recommended', ...extra } });
  assert.strictEqual((await post({})).status, 422);
  assert.strictEqual((await post({ reason: 'Strong aerial record in the clips (test)' })).status, 422, 'no evidence');
  assert.strictEqual((await post({ evidence_kind: 'clip', evidence_ref: clip.id })).status, 422, 'no reason');
  assert.strictEqual((await post({ reason: '   ', evidence_kind: 'clip', evidence_ref: clip.id })).status, 422, 'blank reason');
  assert.strictEqual((await post({ reason: 'r', evidence_kind: 'clip', evidence_ref: 'cl_does_not_exist' })).status, 422, 'unresolvable reference');
  assert.strictEqual((await post({ reason: 'r', evidence_kind: 'note', evidence_ref: clip.id })).status, 422, 'unknown kind');
  assert.strictEqual((await post({ reason: 'r', evidence_kind: 'clip', evidence_ref: clip.id, review_date: '2026-13-45' })).status, 422, 'bad review date');
  const ok = await post({ reason: 'Strong aerial record in the clips (test)', evidence_kind: 'clip', evidence_ref: clip.id, objection: 'Pace against quick forwards is unproven', review_date: '2026-12-20' }); assert.strictEqual(ok.status, 200);
  const d = (await call(`/briefs/${b}/decisions`)).body.find(x => x.id === ok.body.id);
  assert.strictEqual(d.actor, 'u_sd'); assert.strictEqual(d.actor_name, 'Sporting Director (demo)'); assert.strictEqual(d.actor_role, 'sporting_director');
  assert.strictEqual(d.evidence.exists, true); assert.ok(d.evidence.label); assert.strictEqual(d.objection, 'Pace against quick forwards is unproven'); assert.strictEqual(d.review_date, '2026-12-20');
  // other states keep their old rules: no reason needed to show a player
  assert.strictEqual((await call(`/briefs/${b}/decisions`, { body: { player_id: 'p_020', state: 'shown' } })).status, 200);
});

test('seeded sample recommendations carry a labelled reason and an evidence reference that resolves', async () => {
  const rows = q.all("SELECT * FROM decisions WHERE tenant_id='t_demo' AND state='recommended' AND is_synthetic=1");
  assert.ok(rows.length >= 2);
  for (const d of rows) {
    assert.ok(d.reason && d.reason.startsWith('Synthetic sample'), 'reason is present and labelled');
    const t = { player: 'players', clip: 'clips', source: 'sources' }[d.evidence_kind]; assert.ok(t, 'evidence kind'); assert.ok(q.get(`SELECT 1 AS x FROM ${t} WHERE id=? AND tenant_id='t_demo'`, d.evidence_ref), 'evidence resolves');
  }
  // the sample rejection is explained by a reopening, so the funnel and the log agree
  const rejected = q.all("SELECT * FROM decisions WHERE tenant_id='t_demo' AND state='rejected' AND is_synthetic=1");
  assert.ok(rejected.length >= 1); for (const r of rejected) assert.ok(q.get("SELECT 1 AS x FROM decisions WHERE reopens_id=?", r.id), 'sample rejection is followed by a dated reopening');
  const b = brief(), f = (await call(`/briefs/${b}/funnel`)).body;
  assert.ok(!f.rows.some(r => r.reconciliation === 'conflict'), 'no player sits in a stage that disagrees with the log');
});

test('video verdict: a clip must be tied to the player; another player\'s clip is refused', async () => {
  const mine = q.get("SELECT * FROM clips WHERE tenant_id='t_demo' AND player_id='p_001' ORDER BY id LIMIT 1"), theirs = q.get("SELECT * FROM clips WHERE tenant_id='t_demo' AND player_id='p_002' ORDER BY id LIMIT 1");
  const list = await call('/players/p_001/clips'); assert.strictEqual(list.status, 200);
  assert.ok(list.body.clips.length > 0 && list.body.clips.every(c => !list.body.clips.some(o => o.clip_ref === theirs.clip_ref)));
  const c = list.body.clips.find(x => x.clip_ref === mine.clip_ref); assert.strictEqual(c.fixture, mine.match_id); assert.strictEqual(c.minute, mine.minute);
  assert.strictEqual((await call('/players/p_001/verdicts', { body: { verdict: 'pass' } }, 'u_s1')).status, 422, 'no clip');
  assert.strictEqual((await call('/players/p_001/verdicts', { body: { verdict: 'pass', clip_ref: 'clip-001' } }, 'u_s1')).status, 422, 'unknown clip');
  const bad = await call('/players/p_001/verdicts', { body: { verdict: 'pass', clip_ref: theirs.clip_ref } }, 'u_s1'); assert.strictEqual(bad.status, 422); assert.strictEqual(bad.body.code, 'clip_other_player');
  assert.strictEqual((await call('/players/p_001/verdicts', { body: { verdict: 'pass', clip_id: theirs.id } }, 'u_s1')).status, 422, 'by id too');
  assert.strictEqual((await call('/players/p_001/verdicts', { body: { verdict: 'maybe', clip_ref: mine.clip_ref } }, 'u_s1')).status, 400);
  const ok = await call('/players/p_001/verdicts', { body: { verdict: 'watch', clip_id: mine.id } }, 'u_s1'); assert.strictEqual(ok.status, 200);
  const vs = (await call('/players/p_001/verdicts', {}, 'u_s1')).body; const v = vs.find(x => x.id === ok.body.id);
  assert.strictEqual(v.clip_ref, mine.clip_ref); assert.strictEqual(v.clip_tied, true); assert.strictEqual(v.clip.minute, mine.minute); assert.strictEqual(v.scout_id, 'u_s1');
  // an explicit association through the Clip Tagger makes the other player's clip valid for this player
  const tagged = await call('/cliptag/tag', { body: { clip_ref: theirs.clip_ref, minute: 5, tag: 'pass', player_id: 'p_001' } }, 'u_an');
  assert.strictEqual(tagged.status, 200, JSON.stringify(tagged.body)); assert.strictEqual((await call('/players/p_001/verdicts', { body: { verdict: 'pass', clip_ref: theirs.clip_ref } }, 'u_s1')).status, 200);
  assert.ok(q.get("SELECT 1 AS x FROM audit WHERE action='video.verdict' AND entity_id='p_001'"));
});

test('no linked clip: request film creates one missing_film task owned by the requester, due date unknown, and shows it', async () => {
  const pid = 'p_900'; q.run("INSERT INTO players(id,tenant_id,name,dob,position,wage_status,availability,minor) VALUES(?,?,?,?,?,?,?,?)", pid, 't_demo', 'Player No Film', '1999-01-01', 'CB', 'unknown', 'unknown', 0);
  assert.deepStrictEqual((await call(`/players/${pid}/clips`, {}, 'u_s1')).body.clips, []);
  assert.strictEqual((await call(`/players/${pid}/verdicts`, { body: { verdict: 'pass', clip_ref: 'demo-clip-1' } }, 'u_s1')).status, 422);
  const r = await call(`/players/${pid}/film-request`, { body: {} }, 'u_s1'); assert.strictEqual(r.status, 200); assert.strictEqual(r.body.created, true); assert.strictEqual(r.body.due_known, false);
  const t = q.get('SELECT * FROM assignment_tasks WHERE id=?', r.body.id);
  assert.strictEqual(t.kind, 'missing_film'); assert.strictEqual(t.owner, 'u_s1'); assert.strictEqual(t.player_id, pid); assert.strictEqual(t.due_date, null); assert.strictEqual(t.status, 'open');
  const again = await call(`/players/${pid}/film-request`, { body: {} }, 'u_s1'); assert.strictEqual(again.body.created, false); assert.strictEqual(again.body.id, r.body.id);
  assert.strictEqual(q.get("SELECT COUNT(*) n FROM assignment_tasks WHERE player_id=?", pid).n, 1);
  const shown = (await call(`/players/${pid}/clips`, {}, 'u_s1')).body.film_requests; assert.strictEqual(shown.length, 1); assert.strictEqual(shown[0].due_known, false); assert.strictEqual(shown[0].owner_name, 'Scout 1');
  const a = await call(`/assignments/${r.body.id}`, {}, 'u_an'); assert.strictEqual(a.status, 200); assert.strictEqual(a.body.task.kind, 'missing_film'); assert.strictEqual(a.body.task.due_known, false);
  assert.ok(q.get("SELECT 1 AS x FROM audit WHERE action='assignments.create' AND entity_id=?", r.body.id));
  assert.strictEqual((await call(`/players/p_does_not_exist/film-request`, { body: {} }, 'u_s1')).status, 404);
});
