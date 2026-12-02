'use strict';
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-claimrec-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db');
const test = require('node:test'); const assert = require('node:assert');
const { server } = require('../server'); const { q } = require('../lib/db'); const auth = require('../lib/auth'); const C = require('../modules/89_claimrec');

// ---------- pure code ----------
const EV = { player: { position: 'CB', dob: '2000-06-15' }, seasons: [{ season: '2024/25', club: 'Alpha FC', minutes: 1500 }, { season: '2024/25', club: 'Alpha FC', minutes: 900 }, { season: '2025/26', club: 'Beta FC', minutes: 2000 }] };
const one = (claim, ev = EV, opts = { on_date: '2026-11-10' }) => C.checkClaim(claim, ev, opts);
test('rule: minutes equal to the sum of that season\'s rows, exactly (plus or minus 0)', () => {
  assert.strictEqual(one({ type: 'minutes', value: 2400, season: '2024/25' }).status, 'supported');
  const c = one({ type: 'minutes', value: 2401, season: '2024/25' }); assert.strictEqual(c.status, 'contradicted'); assert.strictEqual(c.row_value, 2400); assert.strictEqual(c.claimed, 2401);
  assert.strictEqual(one({ type: 'minutes', value: 2399, season: '2024-25' }).status, 'contradicted', 'season dash form matches, and 1 minute off is a contradiction');
  assert.strictEqual(one({ type: 'minutes', value: 2000, season: '2025/26' }).status, 'supported');
});
test('rule: starts, appearances, goals, assists, clean sheets are equal-or-contradicted only when a season row carries the field', () => {
  for (const f of ['starts', 'appearances', 'goals', 'assists', 'clean_sheets']) {
    const ev = { ...EV, seasons: [{ season: '2025/26', club: 'Beta FC', minutes: 2000, [f]: 12 }] };
    assert.strictEqual(one({ type: f, value: 12, season: '2025/26' }, ev).status, 'supported', f); const d = one({ type: f, value: 13, season: '2025/26' }, ev); assert.strictEqual(d.status, 'contradicted', f); assert.strictEqual(d.row_value, 12);
    const u = one({ type: f, value: 12, season: '2025/26' }, { ...EV, seasons: [{ season: '2025/26', club: 'Beta FC', minutes: 2000, [f]: null }] }); assert.strictEqual(u.status, 'not_checkable', f + ' null is unknown'); assert.strictEqual(u.reason_code, 'value_unknown');
    const n = one({ type: f, value: 0, season: '2025/26' }); assert.strictEqual(n.status, 'not_checkable', f + ' not stored'); assert.strictEqual(n.reason_code, 'no_data_field');
  }
});
test('rule: club with a season is supported or contradicted; without a season only supported or not checkable', () => {
  assert.strictEqual(one({ type: 'club', value: '  beta   fc ', season: '2025/26' }).status, 'supported');
  const d = one({ type: 'club', value: 'Gamma FC', season: '2025/26' }); assert.strictEqual(d.status, 'contradicted'); assert.strictEqual(d.row_value, 'Beta FC');
  assert.strictEqual(one({ type: 'club', value: 'Alpha FC' }).status, 'supported');
  const n = one({ type: 'club', value: 'Gamma FC' }); assert.strictEqual(n.status, 'not_checkable'); assert.strictEqual(n.reason_code, 'club_not_in_rows'); assert.match(n.reason, /Not a finding that the claim is false/);
  assert.strictEqual(one({ type: 'club', value: 'Alpha FC', season: '2020/21' }).status, 'not_checkable');
});
test('rule: position equal ignoring case; age in completed years on the source date; date of birth equal', () => {
  assert.strictEqual(one({ type: 'position', value: 'cb' }).status, 'supported'); const p = one({ type: 'position', value: 'ST' }); assert.strictEqual(p.status, 'contradicted'); assert.strictEqual(p.row_value, 'CB');
  assert.strictEqual(one({ type: 'age', value: 26 }).status, 'supported', '26 years 4 months on 2026-11-10 is 26'); assert.strictEqual(one({ type: 'age', value: 27 }).status, 'contradicted'); assert.strictEqual(one({ type: 'age', value: 25 }).row_value, 26);
  assert.strictEqual(one({ type: 'age', value: 26 }, EV, { on_date: '2026-06-14' }).status, 'contradicted', 'day before the 26th birthday the age is 25'); assert.strictEqual(one({ type: 'age', value: 26 }, EV, { on_date: '2026-06-15' }).status, 'supported');
  assert.strictEqual(one({ type: 'dob', value: '2000-06-15' }).status, 'supported'); const d = one({ type: 'dob', value: '2000-06-16' }); assert.strictEqual(d.status, 'contradicted'); assert.strictEqual(d.row_value, '2000-06-15');
});
test('rule: free text of type other is not checkable with no data field', () => {
  const o = one({ type: 'other', value: 'great leader' }); assert.strictEqual(o.status, 'not_checkable'); assert.strictEqual(o.reason_code, 'no_data_field'); assert.strictEqual(o.row_value, null);
  assert.strictEqual(one({ type: 'nonsense', value: 1 }).status, 'not_checkable');
});
test('unknown is never contradicted and never zero', () => {
  const none = { player: null, seasons: [] };
  for (const c of [{ type: 'minutes', value: 0, season: '2025/26' }, { type: 'club', value: 'X', season: '2025/26' }, { type: 'position', value: 'CB' }, { type: 'age', value: 20 }, { type: 'dob', value: '2000-01-01' }]) { const r = one(c, none); assert.strictEqual(r.status, 'not_checkable', c.type); assert.strictEqual(r.row_value, null); }
  assert.strictEqual(one({ type: 'minutes', value: 100 }).reason_code, 'season_required'); assert.strictEqual(one({ type: 'minutes', value: 100, season: '2020/21' }).reason_code, 'no_row');
  const nulls = { player: { position: null, dob: null }, seasons: [{ season: '2025/26', club: null, minutes: null }] };
  for (const c of [{ type: 'minutes', value: 0, season: '2025/26' }, { type: 'club', value: 'X', season: '2025/26' }, { type: 'position', value: 'CB' }, { type: 'age', value: 20 }, { type: 'dob', value: '2000-01-01' }]) { const r = one(c, nulls); assert.strictEqual(r.status, 'not_checkable', c.type + ' ' + r.status); assert.strictEqual(r.reason_code, 'value_unknown'); }
  assert.strictEqual(one({ type: 'minutes', value: 0, season: '2025/26' }, { player: EV.player, seasons: [{ season: '2025/26', club: 'A', minutes: 0 }] }).status, 'supported', 'a stored 0 is a value');
  assert.strictEqual(one({ type: 'age', value: 20 }, EV, { on_date: 'bad' }).status, 'not_checkable');
});
test('summary: counts the three states; fewer than 3 checkable gives the too-few message; no numeric score anywhere', () => {
  const R = (...s) => s.map(status => ({ status }));
  const a = C.summarise(R('supported', 'supported', 'contradicted', 'not_checkable', 'not_checkable')); assert.deepStrictEqual([a.total, a.supported, a.contradicted, a.not_checkable, a.checkable, a.judged], [5, 2, 1, 2, 3, true]); assert.strictEqual(a.message_code, 'counts_only');
  const b = C.summarise(R('supported', 'contradicted', 'not_checkable', 'not_checkable', 'not_checkable')); assert.strictEqual(b.judged, false); assert.strictEqual(b.message, 'Too few checkable claims to judge the source.'); assert.strictEqual(b.message_code, 'too_few');
  const z = C.summarise([]); assert.strictEqual(z.total, 0); assert.strictEqual(z.judged, false); assert.strictEqual(C.summarise(R('not_checkable', 'not_checkable', 'not_checkable', 'not_checkable')).judged, false, 'not_checkable never counts toward the 3');
  for (const s of [a, b, z]) assert.ok(Object.keys(s).every(k => !/score|trust|rating|percent|ratio|confidence/i.test(k)), Object.keys(s).join()); assert.ok(Object.values(a).every(v => typeof v !== 'number' || Number.isInteger(v)), 'only whole-number counts');
});

