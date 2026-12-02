'use strict';
// Per-fixture coverage (review item 7). Local synthetic data only: no network. The planted file is labelled synthetic; it is not the real openfootball file.
const test = require('node:test'); const assert = require('node:assert');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-cov-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db');
delete process.env.PYTHIA_FEEDS_ENABLE; delete process.env.PYTHIA_FEEDS_DISABLE;
const { server } = require('../server'); const { q } = require('../lib/db'); const feeds = require('../lib/feeds');
const FX = path.join(__dirname, 'fixtures');
let planted = [
  '= SYNTHETIC LEAGUE 2099/00 (planted test data, not real)', '# Matches 4', '',
  '▪ Matchday 1', '  Fri Aug 23 2099',
  '    20:00  Synth Alpha   v Synth Beta   2-1 (1-0)', '  Sat Aug 24',
  '           Synth Gamma   v Synth Delta  3-0    [awarded]',
  '  Sun Aug 25', '    19:00  Synth Beta    v Synth Gamma  [postponed]',
  '▪ Matchday 2', '  Sat Sep 7', '    19:00  Synth Delta   v Synth Alpha',
].join('\n');
const fakeFetch = async (url) => new Response(planted, { status: 200 });
feeds.setFetch(fakeFetch);
const T = feeds.OPEN_TENANT; const PATH = 'cyprus/2099-00_cy1.txt';
let base; test.before(() => new Promise(r => server.listen(0, () => { base = `http://localhost:${server.address().port}/api`; r(); })));
test.after(() => server.close());
const call = async (p, o = {}, user = 'u_an') => { const r = await fetch(base + p, { method: o.method || (o.body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', 'x-pythia-user': user }, body: o.body ? JSON.stringify(o.body) : undefined }); return { status: r.status, body: await r.json() }; };
const run = () => call('/feeds/openfootball_txt/run', { body: { params: { path: PATH } } }, 'u_ad');

test('importing the same season twice keeps one row per fixture', async () => {
  const a = await run(), n1 = q.get('SELECT COUNT(*) AS n FROM open_fixtures WHERE tenant_id=?', T).n;
  const b = await run(), n2 = q.get('SELECT COUNT(*) AS n FROM open_fixtures WHERE tenant_id=?', T).n;
  assert.strictEqual(a.status, 200); assert.strictEqual(n1, 4); assert.strictEqual(n2, 4); assert.strictEqual(b.body.rows_new, 0); assert.strictEqual(b.body.rows_updated, 4);
});

test('a re-dated fixture keeps its row; a file with a new fixture adds exactly one', async () => {
  planted = planted.replace('Sat Sep 7', 'Sun Sep 8'); await run();
  const rows = q.all("SELECT match_date FROM open_fixtures WHERE tenant_id=? AND home='Synth Delta' AND away='Synth Alpha'", T);
  assert.strictEqual(rows.length, 1); assert.strictEqual(rows[0].match_date, '2099-09-08');
  assert.strictEqual(q.get('SELECT COUNT(*) AS n FROM open_fixtures WHERE tenant_id=?', T).n, 4);
});

test('awarded and postponed notes set the status; the awarded scoreline never becomes player minutes', async () => {
  const st = Object.fromEntries(q.all('SELECT home, status, home_goals, away_goals FROM open_fixtures WHERE tenant_id=?', T).map(r => [r.home + '|' + r.status, r]));
  assert.ok(st['Synth Gamma|awarded']); assert.strictEqual(st['Synth Gamma|awarded'].home_goals, 3); assert.ok(st['Synth Beta|postponed']); assert.strictEqual(st['Synth Beta|postponed'].home_goals, null);
  assert.strictEqual(q.get('SELECT COUNT(*) AS n FROM open_player_matches WHERE tenant_id=?', T).n, 0);
  // Even a direct attempt to store minutes for the awarded fixture is refused.
  const awarded = q.get("SELECT source,source_id FROM open_fixtures WHERE tenant_id=? AND status='awarded'", T);
  const sb = feeds.byId('openfootball_txt'); assert.strictEqual(feeds.MINUTES_ALLOWED('awarded'), false); assert.strictEqual(feeds.MINUTES_ALLOWED('played'), true);
  const ingestPlayerForTest = feeds.upsertPlayerMatch;
  assert.throws(() => ingestPlayerForTest(T, { id: awarded.source, licence: 'x', attribution: 'x' }, { source_id: awarded.source_id + ':p1', match_source_id: awarded.source_id, player_ref: 'p1', player_name: 'Planted', minutes: 90, goals: 0, shots: 0, passes: 0, passes_completed: 0, tackles: 0, interceptions: 0, pressures: 0 }), /Refusing player minutes/);
  assert.ok(sb);
});

test('coverage marks each field independently and never uses zero for unknown', async () => {
  const r = await call('/open/coverage?source=openfootball_txt', {}, 'u_ad'); assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.total, 4); assert.strictEqual(r.body.is_synthetic, false);
  const by = Object.fromEntries(r.body.rows.map(x => [x.home + '|' + x.status.value, x]));
  const aw = by['Synth Gamma|awarded'];
  assert.strictEqual(aw.status.state, 'known'); assert.strictEqual(aw.minutes.state, 'not_available'); assert.strictEqual(aw.lineups.state, 'not_available'); assert.strictEqual(aw.score.basis, 'awarded result, not played');
  assert.strictEqual(by['Synth Alpha|played'].minutes.state, 'not_available'); assert.strictEqual(by['Synth Alpha|played'].video_rights.state, 'unknown');
  const sch = r.body.rows.find(x => x.home === 'Synth Delta'); assert.strictEqual(sch.status.state, 'unknown'); assert.strictEqual(sch.score.state, 'unknown');
  for (const x of r.body.rows) { for (const k of ['lineups', 'minutes', 'events', 'video_rights']) { assert.ok(['known', 'unknown', 'not_available'].includes(x[k].state)); assert.strictEqual(x[k].value, undefined, 'no numeric stand-in'); } assert.ok(x.last_import); assert.ok(x.fixture_id.startsWith('openfootball_txt:')); }
  assert.strictEqual(r.body.summary.status.known + r.body.summary.status.unknown, 4); assert.strictEqual(r.body.datasets[0].declared_matches, 4); assert.strictEqual(r.body.datasets[0].stored, 4);
});

test('StatsBomb fixtures with imported lineups and events are known; others unknown', () => {
  const base = { source: 'statsbomb', source_id: '1', status: 'played', has_events: 1, ingested_at: 'x', licence: 'l', attribution: 'a' };
  const k = feeds.coverageFor(base, { player_rows: 22 }); assert.strictEqual(k.lineups.state, 'known'); assert.strictEqual(k.minutes.state, 'known'); assert.strictEqual(k.events.state, 'known');
  const u = feeds.coverageFor({ ...base, source_id: '2', has_events: 0 }, { player_rows: 0 }); assert.strictEqual(u.lineups.state, 'unknown'); assert.strictEqual(u.events.state, 'unknown');
});

test('fixture coverage is scoped to the open tenant and needs feeds.view', async () => {
  assert.strictEqual((await call('/open/coverage', {}, 'u_s1')).status, 403);
  assert.strictEqual(q.get("SELECT COUNT(*) AS n FROM open_fixtures WHERE tenant_id<>?", T).n, 0);
});
