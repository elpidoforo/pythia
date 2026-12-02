'use strict';
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-sr-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db'); delete process.env.PYTHIA_REPORT_KEY;
const test = require('node:test'); const assert = require('node:assert');
const auth = require('../lib/auth');
const { server } = require('../server'); const { q } = require('../lib/db'); const SR = require('../modules/86_signedreports'); const { sha256 } = require('../lib/util');
let base; const H = (u, extra = {}) => ({ 'x-pythia-user': u, 'content-type': 'application/json', ...extra });
const get = async (p, u = 'u_an') => { const r = await fetch(base + p, { headers: H(u) }); return { status: r.status, body: await r.json() }; };
const post = async (p, b, u = 'u_an') => { const r = await fetch(base + p, { method: 'POST', headers: H(u), body: JSON.stringify(b || {}) }); return { status: r.status, body: await r.json() }; };
const send = async (method, p, u = 'u_an') => { const r = await fetch(base + p, { method, headers: H(u), body: method === 'GET' ? undefined : '{}' }); return r.status; };
const REC = 'Synthetic recipient B';
// A correction needs a real data change (SR-1): move the first season row of the report's player by one minute.
const bump = (rid) => q.run('UPDATE player_seasons SET minutes=COALESCE(minutes,0)+1 WHERE rowid=(SELECT MIN(rowid) FROM player_seasons WHERE player_id=(SELECT player_id FROM signed_reports WHERE id=?))', rid);