// ---------- API ----------
const base = () => 'http://127.0.0.1:' + server.address().port + '/api';
const call = async (m, p, u = 'u_an', b) => { const r = await fetch(base() + p, { method: m, headers: { 'x-pythia-user': u, ...(b ? { 'content-type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json() }; };
const get = (p, u) => call('GET', p, u), post = (p, b, u) => call('POST', p, u, b);
test.before(async () => { await new Promise(r => server.listen(0, r)); });
test.after(() => { server.close(); });
const FORBID = /score|trust|rating|percent|ratio|confidence/i;
const keysDeep = (o, acc = []) => { if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { acc.push(k); keysDeep(v, acc); } return acc; };

test('permissions: sporting director and analyst view and write; admin and head coach view only; scout none', async () => {
  for (const r of ['sporting_director', 'analyst']) assert.ok(auth.PERMS[r].includes('claimrec.view') && auth.PERMS[r].includes('claimrec.write'));
  for (const r of ['admin', 'head_coach']) assert.ok(auth.PERMS[r].includes('claimrec.view') && !auth.PERMS[r].includes('claimrec.write'));
  assert.ok(!auth.PERMS.scout.some(p => p.startsWith('claimrec.')));
  for (const u of ['u_sd', 'u_an', 'u_ad', 'u_hc']) assert.strictEqual((await get('/claimrec', u)).status, 200, u); assert.strictEqual((await get('/claimrec', 'u_s1')).status, 403);
  const s = (await get('/claimrec')).body.sources[0], body = { player_id: s.player.id, source_kind: 'agent_pitch', source_name: 'X', source_date: '2026-11-10', claims: [{ type: 'position', value: 'CB' }] };
  for (const u of ['u_ad', 'u_hc', 'u_s1']) { assert.strictEqual((await post('/claimrec', body, u)).status, 403, u); assert.strictEqual((await post('/claimrec/' + s.id + '/recheck', {}, u)).status, 403, u); }
  assert.strictEqual((await get('/claimrec/' + s.id, 'u_s1')).status, 403);
});
test('synthetic tenant: three labelled invented sources, deterministic, idempotent, with all three states', async () => {
  const a = (await get('/claimrec')).body; assert.strictEqual(a.is_synthetic, true); assert.match(a.label, /Synthetic sample/); assert.strictEqual(a.empty, false); assert.strictEqual(a.sources.length, 3);
  assert.ok(a.sources.every(s => s.is_synthetic && /^Synthetic sample/.test(s.source_name) && s.label === 'Synthetic sample'));
  const st = new Set(a.sources.flatMap(s => s.latest.results.map(r => r.status))); assert.deepStrictEqual([...st].sort(), ['contradicted', 'not_checkable', 'supported']);
  const by = Object.fromEntries(a.sources.map(s => [s.source_kind, s.latest.summary])); assert.strictEqual(by.agent_pitch.judged, true); assert.strictEqual(by.club_statement.judged, false); assert.strictEqual(by.club_statement.message, 'Too few checkable claims to judge the source.');
  assert.deepStrictEqual([by.agent_pitch.supported, by.agent_pitch.contradicted, by.agent_pitch.not_checkable], [4, 1, 2]);
  const snap = () => JSON.stringify([q.all('SELECT * FROM claimrec_sources ORDER BY id'), q.all('SELECT * FROM claimrec_claims ORDER BY id'), q.all('SELECT * FROM claimrec_checks ORDER BY id'), q.all('SELECT id,status,reason_code,row_value_json FROM claimrec_results ORDER BY claim_id')]);
  const s1 = snap(), na = q.get('SELECT COUNT(*) n FROM audit').n; assert.strictEqual(C.ensure('t_demo').seeded, false); await get('/claimrec'); assert.strictEqual(snap(), s1); assert.strictEqual(q.get('SELECT COUNT(*) n FROM audit').n, na);
  assert.ok(!keysDeep(a).some(k => FORBID.test(k)), 'no score-like key in the response');
  assert.ok(a.not_shown.some(x => /not a finding that the claim is false/i.test(x)));
});
test('API results agree with the stored rows and show both values on a contradiction', async () => {
  const a = (await get('/claimrec')).body, s = a.sources.find(x => x.source_kind === 'agent_pitch'), full = (await get('/claimrec/' + s.id)).body, r = full.checks[0].results;
  const claims = full.claims, mi = claims.findIndex(c => c.type === 'minutes' && c.season), c0 = claims[mi];
  const stored = q.get('SELECT SUM(minutes) m FROM player_seasons WHERE player_id=? AND season=?', s.player.id, c0.season).m; assert.strictEqual(r[mi].status, c0.value === stored ? 'supported' : 'contradicted');
  const bad = claims.findIndex(c => c.type === 'minutes' && r[claims.indexOf(c)].status === 'contradicted'); assert.ok(bad >= 0); assert.strictEqual(r[bad].row_value, q.get('SELECT SUM(minutes) m FROM player_seasons WHERE player_id=? AND season=?', s.player.id, claims[bad].season).m); assert.notStrictEqual(r[bad].row_value, claims[bad].value);
  const other = r[claims.findIndex(c => c.type === 'other')]; assert.strictEqual(other.status, 'not_checkable'); assert.strictEqual(other.reason_code, 'no_data_field');
  const goals = r[claims.findIndex(c => c.type === 'goals')]; assert.strictEqual(goals.status, 'not_checkable'); assert.match(goals.reason, /Not a finding that the claim is false/);
});
test('immutability: update and delete on all four tables are aborted by triggers', () => {
  for (const [t, set] of [['claimrec_sources', "source_name='x'"], ['claimrec_claims', "season='x'"], ['claimrec_checks', "checked_by='x'"], ['claimrec_results', "status='supported'"]]) {
    assert.throws(() => q.run(`UPDATE ${t} SET ${set}`), /append-only/, t + ' update'); assert.throws(() => q.run(`DELETE FROM ${t}`), /append-only/, t + ' delete');
  }
  assert.ok(q.get('SELECT COUNT(*) n FROM claimrec_sources').n >= 3);
  assert.throws(() => q.run('UPDATE claimrec_results SET status=? WHERE check_id IN (SELECT id FROM claimrec_checks)', 'contradicted'), /append-only/);
});
let created;
test('save: validates (422), checks at once, stores a first check and an audit line inside the transaction', async () => {
  const pid = (await get('/claimrec')).body.sources[0].player.id, ok = { player_id: pid, source_kind: 'trialist_cv', source_name: 'CV of an invented trialist', source_date: '2026-11-10', claims: [{ type: 'position', value: 'CB' }] };
  const bads = [{ ...ok, source_kind: 'rumour' }, { ...ok, source_name: '  ' }, { ...ok, source_date: '10/11/2026' }, { ...ok, source_date: '2026-02-30' }, { ...ok, claims: [] }, { ...ok, claims: 'x' }, { ...ok, claims: [{ type: 'speed', value: 1 }] },
    { ...ok, claims: [{ type: 'minutes', value: 100 }] }, { ...ok, claims: [{ type: 'minutes', value: -1, season: '2025/26' }] }, { ...ok, claims: [{ type: 'minutes', value: 2.5, season: '2025/26' }] }, { ...ok, claims: [{ type: 'goals', value: 'many', season: '2025/26' }] },
    { ...ok, claims: [{ type: 'dob', value: '2000-13-01' }] }, { ...ok, claims: [{ type: 'position', value: 'CB', season: '2025/26' }] }, { ...ok, claims: [{ type: 'other', value: '' }] }, { ...ok, claims: [{ type: 'club', value: 'x'.repeat(121) }] }, { ...ok, claims: [{ type: 'age', value: 5 }] }, { ...ok, claims: [null] }, { ...ok, player_id: 5 }];
  for (const b of bads) assert.strictEqual((await post('/claimrec', b)).status, 422, JSON.stringify(b).slice(0, 120));
  assert.strictEqual((await post('/claimrec', { ...ok, player_id: 'nope' })).status, 404);
  const n0 = q.get('SELECT COUNT(*) n FROM claimrec_sources').n, a0 = q.get('SELECT COUNT(*) n FROM audit').n; assert.strictEqual(q.get('SELECT COUNT(*) n FROM claimrec_sources').n, n0);
  const r = await post('/claimrec', { ...ok, claims: [{ type: 'position', value: 'cb' }, { type: 'dob', value: '1999-01-01' }, { type: 'other', value: 'Fast' }] }); assert.strictEqual(r.status, 200); created = r.body;
  assert.strictEqual(created.checks_total, 1); assert.strictEqual(created.checks[0].trigger, 'save'); assert.strictEqual(created.is_synthetic, false); assert.strictEqual(q.get('SELECT COUNT(*) n FROM claimrec_sources').n, n0 + 1);
  assert.strictEqual(q.get('SELECT COUNT(*) n FROM audit').n, a0 + 1); const au = q.get("SELECT * FROM audit WHERE action='claimrec.create' ORDER BY seq DESC LIMIT 1"); assert.strictEqual(au.actor, 'u_an'); assert.ok(!au.payload.includes('Fast'), 'claim text is hashed in the audit payload, not copied');
  assert.deepStrictEqual(created.checks[0].results.map(x => x.status), ['supported', 'contradicted', 'not_checkable']); assert.strictEqual(created.checks[0].summary.judged, false);
  assert.strictEqual(created.claims[0].value, 'cb', 'the claim is stored as entered');
});
test('re-check adds a new check, keeps history, and a claim can move from supported to contradicted when the rows change', async () => {
  const s = (await get('/claimrec/' + created.id)).body, pid = s.player.id, season = q.get('SELECT season FROM player_seasons WHERE player_id=? LIMIT 1', pid).season, total = q.get('SELECT SUM(minutes) m FROM player_seasons WHERE player_id=? AND season=?', pid, season).m;
  const r1 = await post('/claimrec', { player_id: pid, source_kind: 'club_statement', source_name: 'Re-check sample', source_date: '2026-11-10', claims: [{ type: 'minutes', value: total, season }, { type: 'position', value: q.get('SELECT position p FROM players WHERE id=?', pid).p }, { type: 'other', value: 'x' }] });
  assert.strictEqual(r1.body.checks[0].results[0].status, 'supported'); const id = r1.body.id, firstCheck = r1.body.checks[0].id;
  const row = q.get('SELECT id,minutes FROM player_seasons WHERE player_id=? AND season=? ORDER BY id LIMIT 1', pid, season);
  q.run('UPDATE player_seasons SET minutes=minutes+90 WHERE id=?', row.id);
  try {
    const r2 = await post('/claimrec/' + id + '/recheck', {}); assert.strictEqual(r2.status, 200); const b = r2.body; assert.strictEqual(b.checks_total, 2); assert.strictEqual(b.checks[0].trigger, 'recheck'); assert.strictEqual(b.checks[1].id, firstCheck);
    assert.strictEqual(b.checks[0].results[0].status, 'contradicted'); assert.strictEqual(b.checks[0].results[0].row_value, total + 90); assert.strictEqual(b.checks[1].results[0].status, 'supported', 'the earlier check is unchanged');
    assert.deepStrictEqual(b.checks[0].changes, [{ claim_id: b.claims[0].id, from: 'supported', to: 'contradicted' }]); assert.deepStrictEqual(b.checks[1].changes, []);
    const au = q.get("SELECT * FROM audit WHERE action='claimrec.recheck' ORDER BY seq DESC LIMIT 1"); assert.strictEqual(JSON.parse(au.payload).changed.length, 1);
  } finally { q.run('UPDATE player_seasons SET minutes=? WHERE id=?', row.minutes, row.id); }
  const r3 = (await post('/claimrec/' + id + '/recheck', {})).body; assert.strictEqual(r3.checks_total, 3); assert.strictEqual(r3.checks[0].results[0].status, 'supported'); assert.deepStrictEqual(r3.checks[0].changes.map(c => c.to), ['supported']);
  assert.strictEqual(q.get('SELECT COUNT(*) n FROM claimrec_claims WHERE source_id=?', id).n, 3, 'claims are untouched by re-checks'); assert.strictEqual((await post('/claimrec/nope/recheck', {})).status, 404);
});
test('caps: sources, claims per source and checks per source give 429 or 422 and write nothing', async () => {
  const pid = (await get('/claimrec')).body.sources[0].player.id, body = (n) => ({ player_id: pid, source_kind: 'other', source_name: 'cap', source_date: '2026-11-10', claims: Array.from({ length: n }, () => ({ type: 'position', value: 'CB' })) });
  const n = q.get('SELECT COUNT(*) n FROM claimrec_sources WHERE is_synthetic=0').n; process.env.PYTHIA_CAP_CLAIMREC_SOURCES = String(n); // only non-synthetic sources count toward the tenant cap
  try { assert.strictEqual((await post('/claimrec', body(1))).status, 429); assert.strictEqual(q.get('SELECT COUNT(*) n FROM claimrec_sources WHERE is_synthetic=0').n, n); assert.strictEqual(q.get('SELECT COUNT(*) n FROM claimrec_claims WHERE source_id NOT LIKE ?', 'cs_syn%').n >= 0, true); } finally { delete process.env.PYTHIA_CAP_CLAIMREC_SOURCES; }
  process.env.PYTHIA_CAP_CLAIMREC_CLAIMS = '2'; try { assert.strictEqual((await post('/claimrec', body(3))).status, 422); assert.strictEqual((await post('/claimrec', body(2))).status, 200); } finally { delete process.env.PYTHIA_CAP_CLAIMREC_CLAIMS; }
  assert.strictEqual((await post('/claimrec', body(31))).status, 422, 'never more than 30 claims');
  const c = q.get('SELECT COUNT(*) n FROM claimrec_checks WHERE source_id=?', created.id).n; process.env.PYTHIA_CAP_CLAIMREC_CHECKS = String(c);
  try { assert.strictEqual((await post('/claimrec/' + created.id + '/recheck', {})).status, 429); assert.strictEqual(q.get('SELECT COUNT(*) n FROM claimrec_checks WHERE source_id=?', created.id).n, c); } finally { delete process.env.PYTHIA_CAP_CLAIMREC_CHECKS; }
  assert.strictEqual((await post('/claimrec/' + created.id + '/recheck', {})).status, 200);
  assert.strictEqual((await get('/claimrec?limit=x')).status, 422); assert.strictEqual((await get('/claimrec?limit=1')).body.sources.length, 1); assert.strictEqual((await get('/claimrec?limit=1')).body.truncated, true);
});
test('names and minors: admin sees no player names or stored values; a minor shows initials unless the role has minor.view', async () => {
  const a = (await get('/claimrec', 'u_an')).body, s = a.sources.find(x => x.source_kind === 'agent_pitch'), full = a.sources.length && (await get('/claimrec/' + s.id, 'u_an')).body;
  assert.ok(s.player.name && !s.player.name_hidden);
  const ad = (await get('/claimrec', 'u_ad')).body; assert.strictEqual(ad.can_write, false); assert.deepStrictEqual(ad.players, []); assert.ok(ad.sources.every(x => x.player.name === null && x.player.name_hidden && x.player.position === null));
  const adFull = (await get('/claimrec/' + s.id, 'u_ad')).body; assert.ok(adFull.checks[0].results.every(r => r.row_value === null), 'no stored values without player.view'); assert.ok(adFull.checks[0].results.some(r => r.status === 'contradicted'), 'statuses are still shown');
  assert.ok(!JSON.stringify(ad).includes('"' + s.player.name + '"')); assert.ok(adFull.claims.filter(c => ['dob', 'age'].includes(c.type)).every(c => c.value_withheld));
  const name = s.player.name, pid = s.player.id; q.run('UPDATE players SET minor=1 WHERE id=?', pid);
  try {
    for (const u of ['u_an', 'u_hc']) { const x = (await get('/claimrec', u)).body, y = x.sources.find(z => z.id === s.id); assert.strictEqual(y.player.name, auth.initials(name), u); assert.strictEqual(y.player.name_initials_only, true); assert.ok(!JSON.stringify(x).includes('"' + name + '"'), u + ' no full name in list or picker'); }
    const d = (await get('/claimrec/' + s.id, 'u_an')).body; assert.ok(d.claims.filter(c => c.type === 'dob').every(c => c.value_withheld), 'a minor\'s date of birth claim is withheld'); assert.ok(d.checks[0].results.filter((r, i) => d.claims[i].type === 'dob').every(r => r.row_value === null && r.row_value_withheld));
    assert.strictEqual((await get('/claimrec', 'u_sd')).body.sources.find(z => z.id === s.id).player.name, name);
    assert.ok((await get('/claimrec/' + s.id, 'u_sd')).body.claims.every(c => !c.value_withheld));
  } finally { q.run('UPDATE players SET minor=0 WHERE id=?', pid); }
});
test('real tenant (t_open): honest empty state, nothing seeded, no cross-tenant access', async () => {
  q.run("INSERT OR IGNORE INTO tenants(id,name,is_synthetic) VALUES('t_open','Open real data (t_open)',0)"); q.run("INSERT INTO users VALUES('u_open','t_open','Open analyst','analyst')");
  assert.strictEqual(C.ensure('t_open').skipped, true);
  const r = await get('/claimrec', 'u_open'); assert.strictEqual(r.status, 200); assert.strictEqual(r.body.is_synthetic, false); assert.strictEqual(r.body.label, null); assert.strictEqual(r.body.empty, true); assert.match(r.body.empty_note, /No sources/); assert.deepStrictEqual(r.body.sources, []); assert.strictEqual(r.body.total, 0);
  assert.strictEqual(q.get("SELECT COUNT(*) n FROM claimrec_sources WHERE tenant_id='t_open'").n, 0);
  const demo = q.get("SELECT id,player_id FROM claimrec_sources WHERE tenant_id='t_demo' LIMIT 1");
  assert.strictEqual((await get('/claimrec/' + demo.id, 'u_open')).status, 404); assert.strictEqual((await post('/claimrec/' + demo.id + '/recheck', {}, 'u_open')).status, 404);
  assert.strictEqual((await post('/claimrec', { player_id: demo.player_id, source_kind: 'other', source_name: 'x', source_date: '2026-11-10', claims: [{ type: 'position', value: 'CB' }] }, 'u_open')).status, 404, 'no cross-tenant player');
});

// ---------- review fixes ----------
const sdBody = (pid, claims, name = 'Review fix source') => ({ player_id: pid, source_kind: 'agent_pitch', source_name: name, source_date: '2026-11-10', claims });
const syn1 = () => q.get("SELECT player_id FROM claimrec_sources WHERE is_synthetic=1 ORDER BY id LIMIT 1").player_id;
test('minor oracle: without minor.view a dob or age claim about a minor is rejected on save and on re-check (422, withheld for minors); other claims and minor.view are unaffected', async () => {
  const pid = syn1(), pos = q.get('SELECT position p FROM players WHERE id=?', pid).p;
  const before = (await post('/claimrec', sdBody(pid, [{ type: 'position', value: pos }, { type: 'dob', value: '1999-01-01' }, { type: 'age', value: 30 }]), 'u_an')).body; assert.ok(before.id, 'adult player: allowed');
  q.run('UPDATE players SET minor=1 WHERE id=?', pid);
  try {
    const n0 = q.get('SELECT COUNT(*) n FROM claimrec_sources').n;
    for (const c of [{ type: 'dob', value: '2010-01-01' }, { type: 'age', value: 15 }]) { const r = await post('/claimrec', sdBody(pid, [{ type: 'position', value: pos }, c]), 'u_an'); assert.strictEqual(r.status, 422, c.type); assert.match(JSON.stringify(r.body), /withheld for minors/); }
    assert.strictEqual(q.get('SELECT COUNT(*) n FROM claimrec_sources').n, n0, 'nothing is written');
    assert.strictEqual((await post('/claimrec', sdBody(pid, [{ type: 'position', value: pos }]), 'u_an')).status, 200, 'a position claim about a minor is still fine');
    const rc = await post('/claimrec/' + before.id + '/recheck', {}, 'u_an'); assert.strictEqual(rc.status, 422); assert.match(JSON.stringify(rc.body), /withheld for minors/);
    assert.strictEqual(q.get('SELECT COUNT(*) n FROM claimrec_checks WHERE source_id=?', before.id).n, 1, 're-check wrote nothing');
    assert.strictEqual((await post('/claimrec', sdBody(pid, [{ type: 'dob', value: '2010-01-01' }]), 'u_sd')).status, 200, 'minor.view may check it'); assert.strictEqual((await post('/claimrec/' + before.id + '/recheck', {}, 'u_sd')).status, 200);
  } finally { q.run('UPDATE players SET minor=0 WHERE id=?', pid); }
});
test('free text: a viewer masked for a minor, or without player.view, gets a placeholder source name and no club or other text; statuses stay', async () => {
  const pid = syn1(), season = q.get('SELECT season FROM player_seasons WHERE player_id=? LIMIT 1', pid).season, club = q.get('SELECT c.name n FROM player_seasons s JOIN clubs c ON c.id=s.club_id WHERE s.player_id=? LIMIT 1', pid).n;
  const made = (await post('/claimrec', sdBody(pid, [{ type: 'club', value: club, season }, { type: 'other', value: 'Cousin of Famous Person' }, { type: 'position', value: q.get('SELECT position p FROM players WHERE id=?', pid).p }], 'Email from Jane Doe about the player'), 'u_sd')).body;
  assert.strictEqual(made.source_name, 'Email from Jane Doe about the player'); assert.ok(made.claims.every(c => !c.value_withheld));
  const check = (b, who) => { const txt = JSON.stringify(b); assert.ok(!txt.includes('Jane Doe') && !txt.includes('Famous Person') && !txt.includes(club), who + ' sees no free text'); assert.strictEqual(b.source_name_withheld, true, who); assert.strictEqual(b.source_name, 'Source name withheld');
    const byType = Object.fromEntries(b.claims.map(c => [c.type, c])); assert.ok(byType.club.value_withheld && byType.other.value_withheld && byType.club.value === null && byType.other.value === null); assert.strictEqual(byType.position.value_withheld, undefined);
    assert.deepStrictEqual(b.checks[0].results.map(r => r.status), ['supported', 'not_checkable', 'supported'], who + ' statuses are still shown'); };
  check((await get('/claimrec/' + made.id, 'u_ad')).body, 'admin'); assert.ok(!JSON.stringify((await get('/claimrec', 'u_ad')).body).includes('Jane Doe'));
  q.run('UPDATE players SET minor=1 WHERE id=?', pid);
  try { check((await get('/claimrec/' + made.id, 'u_an')).body, 'analyst on a minor'); check((await get('/claimrec/' + made.id, 'u_hc')).body, 'head coach on a minor'); assert.ok(!JSON.stringify((await get('/claimrec', 'u_an')).body).includes('Jane Doe')); assert.strictEqual((await get('/claimrec/' + made.id, 'u_sd')).body.source_name, 'Email from Jane Doe about the player'); } finally { q.run('UPDATE players SET minor=0 WHERE id=?', pid); }
  assert.strictEqual((await get('/claimrec/' + made.id, 'u_an')).body.source_name, 'Email from Jane Doe about the player', 'an unmasked analyst sees it');
});
test('caps: per-user daily cap gives 429 for that user only; synthetic sources do not count toward the tenant cap', async () => {
  const pid = syn1(), mine = q.get("SELECT COUNT(*) n FROM claimrec_sources WHERE created_by='u_an' AND created_at>=?", new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z').n;
  process.env.PYTHIA_CAP_CLAIMREC_USER_DAY = String(mine);
  try { const n = q.get('SELECT COUNT(*) n FROM claimrec_sources').n; assert.strictEqual((await post('/claimrec', sdBody(pid, [{ type: 'other', value: 'x' }]), 'u_an')).status, 429); assert.strictEqual(q.get('SELECT COUNT(*) n FROM claimrec_sources').n, n, 'nothing written'); assert.strictEqual((await post('/claimrec', sdBody(pid, [{ type: 'other', value: 'x' }]), 'u_sd')).status, 200, 'another user is not affected'); } finally { delete process.env.PYTHIA_CAP_CLAIMREC_USER_DAY; }
  assert.strictEqual((await post('/claimrec', sdBody(pid, [{ type: 'other', value: 'x' }]), 'u_an')).status, 200, 'default cap is 100');
  const real = q.get('SELECT COUNT(*) n FROM claimrec_sources WHERE is_synthetic=0').n; assert.ok(q.get('SELECT COUNT(*) n FROM claimrec_sources WHERE is_synthetic=1').n >= 3);
  process.env.PYTHIA_CAP_CLAIMREC_SOURCES = String(real + 1); try { assert.strictEqual((await post('/claimrec', sdBody(pid, [{ type: 'other', value: 'y' }]), 'u_sd')).status, 200, 'room for exactly one more real source although 3 synthetic ones exist'); assert.strictEqual((await post('/claimrec', sdBody(pid, [{ type: 'other', value: 'y' }]), 'u_sd')).status, 429); } finally { delete process.env.PYTHIA_CAP_CLAIMREC_SOURCES; }
});
test('position claims must use a stored code (422 lists them, case ignored); club claims with an unknown name are not checkable', async () => {
  const pid = syn1(), codes = q.all('SELECT DISTINCT position p FROM players WHERE tenant_id=? AND position IS NOT NULL ORDER BY p', 't_demo').map(r => r.p);
  const bad = await post('/claimrec', sdBody(pid, [{ type: 'position', value: 'Striker' }])); assert.strictEqual(bad.status, 422); for (const c of codes) assert.ok(JSON.stringify(bad.body).includes(c), 'lists ' + c);
  assert.strictEqual((await post('/claimrec', sdBody(pid, [{ type: 'position', value: codes[0].toLowerCase() }]))).status, 200);
  const season = q.get('SELECT season FROM player_seasons WHERE player_id=? LIMIT 1', pid).season, club = q.get('SELECT c.name n FROM player_seasons s JOIN clubs c ON c.id=s.club_id WHERE s.player_id=? AND s.season=? LIMIT 1', pid, season).n;
  const r = (await post('/claimrec', sdBody(pid, [{ type: 'club', value: club + 'x', season }, { type: 'club', value: club, season }]))).body.checks[0].results;
  assert.strictEqual(r[0].status, 'not_checkable'); assert.strictEqual(r[0].reason_code, 'club_name_unrecognised'); assert.match(r[0].reason, /club name not recognised, possible spelling difference/); assert.strictEqual(r[1].status, 'supported');
});
test('claim types: starts, appearances, goals, assists and clean sheets are marked checkable false in the API; the rest true', async () => {
  const t = Object.fromEntries((await get('/claimrec')).body.claim_types.map(x => [x.type, x.checkable]));
  for (const k of ['starts', 'appearances', 'goals', 'assists', 'clean_sheets']) assert.strictEqual(t[k], false, k);
  for (const k of ['minutes', 'club', 'position', 'age', 'dob', 'other']) assert.strictEqual(t[k], true, k);
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'pages', 'claimrec.js'), 'utf8'); assert.match(src, /not checkable today/); assert.match(src, /δεν ελέγχεται σήμερα/); assert.ok(!/[«»]/.test(src));
});
test('club rules: unknown club name is never a contradiction; a season row with an unknown club and no hit is value_unknown', () => {
  const ev = { player: EV.player, clubs: ['Alpha FC', 'Beta FC', 'Gamma FC'], seasons: [{ season: '2025/26', club: 'Beta FC', minutes: 2000 }, { season: '2024/25', club: null, minutes: 900 }] };
  const a = one({ type: 'club', value: 'Betta FC', season: '2025/26' }, ev); assert.strictEqual(a.status, 'not_checkable'); assert.strictEqual(a.reason_code, 'club_name_unrecognised');
  const b = one({ type: 'club', value: 'Gamma FC', season: '2024/25' }, ev); assert.strictEqual(b.status, 'not_checkable'); assert.strictEqual(b.reason_code, 'value_unknown', 'the unknown row could be Gamma FC'); assert.strictEqual(b.row_value, null);
  assert.strictEqual(one({ type: 'club', value: 'Gamma FC', season: '2025/26' }, ev).status, 'contradicted', 'all rows of the season have a known club and none matches');
  assert.strictEqual(one({ type: 'club', value: 'beta   fc', season: '2025/26' }, ev).status, 'supported');
  assert.strictEqual(one({ type: 'club', value: 'Gamma FC' }, ev).reason_code, 'club_not_in_rows');
});
