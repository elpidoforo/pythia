'use strict';
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-cat-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db');
const test = require('node:test'); const assert = require('node:assert');
const { server } = require('../server'); const { q } = require('../lib/db'); const collectors = require('../lib/collectors'); const agents = require('../lib/agents');
const C = collectors.CATALOGUE;
test('every tool page is in the catalogue with datasets or a stated reason (rule for all future tools)', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'app.js'), 'utf8');
  const keys = new Set([...app.split('\n').find(l => l.startsWith('const BASE')).matchAll(/\['([a-z]+)', '/g)].map(m => m[1]));
  for (const f of fs.readdirSync(path.join(__dirname, '..', 'public', 'js', 'pages'))) for (const m of fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'pages', f), 'utf8').matchAll(/PY\.register\('([a-z]+)'/g)) keys.add(m[1]);
  keys.delete('catalogue'); // the catalogue page itself
  for (const k of keys) { const t = C.tools[k]; assert.ok(t, `tool "${k}" has no entry in seed/data_catalogue.json`); assert.ok(t.datasets.length || t.reason, `tool "${k}" needs datasets or a reason`); for (const d of t.datasets) assert.ok(C.datasets.find(x => x.key === d), `unknown dataset ${d} for ${k}`); }
});
test('every dataset has a synthetic version, an honest real-source status, and a collector agent', async () => {
  const T = 't_demo'; for (const d of C.datasets) {
    assert.ok(['runnable', 'blocked', 'club-owned'].includes(d.real.status)); assert.ok(d.synthetic && d.real.source); if (d.real.status === 'blocked') assert.ok(d.real.blocked_by);
    assert.ok(agents.DEFS['collect_' + d.key], 'agent for ' + d.key); const a = collectors.ensure(d.key, T); assert.ok(a.counts); assert.deepStrictEqual(collectors.ensure(d.key, T).counts, a.counts, 'idempotent');
  }
  for (const k of ['fixtures', 'events', 'clips']) assert.ok(Object.values(collectors.ensure(k, T).counts)[0] > 0);
  assert.strictEqual(collectors.ensure('events', 't_open').skipped, true);
  const r = await agents.runAgent(T, 'collect_events', { actor: 'test' }); assert.strictEqual(r.status, 'ok'); assert.match(r.note, /Real source: blocked/);
});
test('synthetic fixtures and clips are labelled; events stay in the demo tenant', () => {
  assert.ok(q.all("SELECT licence FROM open_fixtures WHERE source='synthetic'").every(f => /Synthetic sample/.test(f.licence)));
  assert.strictEqual(q.get("SELECT COUNT(*) n FROM match_events WHERE tenant_id<>'t_demo'").n, 0); assert.ok(q.all('SELECT is_synthetic FROM match_events LIMIT 50').every(e => e.is_synthetic === 1));
  assert.strictEqual(q.get("SELECT COUNT(*) n FROM open_fixtures WHERE tenant_id='t_open' AND source='synthetic'").n, 0);
});
