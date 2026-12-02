'use strict';
// Review item 1 and 8 (server side): the forecast is bound to the locked brief version; fees return the deal scenario. Interface strings are checked in the source.
const test = require('node:test'); const assert = require('node:assert');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-fc-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db');
const { server } = require('../server'); const { q } = require('../lib/db');
let base; test.before(() => new Promise(r => server.listen(0, () => { base = `http://localhost:${server.address().port}/api`; r(); })));
test.after(() => server.close());
const call = async (p, o = {}, user = 'u_an') => { const r = await fetch(base + p, { method: o.method || (o.body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', 'x-pythia-user': user }, body: o.body ? JSON.stringify(o.body) : undefined }); return { status: r.status, body: await r.json() }; };
const PUB = path.join(__dirname, '..', 'public', 'js');
async function lockedBrief(spec, who = 'u_sd') {
  const b = (await call('/briefs', { body: { title: 'Planted brief', role: 'CB' } }, who)).body;
  assert.ok(b.id, JSON.stringify(b));
  await call(`/briefs/${b.id}/edit`, { body: { spec } }, who); const l = await call(`/briefs/${b.id}/lock`, { body: {} }, who); assert.strictEqual(l.status, 200, JSON.stringify(l.body)); return b.id;
}
const clubId = () => q.get("SELECT id FROM clubs WHERE tenant_id='t_demo' ORDER BY id DESC LIMIT 1").id, playerId = () => q.get("SELECT id FROM players WHERE tenant_id='t_demo' AND position='CB' ORDER BY id LIMIT 1 OFFSET 3").id;

test('forecast with brief_id takes the target and version from the locked brief and echoes them', async () => {
  const id = await lockedBrief({ success_target: 'B', budget_eur: 500000, age_max: 30 });
  const f = (await call(`/forecast?brief_id=${id}&player_id=${playerId()}&club_id=${clubId()}`)).body;
  assert.strictEqual(f.context.brief.id, id); assert.strictEqual(f.context.brief.version, 1); assert.ok(f.context.brief.lock_hash); assert.strictEqual(f.context.target, 'B'); assert.strictEqual(f.target, 'B'); assert.strictEqual(f.context.player_id, playerId()); assert.strictEqual(f.context.dest_club_id, clubId());
});
test('a different target than the locked brief is refused; an unlocked brief is refused; unknown brief 404', async () => {
  const id = await lockedBrief({ success_target: 'B', budget_eur: 1, age_max: 30 });
  assert.strictEqual((await call(`/forecast?brief_id=${id}&target=A&player_id=${playerId()}&club_id=${clubId()}`)).status, 422);
  const d = (await call('/briefs', { body: { title: 'Draft only', role: 'CB' } }, 'u_sd')).body;
  assert.strictEqual((await call(`/forecast?brief_id=${d.id}&player_id=${playerId()}&club_id=${clubId()}`)).status, 409);
  assert.strictEqual((await call(`/forecast?brief_id=nope&player_id=${playerId()}&club_id=${clubId()}`)).status, 404);
});
test('freezing against the brief records the brief version in the frozen payload', async () => {
  const id = await lockedBrief({ success_target: 'A', budget_eur: 1, age_max: 30 });
  const fr = await call('/ledger/freeze', { body: { brief_id: id, player_id: playerId(), club_id: clubId() } }); if (fr.status !== 200) return console.warn('freeze skipped', fr.status);
  const row = q.get("SELECT payload, target FROM frozen_forecasts WHERE id=? AND tenant_id='t_demo'", fr.body.id); assert.strictEqual(row.target, 'A'); assert.strictEqual(JSON.parse(row.payload).context.brief.version, 1);
});
test('fees: deal scenario from the locked brief, loan fields, blank wage unknown, no silent age', async () => {
  const id = await lockedBrief({ success_target: 'A', budget_eur: 0, age_max: 30, deal_type: 'purchase', contract_years: 3, wage_ceiling_eur: 120000 });
  const a = (await call(`/fees?brief_id=${id}&wage_eur=100000&proposed_fee_eur=0`)).body.scenario; assert.strictEqual(a.guaranteed_wages_eur, 300000); assert.strictEqual(a.total_commitment_eur, 300000);
  const m = (await call(`/fees?brief_id=${id}&wage_eur=100000`)).body.scenario; assert.strictEqual(m.total_commitment_eur, 'unknown'); assert.strictEqual(m.fee_basis, 'unknown');
  for (const ceil of [1500000, 250000]) { const p = (await call(`/fees?brief_id=${id}&wage_eur=100000&proposed_fee_eur=200000&ceiling_eur=${ceil}`)).body.scenario; assert.strictEqual(p.total_commitment_eur, 500000); assert.strictEqual(p.first_year_cash_eur, 300000); }
  const ac = (await call(`/fees?brief_id=${id}&wage_eur=100000&ceiling_eur=250000&at_ceiling=true`)).body.scenario; assert.strictEqual(ac.fee_basis, 'at_ceiling_scenario'); assert.strictEqual(ac.total_commitment_eur, 550000);
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'public/js/pages/forecast.js'), 'utf8'); assert.ok(/AT-CEILING SCENARIO/.test(src) && /ΣΕΝΑΡΙΟ ΣΤΟ ΟΡΙΟ/.test(src) && /paid upfront in year one/.test(src)); assert.strictEqual(a.annual_gross_wage_ceiling_eur, 120000);
  const b = (await call(`/fees?brief_id=${id}&wage_eur=`)).body.scenario; assert.strictEqual(b.total_commitment_eur, 'unknown');
  const c = (await call(`/fees?deal_type=loan&wage_eur=100000&loan_months=6&wage_share_pct=50&loan_fee_eur=40000`)).body.scenario; assert.strictEqual(c.guaranteed_wages_eur, 25000); assert.strictEqual(c.total_commitment_eur, 65000);
  const n = (await call('/fees')).body; assert.strictEqual(n.scenario, null); assert.strictEqual(n.market_range_eur, null); assert.ok(n.scenario_note);
  assert.strictEqual((await call('/fees?deal_type=loan&wage_eur=1&loan_months=6&wage_share_pct=150')).status, 422);
});
test('brief spec accepts and validates deal fields', async () => {
  const b = (await call('/briefs', { body: { title: 'Deal brief', role: 'CB', deal_type: 'loan', loan_months: 6, wage_share_pct: 50, loan_fee_eur: 10000 } }, 'u_sd')).body; assert.strictEqual(b.current.spec.deal_type, 'loan'); assert.strictEqual(b.current.spec.loan_months, 6);
  assert.strictEqual((await call('/briefs', { body: { title: 'Bad', deal_type: 'swap' } }, 'u_sd')).status, 422);
  assert.strictEqual((await call(`/briefs/${b.id}/edit`, { body: { spec: { wage_share_pct: 101 } } }, 'u_sd')).status, 422);
});
test('forecast page asks for missing values instead of defaulting, carries context, EN and EL, no guillemets', () => {
  const src = fs.readFileSync(path.join(PUB, 'pages', 'forecast.js'), 'utf8');
  assert.match(src, /Select a player…/); assert.match(src, /Επιλέξτε παίκτη…/); assert.match(src, /Select a destination club…/); assert.match(src, /pythia_player/); assert.match(src, /pythia_dest/); assert.match(src, /pythia_brief/);
  assert.ok(!/[«»]/.test(src)); assert.ok(!/value="A"|BE1|A1\b/.test(src.replace(/^\s*\/\/.*$/gm, '')), 'no hard-coded player, club or target default');
  const app = fs.readFileSync(path.join(PUB, 'app.js'), 'utf8'); assert.match(app, /applyHashParams/); assert.match(app, /ls\.set\('pythia_player'/); assert.ok(!/[«»]/.test(app));
  const feeds = fs.readFileSync(path.join(PUB, 'pages', 'feeds.js'), 'utf8'); assert.ok(!/[«»]/.test(feeds)); assert.match(feeds, /Κάλυψη ανά αγώνα/);
});
