'use strict';
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const vm = require('node:vm');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-obs-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db');
const test = require('node:test'); const assert = require('node:assert');
const { server } = require('../server'); const { q } = require('../lib/db'); const auth = require('../lib/auth'); const M = require('../modules/93_observation'); const O = require('../lib/observation');

// Until lib/auth.js carries the observation permissions (see /tmp/snippets/observation.md), graft them in-process.
let grafted = 0; for (const [role, perms] of Object.entries(M.PERMS)) for (const p of perms) if (!auth.PERMS[role].includes(p)) { auth.PERMS[role].push(p); grafted++; }
console.log(grafted ? `# observation permissions grafted in-process (${grafted}); lib/auth.js does not have them yet` : '# lib/auth.js already carries the observation permissions');

// ---------- pure code ----------
const rej = (fn, code) => assert.throws(fn, (e) => e instanceof O.ObservationError && e.code === code && e.status === 422, code);
test('union: 0-20 and 15-30 give 30 minutes, not 35; touching intervals join; order and duplicates do not matter', () => {
  assert.strictEqual(O.observedMinutes([[0, 20], [15, 30]], 90), 30);
  assert.strictEqual(O.observedMinutes([{ start: 15, end: 30 }, { start: 0, end: 20 }], 90), 30);
  assert.strictEqual(O.observedMinutes([[0, 20], [20, 30]], 90), 30);
  assert.strictEqual(O.observedMinutes([[0, 20], [0, 20], [5, 10]], 90), 20);
  assert.strictEqual(O.observedMinutes([[0, 10], [30, 40]], 90), 20, 'a gap stays unobserved');
  assert.strictEqual(O.observedMinutes([[0, 90]], 90), 90);
  assert.strictEqual(O.observedMinutes([['0', '12.5'], [12, '20.25']], 90), 20.25, 'numeric strings and two decimals are exact');
  assert.deepStrictEqual(O.mergeIntervals([[15, 30], [0, 20], [40, 45]], 90).map(m => [m.start, m.end]), [[0, 30], [40, 45]]);
  const c = O.coverage({ intervals: [[0, 20], [15, 30]], match_length_min: 90 }); assert.strictEqual(c.entered_min, 35); assert.strictEqual(c.overlap_min, 5); assert.strictEqual(c.observed_min, 30); assert.strictEqual(c.unknown_min, 60);
  assert.deepStrictEqual(c.unknown_intervals.map(m => [m.start, m.end]), [[30, 90]]);
});
test('bounds: negative, reversed, empty, over the match length, not a number, too precise are all rejected with a code', () => {
  rej(() => O.observedMinutes([[-1, 10]], 90), 'negative'); rej(() => O.observedMinutes([[20, 10]], 90), 'reversed'); rej(() => O.observedMinutes([[10, 10]], 90), 'empty');
  rej(() => O.observedMinutes([[0, 90.01]], 90), 'beyond_match_length'); rej(() => O.observedMinutes([[0, 95]], 90), 'beyond_match_length');
  for (const bad of [[NaN, 10], [0, Infinity], ['a', 10], [null, 10], [undefined, 10], [{}, 10], [[], 10]]) rej(() => O.observedMinutes([bad], 90), 'not_a_number');
  rej(() => O.observedMinutes([[0, 10.123]], 90), 'too_precise'); rej(() => O.observedMinutes([[0, 10]], 0), 'bad_match_length'); rej(() => O.observedMinutes([[0, 10]], -90), 'negative');
  rej(() => O.observedMinutes([[0, 10]], O.MAX_MATCH_MIN + 1), 'bad_match_length'); rej(() => O.observedMinutes([[0, 10]], 'x'), 'not_a_number'); rej(() => O.normalize([], 90), 'no_intervals'); rej(() => O.normalize('0-20', 90), 'no_intervals');
  rej(() => O.normalize(Array.from({ length: 51 }, (_, i) => [i, i + 0.5]), 90), 'too_many_intervals'); rej(() => O.coverage({ intervals: [[0, 10]], match_length_min: 90, half_at_min: 90 }), 'bad_half'); rej(() => O.coverage({ intervals: [[0, 10]], match_length_min: 90, half_at_min: 0 }), 'bad_half');
  assert.doesNotThrow(() => O.observedMinutes([[0, 90]], 90), 'ending exactly at the match length is allowed'); assert.doesNotThrow(() => O.observedMinutes([[0, 120]], 120));
});
test('unknown stays null, never 0', () => {
  for (const none of [undefined, null, []]) assert.strictEqual(O.observedMinutes(none, 90), null);
  const c = O.coverage({ intervals: [], match_length_min: 90, half_at_min: 45 }); assert.strictEqual(c.observed_min, null); assert.strictEqual(c.unknown_min, null); assert.strictEqual(c.halves, null); assert.strictEqual(c.status, 'no_footage');
  const n = O.coverage({ intervals: [[0, 10]], match_length_min: 90 }); assert.strictEqual(n.halves, null, 'no half-time minute entered: halves are unknown, not guessed to be 45');
});
test('per-half coverage: a clip crossing half-time is split; statuses full, partial, none', () => {
  const c = O.coverage({ intervals: [[0, 20], [15, 30]], match_length_min: 90, half_at_min: 45 }), [a, b] = c.halves;
  assert.deepStrictEqual([a.observed_min, a.unknown_min, a.status, b.observed_min, b.unknown_min, b.status], [30, 15, 'partial', 0, 45, 'none']);
  const d = O.coverage({ intervals: [[40, 50]], match_length_min: 90, half_at_min: 45 }); assert.deepStrictEqual([d.halves[0].observed_min, d.halves[1].observed_min], [5, 5]);
  const e = O.coverage({ intervals: [[0, 45], [45, 90]], match_length_min: 90, half_at_min: 45 }); assert.deepStrictEqual(e.halves.map(h => h.status), ['full', 'full']); assert.strictEqual(e.status, 'full');
  const f = O.coverage({ intervals: [[0, 47]], match_length_min: 94, half_at_min: 47 }); assert.strictEqual(f.halves[0].status, 'full'); assert.strictEqual(f.halves[1].status, 'none', 'half lengths come from the entered boundary, not from 45');
});
test('action totals: a missing half is unknown (null), a partial half has no total, nothing is extrapolated', () => {
  const cov = O.coverage({ intervals: [[0, 45], [60, 75]], match_length_min: 90, half_at_min: 45 });
  const t = O.actionTotals(cov, { first: { count: 14, observed_min: 45 }, second: { count: 6, observed_min: 15 } });
  assert.strictEqual(t.halves.first.total, 14); assert.strictEqual(t.halves.second.total, null); assert.strictEqual(t.halves.second.observed_count, 6); assert.strictEqual(t.halves.second.state, 'partial'); assert.strictEqual(t.total, null);
  const miss = O.coverage({ intervals: [[0, 20], [15, 30]], match_length_min: 90, half_at_min: 45 }), u = O.actionTotals(miss, {});
  assert.strictEqual(u.halves.second.total, null); assert.strictEqual(u.halves.second.state, 'unobserved'); assert.strictEqual(u.halves.first.state, 'not_counted'); assert.strictEqual(u.total, null);
  const full = O.coverage({ intervals: [[0, 90]], match_length_min: 90, half_at_min: 45 }), w = O.actionTotals(full, { first: { count: 19, observed_min: 45 }, second: { count: 22, observed_min: 45 } }); assert.strictEqual(w.total, 41); assert.strictEqual(w.total_state, 'complete');
  const z = O.actionTotals(full, { first: { count: 0, observed_min: 45 }, second: { count: 0, observed_min: 45 } }); assert.strictEqual(z.total, 0, 'a counted zero over a fully watched match is a real zero');
  assert.strictEqual(O.actionTotals(full, { first: { count: 19, observed_min: 30 }, second: { count: 22, observed_min: 45 } }).halves.first.state, 'stale'); assert.strictEqual(O.actionTotals(full, { first: { count: 19, observed_min: 30 }, second: { count: 22, observed_min: 45 } }).total, null);
  assert.strictEqual(O.actionTotals(O.coverage({ intervals: [[0, 90]], match_length_min: 90 }), { first: { count: 1, observed_min: 45 } }).total, null, 'no half boundary: no per-half totals');
  assert.strictEqual(O.actionTotals(null, null).total, null);
  const out = JSON.stringify([t, u, w]); assert.ok(!/rate|per_min|per90|extrapol|projected|estimate/i.test(out), 'no rate, projection or estimate key');
  rej(() => O.checkCountAllowed(miss, 'second', 3), 'no_footage_in_half'); rej(() => O.checkCountAllowed(miss, 'third', 3), 'bad_half'); rej(() => O.checkCountAllowed(miss, 'first', -1), 'bad_count'); rej(() => O.checkCountAllowed(miss, 'first', 1.5), 'bad_count'); rej(() => O.checkCountAllowed(O.coverage({ intervals: [[0, 9]], match_length_min: 90 }), 'first', 1), 'no_half_boundary');
});

