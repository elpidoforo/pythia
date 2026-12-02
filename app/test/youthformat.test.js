'use strict';
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-youthformat-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db');
const test = require('node:test'); const assert = require('node:assert');
const auth = require('../lib/auth'); const M = require('../modules/94_youthformat'); const Y = require('../lib/youthformat');
// Until lib/auth.js carries the youthformat permissions (see /tmp/snippets/youthformat.md), graft them in-process.
let grafted = 0; for (const [role, perms] of Object.entries(M.PERMS)) for (const p of perms) if (!auth.PERMS[role].includes(p)) { auth.PERMS[role].push(p); grafted++; }
console.log(grafted ? `# youthformat permissions grafted in-process (${grafted}); lib/auth.js does not have them yet` : '# lib/auth.js already carries the youthformat permissions');
const { server } = require('../server'); const { q } = require('../lib/db');

// ---------- pure code ----------
const R = (season, category, competition, length_minutes, extra = {}) => ({ season, category, competition, length_minutes, ...extra });
test('season and category are normalised and verified; bad input is invalid, never defaulted', () => {
  assert.strictEqual(Y.normSeason('2018-19'), '2018/19'); assert.strictEqual(Y.normSeason('2018/2019'), '2018/19'); assert.strictEqual(Y.normSeason(' 1999/00 '), '1999/00');
  for (const b of ['2018/20', '2018', '18/19', 'x', '', null, '2019/18']) assert.strictEqual(Y.normSeason(b), null, String(b));
  assert.strictEqual(Y.normCategory('u-15'), 'U15'); assert.strictEqual(Y.normCategory('Under 15'), 'U15'); for (const b of ['U4', 'U24', 'Girls', '15', '']) assert.strictEqual(Y.normCategory(b), null, b);
  assert.strictEqual(Y.findFormat({ season: 'bad', category: 'U15' }, [R('2025/26', 'U15', 'A', 80)]).status, 'invalid');
  assert.strictEqual(Y.findFormat({ season: '2025/26', category: 'Z' }, []).field, 'category');
  assert.strictEqual(Y.compute({ season: 'bad', category: 'U15', played: 60, assumed_length: 80 }, []).share_percent, null, 'invalid input is never rescued by an assumption');
});
test('no rule: unknown, with the exact message, and no length is ever defaulted', () => {
  assert.strictEqual(Y.UNKNOWN, 'unknown: no rule for this season/category');
  const f = Y.findFormat({ season: '2025/26', category: 'U15' }, []); assert.strictEqual(f.status, 'unknown'); assert.strictEqual(f.message, Y.UNKNOWN); assert.strictEqual(f.length_minutes, null);
  const c = Y.compute({ season: '2025/26', category: 'U15', played: 60 }, []); assert.strictEqual(c.status, 'unknown'); assert.strictEqual(c.share_percent, null); assert.strictEqual(c.length_minutes, null);
  const rows = [R('2018/19', 'U15', 'A', 70)];
  for (const [s, k] of [['2019/20', 'U15'], ['2018/19', 'U14'], ['2025/26', 'U15']]) { const r = Y.compute({ season: s, category: k, played: 60 }, rows); assert.strictEqual(r.status, 'unknown', s + k); assert.strictEqual(r.share_percent, null); }
});
test('the same category has different lengths in different seasons: each season gets its own length', () => {
  const rows = [R('2018/19', 'U15', 'A', 70), R('2025/26', 'U15', 'A', 80)];
  assert.strictEqual(Y.compute({ season: '2018-19', category: 'u15', played: 70 }, rows).share_percent, 100); assert.strictEqual(Y.compute({ season: '2025/26', category: 'U15', played: 60 }, rows).share_percent, 75);
  assert.strictEqual(Y.compute({ season: '2018/19', category: 'U15', played: 60 }, rows).share_percent, 85.7);
});
test('played share: 60 of 80 is 75; refused when length unknown; above length is flagged; zero is a value', () => {
  assert.deepStrictEqual(Y.playedShare(60, 80), { status: 'ok', played: 60, length_minutes: 80, share_percent: 75 });
  for (const bad of [null, undefined, 0, -5, 80.5, 'x', 5, 500]) { const r = Y.playedShare(60, bad); assert.strictEqual(r.status, 'refused', String(bad)); assert.strictEqual(r.reason, 'length_unknown'); assert.strictEqual(r.share_percent, null); }
  const f = Y.playedShare(81, 80); assert.strictEqual(f.status, 'flagged'); assert.strictEqual(f.share_percent, null); assert.strictEqual(f.reason, 'minutes_exceed_length'); assert.strictEqual(Y.playedShare(80, 80).share_percent, 100);
  assert.strictEqual(Y.playedShare(0, 80).share_percent, 0); for (const b of [null, '', -1, 'x']) assert.strictEqual(Y.playedShare(b, 80).reason, 'played_invalid', String(b));
  assert.strictEqual(Y.playedShare(' 60 ', 80).share_percent, 75);
});
test('competition handling: named competition must match; unnamed is ambiguous when lengths differ; newer row supersedes older', () => {
  const rows = [R('2025/26', 'U15', 'League A', 80), R('2025/26', 'U15', 'Cup B', 70)];
  assert.strictEqual(Y.findFormat({ season: '2025/26', category: 'U15', competition: ' league  a' }, rows).length_minutes, 80);
  const u = Y.findFormat({ season: '2025/26', category: 'U15', competition: 'League C' }, rows); assert.strictEqual(u.status, 'unknown'); assert.deepStrictEqual(u.competitions_with_rules, ['League A', 'Cup B']);
  const a = Y.compute({ season: '2025/26', category: 'U15', played: 60 }, rows); assert.strictEqual(a.status, 'ambiguous'); assert.strictEqual(a.share_percent, null);
  assert.strictEqual(Y.findFormat({ season: '2025/26', category: 'U15' }, [R('2025/26', 'U15', 'A', 80), R('2025/26', 'U15', 'B', 80)]).status, 'found', 'same length everywhere is not ambiguous');
  const s = Y.findFormat({ season: '2025/26', category: 'U15', competition: 'League A' }, [R('2025/26', 'U15', 'League A', 70), R('2025/26', 'U15', 'League A', 80)]); assert.strictEqual(s.length_minutes, 80); assert.strictEqual(s.earlier_rows_for_same_key, 1);
});
test('assumed length: only when no rule exists, labelled, validated; a rule is never overridden', () => {
  const a = Y.compute({ season: '2030/31', category: 'U13', played: 30, assumed_length: '60' }, []); assert.strictEqual(a.status, 'ok'); assert.strictEqual(a.length_basis, 'assumption'); assert.strictEqual(a.share_percent, 50); assert.match(a.assumption_note, /not a rule/);
  assert.strictEqual(Y.compute({ season: '2030/31', category: 'U13', played: 30, assumed_length: 5 }, []).status, 'refused');
  assert.strictEqual(Y.compute({ season: '2030/31', category: 'U13', played: 70, assumed_length: 60 }, []).status, 'flagged');
  const r = Y.compute({ season: '2025/26', category: 'U15', played: 60, assumed_length: 60 }, [R('2025/26', 'U15', 'A', 80)]); assert.strictEqual(r.length_basis, 'rule'); assert.strictEqual(r.share_percent, 75);
});
test('the module source holds no built-in match length table', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'youthformat.js'), 'utf8');
  assert.ok(!/length_minutes\s*[:=]\s*\d/.test(src) && !/\b(70|80)\b/.test(src.replace(/\/\/.*$/gm, '')), 'no 70/80 literal outside comments in lib/youthformat.js');
});