test('setup: server up, synthetic seed is deterministic and idempotent', async () => {
  await new Promise(r => server.listen(0, r)); base = 'http://127.0.0.1:' + server.address().port + '/api';
  const a = (await get('/signedreports')).body; assert.strictEqual(a.is_synthetic, true); assert.match(a.label, /Synthetic sample/); assert.strictEqual(a.reports.length, 4);
  assert.strictEqual(SR.ensure('t_demo'), false, 'second ensure writes nothing'); assert.strictEqual(q.get("SELECT COUNT(*) n FROM signed_reports WHERE tenant_id='t_demo'").n, 4);
  assert.ok(a.reports.every(r => /Synthetic sample/.test(r.label) && r.is_synthetic));
  // determinism: ids and times are fixed (hash equality across databases is checked by hand)
  const hashes = a.reports.map(r => r.id + ':' + r.content_hash).sort();
  assert.deepStrictEqual(hashes.map(h => h.split(':')[0]), ['sr_syn_001', 'sr_syn_002', 'sr_syn_003', 'sr_syn_004']);
  assert.ok(a.reports.every(r => /^2026-11-2/.test(r.created_at)));
  const sig = (await get('/signedreports')).body.signing; assert.strictEqual(sig, 'hash only, unsigned');
});
test('hash chain: each report links to the previous chain hash; body hash recomputes; chain verifies', async () => {
  const rows = q.all("SELECT * FROM signed_reports WHERE tenant_id='t_demo' ORDER BY seq"); assert.strictEqual(rows[0].previous_hash, 'GENESIS');
  for (let i = 0; i < rows.length; i++) { assert.strictEqual(sha256(rows[i].body), rows[i].content_hash); if (i) assert.strictEqual(rows[i].previous_hash, rows[i - 1].chain_hash); assert.match(rows[i].chain_hash, /^[0-9a-f]{64}$/); }
  assert.strictEqual(new Set(rows.map(r => r.chain_hash)).size, rows.length);
  const c = (await get('/signedreports/chain')).body; assert.strictEqual(c.ok, true); assert.strictEqual(c.checked, 4);
  const created = (await post('/signedreports', { player_id: 'p_010' })).body; assert.strictEqual(created.version, 1); assert.strictEqual(created.previous_hash, rows[3].chain_hash); assert.strictEqual(created.author, 'u_an');
  assert.strictEqual((await get('/signedreports/chain')).body.checked, 5);
});
test('body is frozen JSON with player, seasons, evidence labels; unknown stays null, never zero', async () => {
  const r = (await post('/signedreports', { player_id: 'sq_01' })); // seeded squad players have unknown metrics
  if (r.status === 200) { const b = JSON.parse(q.get('SELECT body FROM signed_reports WHERE id=?', r.body.id).body); assert.ok(b.seasons.some(s => Object.values(s.metrics).some(v => v === null))); assert.ok(b.seasons.every(s => s.evidence_label)); }
  else assert.ok([404, 422].includes(r.status));
  const id = (await post('/signedreports', { player_id: 'p_011' })).body.id; const row = q.get('SELECT body FROM signed_reports WHERE id=?', id); const b = JSON.parse(row.body);
  assert.strictEqual(b.is_synthetic, true); assert.match(b.label, /Synthetic sample/); assert.strictEqual(b.player.id, 'p_011'); assert.ok(b.seasons.length >= 1 && b.seasons.every(s => s.evidence_label && 'm_av90' in s.metrics));
  const db = q.get("SELECT m_av90,m_prog_passes FROM player_seasons WHERE player_id='p_011' AND season=?", b.seasons[b.seasons.length - 1].season); assert.strictEqual(b.seasons[b.seasons.length - 1].metrics.m_av90, db.m_av90);
  assert.strictEqual((await post('/signedreports', { player_id: 'nope' })).status, 404); assert.strictEqual((await post('/signedreports', {})).status, 400);
});
test('immutability: no PUT/PATCH/DELETE route, and the database aborts UPDATE and DELETE', async () => {
  for (const m of ['PUT', 'PATCH', 'DELETE']) { assert.strictEqual(await send(m, '/signedreports/sr_syn_001'), 404, m); assert.strictEqual(await send(m, '/signedreports'), 404, m); }
  assert.throws(() => q.run("UPDATE signed_reports SET body='{}' WHERE id='sr_syn_001'"), /append-only/);
  assert.throws(() => q.run("DELETE FROM signed_reports WHERE id='sr_syn_001'"), /append-only/);
  assert.strictEqual((await get('/signedreports/chain')).body.ok, true);
});
test('retrieval returns the body, records the recipient, and shows no correction yet', async () => {
  assert.strictEqual((await get('/signedreports/sr_syn_001')).status, 422, 'recipient is required');
  const g = await get('/signedreports/sr_syn_001?recipient=' + encodeURIComponent(REC)); assert.strictEqual(g.status, 200); assert.strictEqual(g.body.blocked, false); assert.strictEqual(g.body.rights.allowed, true);
  assert.strictEqual(g.body.status.superseded, false); assert.strictEqual(g.body.body.player.id, g.body.report.player_id); assert.strictEqual(sha256(JSON.stringify(g.body.body)), g.body.report.content_hash, 'canonical body round-trips');
  const logs = (await get('/signedreports/sr_syn_001/retrievals')).body.retrievals; assert.strictEqual(logs.length, 1); assert.strictEqual(logs[0].recipient, REC); assert.strictEqual(logs[0].outcome, 'delivered'); assert.strictEqual(logs[0].retrieved_by, 'u_an');
  assert.throws(() => q.run('DELETE FROM signed_report_retrievals'), /append-only/); assert.throws(() => q.run("UPDATE signed_report_retrievals SET outcome='x'"), /append-only/);
  assert.strictEqual((await get('/signedreports/nope?recipient=x')).status, 404);
});
test('correction: a NEW linked report, once per recipient (409 on repeat), original stays retrievable and marked superseded', async () => {
  const before = q.get("SELECT COUNT(*) n FROM signed_reports WHERE tenant_id='t_demo'").n, orig = q.get("SELECT * FROM signed_reports WHERE id='sr_syn_001'");
  assert.strictEqual((await post('/signedreports/sr_syn_001/correct', { recipient: REC })).status, 422, 'reason required'); assert.strictEqual((await post('/signedreports/sr_syn_001/correct', { reason: 'x' })).status, 422, 'recipient required');
  const same = await post('/signedreports/sr_syn_001/correct', { recipient: REC, reason: 'no data changed' }); assert.strictEqual(same.status, 422); assert.match(same.body.error, /Nothing changed/); assert.strictEqual(q.get("SELECT COUNT(*) n FROM signed_reports WHERE tenant_id='t_demo'").n, before, 'a no-op correction writes nothing');
  bump('sr_syn_001');
  const c = await post('/signedreports/sr_syn_001/correct', { recipient: REC, reason: 'Synthetic sample: test correction' }); assert.ok(c.body.changes_total >= 1 && c.body.changes.some(x => /minutes$/.test(x.path) && typeof x.from === 'number' && x.to === x.from + 1), 'the diff names the changed field with old and new value'); assert.strictEqual(JSON.parse(q.get('SELECT body FROM signed_reports WHERE id=?', c.body.id).body).correction.changes_total, c.body.changes_total, 'the diff is frozen in the body'); assert.strictEqual(c.status, 200); assert.strictEqual(c.body.kind, 'correction'); assert.strictEqual(c.body.supersedes, 'sr_syn_001'); assert.strictEqual(c.body.version, 2); assert.notStrictEqual(c.body.id, 'sr_syn_001');
  assert.strictEqual(q.get("SELECT COUNT(*) n FROM signed_reports WHERE tenant_id='t_demo'").n, before + 1);
  assert.deepStrictEqual(q.get("SELECT * FROM signed_reports WHERE id='sr_syn_001'"), orig, 'original row is byte-for-byte unchanged');
  const rep = await post('/signedreports/sr_syn_001/correct', { recipient: '  ' + REC.toUpperCase() + ' ', reason: 'again' }); assert.strictEqual(rep.status, 409); assert.match(rep.body.error, /already issued/);
  assert.strictEqual(q.get("SELECT COUNT(*) n FROM signed_reports WHERE tenant_id='t_demo'").n, before + 1, 'the repeat wrote nothing');
  const other = await post('/signedreports/sr_syn_001/correct', { recipient: 'Synthetic recipient C', reason: 'Synthetic sample: another recipient' }); assert.strictEqual(other.status, 200); assert.strictEqual(other.body.version, 3);
  assert.strictEqual((await post('/signedreports/' + c.body.id + '/correct', { recipient: 'Z', reason: 'r' })).status, 422, 'a correction cannot itself be corrected');
  const g = (await get('/signedreports/sr_syn_001?recipient=' + encodeURIComponent(REC))).body; assert.strictEqual(g.status.superseded, true); assert.strictEqual(g.status.corrected_for_this_recipient, c.body.id); assert.strictEqual(g.status.superseded_by.length, 2);
  const list = (await get('/signedreports')).body.reports; const o = list.find(r => r.id === 'sr_syn_001'); assert.strictEqual(o.superseded, true); assert.ok(o.superseded_by.some(x => x.id === c.body.id)); assert.strictEqual(list.find(r => r.id === c.body.id).superseded, false);
  assert.strictEqual(JSON.parse(q.get('SELECT body FROM signed_reports WHERE id=?', c.body.id).body).correction.supersedes, 'sr_syn_001');
  assert.strictEqual((await get('/signedreports/chain')).body.ok, true);
  assert.strictEqual((await get('/signedreports/sr_syn_002?recipient=x')).body.status.superseded, true, 'seeded correction marks its original');
});
test('rights recheck at retrieval: a source that became non-exportable blocks, with reason, and the attempt is recorded', async () => {
  const ok = await get('/signedreports/sr_syn_003?recipient=' + encodeURIComponent(REC)); assert.strictEqual(ok.status, 200);
  q.run("UPDATE sources SET export_allowed=0 WHERE id='s_demo_events'");
  try {
    const b = await get('/signedreports/sr_syn_003?recipient=' + encodeURIComponent(REC)); assert.strictEqual(b.status, 403); assert.strictEqual(b.body.blocked, true); assert.match(b.body.error, /Export blocked/); assert.ok(b.body.reasons.some(r => /not exportable/.test(r)) && b.body.rights.allowed === false); assert.strictEqual(b.body.body, undefined, 'no report body leaks when blocked');
    const logs = (await get('/signedreports/sr_syn_003/retrievals')).body.retrievals; assert.strictEqual(logs[0].outcome, 'blocked'); assert.match(logs[0].reason, /not exportable/); assert.ok(logs.some(l => l.outcome === 'delivered'));
    q.run("DELETE FROM sources WHERE id='s_demo_events'"); q.run("UPDATE sources SET export_allowed=1 WHERE 0");
    const gone = await get('/signedreports/sr_syn_003?recipient=x'); assert.strictEqual(gone.status, 403); assert.ok(gone.body.reasons.some(r => /no longer in the source register/.test(r)), 'a missing source is unknown, not allowed');
  } finally { q.run("INSERT OR REPLACE INTO sources VALUES('s_demo_events','t_demo','Synthetic event data','synthetic','synthetic','n/a (synthetic)',1,NULL,'Generated for the demo. Not real match data.')"); }
  assert.strictEqual((await get('/signedreports/sr_syn_003?recipient=' + encodeURIComponent(REC))).status, 200, 'allowed again once rights are restored');
  assert.deepStrictEqual(SR.rightsCheck('t_demo', { source_ids: [], rows_without_source: 2 }).allowed, false, 'no season rows: unknown');
});
test('tamper detection: verify is clean, then an edited body, author or correction reason is reported', async () => {
  const id = (await post('/signedreports', { player_id: 'p_020' })).body.id, v0 = (await get(`/signedreports/${id}/verify`)).body; assert.strictEqual(v0.tamper, false); assert.ok(v0.content_hash_ok && v0.chain_hash_ok && v0.link_ok);
  assert.strictEqual(v0.signature.ok, null); assert.match(v0.signature.mode, /unsigned/);
  q.run('DROP TRIGGER signed_reports_no_update'); // what a person with direct database access could do; the verifier still catches it
  try {
    q.run('UPDATE signed_reports SET body=? WHERE id=?', q.get('SELECT body FROM signed_reports WHERE id=?', id).body.replace('"p_020"', '"p_021"'), id);
    const v = (await get(`/signedreports/${id}/verify`)).body; assert.strictEqual(v.tamper, true); assert.strictEqual(v.content_hash_ok, false); assert.notStrictEqual(v.recomputed_content_hash, v.stored_content_hash);
    const c = (await get('/signedreports/chain')).body; assert.strictEqual(c.ok, false); assert.strictEqual(c.broken_at, id);
    q.run('UPDATE signed_reports SET body=? WHERE id=?', q.get('SELECT body FROM signed_reports WHERE id=?', id).body.replace('"p_021"', '"p_020"'), id);
    assert.strictEqual((await get(`/signedreports/${id}/verify`)).body.tamper, false, 'restoring the exact body restores the hash');
    q.run('UPDATE signed_reports SET author=? WHERE id=?', 'someone_else', id); assert.strictEqual((await get(`/signedreports/${id}/verify`)).body.chain_hash_ok, false, 'author is covered by the chain hash');
    q.run('UPDATE signed_reports SET author=? WHERE id=?', 'u_an', id);
    q.run('UPDATE signed_reports SET correction_reason=? WHERE id=?', 'edited', 'sr_syn_004'); assert.strictEqual((await get('/signedreports/sr_syn_004/verify')).body.tamper, true, 'correction reason is covered by the chain hash');
  } finally { q.exec("CREATE TRIGGER IF NOT EXISTS signed_reports_no_update BEFORE UPDATE ON signed_reports BEGIN SELECT RAISE(ABORT, 'signed_reports is append-only'); END;"); }
  assert.strictEqual((await get('/signedreports/sr_syn_004/verify')).body.tamper, true, 'the edit was not undone; it stays detected');
});
test('optional HMAC signing: with PYTHIA_REPORT_KEY set new reports carry a checkable signature; without it they say unsigned', async () => {
  process.env.PYTHIA_REPORT_KEY = 'test-key-not-a-secret';
  try {
    const id = (await post('/signedreports', { player_id: 'p_030' })).body; assert.strictEqual(id.signature_mode, 'hmac-sha256');
    const v = (await get(`/signedreports/${id.id}/verify`)).body; assert.strictEqual(v.signature.ok, true); assert.strictEqual(v.tamper, v.reasons.length > 0);
    process.env.PYTHIA_REPORT_KEY = 'another-key'; const v2 = (await get(`/signedreports/${id.id}/verify`)).body; assert.strictEqual(v2.signature.ok, false); assert.strictEqual(v2.tamper, true);
    delete process.env.PYTHIA_REPORT_KEY; const v3 = (await get(`/signedreports/${id.id}/verify`)).body; assert.strictEqual(v3.signature.ok, null); assert.match(v3.signature.note, /cannot be checked/);
  } finally { delete process.env.PYTHIA_REPORT_KEY; }
  const plain = (await post('/signedreports', { player_id: 'p_031' })).body; assert.strictEqual(plain.signature_mode, 'hash only, unsigned'); assert.strictEqual(q.get('SELECT signature FROM signed_reports WHERE id=?', plain.id).signature, null);
});
test('real tenant t_open: empty state with an honest message, no sample data, no synthetic seeding', async () => {
  q.run("INSERT OR IGNORE INTO tenants(id,name,is_synthetic) VALUES('t_open','Open real data (t_open)',0)"); q.run("INSERT OR IGNORE INTO users VALUES('u_open_an','t_open','Open analyst','analyst')");
  assert.strictEqual(SR.ensure('t_open'), false); assert.strictEqual(q.get("SELECT COUNT(*) n FROM signed_reports WHERE tenant_id='t_open'").n, 0);
  const r = await get('/signedreports', 'u_open_an'); assert.strictEqual(r.status, 200); assert.strictEqual(r.body.is_synthetic, false); assert.strictEqual(r.body.empty, true); assert.deepStrictEqual(r.body.reports, []); assert.match(r.body.message, /No frozen reports exist/); assert.doesNotMatch(r.body.label + r.body.message, /Synthetic sample/);
  assert.strictEqual((await get('/signedreports', 'u_open_an')).body.reports.length, 0, 'a second read still creates nothing');
  assert.strictEqual((await get('/signedreports/players', 'u_open_an')).body.empty, true);
  assert.strictEqual((await post('/signedreports', { player_id: 'p_001' }, 'u_open_an')).status, 404, 'no demo player is reachable from the real tenant');
  assert.strictEqual((await get('/signedreports/sr_syn_001?recipient=x', 'u_open_an')).status, 404, 'demo reports are not visible across tenants');
  assert.strictEqual((await get('/signedreports/chain', 'u_open_an')).body.checked, 0);
  // a real-tenant report with a row that has no source is not exportable: unknown rights are never assumed allowed
  q.run("INSERT OR IGNORE INTO competitions VALUES('c_o','t_open','Real comp',1,0)"); q.run("INSERT OR IGNORE INTO clubs VALUES('k_o','t_open','Real club','c_o',0,4)");
  q.run("INSERT OR IGNORE INTO players(id,tenant_id,name,dob,position) VALUES('o_1','t_open','Open Player','2000-01-01','CB')"); q.run("INSERT INTO player_seasons(tenant_id,player_id,season,competition_id,club_id,minutes,source_id) VALUES('t_open','o_1','2025/26','c_o','k_o',1200,NULL)");
  const c = await post('/signedreports', { player_id: 'o_1' }, 'u_open_an'); assert.strictEqual(c.status, 200); assert.doesNotMatch(c.body.label, /Synthetic/); const b = JSON.parse(q.get('SELECT body FROM signed_reports WHERE id=?', c.body.id).body); assert.strictEqual(b.seasons[0].metrics.m_av90, null, 'unknown metric stays null');
  const g = await get(`/signedreports/${c.body.id}?recipient=x`, 'u_open_an'); assert.strictEqual(g.status, 403); assert.ok(g.body.reasons.some(x => /no recorded source/.test(x)));
});
test('permissions: sporting_director and analyst read and write, admin reads only, scout and head_coach nothing', async () => {
  bump('sr_syn_003');
  for (const u of ['u_sd', 'u_an']) { assert.strictEqual((await get('/signedreports', u)).status, 200); assert.strictEqual((await post('/signedreports', { player_id: 'p_040' }, u)).status, 200); assert.strictEqual((await post('/signedreports/sr_syn_003/correct', { recipient: 'perm-' + u, reason: 'Synthetic sample: perms' }, u)).status, 200); }
  assert.strictEqual((await get('/signedreports', 'u_ad')).status, 200); assert.strictEqual((await get('/signedreports/sr_syn_003/verify', 'u_ad')).status, 200); assert.strictEqual((await get('/signedreports/sr_syn_003?recipient=x', 'u_ad')).status, 403, 'admin has no player.view: no report body');
  assert.strictEqual((await post('/signedreports', { player_id: 'p_040' }, 'u_ad')).status, 403); assert.strictEqual((await post('/signedreports/sr_syn_003/correct', { recipient: 'a', reason: 'b' }, 'u_ad')).status, 403);
  for (const u of ['u_s1', 'u_hc']) { assert.strictEqual((await get('/signedreports', u)).status, 403); assert.strictEqual((await get('/signedreports/sr_syn_003?recipient=x', u)).status, 403); assert.strictEqual((await post('/signedreports', { player_id: 'p_040' }, u)).status, 403); }
  assert.ok(auth.PERMS.sporting_director.includes('signedreport.write') && auth.PERMS.analyst.includes('signedreport.write') && !auth.PERMS.admin.includes('signedreport.write') && !auth.PERMS.scout.some(p => p.startsWith('signedreport')) && !auth.PERMS.head_coach.some(p => p.startsWith('signedreport')));
});
test('rights recheck derives sources from the frozen rows, not from the stored summary fields', () => {
  const row = (sid) => ({ season: '2025/26', source_id: sid, metrics: {} });
  // summary fields claim "no sources, nothing missing" but the rows name a forbidden source and an unsourced row
  const lying = { source_ids: [], rows_without_source: 0, seasons: [row('s_demo_events'), row(null)] };
  const r = SR.rightsCheck('t_demo', lying); assert.deepStrictEqual(r.sources.map(x => x.id), ['s_demo_events']); assert.ok(r.reasons.some(x => /1 row\(s\) have no recorded source/.test(x)), r.reasons.join()); assert.strictEqual(r.allowed, false);
  // summary fields claim a missing source, but every row is sourced by an exportable source: the rows decide
  const ok = SR.rightsCheck('t_demo', { source_ids: ['gone'], rows_without_source: 3, seasons: [row('s_demo_events')] }); assert.strictEqual(ok.allowed, true, ok.reasons.join());
  assert.strictEqual(SR.rightsCheck('t_demo', { seasons: [row('no_such_source')] }).allowed, false);
});
test('retrieval verifies the report first: a tampered report returns 409, no body, outcome blocked_tamper, audited', async () => {
  // sr_syn_004 was edited by the tamper test above and stays detected
  assert.strictEqual((await get('/signedreports/sr_syn_004/verify')).body.tamper, true);
  const au = q.get("SELECT COUNT(*) n FROM audit WHERE tenant_id='t_demo' AND action='signedreport.blocked_tamper'").n;
  const r = await get('/signedreports/sr_syn_004?recipient=' + encodeURIComponent(REC)); assert.strictEqual(r.status, 409); assert.strictEqual(r.body.blocked, true); assert.strictEqual(r.body.body, undefined); assert.strictEqual(r.body.report, undefined); assert.ok(r.body.reasons.length);
  const logs = (await get('/signedreports/sr_syn_004/retrievals')).body.retrievals; assert.strictEqual(logs[0].outcome, 'blocked_tamper'); assert.ok(!logs.some(l => l.outcome === 'delivered'));
  assert.strictEqual(q.get("SELECT COUNT(*) n FROM audit WHERE tenant_id='t_demo' AND action='signedreport.blocked_tamper'").n, au + 1);
});
test('retrieval caps: per report, per user per hour (429), and recipient length 120', async () => {
  assert.strictEqual((await get('/signedreports/sr_syn_001?recipient=' + 'r'.repeat(121))).status, 422); assert.strictEqual((await get('/signedreports/sr_syn_001?recipient=' + 'r'.repeat(120))).status, 200);
  const id = (await post('/signedreports', { player_id: 'p_050' })).body.id;
  process.env.PYTHIA_CAP_SR_RETRIEVALS_PER_REPORT = '2';
  try {
    const st = []; for (let i = 0; i < 3; i++) st.push((await get(`/signedreports/${id}?recipient=cap`)).status); assert.deepStrictEqual(st, [200, 200, 429]);
    assert.strictEqual(q.get('SELECT COUNT(*) n FROM signed_report_retrievals WHERE report_id=?', id).n, 2, 'a refused call writes no row');
  } finally { delete process.env.PYTHIA_CAP_SR_RETRIEVALS_PER_REPORT; }
  const used = q.get("SELECT COUNT(*) n FROM signed_report_retrievals WHERE retrieved_by='u_sd'").n; process.env.PYTHIA_CAP_SR_RETRIEVALS_PER_USER_HOUR = String(used + 1);
  try { assert.strictEqual((await get('/signedreports/sr_syn_001?recipient=hr', 'u_sd')).status, 200); assert.strictEqual((await get('/signedreports/sr_syn_001?recipient=hr', 'u_sd')).status, 429); assert.strictEqual(q.get("SELECT COUNT(*) n FROM signed_report_retrievals WHERE retrieved_by='u_sd' AND recipient='hr'").n, 1, 'a refused call writes no row'); }
  finally { delete process.env.PYTHIA_CAP_SR_RETRIEVALS_PER_USER_HOUR; }
});
test('admin (no player.view) cannot read player-identifying payloads but keeps verify, chain and the log', async () => {
  const l = (await get('/signedreports', 'u_ad')).body; assert.strictEqual(l.player_names_hidden, true); assert.ok(l.reports.every(r => r.player_name === null && r.player_id));
  assert.strictEqual((await get('/signedreports/players', 'u_ad')).status, 403); assert.strictEqual((await get('/signedreports/sr_syn_001?recipient=x', 'u_ad')).status, 403);
  assert.strictEqual((await get('/signedreports/chain', 'u_ad')).status, 200); assert.strictEqual((await get('/signedreports/sr_syn_001/verify', 'u_ad')).status, 200); assert.strictEqual((await get('/signedreports/sr_syn_001/retrievals', 'u_ad')).status, 200);
  assert.ok((await get('/signedreports', 'u_an')).body.reports.some(r => r.player_name));
});
test('caps and idempotence: duplicate create returns the existing report; per-tenant and per-original caps give 429; list paging', async () => {
  const before = q.get("SELECT COUNT(*) n FROM signed_reports WHERE tenant_id='t_demo'").n, a = (await post('/signedreports', { player_id: 'p_060' })).body, b = await post('/signedreports', { player_id: 'p_060' }, 'u_sd');
  assert.strictEqual(b.status, 200); assert.strictEqual(b.body.existing, true); assert.strictEqual(b.body.id, a.id); assert.strictEqual(a.existing, undefined); assert.strictEqual(q.get("SELECT COUNT(*) n FROM signed_reports WHERE tenant_id='t_demo'").n, before + 1);
  // a changed source row gives a different body, so a new report is allowed
  q.run("UPDATE player_seasons SET minutes=COALESCE(minutes,0)+1 WHERE player_id='p_060' AND rowid=(SELECT MIN(rowid) FROM player_seasons WHERE player_id='p_060')");
  const c = (await post('/signedreports', { player_id: 'p_060' })).body; assert.notStrictEqual(c.id, a.id); assert.notStrictEqual(c.content_hash, a.content_hash);
  const n = q.get("SELECT COUNT(*) n FROM signed_reports WHERE tenant_id='t_demo'").n; process.env.PYTHIA_CAP_SR_REPORTS = String(n);
  try { assert.strictEqual((await post('/signedreports', { player_id: 'p_061' })).status, 429); assert.strictEqual((await post('/signedreports', { player_id: 'p_060' })).body.existing, true, 'an identical repeat is not a new row, so the cap does not apply'); assert.strictEqual(q.get("SELECT COUNT(*) n FROM signed_reports WHERE tenant_id='t_demo'").n, n); }
  finally { delete process.env.PYTHIA_CAP_SR_REPORTS; }
  bump('sr_syn_003');
  const k = q.get("SELECT COUNT(*) n FROM signed_reports WHERE supersedes='sr_syn_003'").n; process.env.PYTHIA_CAP_SR_CORRECTIONS = String(k);
  try { const r = await post('/signedreports/sr_syn_003/correct', { recipient: 'cap-new-recipient', reason: 'Synthetic sample: cap' }); assert.strictEqual(r.status, 429); assert.strictEqual(q.get("SELECT COUNT(*) n FROM signed_reports WHERE supersedes='sr_syn_003'").n, k); } finally { delete process.env.PYTHIA_CAP_SR_CORRECTIONS; }
  const p1 = (await get('/signedreports?limit=2')).body; assert.strictEqual(p1.reports.length, 2); assert.strictEqual(p1.truncated, true); assert.ok(p1.total > 2);
  const p2 = (await get('/signedreports?limit=2&offset=2')).body; assert.ok(!p2.reports.some(r => p1.reports.find(x => x.id === r.id))); assert.strictEqual((await get('/signedreports?limit=abc')).status, 422); assert.strictEqual((await get('/signedreports?limit=99999')).body.limit, 500);
  const all = (await get('/signedreports')).body; assert.strictEqual(all.truncated, false);
});
test('audit rows are written in the same transaction as the report; chain and audit still verify', () => {
  const ids = q.all("SELECT id FROM signed_reports WHERE tenant_id='t_demo' AND id NOT LIKE 'sr\\_syn\\_%' ESCAPE '\\'").map(r => r.id);
  for (const id of ids) assert.ok(q.get("SELECT 1 x FROM audit WHERE entity_id=? AND action IN ('signedreport.create','signedreport.correct')", id), id + ' has an audit row');
  assert.strictEqual(require('../lib/audit').verify('t_demo').ok, true);
});
test('page file: registers Frozen Reports, order 64, group Prove, bilingual helper, no guillemets', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'pages', 'signedreports.js'), 'utf8');
  assert.match(src, /PY\.register\('signedreports', 'Frozen Reports', 64, 'Prove'/); assert.match(src, /const T = \(en, el\)/); assert.ok(!/[«»]/.test(src) && !/[«»]/.test(fs.readFileSync(path.join(__dirname, '..', 'modules', '86_signedreports.js'), 'utf8')));

});
test('SR-2: a minor is shown by initials only unless the role has minor.view (sporting director only)', async () => {
  assert.ok(auth.PERMS.sporting_director.includes('minor.view')); for (const r of ['analyst', 'scout', 'head_coach', 'admin']) assert.ok(!auth.PERMS[r].includes('minor.view'), r);
  const pid = q.get("SELECT player_id FROM signed_reports WHERE id='sr_syn_002'").player_id, full = q.get('SELECT name FROM players WHERE id=?', pid).name;
  const hash0 = q.get("SELECT content_hash FROM signed_reports WHERE id='sr_syn_002'").content_hash;
  q.run('UPDATE players SET minor=1 WHERE id=?', pid);
  try {
    const an = (await get('/signedreports/sr_syn_002?recipient=minor-check', 'u_an')); assert.strictEqual(an.status, 200); assert.notStrictEqual(an.body.body.player.name, full); assert.strictEqual(an.body.body.player.name, auth.initials(full)); assert.strictEqual(an.body.body.player.name_initials_only, true);
    assert.ok(!JSON.stringify((await get('/signedreports', 'u_an')).body).includes(full), 'the list hides the full name');
    assert.ok(!JSON.stringify((await get('/signedreports/players', 'u_an')).body).includes('"' + full + '"'), 'the picker hides the full name');
    const sd = (await get('/signedreports/sr_syn_002?recipient=minor-check', 'u_sd')); assert.strictEqual(sd.body.body.player.name, full);
    assert.strictEqual(q.get("SELECT content_hash FROM signed_reports WHERE id='sr_syn_002'").content_hash, hash0); assert.strictEqual((await get('/signedreports/sr_syn_002/verify', 'u_an')).body.tamper, false, 'masking is display only');
  } finally { q.run('UPDATE players SET minor=0 WHERE id=?', pid); }
  assert.strictEqual((await get('/signedreports/sr_syn_002?recipient=minor-check', 'u_an')).body.body.player.name, full, 'an unflagged player is shown in full');
});
test('Frozen Reports (review item 11): list shows version links both ways; page leads with author, date, version, latest correction; hashes are collapsed; honest unsigned wording stays', async () => {
  const list = (await get('/signedreports')).body.reports, corr = list.find(r => r.kind === 'correction'), orig = list.find(r => r.id === corr.supersedes);
  assert.strictEqual(corr.supersedes_version, orig.version, 'a correction says which version it corrects'); assert.ok(orig.superseded_by.some(x => x.id === corr.id && x.version === corr.version && typeof x.created_at === 'string'), 'the original names the correction version');
  assert.strictEqual(list.find(r => r.kind === 'report' && !r.superseded).supersedes_version, null);
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'pages', 'signedreports.js'), 'utf8'), app = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'app.js'), 'utf8');
  assert.doesNotMatch(src.replace(/^\/\/.*$/gm, ''), /Signed Reports|Υπογεγραμμένες Αναφορές/, 'no old label in the page'); assert.doesNotMatch(app, /Υπογεγραμμένες Αναφορές/);
  assert.match(src, /Frozen Reports/); assert.match(src, /Παγωμένες Αναφορές/); assert.match(app, /signedreports: 'Παγωμένες Αναφορές'/);
  assert.match(src, /Superseded by version/); assert.match(src, /Corrects version/); assert.match(src, /Διορθώνει την έκδοση/); assert.match(src, /Αντικαταστάθηκε από την έκδοση/);
  assert.match(src, /<details id="sr-vd"/); assert.ok(src.indexOf('${summary(sel)}') > 0 && src.indexOf('${summary(sel)}') < src.indexOf('${verification(sel)}'), 'the author/date/version summary comes before the verification details'); assert.match(src, /author', 'συντάκτης'/);
  assert.match(src, /Latest correction/);
  assert.match(src, /unsigned unless PYTHIA_REPORT_KEY is set/); assert.match(src, /not a cryptographic signature/);
  assert.doesNotMatch(src, /SHA-256<\/th>/, 'the hash is no longer a column of the report list');
});
test('teardown', () => { server.close(); });
