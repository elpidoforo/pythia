'use strict';
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-showcase-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db');
const test = require('node:test'); const assert = require('node:assert');
const { server } = require('../server'); const { q } = require('../lib/db'); const { seedShowcase } = require('../seed/showcase');
let base; test.before(() => new Promise(r => server.listen(0, () => { base = `http://localhost:${server.address().port}/api`; r(); })));
test.after(() => server.close());
test('showcase scenario is synthetic, idempotent, and gives the demo tools something to show', async () => {
  assert.strictEqual(seedShowcase(), true); assert.strictEqual(seedShowcase(), false);
  assert.strictEqual(q.get('SELECT COUNT(*) n FROM scouts_scores').n, 20); assert.ok(q.get('SELECT COUNT(*) n FROM arbitration').n >= 3);
  assert.ok(q.all("SELECT detail FROM flags").every(f => f.detail.startsWith('Synthetic sample: ')));
  assert.ok(q.get("SELECT COUNT(*) n FROM arbitration WHERE resolution IS NULL").n >= 1);
  const rej = q.get("SELECT reason FROM decisions WHERE state='rejected'"); assert.ok(rej.reason.length > 3);
  const l = await (await fetch(base + '/ledger', { headers: { 'x-pythia-user': 'u_an' } })).json();
  assert.strictEqual(l.is_synthetic_demo, true); assert.strictEqual(l.entries.length, 36); assert.strictEqual(l.gate_met, false); assert.strictEqual(l.releasable, false); assert.strictEqual(l.sections.synthetic_replay.frozen, 36); // the demo rows never earn the real release
  assert.ok(l.entries.every(e => e.outcome_minutes != null)); assert.strictEqual(l.sections.synthetic_replay.cohorts[0].scores.abstain, false);
  assert.ok(q.get("SELECT COUNT(*) n FROM audit WHERE action='showcase.seed'").n === 1);
});
test('demo alerts: seeded once on the demo tenant from the existing rules, never on the real-data tenant', async () => {
  const { seedAlerts } = require('../seed/showcase');
  assert.strictEqual(seedAlerts(), true); assert.strictEqual(seedAlerts(), false);
  assert.ok(q.get("SELECT COUNT(*) n FROM alerts WHERE tenant_id='t_demo'").n >= 1);
  assert.strictEqual(q.get("SELECT COUNT(*) n FROM alerts WHERE tenant_id='t_open'").n, 0);
});
test('registry: football.json does not claim Cyprus; the europe repository does', async () => {
  const reg = require('../seed/sources_registry.json');
  assert.notStrictEqual(reg.find(r => r.id === 'openfootball').cyprus_coverage_status, 'confirmed');
  assert.strictEqual(reg.find(r => r.id === 'openfootball-europe').cyprus_coverage_status, 'confirmed');
});