// ---------- API ----------
const base = () => 'http://127.0.0.1:' + server.address().port + '/api';
const call = async (m, p, u = 'u_an', b) => { const r = await fetch(base() + p, { method: m, headers: { 'x-pythia-user': u, ...(b ? { 'content-type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json() }; };
const get = (p, u) => call('GET', p, u), post = (p, b, u) => call('POST', p, u, b);
test.before(async () => { await new Promise(r => server.listen(0, r)); });
test.after(() => { server.close(); });
const calc = (o, u) => get('/youthformat/calc?' + new URLSearchParams(o).toString(), u);

test('permissions: sporting director and analyst view and write; admin and head coach view only; scout none', async () => {
  for (const r of ['sporting_director', 'analyst']) assert.ok(auth.PERMS[r].includes('youthformat.view') && auth.PERMS[r].includes('youthformat.write'));
  for (const r of ['admin', 'head_coach']) assert.ok(auth.PERMS[r].includes('youthformat.view') && !auth.PERMS[r].includes('youthformat.write'));
  assert.ok(!auth.PERMS.scout.some(p => p.startsWith('youthformat.')));
  for (const u of ['u_sd', 'u_an', 'u_ad', 'u_hc']) assert.strictEqual((await get('/youthformat', u)).status, 200, u); assert.strictEqual((await get('/youthformat', 'u_s1')).status, 403); assert.strictEqual((await calc({ season: '2025/26', category: 'U15', played: 60 }, 'u_s1')).status, 403);
  const body = { season: '2026/27', category: 'U13', competition: 'X', length_minutes: 60, evidence_label: 'assumption', source: 'test' };
  for (const u of ['u_ad', 'u_hc', 'u_s1']) assert.strictEqual((await post('/youthformat', body, u)).status, 403, u);
});
test('t_demo: two rows cited from handoff sources 5.5 and 5.6, labelled Synthetic sample, idempotent; the 75 percent example works', async () => {
  const a = (await get('/youthformat')).body; assert.strictEqual(a.is_synthetic, true); assert.match(a.label, /Synthetic sample/); assert.strictEqual(a.empty, false); assert.strictEqual(a.rows.length, 2);
  assert.ok(a.rows.every(r => r.is_synthetic && r.label === 'Synthetic sample' && r.evidence_label === 'cited_handoff' && r.category === 'U15'));
  const by = Object.fromEntries(a.rows.map(r => [r.season, r])); assert.strictEqual(by['2018/19'].length_minutes, 70); assert.match(by['2018/19'].source, /5\.5/); assert.strictEqual(by['2025/26'].length_minutes, 80); assert.match(by['2025/26'].source, /5\.6/);
  const n = q.get('SELECT COUNT(*) n FROM youthformat_rows').n, na = q.get('SELECT COUNT(*) n FROM audit').n; assert.strictEqual(M.ensure('t_demo').seeded, false); await get('/youthformat'); assert.strictEqual(q.get('SELECT COUNT(*) n FROM youthformat_rows').n, n); assert.strictEqual(q.get('SELECT COUNT(*) n FROM audit').n, na);
  const c = (await calc({ season: '2025/26', category: 'U15', played: 60 })).body; assert.strictEqual(c.status, 'ok'); assert.strictEqual(c.share_percent, 75); assert.strictEqual(c.length_minutes, 80); assert.strictEqual(c.length_basis, 'rule'); assert.strictEqual(c.format.row.evidence_label, 'cited_handoff');
  assert.strictEqual((await calc({ season: '2018/19', category: 'U15', played: 70 })).body.share_percent, 100);
  const flag = (await calc({ season: '2025/26', category: 'U15', played: 90 })).body; assert.strictEqual(flag.status, 'flagged'); assert.strictEqual(flag.share_percent, null);
  const unk = (await calc({ season: '2025/26', category: 'U17', played: 60 })).body; assert.strictEqual(unk.status, 'unknown'); assert.strictEqual(unk.share_percent, null); assert.strictEqual(unk.message, 'unknown: no rule for this season/category');
  assert.strictEqual((await calc({ season: '2025', category: 'U15', played: 60 })).body.status, 'invalid');
  const asm = (await calc({ season: '2025/26', category: 'U17', played: 30, assumed_length: '60' })).body; assert.strictEqual(asm.length_basis, 'assumption'); assert.strictEqual(asm.share_percent, 50);
});
test('immutability: update and delete are aborted by triggers', () => {
  assert.throws(() => q.run("UPDATE youthformat_rows SET length_minutes=1"), /append-only/); assert.throws(() => q.run('DELETE FROM youthformat_rows'), /append-only/);
});
test('add: validates (422), stores with an audit line in the same transaction, refuses an unlabelled length, caps return 429', async () => {
  const ok = { season: '2026/27', category: 'u-13', competition: 'Example League', length_minutes: 60, evidence_label: 'assumption', source: 'Assumed by the sporting director for planning' };
  const bads = [{ ...ok, season: '2026' }, { ...ok, category: 'Girls' }, { ...ok, competition: ' ' }, { ...ok, length_minutes: 9 }, { ...ok, length_minutes: 121 }, { ...ok, length_minutes: 60.5 }, { ...ok, length_minutes: 'x' }, { ...ok, length_minutes: null },
    { ...ok, evidence_label: 'cited_handoff' }, { ...ok, evidence_label: undefined }, { ...ok, source: 'ab' }, { ...ok, note: 'x'.repeat(301) }];
  for (const b of bads) assert.strictEqual((await post('/youthformat', b)).status, 422, JSON.stringify(b).slice(0, 100));
  const n0 = q.get('SELECT COUNT(*) n FROM youthformat_rows').n, a0 = q.get('SELECT COUNT(*) n FROM audit').n; assert.strictEqual(q.get('SELECT COUNT(*) n FROM youthformat_rows').n, n0);
  const r = await post('/youthformat', ok); assert.strictEqual(r.status, 200); assert.strictEqual(r.body.season, '2026/27'); assert.strictEqual(r.body.category, 'U13'); assert.strictEqual(r.body.is_synthetic, false); assert.strictEqual(r.body.evidence_label, 'assumption');
  assert.strictEqual(q.get('SELECT COUNT(*) n FROM youthformat_rows').n, n0 + 1); const au = q.all("SELECT * FROM audit WHERE action='youthformat.add' ORDER BY seq DESC"); assert.strictEqual(au.length, 1); assert.strictEqual(q.get('SELECT COUNT(*) n FROM audit').n, a0 + 1);
  const c = (await calc({ season: '2026-27', category: 'U13', competition: 'example league', played: 45 })).body; assert.strictEqual(c.share_percent, 75); assert.strictEqual(c.format.row.evidence_label, 'assumption');
  // newer row supersedes, older stays
  const r2 = await post('/youthformat', { ...ok, length_minutes: 70, evidence_label: 'cited_user', source: 'Federation circular 12, page 3 (typed by user)' }); assert.strictEqual(r2.status, 200);
  const c2 = (await calc({ season: '2026/27', category: 'U13', competition: 'Example League', played: 35 })).body; assert.strictEqual(c2.length_minutes, 70); assert.strictEqual(c2.share_percent, 50); assert.strictEqual(c2.format.earlier_rows_for_same_key, 1);
  assert.strictEqual(q.all("SELECT * FROM youthformat_rows WHERE season='2026/27'").length, 2); assert.match(q.all("SELECT payload FROM audit WHERE action='youthformat.add' ORDER BY seq DESC")[0].payload, /"supersedes_rows":1/);
  process.env.PYTHIA_CAP_YOUTHFORMAT_USER_DAY = '2'; const n1 = q.get('SELECT COUNT(*) n FROM youthformat_rows').n, a1 = q.get('SELECT COUNT(*) n FROM audit').n;
  assert.strictEqual((await post('/youthformat', ok)).status, 429); assert.strictEqual(q.get('SELECT COUNT(*) n FROM youthformat_rows').n, n1); assert.strictEqual(q.get('SELECT COUNT(*) n FROM audit').n, a1, 'a refused write leaves no audit line');
  delete process.env.PYTHIA_CAP_YOUTHFORMAT_USER_DAY; process.env.PYTHIA_CAP_YOUTHFORMAT_ROWS = '2'; assert.strictEqual((await post('/youthformat', ok)).status, 429); delete process.env.PYTHIA_CAP_YOUTHFORMAT_ROWS;
});
test('real tenant (t_open): honest empty state, nothing seeded, no length, no cross-tenant rows', async () => {
  q.run("INSERT OR IGNORE INTO tenants(id,name,is_synthetic) VALUES('t_open','Open real data (t_open)',0)"); q.run("INSERT INTO users VALUES('u_open','t_open','Open analyst','analyst')");
  assert.strictEqual(M.ensure('t_open').skipped, true);
  const o = (await get('/youthformat', 'u_open')).body; assert.strictEqual(o.is_synthetic, false); assert.strictEqual(o.label, null); assert.strictEqual(o.empty, true); assert.strictEqual(o.rows.length, 0); assert.match(o.empty_note, /Nothing is invented/);
  assert.strictEqual(q.get("SELECT COUNT(*) n FROM youthformat_rows WHERE tenant_id='t_open'").n, 0);
  const c = (await calc({ season: '2025/26', category: 'U15', played: 60 }, 'u_open')).body; assert.strictEqual(c.status, 'unknown'); assert.strictEqual(c.share_percent, null); assert.strictEqual(c.label, null);
  const w = await post('/youthformat', { season: '2025/26', category: 'U15', competition: 'X', length_minutes: 80, evidence_label: 'cited_user', source: 'Own rulebook page 4' }, 'u_open'); assert.strictEqual(w.status, 200);
  assert.strictEqual((await calc({ season: '2025/26', category: 'U15', played: 60 }, 'u_open')).body.share_percent, 75); assert.strictEqual(q.get("SELECT COUNT(*) n FROM youthformat_rows WHERE tenant_id='t_demo' AND created_by='u_open'").n, 0);
  assert.ok(!(await get('/youthformat', 'u_open')).body.rows.some(r => r.is_synthetic), 'no demo rows leak into the real tenant');
});
test('response has no score-like keys; not_shown states the cited-source limits', async () => {
  const a = (await get('/youthformat')).body; const keys = (o, acc = []) => { if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { acc.push(k); keys(v, acc); } return acc; };
  assert.ok(!keys(a).some(k => /score|trust|rating|confidence/i.test(k))); assert.ok(a.not_shown.some(x => /not read here/.test(x)) && a.not_shown.some(x => /No match length is built in/.test(x)));
});
