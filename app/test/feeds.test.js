'use strict';
// Feed tests use local fixture files only: no network. fetch is injected.
const test = require('node:test'); const assert = require('node:assert');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-feeds-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db');
delete process.env.PYTHIA_FEEDS_ENABLE; delete process.env.PYTHIA_FEEDS_DISABLE;
const { server } = require('../server'); const { q } = require('../lib/db'); const feeds = require('../lib/feeds'); const audit = require('../lib/audit');
const FX = path.join(__dirname, 'fixtures');
const urls = [];
const MAP = {
  'statsbomb/open-data/master/data/competitions.json': 'sb_competitions.json',
  'statsbomb/open-data/master/data/matches/900/9.json': 'sb_matches.json',
  'statsbomb/open-data/master/data/lineups/9001.json': 'sb_lineups_9001.json',
  'statsbomb/open-data/master/data/events/9001.json': 'sb_events_9001.json',
  'statsbomb/open-data/master/data/lineups/9002.json': 'sb_lineups_9002.json',
  'statsbomb/open-data/master/data/events/9002.json': 'sb_events_9002.json',
  'openfootball/football.json/master/2099-00/en.1.json': 'openfootball_en1.json',
  'mmz4281/9900/E0.csv': 'football_data_E0.csv',
  'openfootball/europe/master/cyprus/2024-25_cy1.txt': 'openfootball_cy1_sample.txt',
};
const fakeFetch = async (url) => {
  urls.push(url); const u = new URL(url);
  const key = Object.keys(MAP).find(k => u.pathname.endsWith(k));
  if (!key) return new Response('not found', { status: 404 });
  return new Response(fs.readFileSync(path.join(FX, MAP[key]), 'utf8'), { status: 200 });
};
feeds.setFetch(fakeFetch);
let base; test.before(() => new Promise(r => server.listen(0, () => { base = `http://localhost:${server.address().port}/api`; r(); })));
test.after(() => server.close());
const call = async (p, o = {}, user = 'u_an') => { const r = await fetch(base + p, { method: o.method || (o.body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', 'x-pythia-user': user }, body: o.body ? JSON.stringify(o.body) : undefined }); return { status: r.status, body: await r.json() }; };

test('fetchText enforces https, host allowlist, size cap and timeout', async () => {
  await assert.rejects(() => feeds.fetchText('http://example.com/x', { fetch: fakeFetch }), /https/);
  await assert.rejects(() => feeds.fetchText('https://evil.example/x', { fetch: fakeFetch, allowHosts: ['raw.githubusercontent.com'] }), /not allowed/);
  await assert.rejects(() => feeds.fetchText('https://x.test/a', { fetch: async () => new Response('x'.repeat(100)), maxBytes: 10 }), /size cap|too large/i);
  await assert.rejects(() => feeds.fetchText('https://x.test/a', { fetch: (u, { signal }) => new Promise((_, rej) => signal.addEventListener('abort', () => rej(Object.assign(new Error('a'), { name: 'AbortError' })))), timeoutMs: 20 }), /Timed out/);
  await assert.rejects(() => feeds.fetchText('https://x.test/a', { fetch: async () => new Response('no', { status: 500 }) }), /HTTP 500/);
});
test('csv parser handles BOM, quotes and short dates', () => {
  const rows = feeds.parseCSV(fs.readFileSync(path.join(FX, 'football_data_E0.csv'), 'utf8'));
  assert.strictEqual(rows.length, 3); assert.strictEqual(rows[1].HomeTeam, 'Gamma, Test FC'); assert.strictEqual(rows[0].Div, 'E0');
  assert.strictEqual(feeds.isoDate('11/08/23'), '2023-08-11'); assert.strictEqual(feeds.isoDate('2099-01-02T10:00'), '2099-01-02');
});
test('statsbomb derive: minutes from lineups/subs, counts from events, shootout excluded', () => {
  const sb = feeds.byId('statsbomb'); const lu = JSON.parse(fs.readFileSync(path.join(FX, 'sb_lineups_9001.json'))), ev = JSON.parse(fs.readFileSync(path.join(FX, 'sb_events_9001.json')));
  const d = sb.derive(lu, ev); const P = Object.fromEntries(d.players.map(p => [p.player_ref, p]));
  assert.strictEqual(d.match_minutes, 90.5);
  assert.strictEqual(P[11].minutes, 90.5); assert.strictEqual(P[11].goals, 1); assert.strictEqual(P[11].shots, 2); assert.strictEqual(P[11].passes, 2); assert.strictEqual(P[11].passes_completed, 1);
  assert.strictEqual(P[12].minutes, 60); assert.strictEqual(P[12].tackles, 1);
  assert.strictEqual(P[13].minutes, 30.5); assert.strictEqual(P[13].interceptions, 1); assert.strictEqual(P[13].pressures, 1);
});
test('disabled feeds cannot run via the API; unknown feed 404', async () => {
  assert.strictEqual(feeds.isEnabled(feeds.byId('statsbomb')), false); assert.strictEqual(feeds.isEnabled(feeds.byId('football_data')), false);
  assert.strictEqual((await call('/feeds/statsbomb/run', { body: {} })).status, 409);
  assert.strictEqual((await call('/feeds/football_data/run', { body: {} })).status, 409);
  assert.strictEqual((await call('/feeds/nope/run', { body: {} })).status, 404);
  assert.strictEqual(urls.length, 0, 'no fetch attempted for disabled feeds');
});
test('permissions: scout blocked, director can view but not run, analyst/admin can run', async () => {
  assert.strictEqual((await call('/feeds', {}, 'u_s1')).status, 403);
  assert.strictEqual((await call('/feeds', {}, 'u_sd')).status, 200);
  assert.strictEqual((await call('/feeds/openfootball/run', { body: {} }, 'u_sd')).status, 403);
  assert.strictEqual((await call('/feeds/openfootball/run', { body: { params: { path: '2099-00/en.1.json' } } }, 'u_ad')).status, 200);
});
test('openfootball ingest is idempotent and labelled; synthetic tenant untouched', async () => {
  const before = q.get("SELECT COUNT(*) AS n FROM players WHERE tenant_id='t_demo'").n;
  const r2 = (await call('/feeds/openfootball/run', { body: { params: { path: '2099-00/en.1.json' } } })).body;
  assert.strictEqual(r2.rows, 3); assert.strictEqual(r2.rows_new, 0); assert.strictEqual(r2.rows_updated, 3); assert.strictEqual(r2.is_synthetic, false);
  const f = (await call('/open/fixtures?source=openfootball')).body;
  assert.strictEqual(f.count, 3); assert.ok(f.rows.every(x => x.licence && x.attribution.includes('openfootball')));
  const unplayed = f.rows.find(x => x.status === 'scheduled'); assert.strictEqual(unplayed.home_goals, null, 'unknown score is null, not zero');
  assert.strictEqual(q.get("SELECT COUNT(*) AS n FROM open_fixtures WHERE tenant_id<>'t_open'").n, 0);
  assert.strictEqual(q.get("SELECT COUNT(*) AS n FROM players WHERE tenant_id='t_demo'").n, before);
  assert.strictEqual(q.get("SELECT is_synthetic AS s FROM tenants WHERE id='t_open'").s, 0);
  assert.ok(audit.verify('t_open').ok);
});
test('statsbomb (forced enable) imports chosen matches, derives per-90, idempotent', async () => {
  process.env.PYTHIA_FEEDS_ENABLE = 'statsbomb';
  const r = (await call('/feeds/statsbomb/run', { body: { params: { match_limit: 2 } } })).body;
  assert.strictEqual(r.status, 'ok'); assert.strictEqual(q.get("SELECT COUNT(*) AS n FROM open_fixtures WHERE source='statsbomb'").n, 3);
  assert.strictEqual(q.get("SELECT SUM(has_events) AS n FROM open_fixtures WHERE source='statsbomb'").n, 2);
  assert.strictEqual(q.get("SELECT COUNT(*) AS n FROM open_player_matches WHERE source='statsbomb'").n, 5);
  const again = (await call('/feeds/statsbomb/run', { body: { params: { match_limit: 2 } } })).body; assert.strictEqual(again.rows_new, 0);
  assert.strictEqual(q.get("SELECT COUNT(*) AS n FROM open_player_matches WHERE source='statsbomb'").n, 5);
  const pl = (await call('/open/players?source=statsbomb')).body; const p1 = pl.rows.find(p => p.player_ref === '11');
  assert.strictEqual(p1.minutes, 90.5); assert.strictEqual(p1.per90.goals, 0.99); assert.strictEqual(p1.low_sample, true);
  const p5 = pl.rows.find(p => p.player_ref === '31'); assert.strictEqual(p5.per90.goals, 0); assert.strictEqual(p5.pass_completion, 1);
  assert.ok(p1.attribution.includes('StatsBomb')); assert.strictEqual(pl.is_synthetic, false);
  delete process.env.PYTHIA_FEEDS_ENABLE;
});
test('failed run is logged, not thrown away; bad param rejected', async () => {
  const r = await call('/feeds/openfootball/run', { body: { params: { path: '2099-00/missing.json' } } });
  assert.strictEqual(r.status, 502); const runs = (await call('/feeds/runs')).body.runs;
  const bad = runs.find(x => x.status === 'error'); assert.ok(bad && /404/.test(bad.error)); assert.ok(bad.finished);
  assert.strictEqual((await call('/feeds/openfootball/run', { body: { params: { path: '../etc/passwd' } } })).status, 502);
});
test('football-data adapter works only when forced (terms unclear); parses CSV', async () => {
  const r = await feeds.runFeed('football_data', { actor: 'test', force: true, params: { path: 'mmz4281/9900/E0.csv' } });
  assert.strictEqual(r.status, 'ok'); assert.strictEqual(r.rows, 3);
  const row = q.get("SELECT * FROM open_fixtures WHERE source='football_data' AND home='Gamma, Test FC'"); assert.strictEqual(row.match_date, '2023-08-12'); assert.strictEqual(row.status, 'played');
  assert.strictEqual(q.get("SELECT home_goals AS g FROM open_fixtures WHERE source='football_data' AND status='scheduled'").g, null);
});
test('official upload needs rights confirmation and label; skips bad rows; labels per upload', async () => {
  const text = fs.readFileSync(path.join(FX, 'upload_fixtures.csv'), 'utf8');
  assert.strictEqual((await call('/feeds/official_upload/run', { body: { params: { format: 'csv', text, source_label: 'CFA test' } } })).status, 502);
  const r = (await call('/feeds/official_upload/run', { body: { params: { format: 'csv', text, source_label: 'CFA test export', rights_confirmed: true, competition: 'Test Division' } } })).body;
  assert.strictEqual(r.rows, 2); assert.match(r.detail, /1 rows skipped/);
  const f = (await call('/open/fixtures?source=official_upload')).body; assert.strictEqual(f.count, 2); assert.match(f.rows[0].attribution, /CFA test export/); assert.strictEqual(f.rows[0].competition, 'Test Division');
  const j = (await call('/feeds/official_upload/run', { body: { params: { format: 'json', text: JSON.stringify({ matches: [{ date: '2099-10-01', home: 'A', away: 'B' }] }), source_label: 'json test', rights_confirmed: true } } })).body; assert.strictEqual(j.rows, 1);
  const runs = (await call('/feeds/runs')).body.runs; assert.ok(!JSON.stringify(runs).includes('Cyprus Test A'));
});
test('GET /feeds lists adapters with licence, status and coverage', async () => {
  const l = (await call('/feeds')).body; assert.strictEqual(l.feeds.length, 6); assert.strictEqual(l.is_synthetic, false);
  for (const f of l.feeds) { assert.ok(f.licence && f.attribution !== undefined && typeof f.enabled === 'boolean'); }
  const of = l.feeds.find(f => f.id === 'openfootball'); assert.strictEqual(of.coverage.fixtures, 3); assert.ok(['ok', 'error'].includes(of.last_run.status));
  assert.strictEqual(l.feeds.find(f => f.id === 'football_data').enabled, false);
});

test('Football.TXT parser: dates, year rollover, awarded notes, unplayed games stay unknown', () => {
  const j = feeds.parseFootballTxt(fs.readFileSync(path.join(FX, 'openfootball_cy1_sample.txt'), 'utf8'), 2024);
  assert.strictEqual(j.competition, 'Cyprus First Division 2024/25'); assert.strictEqual(j.matches.length, 6);
  assert.strictEqual(j.matches[0].date, '2024-08-23'); assert.strictEqual(j.matches[0].home, 'Omonia Aradippou'); assert.strictEqual(j.matches[0].hg, 0);
  assert.strictEqual(j.matches[1].kickoff ?? j.matches[1].time, '19:00'); assert.strictEqual(j.matches[1].ag, 4);
  assert.strictEqual(j.matches[3].note, '[awarded]'); assert.strictEqual(j.matches[3].hg, 3);
  assert.strictEqual(j.matches[4].date, '2025-01-11'); assert.strictEqual(j.matches[4].hg, null);
  assert.strictEqual(j.matches[5].hg, 0); assert.strictEqual(j.matches[5].ag, 0); assert.deepStrictEqual(j.matches[5].pens, [4, 3]); assert.strictEqual(j.matches[5].date, '2025-03-05');
});
test('Cyprus openfootball_txt ingest labels rows, is idempotent, and rejects odd paths', async () => {
  const r1 = (await call('/feeds/openfootball_txt/run', { body: { params: { path: 'cyprus/2024-25_cy1.txt' } } }, 'u_ad')).body;
  assert.ok(JSON.stringify(r1).includes('6')); const r2 = (await call('/feeds/openfootball_txt/run', { body: { params: { path: 'cyprus/2024-25_cy1.txt' } } }, 'u_ad')).body;
  assert.ok(!JSON.stringify(r2).includes('"rows_new":6'));
  assert.notStrictEqual((await call('/feeds/openfootball_txt/run', { body: { params: { path: '../etc/passwd' } } }, 'u_ad')).status, 200);
});

test('Football.TXT parser reads the declared match count from the header', () => {
  const j = feeds.parseFootballTxt('= X 2024/25\n# Matches    2\n\n▪ Matchday 1\n  Fri Aug 23 2024\n    20:00  A v B  1-0\n', 2024); assert.strictEqual(j.declared, 2); assert.strictEqual(j.matches.length, 1);
});