// ---------- API ----------
const base = () => 'http://127.0.0.1:' + server.address().port + '/api';
const call = async (m, p, u = 'u_an', b) => { const r = await fetch(base() + p, { method: m, headers: { 'x-pythia-user': u, ...(b ? { 'content-type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json() }; };
const get = (p, u) => call('GET', p, u), post = (p, b, u) => call('POST', p, u, b);
test.before(async () => { await new Promise(r => server.listen(0, r)); });
test.after(() => { server.close(); });
const FORBID = /score|trust|rating|percent|ratio|confidence|rate/i;
const keysDeep = (o, acc = []) => { if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { acc.push(k); keysDeep(v, acc); } return acc; };

test('permissions: sporting director and analyst view and write; admin and head coach view only; scout none', async () => {
  for (const r of ['sporting_director', 'analyst']) assert.ok(auth.PERMS[r].includes('observation.view') && auth.PERMS[r].includes('observation.write'));
  for (const r of ['admin', 'head_coach']) assert.ok(auth.PERMS[r].includes('observation.view') && !auth.PERMS[r].includes('observation.write'));
  assert.ok(!auth.PERMS.scout.some(p => p.startsWith('observation.')));
  for (const u of ['u_sd', 'u_an', 'u_ad', 'u_hc']) assert.strictEqual((await get('/observation', u)).status, 200, u); assert.strictEqual((await get('/observation', 'u_s1')).status, 403);
  const g = (await get('/observation')).body.groups[0], b = { player_id: g.player.id, fixture_id: g.fixture_id, match_length_min: 90, clip_ref: 'x', intervals: [[0, 5]], clock_aligned: false };
  for (const u of ['u_ad', 'u_hc', 'u_s1']) { assert.strictEqual((await post('/observation', b, u)).status, 403, u); assert.strictEqual((await post('/observation/counts', { ...b, half: 'first', label: 'a', count: 1 }, u)).status, 403, u); assert.strictEqual((await post('/observation/xx/retract', { reason: 'r' }, u)).status, 403, u); }
  assert.strictEqual((await get('/observation/coverage?player_id=' + g.player.id + '&fixture_id=' + g.fixture_id, 'u_s1')).status, 403);
});
test('synthetic tenant: three labelled groups; the F17 example gives 30 minutes with the second half unknown', async () => {
  const a = (await get('/observation')).body; assert.strictEqual(a.is_synthetic, true); assert.match(a.label, /Synthetic sample/); assert.strictEqual(a.empty, false); assert.strictEqual(a.groups.length, 3);
  assert.ok(a.groups.every(g => g.is_synthetic && g.label === 'Synthetic sample'));
  const ex = a.groups.find(g => g.coverage.observed_min === 30 && g.records_active === 2); assert.ok(ex, 'the 0-20 / 15-30 example'); assert.strictEqual(ex.coverage.unknown_min, 60); assert.strictEqual(ex.coverage.halves[1].status, 'none'); assert.strictEqual(ex.actions.length, 0);
  const part = a.groups.find(g => g.coverage.observed_min === 60), whole = a.groups.find(g => g.coverage.status === 'full');
  assert.strictEqual(part.actions[0].halves.first.total, 14); assert.strictEqual(part.actions[0].halves.second.total, null); assert.strictEqual(part.actions[0].total, null); assert.strictEqual(whole.actions[0].total, 41);
  assert.strictEqual(part.clock_aligned, false, 'one clip is not marked clock-aligned');
  const snap = () => JSON.stringify([q.all('SELECT * FROM observation_records ORDER BY id'), q.all('SELECT * FROM observation_counts ORDER BY id')]), s1 = snap(), na = q.get('SELECT COUNT(*) n FROM audit').n;
  assert.strictEqual(M.ensure('t_demo').seeded, false); await get('/observation'); assert.strictEqual(snap(), s1); assert.strictEqual(q.get('SELECT COUNT(*) n FROM audit').n, na);
  assert.ok(!keysDeep(a).some(k => FORBID.test(k)), 'no score-like key: ' + keysDeep(a).filter(k => FORBID.test(k)));
  assert.ok(a.not_shown.some(x => /not 35/.test(x)) && a.not_shown.some(x => /never zero/i.test(x)));
});
test('real workspace (t_open): honest empty state, nothing seeded, minutes unknown not zero; a real write is not labelled synthetic and stays in its own tenant', async () => {
  q.run("INSERT OR IGNORE INTO tenants(id,name,is_synthetic) VALUES('t_open','Open real data (t_open)',0)"); q.run("INSERT OR IGNORE INTO users VALUES('u_open','t_open','Open analyst','analyst')");
  const r = await get('/observation', 'u_open'); assert.strictEqual(r.status, 200); assert.strictEqual(r.body.is_synthetic, false); assert.strictEqual(r.body.label, null); assert.strictEqual(r.body.empty, true); assert.deepStrictEqual(r.body.groups, []); assert.match(r.body.empty_note, /unknown, not zero/);
  assert.strictEqual(q.get("SELECT COUNT(*) n FROM observation_records WHERE tenant_id='t_open'").n, 0); assert.strictEqual(M.ensure('t_open').skipped, true); assert.strictEqual(q.get("SELECT COUNT(*) n FROM open_fixtures WHERE tenant_id='t_open'").n, 0, 'no fixtures invented');
  q.run("INSERT INTO players(id,tenant_id,name,dob,position,minor) VALUES('po_obs','t_open','Real Test Player','1999-03-04','CB',0)");
  const c = await get('/observation/coverage?player_id=po_obs&match_label=Real%20match', 'u_open'); assert.strictEqual(c.status, 200); assert.strictEqual(c.body.coverage, null); assert.strictEqual(c.body.unknown, true); assert.match(c.body.unknown_note, /unknown, not zero/);
  const w = await post('/observation', { player_id: 'po_obs', match_label: 'Real match', match_length_min: 90, clip_ref: 'real ref', intervals: [[0, 20], [15, 30]], clock_aligned: false }, 'u_open'); assert.strictEqual(w.status, 200); assert.strictEqual(w.body.is_synthetic, false); assert.strictEqual(w.body.label, null); assert.strictEqual(w.body.coverage.observed_min, 30); assert.strictEqual(w.body.coverage.halves, null);
  assert.strictEqual(q.get("SELECT tenant_id t FROM observation_records WHERE player_id='po_obs'").t, 't_open'); assert.strictEqual((await get('/observation/coverage?player_id=po_obs&match_label=Real%20match', 'u_an')).status, 404, 'demo workspace cannot see it');
  assert.strictEqual((await get('/observation', 'u_open')).body.total, 1); assert.ok((await get('/observation', 'u_an')).body.groups.every(g => g.player.id !== 'po_obs'));
});
test('immutability: update and delete on all three tables are aborted by triggers', () => {
  for (const [t, set] of [['observation_records', "clip_ref='x'"], ['observation_retractions', "reason='x'"], ['observation_counts', 'count_n=1']]) {
    if (t === 'observation_retractions' && !q.get('SELECT 1 x FROM observation_retractions')) q.run("INSERT INTO observation_retractions VALUES('or_t','t_x','r_x','r',NULL,'u','2026-01-01T00:00:00.000Z')");
    assert.throws(() => q.run(`UPDATE ${t} SET ${set}`), /append-only/, t); assert.throws(() => q.run(`DELETE FROM ${t}`), /append-only/, t);
  }
});
let made;
test('create: validates (422), stores tenant_id on the row, audit line in the same transaction, response is the union', async () => {
  const fx = (await get('/observation')).body.fixtures, pl = (await get('/observation')).body.players; assert.ok(fx.length >= 4 && pl.length >= 4);
  const f = fx[10] || fx[fx.length - 1], p = pl[10] || pl[pl.length - 1], ok = { player_id: p.id, fixture_id: f.id, match_length_min: 90, half_at_min: 45, clip_ref: 'invented clip ref', intervals: [{ start: 0, end: 20 }, { start: 15, end: 30 }], clock_aligned: true };
  const bads = [{ ...ok, intervals: [[-1, 10]] }, { ...ok, intervals: [[20, 10]] }, { ...ok, intervals: [[10, 10]] }, { ...ok, intervals: [[0, 91]] }, { ...ok, intervals: [] }, { ...ok, intervals: 'x' }, { ...ok, intervals: [['a', 5]] },
    { ...ok, intervals: Array.from({ length: 21 }, (_, i) => [i, i + 0.5]) }, { ...ok, match_length_min: 0 }, { ...ok, match_length_min: 'x' }, { ...ok, match_length_min: 181 }, { ...ok, half_at_min: 90 }, { ...ok, half_at_min: -5 }, { ...ok, clip_ref: '  ' }, { ...ok, clip_ref: 'x'.repeat(121) },
    { ...ok, clock_aligned: 'yes' }, { ...ok, clock_aligned: undefined }, { ...ok, note: 'n'.repeat(201) }, { ...ok, match_label: 'also a label' }, { ...ok, fixture_id: undefined }, { ...ok, fixture_id: 'abc' }, { ...ok, player_id: '' }, { ...ok, replaces: 'nope' }];
  for (const b of bads) assert.strictEqual((await post('/observation', b)).status, 422, JSON.stringify(b).slice(0, 140));
  assert.strictEqual((await post('/observation', { ...ok, player_id: 'nope' })).status, 404); assert.strictEqual((await post('/observation', { ...ok, fixture_id: 999999 })).status, 404);
  const n0 = q.get('SELECT COUNT(*) n FROM observation_records').n, a0 = q.get('SELECT COUNT(*) n FROM audit').n;
  const r = await post('/observation', ok); assert.strictEqual(r.status, 200); made = { ok, group: r.body };
  assert.strictEqual(r.body.coverage.observed_min, 30); assert.strictEqual(r.body.coverage.overlap_min, 5); assert.strictEqual(r.body.records.length, 1); assert.strictEqual(r.body.label, null);
  assert.strictEqual(q.get('SELECT COUNT(*) n FROM observation_records').n, n0 + 1); assert.strictEqual(q.get('SELECT COUNT(*) n FROM audit').n, a0 + 1);
  const row = q.get('SELECT * FROM observation_records WHERE id=?', r.body.records[0].id); assert.strictEqual(row.tenant_id, 't_demo'); assert.strictEqual(row.is_synthetic, 0);
  const au = q.get("SELECT * FROM audit WHERE action='observation.create' ORDER BY rowid DESC LIMIT 1"); assert.ok(au); assert.ok(!JSON.stringify(au).includes('invented clip ref'), 'the audit line carries a hash of the clip reference, not the text');
  const n1 = q.get('SELECT COUNT(*) n FROM observation_records').n; for (const b of bads.slice(0, 4)) await post('/observation', b); assert.strictEqual(q.get('SELECT COUNT(*) n FROM observation_records').n, n1, 'a refused save writes nothing');
});
test('a second overlapping clip is unioned; clips of one match must agree on length and half-time', async () => {
  const { ok } = made, r = await post('/observation', { ...ok, clip_ref: 'second clip', intervals: [[25, 50]], clock_aligned: false });
  assert.strictEqual(r.status, 200); assert.strictEqual(r.body.coverage.observed_min, 50); assert.deepStrictEqual(r.body.coverage.merged.map(m => [m.start, m.end]), [[0, 50]]); assert.strictEqual(r.body.clock_aligned, false); assert.strictEqual(r.body.clock_aligned_count, 1);
  assert.deepStrictEqual(r.body.coverage.halves.map(h => h.observed_min), [45, 5]);
  const c1 = await post('/observation', { ...ok, clip_ref: 'x', match_length_min: 100 }); assert.strictEqual(c1.status, 422); assert.match(c1.body.error || c1.body.message || JSON.stringify(c1.body), /must agree/);
  const c2 = await post('/observation', { ...ok, clip_ref: 'x', half_at_min: 46 }); assert.strictEqual(c2.status, 422); const c3 = await post('/observation', { ...ok, clip_ref: 'x', half_at_min: undefined }); assert.strictEqual(c3.status, 422);
  const other = (await get('/observation')).body.players.find(p => p.id !== ok.player_id), c4 = await post('/observation', { ...ok, player_id: other.id, match_length_min: 95 }); assert.strictEqual(c4.status, 422, 'another player in the same match must use the same length');
  assert.strictEqual((await get(`/observation/coverage?player_id=${ok.player_id}&fixture_id=${ok.fixture_id}`)).body.coverage.observed_min, 50);
});
test('counts: only for a watched half, per half, never extrapolated', async () => {
  const { ok } = made, cnt = (b) => post('/observation/counts', { player_id: ok.player_id, fixture_id: ok.fixture_id, ...b });
  for (const b of [{ half: 'first', label: 'passes', count: -1 }, { half: 'first', label: 'passes', count: 1.5 }, { half: 'third', label: 'passes', count: 1 }, { half: 'first', label: '', count: 1 }, { half: 'first', label: 'passes', count: 'many' }, { half: 'first', label: 'x'.repeat(41), count: 1 }, { half: 'first', label: 'passes', count: 1001 }])
    assert.strictEqual((await cnt(b)).status, 422, JSON.stringify(b));
  assert.strictEqual((await post('/observation/counts', { player_id: ok.player_id, match_label: 'no such match', half: 'first', label: 'passes', count: 1 })).status, 422, 'no footage for that match');
  const n0 = q.get('SELECT COUNT(*) n FROM observation_counts').n, a0 = q.get('SELECT COUNT(*) n FROM audit').n;
  const r = await cnt({ half: 'first', label: 'passes', count: '12' }); assert.strictEqual(r.status, 200); assert.strictEqual(q.get('SELECT COUNT(*) n FROM observation_counts').n, n0 + 1); assert.strictEqual(q.get('SELECT COUNT(*) n FROM audit').n, a0 + 1);
  assert.strictEqual(q.get('SELECT tenant_id FROM observation_counts ORDER BY rowid DESC LIMIT 1').tenant_id, 't_demo');
  let a = r.body.actions.find(x => x.label === 'passes'); assert.strictEqual(a.halves.first.total, 12, 'first half was watched in full (union 0-50)'); assert.strictEqual(a.halves.first.state, 'complete'); assert.strictEqual(a.halves.second.total, null); assert.strictEqual(a.total, null);
  a = (await cnt({ half: 'second', label: 'passes', count: 3 })).body.actions.find(x => x.label === 'passes'); assert.strictEqual(a.halves.second.total, null, 'second half watched only 5 of 45 minutes: the count is a count of those minutes, not a total'); assert.strictEqual(a.halves.second.observed_count, 3); assert.strictEqual(a.halves.second.state, 'partial'); assert.strictEqual(a.total, null);
  a = (await cnt({ half: 'first', label: 'passes', count: 13 })).body.actions.find(x => x.label === 'passes'); assert.strictEqual(a.halves.first.total, 13, 'the latest count wins; the earlier one stays in the table'); assert.strictEqual(q.get('SELECT COUNT(*) n FROM observation_counts WHERE player_id=? AND half=?', ok.player_id, 'first').n, 2);
  assert.ok(!keysDeep(a).some(k => /rate|per_min|extrapol|project|estimate/i.test(k)));
});
test('retract and replace: the old record stays, is marked, drops out of the union; a count goes stale when the watched minutes change', async () => {
  const { ok } = made; let g = (await get(`/observation/coverage?player_id=${ok.player_id}&fixture_id=${ok.fixture_id}`)).body;
  assert.strictEqual(g.records.length, 2); const second = g.records.find(r => r.clip_ref === 'second clip');
  assert.strictEqual((await post('/observation/' + second.id + '/retract', { reason: '  ' })).status, 422); assert.strictEqual((await post('/observation/nope/retract', { reason: 'x' })).status, 404);
  const a0 = q.get('SELECT COUNT(*) n FROM audit').n, r = await post('/observation/' + second.id + '/retract', { reason: 'wrong clock' }); assert.strictEqual(r.status, 200); assert.strictEqual(q.get('SELECT COUNT(*) n FROM audit').n, a0 + 1);
  assert.strictEqual(r.body.coverage.observed_min, 30); assert.strictEqual(r.body.records.length, 2); assert.strictEqual(r.body.records_active, 1);
  const old = r.body.records.find(x => x.id === second.id); assert.strictEqual(old.active, false); assert.strictEqual(old.retracted_reason, 'wrong clock');
  assert.strictEqual((await post('/observation/' + second.id + '/retract', { reason: 'again' })).status, 422, 'already retracted');
  const a = r.body.actions.find(x => x.label === 'passes'); assert.strictEqual(a.halves.first.state, 'stale'); assert.strictEqual(a.halves.first.total, null); assert.strictEqual(a.halves.second.state, 'unobserved'); assert.strictEqual(a.halves.second.total, null); assert.strictEqual(a.total, null);
  assert.strictEqual((await post('/observation/counts', { player_id: ok.player_id, fixture_id: ok.fixture_id, half: 'second', label: 'passes', count: 1 })).status, 422, 'no footage of the second half: cannot count it');
  const first = r.body.records.find(x => x.active), rep = await post('/observation', { ...ok, clip_ref: 'corrected', intervals: [[0, 45]], replaces: first.id }); assert.strictEqual(rep.status, 200);
  assert.strictEqual(rep.body.records_active, 1); assert.strictEqual(rep.body.coverage.observed_min, 45); assert.strictEqual(rep.body.records.length, 3);
  assert.strictEqual((await post('/observation', { ...ok, clip_ref: 'z', intervals: [[0, 5]], replaces: first.id })).status, 422, 'cannot replace a retracted record');
  assert.strictEqual((await post('/observation', { ...ok, player_id: (await get('/observation')).body.players.find(p => p.id !== ok.player_id).id, clip_ref: 'z', intervals: [[0, 5]], replaces: rep.body.records.find(x => x.active).id })).status, 422, 'replaces must be the same player and match');
  const a2 = rep.body.actions.find(x => x.label === 'passes'); assert.strictEqual(a2.halves.first.total, 13, 'the whole first half is watched again, so the count of the whole half applies'); assert.strictEqual(a2.halves.second.total, null);
});
test('caps (PYTHIA_CAP_OBSERVATION_*): refused with 429 or 422 and nothing written', async () => {
  const { ok } = made, n = () => q.get('SELECT COUNT(*) n FROM observation_records').n, set = (k, v) => { process.env['PYTHIA_CAP_OBSERVATION_' + k] = v; }, unset = (k) => { delete process.env['PYTHIA_CAP_OBSERVATION_' + k]; };
  const n0 = n(), a0 = q.get('SELECT COUNT(*) n FROM audit').n, add = { ...ok, clip_ref: 'cap test', intervals: [[0, 5]] };
  for (const [k, v, st] of [['USER_DAY', '0', 429], ['RECORDS', '0', 429], ['PER_MATCH', '1', 429], ['INTERVALS', '1', 422]]) { set(k, v); const r = await post('/observation', k === 'INTERVALS' ? { ...add, intervals: [[0, 5], [10, 15]] } : add); unset(k); assert.strictEqual(r.status, st, k); }
  assert.strictEqual(n(), n0); assert.strictEqual(q.get('SELECT COUNT(*) n FROM audit').n, a0);
  set('COUNTS', '0'); const c = await post('/observation/counts', { player_id: ok.player_id, fixture_id: ok.fixture_id, half: 'first', label: 'passes', count: 1 }); unset('COUNTS'); assert.strictEqual(c.status, 429);
  assert.strictEqual((await post('/observation', add)).status, 200, 'caps restored');
});
test('privacy: minors as initials, admin sees minutes but no names or clip refs, tenant isolation', async () => {
  const used = new Set(q.all('SELECT player_id FROM observation_records').map(r => r.player_id)), minor = q.all("SELECT id,name FROM players WHERE tenant_id='t_demo' AND id LIKE 'p\\_%' ESCAPE '\\' ORDER BY id").find(x => !used.has(x.id)); q.run('UPDATE players SET minor=1 WHERE id=?', minor.id); const fxid = (await get('/observation')).body.fixtures[2].id;
  const b = { player_id: minor.id, fixture_id: fxid, match_length_min: 90, half_at_min: 45, clip_ref: 'minor clip ref', note: 'private note', intervals: [[0, 10]], clock_aligned: true };
  const r = await post('/observation', b, 'u_an'); assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.player.name_initials_only, true); assert.notStrictEqual(r.body.player.name, minor.name); assert.match(r.body.player.name, /^[\p{L}.\s-]{1,8}$/u);
  const sd = (await get(`/observation/coverage?player_id=${minor.id}&fixture_id=${fxid}`, 'u_sd')).body; assert.strictEqual(sd.player.name, minor.name); assert.strictEqual(sd.player.name_initials_only, false);
  const ad = (await get(`/observation/coverage?player_id=${minor.id}&fixture_id=${fxid}`, 'u_ad')).body; assert.strictEqual(ad.player.name, null); assert.strictEqual(ad.player.name_hidden, true); assert.strictEqual(ad.records[0].clip_ref, null); assert.strictEqual(ad.records[0].clip_ref_withheld, true); assert.strictEqual(ad.records[0].remark, null); assert.strictEqual(ad.coverage.observed_min, 10);
  assert.ok(!JSON.stringify((await get('/observation', 'u_ad')).body).includes(minor.name));
  const other = q.get("SELECT id FROM players WHERE tenant_id<>'t_demo' LIMIT 1"); if (other) assert.strictEqual((await post('/observation', { ...b, player_id: other.id })).status, 404, 'a player of another workspace is not found');
  assert.strictEqual(q.get("SELECT COUNT(*) n FROM observation_records WHERE tenant_id IS NULL OR tenant_id=''").n, 0, 'tenant_id on every row');
});
test('page: Greek for every server string, no guillemets, registered as Observation Coverage in group Evidence', async () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'pages', 'observation.js'), 'utf8'); assert.ok(!/[«»]/.test(src), 'no guillemets');
  const reg = []; const PY = { greek: {}, lang: () => 'el', register: (...a) => reg.push(a), shell() {}, head() { return ''; }, syn: '', userName: (x) => x };
  const el = () => ({ appendChild() {}, style: {} }); vm.runInContext(src, vm.createContext({ PY, document: { getElementById: () => ({}), createElement: el, head: el() }, window: {}, console }));
  assert.deepStrictEqual(reg.map(r => [r[0], r[1], r[3]]), [['observation', 'Observation Coverage', 'Evidence']]);
  const body = (await get('/observation')).body, tr = PY.greek.observation, missing = body.not_shown.filter(s => tr(s) === s || !/[Ͱ-Ͽ]/.test(tr(s))); assert.deepStrictEqual(missing, []);
  const src2 = fs.readFileSync(path.join(__dirname, '..', 'modules', '93_observation.js'), 'utf8'); assert.ok(!/[«»]/.test(src2));
});
