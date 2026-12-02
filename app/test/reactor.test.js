'use strict';
const test = require('node:test'); const assert = require('node:assert');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-rx-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db');
const { server } = require('../server'); const { q } = require('../lib/db');
let base; test.before(() => new Promise(r => server.listen(0, () => { base = `http://localhost:${server.address().port}/api`; r(); })));
test.after(() => server.close());
const get = async (u = 'u_sd') => { const r = await fetch(base + '/reactor', { headers: { 'x-pythia-user': u } }); return { status: r.status, body: await r.json() }; };
const nums = (o, out = []) => { if (typeof o === 'number') out.push(o); else if (o && typeof o === 'object') Object.values(o).forEach(v => nums(v, out)); return out; };

test('permission is enforced', async () => { assert.strictEqual((await get('u_ad')).status, 403); });

test('empty tables give null with a reason, never zero', async () => {
  const m = (await get()).body;
  assert.strictEqual(m.stages.length, 5);
  for (const s of m.stages) if (s.count === null) assert.ok(s.reason, s.id);
  const forecast = m.stages.find(s => s.id === 'forecast'), prove = m.stages.find(s => s.id === 'prove');
  assert.strictEqual(q.get('SELECT COUNT(*) AS n FROM frozen_forecasts').n, 0);
  assert.strictEqual(forecast.count, null); assert.strictEqual(prove.count, null);
  for (const p of m.ports.filter(p => p.id.startsWith('feed:'))) { assert.strictEqual(p.items_total, null); assert.deepStrictEqual(p.items_recent, []); }
  assert.strictEqual(m.activity.items_7d, null);
  assert.ok(m.items.every(i => i.title && i.port));
});

test('synthetic is flagged and kept out of the real total', async () => {
  const m = (await get()).body, syn = m.ports.find(p => p.id === 'synthetic');
  assert.ok(syn && syn.is_synthetic === true && syn.kind === 'synthetic');
  assert.ok(syn.items_total > 0);
  assert.ok(m.ports.filter(p => p.id.startsWith('feed:')).every(p => p.is_synthetic === false));
  assert.strictEqual(m.core.records_total, (m.core.records_real || 0) + (m.core.records_synthetic || 0));
  assert.ok(m.items.filter(i => i.port === 'sources').every(i => i.is_synthetic === true));
  assert.strictEqual(m.core.audit.ok, true);
});

test('hand-inserted open rows appear as real items; no negative or NaN numbers', async () => {
  const now = new Date().toISOString();
  q.run("INSERT INTO open_fixtures(tenant_id,source,source_id,dataset,home,away,status,has_events,licence,attribution,ingested_at) VALUES('t_open','openfootball','x1','d','Alpha FC','Beta FC','finished',0,'CC0','test',?)", now);
  q.run("INSERT INTO open_fixtures(tenant_id,source,source_id,dataset,home,away,status,has_events,licence,attribution,ingested_at) VALUES('t_open','openfootball','x2','d','Gamma','Delta','finished',0,'CC0','test',?)", now);
  const m = (await get()).body, p = m.ports.find(x => x.id === 'feed:openfootball');
  assert.ok(p, 'openfootball port'); assert.strictEqual(p.items_total, 2); assert.strictEqual(p.recent_7d, 2); assert.strictEqual(p.is_synthetic, false);
  assert.ok(m.items.some(i => i.title === 'Alpha FC v Beta FC' && i.kind === 'open'));
  assert.ok(m.core.records_real >= 2);
  for (const n of nums(m)) { assert.ok(Number.isFinite(n)); assert.ok(n >= 0, 'negative ' + n); }
  assert.ok(m.items.length <= 36);
});

test('agent tables, when present, are read defensively', async () => {
  // The collection-agents module (76) now owns these tables; use its real columns.
  q.run("INSERT INTO agents(id,tenant_id,key,name,kind,enabled,interval_min,status) VALUES('ag_t1','t_demo','a1','Test collector','open',0,60,'idle')");
  let m = (await get()).body, a = m.ports.find(p => p.id === 'agent:a1');
  assert.ok(a); assert.strictEqual(a.enabled, false); assert.strictEqual(a.items_total, null);
  q.run("INSERT INTO agent_proposals(id,tenant_id,agent_key,kind,title,url,status,created_at) VALUES('ap_t1','t_demo','a1','news','A real title','http://x','pending',?)", new Date().toISOString());
  m = (await get()).body; a = m.ports.find(p => p.id === 'agent:a1');
  assert.strictEqual(a.items_total, 1); assert.ok(m.items.some(i => i.title === 'A real title' && i.port === 'agent:a1'));
  q.exec("DELETE FROM agent_proposals WHERE id='ap_t1'; DELETE FROM agents WHERE id='ag_t1'");
});
