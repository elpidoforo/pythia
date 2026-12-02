'use strict';
// Agent tests use fixtures only: fetch is injected, global fetch is replaced by a trap. No network.
const test = require('node:test'); const assert = require('node:assert');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-agents-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db');
delete process.env.PYTHIA_AGENTS; delete process.env.PYTHIA_FEEDS_ENABLE; delete process.env.PYTHIA_FEEDS_DISABLE;
process.env.PYTHIA_AGENT_FIXTURES_PATH = '2099-00/en.1.json'; process.env.PYTHIA_WIKIDATA_DELAY_MS = '1';
let trapped = 0; const realFetch = globalThis.fetch; globalThis.fetch = async (u) => { trapped++; throw new Error('network used: ' + u); };
const { server } = require('../server'); const { q } = require('../lib/db'); const agents = require('../lib/agents'); const audit = require('../lib/audit');
const FX = path.join(__dirname, 'fixtures'); const T = 't_demo';
const seen = [];
const fakeFetch = async (url, opts) => {
  seen.push({ url, headers: opts?.headers || {} }); const u = new URL(url);
  if (u.hostname === 'raw.githubusercontent.com' && u.pathname.endsWith('openfootball/football.json/master/2099-00/en.1.json')) return new Response(fs.readFileSync(path.join(FX, 'openfootball_en1.json'), 'utf8'));
  if (u.hostname === 'raw.githubusercontent.com' && u.pathname.endsWith('openfootball/europe/master/cyprus/2024-25_cy1.txt')) return new Response(fs.readFileSync(path.join(FX, 'openfootball_cy1_sample.txt'), 'utf8'));
  if (u.hostname === 'query.wikidata.org' && u.pathname === '/sparql') return new Response(fs.readFileSync(path.join(FX, 'wikidata_cy_players.json'), 'utf8'));
  return new Response('nope', { status: 404 });
};
let base; test.before(() => new Promise(r => server.listen(0, () => { base = `http://localhost:${server.address().port}/api`; r(); })));
test.after(() => { server.close(); globalThis.fetch = realFetch; });
const call = async (p, o = {}, user = 'u_ad') => { const r = await fetch(base + p, { method: o.method || (o.body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', 'x-pythia-user': user }, body: o.body ? JSON.stringify(o.body) : undefined }); return { status: r.status, body: await r.json() }; };
// The trap above would break the test client itself, so use the real fetch for loopback calls only.
globalThis.fetch = async (u, o) => { if (String(u).startsWith('http://localhost')) return realFetch(u, o); trapped++; throw new Error('network used: ' + u); };
const run = (k, o = {}) => agents.runAgent(T, k, { actor: 'test', fetch: fakeFetch, ...o });

test('scheduler is off by default and only starts with PYTHIA_AGENTS=on', () => {
  assert.strictEqual(agents.schedulerEnabled(), false); assert.strictEqual(agents.start(), false); assert.strictEqual(agents.schedulerRunning(), false);
  process.env.PYTHIA_AGENTS = 'on'; assert.strictEqual(agents.start({ tickMs: 3600000 }), true); assert.strictEqual(agents.schedulerRunning(), true);
  agents.stop(); delete process.env.PYTHIA_AGENTS; assert.strictEqual(agents.schedulerRunning(), false);
});
test('agent rows are created with the contracted columns; network agents start disabled', async () => {
  const r = (await call('/agents')).body; assert.strictEqual(r.agents.length, 6 + require('../lib/collectors').CATALOGUE.datasets.length);
  const by = Object.fromEntries(r.agents.map(a => [a.key, a])); assert.strictEqual(by.fixtures.enabled, false); assert.strictEqual(by.identity.enabled, false); assert.strictEqual(by.licence.enabled, true);
  const cols = q.all('PRAGMA table_info(agent_proposals)').map(c => c.name).join(','); assert.strictEqual(cols, 'id,tenant_id,agent_key,kind,title,url,detail,evidence_label,status,decided_by,decided_at,created_at');
  assert.strictEqual(q.all('PRAGMA table_info(agent_runs)').map(c => c.name).join(','), 'id,tenant_id,agent_key,started,finished,status,items_new,items_seen,error,note');
  assert.strictEqual(q.all('PRAGMA table_info(agents)').map(c => c.name).join(','), 'id,tenant_id,key,name,kind,enabled,interval_min,last_run,status,description');
});
test('due logic: enabled, interval elapsed, never when disabled or running', () => {
  const t0 = Date.parse('2026-12-01T00:00:00Z'); const row = (o) => ({ enabled: 1, status: 'idle', interval_min: 60, last_run: null, ...o });
  assert.strictEqual(agents.isDue(row({}), t0), true, 'never run => due');
  assert.strictEqual(agents.isDue(row({ last_run: '2026-11-30T23:30:00Z' }), t0), false, '30 min ago, interval 60');
  assert.strictEqual(agents.isDue(row({ last_run: '2026-11-30T23:00:00Z' }), t0), true, 'exactly on the interval');
  assert.strictEqual(agents.isDue(row({ enabled: 0 }), t0), false); assert.strictEqual(agents.isDue(row({ status: 'running' }), t0), false);
});
test('run logging: failure keeps the real error, no retry loop, audit chain intact', async () => {
  await call('/agents/identity/toggle', { body: { enabled: true } });
  const bad = await run('identity', { fetch: async () => new Response('boom', { status: 503 }) });
  assert.strictEqual(bad.status, 'error'); assert.match(bad.error, /HTTP 503/);
  const row = q.get("SELECT * FROM agent_runs WHERE id=?", bad.id); assert.strictEqual(row.status, 'error'); assert.ok(row.finished); assert.match(row.error, /HTTP 503/);
  assert.strictEqual(q.get("SELECT status FROM agents WHERE tenant_id=? AND key='identity'", T).status, 'error');
  const n0 = q.get("SELECT COUNT(*) AS n FROM agent_runs WHERE agent_key='identity'").n;
  const t = await agents.tick({ nowMs: Date.now() + 60000, fetch: fakeFetch }); assert.ok(!t.some(x => x.agent_key === 'identity'), 'a failed agent waits for its interval');
  assert.strictEqual(q.get("SELECT COUNT(*) AS n FROM agent_runs WHERE agent_key='identity'").n, n0);
  const t2 = await agents.tick({ nowMs: Date.now() + 8 * 864e5, fetch: fakeFetch }); assert.ok(t2.some(x => x.agent_key === 'identity' && x.status === 'ok'), 'due again after its interval');
  assert.ok(q.get("SELECT 1 AS x FROM audit WHERE action='agent.run_failed'")); assert.ok(audit.verify(T).ok);
  const api = await call('/agents/fixtures/run'.replace('fixtures', 'identity'), { body: {} }); assert.strictEqual(api.status, 502); assert.match(api.body.error, /network used/);
});
test('identity agent: Wikidata fixture, polite headers, merged positions, idempotent', async () => {
  q.run("DELETE FROM open_people"); seen.length = 0;
  const r = await run('identity'); assert.strictEqual(r.status, 'ok'); assert.strictEqual(r.items_new, 3); assert.strictEqual(r.items_seen, 3);
  assert.ok(seen.every(s => new URL(s.url).hostname === 'query.wikidata.org')); assert.match(seen[0].headers['user-agent'], /^pythia-feeds\/0\.1 \(/); assert.match(seen[0].headers.accept, /sparql-results\+json/);
  const p = q.all("SELECT * FROM open_people WHERE tenant_id='t_open' ORDER BY qid");
  assert.deepStrictEqual(JSON.parse(p[0].positions), ['forward', 'midfielder']); assert.strictEqual(p[0].birth_date, '1995-03-04'); assert.strictEqual(p[0].birth_precision, 11);
  assert.strictEqual(p[1].label, null, 'a bare QID is not a label'); assert.strictEqual(p[1].birth_precision, 9);
  assert.ok(p.every(x => /CC0/.test(x.licence) && x.attribution && x.source === 'wikidata'));
  const r2 = await run('identity'); assert.strictEqual(r2.items_new, 0); assert.strictEqual(q.get("SELECT COUNT(*) AS n FROM open_people").n, 3);
  assert.strictEqual((await call('/open/people')).body.rows.length, 3);
});
test('fixtures agent: openfootball fixture, idempotent, only allow-listed host', async () => {
  seen.length = 0; const r = await run('fixtures'); assert.strictEqual(r.status, 'ok'); assert.strictEqual(r.items_new, 3);
  assert.ok(seen.every(s => new URL(s.url).hostname === 'raw.githubusercontent.com'));
  const r2 = await run('fixtures'); assert.strictEqual(r2.items_new, 0); assert.strictEqual(r2.items_seen, 3);
  assert.strictEqual(q.get("SELECT COUNT(*) AS n FROM open_fixtures WHERE source='openfootball'").n, 3);
});
test('coverage auditor records gaps as proposals once (idempotent)', async () => {
  const r = await run('coverage'); assert.strictEqual(r.status, 'ok'); assert.ok(r.items_new >= 1);
  const p = q.all("SELECT * FROM agent_proposals WHERE agent_key='coverage'"); assert.ok(p.some(x => /3 fixtures stored, 12 expected for 4 teams/.test(x.title))); assert.ok(p.every(x => x.status === 'pending' && x.evidence_label === 'research-method'));
  assert.strictEqual((await run('coverage')).items_new, 0);
});
test('licence watcher proposes renewals inside the window only', async () => {
  q.run("DELETE FROM agent_proposals WHERE agent_key='licence'"); // the earlier tick already ran it on today's date
  const r = await run('licence', { today: '2027-01-01' }); assert.strictEqual(r.status, 'ok'); assert.strictEqual(r.items_new, 1);
  const p = q.get("SELECT * FROM agent_proposals WHERE agent_key='licence'"); assert.match(p.title, /2027-06-30/); assert.strictEqual(JSON.parse(p.detail).days_to_renewal, 180);
  assert.strictEqual((await run('licence', { today: '2027-01-01' })).items_new, 0);
  q.run("DELETE FROM agent_proposals WHERE agent_key='licence'"); assert.strictEqual((await run('licence', { today: '2026-01-01' })).items_new, 0, '545 days away: outside the window');
});
test('alerts agent calls the existing evaluation', async () => {
  const r = await run('alerts'); assert.strictEqual(r.status, 'ok'); assert.match(r.note, /new, \d+ refreshed/);
  assert.ok(q.get("SELECT 1 AS x FROM audit WHERE action='alerts.evaluate' AND actor='agent:alerts'"));
});
test('source scout: static list only, never prohibited or already-known sources', async () => {
  const r = await run('scout'); assert.strictEqual(r.status, 'ok'); assert.ok(r.items_new >= 1 && r.items_new <= 8);
  const p = q.all("SELECT * FROM agent_proposals WHERE agent_key='scout'"); const reg = require('../seed/sources_registry.json');
  const prohibited = reg.filter(x => ['prohibited', 'restricted'].includes(x.commercial_use)).map(x => x.name);
  assert.ok(p.every(x => x.kind === 'source' && !prohibited.some(n => x.title.includes(n)) && x.url === null || /^https?:\/\/\S+$/.test(x.url)));
  assert.ok(p.every(x => JSON.parse(x.detail).text.includes('export OFF')));
  assert.strictEqual(seen.filter(s => /uefa|sofascore/.test(s.url)).length, 0);
});
test('approvals: reject needs a reason; approved source is non-exportable; no double decision', async () => {
  const pend = (await call('/agents/proposals?status=pending')).body.proposals.filter(p => p.kind === 'source');
  const a = pend[0], b = pend[1];
  assert.strictEqual((await call(`/agents/proposals/${b.id}/reject`, { body: {} })).status, 422); assert.strictEqual((await call(`/agents/proposals/${b.id}/reject`, { body: { reason: '  ' } })).status, 422);
  assert.strictEqual((await call(`/agents/proposals/${b.id}/reject`, { body: { reason: 'Terms forbid our use' } })).body.proposal.status, 'rejected');
  const ap = (await call(`/agents/proposals/${a.id}/approve`, { body: {} })).body.proposal; assert.strictEqual(ap.status, 'approved'); assert.strictEqual(ap.decided_by, 'u_ad');
  const s = q.get('SELECT * FROM sources WHERE id=?', 'sr_' + a.detail.registry_id); assert.ok(s); assert.strictEqual(s.export_allowed, 0); assert.strictEqual(s.renewal_date, null); assert.match(s.licence_type, /unverified/);
  assert.strictEqual((await call(`/agents/proposals/${a.id}/approve`, { body: {} })).status, 409);
  assert.ok(q.get("SELECT 1 AS x FROM audit WHERE action='agent.proposal_approved'") && q.get("SELECT 1 AS x FROM audit WHERE action='agent.proposal_rejected'"));
  const before = q.get("SELECT COUNT(*) AS n FROM agent_proposals WHERE agent_key='scout'").n; await run('scout');
  assert.strictEqual(q.get("SELECT status FROM agent_proposals WHERE id=?", b.id).status, 'rejected', 'rejected proposals are not re-proposed');
  assert.ok(!q.get("SELECT 1 AS x FROM agent_proposals WHERE agent_key='scout' AND status='pending' AND title=?", a.title), 'approved source is not proposed again');
  assert.ok(q.get("SELECT COUNT(*) AS n FROM agent_proposals WHERE agent_key='scout'").n >= before);
  assert.ok(audit.verify(T).ok);
});
test('permissions and summary', async () => {
  assert.strictEqual((await call('/agents', {}, 'u_s1')).status, 403); assert.strictEqual((await call('/agents', {}, 'u_hc')).status, 403);
  assert.strictEqual((await call('/agents', {}, 'u_sd')).status, 200);
  assert.strictEqual((await call('/agents/licence/run', { body: {} }, 'u_sd')).status, 403);
  assert.strictEqual((await call('/agents/licence/run', { body: {} }, 'u_an')).status, 200);
  assert.strictEqual((await call('/agents/licence/toggle', { body: {} }, 'u_an')).status, 403);
  const pend = (await call('/agents/proposals?status=pending')).body.proposals[0];
  assert.strictEqual((await call(`/agents/proposals/${pend.id}/approve`, { body: {} }, 'u_an')).status, 403);
  assert.strictEqual((await call('/agents/nope/run', { body: {} })).status, 404);
  const s = (await call('/agents/summary')).body; assert.ok(s.pending >= 1); assert.ok(s.items_today >= 1); assert.ok(s.agents_enabled >= 1); assert.ok(s.last_run);
  assert.strictEqual((await call('/agents/runs?limit=5')).body.runs.length, 5);
});
test('no network was used by any agent test', () => { assert.strictEqual(trapped, 1, 'only the identity run-now API call (default fetch) reached the trap, and it was refused'); });
test('runs with an injected fetch are marked not live and never count as live collection', async () => {
  assert.strictEqual(agents.liveStatus(T).ran_on_live_data, false);
  assert.ok(q.all("SELECT note FROM agent_runs WHERE agent_key='fixtures' AND status='ok'").every(r => r.note.startsWith('[not live')));
});

test('fixtures agent default reads the Cyprus Football.TXT files, labelled and idempotent; missing files are reported, not hidden', async () => {
  const keep = process.env.PYTHIA_AGENT_FIXTURES_PATH; delete process.env.PYTHIA_AGENT_FIXTURES_PATH; process.env.PYTHIA_AGENT_CYPRUS_PATHS = 'cyprus/2024-25_cy1.txt,cyprus/2024-25_cycup.txt';
  try {
    const r = await run('fixtures'); assert.strictEqual(r.status, 'ok'); assert.strictEqual(r.items_new, 6); assert.match(r.note, /ERROR cyprus\/2024-25_cycup\.txt/);
    assert.strictEqual((await run('fixtures')).items_new, 0);
    const row = q.get("SELECT licence,attribution FROM open_fixtures WHERE source='openfootball_txt' LIMIT 1"); assert.match(row.licence, /CC0/); assert.match(row.attribution, /openfootball/);
  } finally { process.env.PYTHIA_AGENT_FIXTURES_PATH = keep; delete process.env.PYTHIA_AGENT_CYPRUS_PATHS; }
});
