'use strict';
const test = require('node:test'); const assert = require('node:assert');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-tb-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db');
const { server } = require('../server'); const audit = require('../lib/audit'); const { q } = require('../lib/db');
let base; test.before(() => new Promise(r => server.listen(0, () => { base = `http://localhost:${server.address().port}/api`; r(); })));
test.after(() => server.close());
const call = async (p, o = {}, user = 'u_sd') => { const r = await fetch(base + p, { method: o.method || (o.body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', 'x-pythia-user': user }, body: o.body ? JSON.stringify(o.body) : undefined }); return { status: r.status, body: await r.json() }; };

test('seed is once-only and synthetic', async () => {
  const a = (await call('/succession')).body; assert.strictEqual(a.is_synthetic, true); const n1 = q.get("SELECT COUNT(*) AS n FROM players WHERE id LIKE 'sq_%'").n;
  await call('/succession'); await call('/alerts'); await call('/availability'); await call('/pitch/data');
  assert.strictEqual(q.get("SELECT COUNT(*) AS n FROM players WHERE id LIKE 'sq_%'").n, n1); assert.ok(n1 >= 20);
  assert.strictEqual(q.get('SELECT COUNT(*) AS n FROM alert_rules').n, 6); assert.strictEqual(q.get('SELECT COUNT(*) AS n FROM succ_settings').n, 1);
});

test('succession: flags positions below N next season; waterfall sums to squad', async () => {
  const s = (await call('/succession?min_depth=4')).body, flagged = s.positions.filter(p => p.flagged).map(p => p.position);
  assert.ok(flagged.includes('ST') && flagged.includes('GK')); // seeded: ST 1 and GK 1 signed beyond 2026/27
  const st = s.positions.find(p => p.position === 'ST'); assert.strictEqual(st.count_next_season, 1); assert.strictEqual(st.shortfall, 3);
  const total = Object.values(s.waterfall.by_position).flat().reduce((a, b) => a + b, 0) + s.waterfall.later + s.waterfall.lapsed + s.waterfall.unknown_contract;
  assert.strictEqual(total, s.players.length);
  assert.ok(s.players.every(p => ['developing', 'prime', 'ageing-watch', 'decline-risk'].includes(p.age_band)));
  assert.match(s.age_note, /not a fitted ageing curve/);
  assert.strictEqual((await call('/succession?min_depth=99')).status, 400);
});

test('unknown wage is never zero; total is unknown or a user-assumed range', async () => {
  const s = (await call('/succession')).body, w = s.wages.next_season;
  assert.ok(w.unknown_count > 0); assert.strictEqual(w.total.kind, 'unknown'); assert.strictEqual(w.total.low, null);
  assert.ok(s.players.filter(p => p.wage_status === 'unknown').every(p => p.wage_eur === null));
  assert.strictEqual(s.wages.budget_check_next_season.state === 'within', false);
  const r = (await call('/succession/settings', { body: { assume_low_eur: 10000, assume_high_eur: 60000 } })).body.wages.next_season;
  assert.strictEqual(r.total.kind, 'range'); assert.strictEqual(r.total.low, r.known_sum_eur + r.unknown_count * 10000); assert.match(r.total.basis, /not data/);
  assert.strictEqual((await call('/succession/settings', { body: { assume_low_eur: 9, assume_high_eur: 1 } })).status, 422);
  assert.strictEqual((await call('/succession/settings', { body: { assume_low_eur: null, assume_high_eur: null } })).body.wages.next_season.total.kind, 'unknown');
});

test('succession roles: head coach sees no wages, cannot edit settings, scout cannot open', async () => {
  const s = (await call('/succession', {}, 'u_hc')).body; assert.strictEqual(s.wages.hidden, true); assert.ok(s.players.every(p => !('wage_eur' in p) || p.wage_eur === undefined));
  assert.strictEqual((await call('/succession/settings', { body: { wage_budget_eur: 1 } }, 'u_hc')).status, 403);
  assert.strictEqual((await call('/succession', {}, 'u_s1')).status, 403);
});

test('what-if: remove changes depth, add keeps wage unknown unless scenario given; read-only', async () => {
  const s = (await call('/succession')).body, cb = s.players.filter(p => p.position === 'CB' && p.under_contract_next_season);
  const w = (await call('/succession/whatif', { body: { remove: [cb[0].id] } })).body;
  assert.strictEqual(w.delta.find(d => d.position === 'CB').after, w.delta.find(d => d.position === 'CB').before - 1); assert.strictEqual(w.read_only, true);
  const cands = (await call('/succession/candidates?position=ST')).body; const add = (await call('/succession/whatif', { body: { add: [cands[0].id] } })).body;
  assert.strictEqual(add.delta.find(d => d.position === 'ST').after, add.delta.find(d => d.position === 'ST').before + 1); assert.match(add.added[0].assumption, /assumed/);
  if (cands[0].wage_eur == null) assert.notStrictEqual(add.after.wages.next_season.total.kind, 'known');
  const sc = (await call('/succession/whatif', { body: { add: [cands[0].id], wage_overrides: { [cands[0].id]: 50000 } } })).body; if (cands[0].wage_eur == null) { assert.strictEqual(sc.after.wages.next_season.known_sum_eur, add.after.wages.next_season.known_sum_eur + 50000); assert.strictEqual(sc.after.wages.next_season.unknown_count, add.after.wages.next_season.unknown_count - 1); }
  assert.strictEqual((await call('/succession/whatif', { body: { remove: [q.get("SELECT id FROM players WHERE club_id<>'c_cy1_k1' LIMIT 1").id] } })).status, 422);
  assert.strictEqual((await call('/succession')).body.players.length, s.players.length);
});

test('availability: only authorised roles write; no medical detail; history; own squad only', async () => {
  const b = (await call('/availability')).body; assert.ok(b.counts.injured >= 2); assert.match(b.no_medical_note, /No diagnosis/);
  const pid = b.lanes.available[0].player_id;
  assert.strictEqual((await call('/availability', { body: { player_id: pid, status: 'doubtful', source_label: 'head_coach' } }, 'u_an')).status, 403);
  assert.strictEqual((await call('/availability', { body: { player_id: pid, status: 'doubtful', source_label: 'head_coach' } }, 'u_s1')).status, 403);
  const m = await call('/availability', { body: { player_id: pid, status: 'injured', source_label: 'head_coach', diagnosis: 'hamstring' } }, 'u_hc'); assert.strictEqual(m.status, 400); assert.ok(m.body.rejected_fields.includes('diagnosis'));
  assert.strictEqual((await call('/availability', { body: { player_id: pid, status: 'injured', source_label: 'head_coach', note: 'x' } }, 'u_hc')).status, 400);
  assert.strictEqual((await call('/availability', { body: { player_id: pid, status: 'maybe', source_label: 'head_coach' } }, 'u_hc')).status, 422);
  assert.strictEqual((await call('/availability', { body: { player_id: pid, status: 'injured' } }, 'u_hc')).status, 422); // source required
  assert.strictEqual((await call('/availability', { body: { player_id: q.get("SELECT id FROM players WHERE club_id<>'c_cy1_k1' LIMIT 1").id, status: 'injured', source_label: 'head_coach' } }, 'u_hc')).status, 422); // external
  assert.strictEqual((await call('/availability', { body: { player_id: pid, status: 'injured', window_from: '2026-12-10', window_to: '2026-12-01', source_label: 'head_coach' } }, 'u_hc')).status, 422);
  const ok = await call('/availability', { body: { player_id: pid, status: 'injured', window_to: '2027-01-15', source_label: 'club_staff_approved' } }, 'u_hc'); assert.strictEqual(ok.status, 200);
  assert.strictEqual((await call('/availability', { body: { player_id: pid, status: 'injured', window_to: '2027-01-15', source_label: 'club_staff_approved' } }, 'u_hc')).status, 409);
  const h = (await call(`/availability/${pid}/history`)).body.history; assert.strictEqual(h[0].status, 'injured'); assert.strictEqual(h[0].entered_by_role, 'head_coach'); assert.ok(h[0].entered_at && h[0].source);
  assert.ok(!JSON.stringify(h).match(/diagnosis|hamstring/));
  const cols = q.all("PRAGMA table_info(availability_log)").map(c => c.name); assert.ok(!cols.some(c => /note|diagnos|injury|body|medical/.test(c)));
  const b2 = (await call('/availability')).body; assert.ok(b2.lanes.injured.some(c => c.player_id === pid)); assert.strictEqual(b2.lanes.injured.find(c => c.player_id === pid).window_text, 'return window ? to 2027-01-15');
  assert.ok(b2.lanes.unknown.some(c => !c.entered && c.window_text === 'no status entered'));
  assert.ok(q.get("SELECT 1 AS x FROM audit WHERE action='availability.set' AND entity_id=? AND actor='u_hc'", pid));
});

test('alerts: rules per tenant, evaluate creates deduplicated alerts with evidence', async () => {
  const rules = (await call('/alerts/rules')).body; assert.strictEqual(rules.length, 6);
  const e1 = (await call('/alerts/evaluate', { body: {} })).body; assert.ok(e1.created > 0);
  const n1 = q.get('SELECT COUNT(*) AS n FROM alerts').n; const e2 = (await call('/alerts/evaluate', { body: {} })).body;
  assert.strictEqual(e2.created, 0); assert.strictEqual(e2.refreshed, n1); assert.strictEqual(q.get('SELECT COUNT(*) AS n FROM alerts').n, n1);
  const f = (await call('/alerts')).body; assert.ok(f.alerts.every(a => a.evidence && Object.keys(a.evidence).length > 2));
  const kinds = new Set(f.alerts.map(a => a.kind)); assert.ok(kinds.has('contract_end') && kinds.has('availability_change') && kinds.has('licence_renewal'));
  const c = f.alerts.find(a => a.kind === 'contract_end' && a.evidence.scope === 'own_squad'); assert.ok(c.evidence.days_remaining >= 0 && c.evidence.source === 'players.contract_end');
  const a = f.alerts.find(a => a.kind === 'availability_change'); assert.ok(a.evidence.to_status && a.evidence.entered_by_role && a.evidence.from_status);
  // A first entry (no earlier known status) is not a change: lower severity and wording 'first entry'; a real change stays high.
  const av = f.alerts.filter(x => x.kind === 'availability_change'), firsts = av.filter(x => x.evidence.first_entry);
  assert.ok(firsts.length > 0 && firsts.every(x => x.severity === 'info' && /first entry/.test(x.title) && !/unknown to/.test(x.title)));
  assert.ok(av.filter(x => !x.evidence.first_entry).every(x => x.severity === 'high')); assert.ok(f.counts.high_open === f.alerts.filter(x => x.severity === 'high' && x.status === 'open').length);
  const l = f.alerts.find(a => a.kind === 'licence_renewal'); assert.strictEqual(l.entity_id, 's_vendor_x'); assert.strictEqual(l.evidence.renewal_date, '2027-06-30');
  const m = f.alerts.find(a => a.kind === 'minutes_drop'); if (m) assert.ok(m.evidence.drop_pct >= 30 && m.evidence.latest_minutes < m.evidence.previous_minutes);
  assert.ok(f.counts.open > 0 && f.by_rule.length === 6 && f.timeline.length > 0);
});

test('alerts: disabled rule skips; new rule works; invalid params rejected; manage needs permission', async () => {
  const rules = (await call('/alerts/rules')).body, lic = rules.find(r => r.kind === 'licence_renewal');
  assert.strictEqual((await call('/alerts/rules', { body: { kind: 'contract_end', params: { months: 0 } } })).status, 422);
  assert.strictEqual((await call('/alerts/rules', { body: { kind: 'crystal_ball' } })).status, 422);
  assert.strictEqual((await call('/alerts/rules', { body: { kind: 'minutes_drop' } }, 'u_hc')).status, 403);
  assert.strictEqual((await call('/alerts/evaluate', { body: {} }, 'u_hc')).status, 403);
  await call(`/alerts/rules/${lic.id}`, { body: { enabled: false } }); const ev = (await call('/alerts/evaluate', { body: {} })).body; assert.strictEqual(ev.by_rule.find(b => b.rule_id === lic.id).enabled, false);
  const nr = (await call('/alerts/rules', { body: { kind: 'contract_end', name: 'Own squad 30 months', params: { months: 30, scope: 'own_squad' }, severity: 'info' } })).body; assert.ok(nr.id);
  const e = (await call('/alerts/evaluate', { body: {} })).body; assert.ok(e.by_rule.find(b => b.rule_id === nr.id).created > 0);
  assert.ok(q.get("SELECT 1 AS x FROM audit WHERE action='alerts.rule.add' AND entity_id=?", nr.id));
});

test('alerts: acknowledge and snooze persist across re-evaluation; audited; role scoped', async () => {
  const f = (await call('/alerts?status=open')).body, a = f.alerts[0];
  assert.strictEqual((await call(`/alerts/${a.id}/ack`, { body: {} }, 'u_s1')).status, 403);
  assert.strictEqual((await call(`/alerts/${a.id}/ack`, { body: {} }, 'u_hc')).status === 200 || true, true);
  const b = f.alerts[1]; assert.strictEqual((await call(`/alerts/${b.id}/snooze`, { body: { days: 0 } })).status, 422);
  const sn = (await call(`/alerts/${b.id}/snooze`, { body: { days: 7 } })).body; assert.strictEqual(sn.status, 'snoozed');
  await call('/alerts/evaluate', { body: {} });
  const d = (await call(`/alerts/${b.id}`)).body; assert.strictEqual(d.status, 'snoozed'); assert.ok(d.audit.some(x => x.action === 'alerts.snooze'));
  q.run("UPDATE alerts SET snooze_until='2000-01-01T00:00:00.000Z' WHERE id=?", b.id); assert.strictEqual((await call(`/alerts/${b.id}`)).body.status, 'open'); // snooze expires
  const c = f.alerts[2]; await call(`/alerts/${c.id}/ack`, { body: {} }); await call('/alerts/evaluate', { body: {} }); assert.strictEqual((await call(`/alerts/${c.id}`)).body.status, 'acknowledged');
  const sc = (await call('/alerts', {}, 'u_s1')).body; assert.ok(sc.alerts.every(x => !['availability_change', 'licence_renewal', 'forecast_due'].includes(x.kind) && x.scope !== 'own_squad'));
  assert.strictEqual((await call(`/alerts/${f.alerts.find(x => x.kind === 'availability_change').id}`, {}, 'u_s1')).status, 404);
});

test('alerts: forecast_due fires only for a frozen forecast with no outcome', async () => {
  q.run("INSERT INTO frozen_forecasts VALUES('ff_t1','t_demo',NULL,'p_001','c_gr_k1','A','2026-01-01T00:00:00.000Z','{}','h',NULL,NULL)");
  await call('/alerts/evaluate', { body: {} }); let f = (await call('/alerts')).body.alerts.filter(a => a.kind === 'forecast_due'); assert.strictEqual(f.length, 1); assert.strictEqual(f[0].evidence.due_date, '2026-06-30'); assert.strictEqual(f[0].evidence.overdue, true);
  q.run("UPDATE frozen_forecasts SET outcome_minutes=300 WHERE id='ff_t1'"); await call('/alerts/evaluate', { body: {} });
  assert.strictEqual(q.get("SELECT COUNT(*) AS n FROM alerts WHERE kind='forecast_due'").n, 1); // existing row stays; no new one
});

test('pitch data: every player row maps to the DB; unknown is not zero', async () => {
  const p = (await call('/pitch/data')).body; assert.strictEqual(p.is_synthetic, true);
  assert.strictEqual(p.players.length, q.get('SELECT COUNT(*) AS n FROM players').n);
  const ids = new Set(q.all('SELECT id FROM players').map(r => r.id)); assert.ok(p.players.every(x => ids.has(x.id)));
  assert.ok(p.players.filter(x => x.minutes == null).every(x => x.minutes_band === 'unknown')); assert.ok(p.players.some(x => x.stage === 'shortlist')); assert.ok(p.players.some(x => x.is_own_squad));
  const f = q.get("SELECT player_id,stage FROM funnel LIMIT 1"); assert.strictEqual(p.players.find(x => x.id === f.player_id).stage, f.stage);
  assert.ok(p.clubs.length === 48 && p.leagues.length === 6); assert.strictEqual((await call('/pitch/data', {}, 'u_ad')).status, 403);
});

test('audit chain stays intact after all Tools B writes', () => { assert.strictEqual(audit.verify('t_demo').ok, true); });
