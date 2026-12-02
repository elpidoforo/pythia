'use strict';
// P5 fixture reconciliation. No network: the file below is a small TEST FIXTURE written by hand in the openfootball text format. It is NOT the real 240-match file.
// The 182/30/28 expectation is an EXTERNAL REFERENCE (research note of 2 Dec 2026, item 4), used here only as an input to the pure logic with generated rows.
const test = require('node:test'); const assert = require('node:assert');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-recon-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db');
delete process.env.PYTHIA_FEEDS_ENABLE; delete process.env.PYTHIA_FEEDS_DISABLE;
const { server } = require('../server'); const { q } = require('../lib/db'); const feeds = require('../lib/feeds'); const R = require('../lib/reconcile');
const FILE = fs.readFileSync(path.join(__dirname, 'fixtures', 'reconcile_test_fixture.txt'), 'utf8');
const urls = []; feeds.setFetch(async (url) => { urls.push(url); return new Response(FILE, { status: 200 }); });
const T = feeds.OPEN_TENANT, PATH = 'cyprus/2024-25_cy1.txt';
let base; test.before(() => new Promise(r => server.listen(0, () => { base = `http://localhost:${server.address().port}/api`; r(); })));
test.after(() => server.close());
const call = async (p, o = {}, user = 'u_an') => { const r = await fetch(base + p, { method: o.method || (o.body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', 'x-pythia-user': user }, body: o.body ? JSON.stringify(o.body) : undefined }); return { status: r.status, body: await r.json() }; };
const run = () => call('/feeds/openfootball_txt/run', { body: { params: { path: PATH } } }, 'u_ad');

// ---- pure logic: 182/30/28 given as expected counts, rows generated as test data ----
const gen = (n, round, off) => Array.from({ length: n }, (_, i) => ({ round, match_date: `2099-01-${String(1 + ((off + i) % 28)).padStart(2, '0')}`, home: 'T' + (off + i), away: 'U' + (off + i), status: 'played', home_goals: 1, away_goals: 0 }));
const REF = { stages: { regular: 182, championship: 30, relegation: 28 } };
const rows240 = () => [...gen(182, 'Matchday 5', 0), ...gen(30, 'Championship round 2', 300), ...gen(28, 'Relegation round 2', 600)];
test('3-stage expectation 182/30/28 reconciles to 240 with nothing missing, no flags', () => {
  const r = R.reconcile(rows240(), REF); const by = Object.fromEntries(r.stages.map(s => [s.stage, s]));
  assert.deepStrictEqual([by.regular.imported, by.championship.imported, by.relegation.imported], [182, 30, 28]);
  assert.deepStrictEqual([by.regular.expected, by.championship.expected, by.relegation.expected], [182, 30, 28]);
  assert.strictEqual(r.total.imported, 240); assert.strictEqual(r.total.expected, 240); assert.strictEqual(r.total.missing, 0); assert.strictEqual(r.total.duplicate, 0);
  assert.strictEqual(r.review_required, false); assert.deepStrictEqual(r.flags, []);
});
test('missing, surplus, duplicate and unclassified fixtures are counted and flagged for review', () => {
  const rows = rows240().filter((x, i) => !(x.round.startsWith('Champ') && i % 15 === 0)); // drops 2 championship rows
  rows.push({ ...rows[0] }); rows.push({ round: 'Playoff final', match_date: '2099-05-01', home: 'X', away: 'Y', status: 'played', home_goals: 0, away_goals: 0 });
  const r = R.reconcile(rows, REF), by = Object.fromEntries(r.stages.map(s => [s.stage, s]));
  assert.strictEqual(by.championship.imported, 28); assert.strictEqual(by.championship.missing, 2); assert.ok(by.championship.flags.some(f => f.code === 'fewer_than_reference'));
  assert.strictEqual(by.regular.duplicate, 1); assert.strictEqual(by.regular.imported, 182); assert.ok(by.regular.flags.some(f => f.code === 'duplicates'));
  assert.strictEqual(by.unclassified.imported, 1); assert.ok(by.unclassified.flags.some(f => f.code === 'stage_unclassified'));
  assert.strictEqual(r.review_required, true);
  const more = R.reconcile([...rows240(), ...gen(3, 'Relegation round 3', 900)], REF); assert.strictEqual(more.stages.find(s => s.stage === 'relegation').surplus, 3);
});
test('without an expected count missing is unknown (null), never zero', () => {
  const r = R.reconcile(gen(5, 'Matchday 1', 0), null); assert.strictEqual(r.stages[0].missing, null); assert.strictEqual(r.total.missing, null); assert.strictEqual(r.total.expected, null); assert.ok(r.no_reference_note);
});
test('awarded fixtures are counted as awarded and kept with their scoreline', () => {
  const r = R.reconcile([{ round: 'Matchday 3', match_date: '2024-09-15', home: 'Apollon Limassol', away: 'AEL Limassol', status: 'awarded', home_goals: 3, away_goals: 0 }], null);
  assert.strictEqual(r.stages[0].awarded, 1); assert.strictEqual(r.stages[0].played, 0); assert.strictEqual(r.stages[0].with_result, 1);
});
test('the built-in external reference states 182/30/28 for the 2024-25 cy1 file and is labelled as unverified', () => {
  const k = R.KNOWN_REFERENCES.find(x => x.dataset === 'cyprus/2024-25_cy1.txt'); assert.deepStrictEqual(k.stages, { regular: 182, championship: 30, relegation: 28 });
  assert.match(k.evidence_label, /not verified/); assert.match(k.label, /Verify/i); assert.strictEqual(Object.values(k.stages).reduce((a, b) => a + b, 0), 240);
});
test('film is never available from a connector; permitted use text says so', () => {
  const sb = feeds.byId('statsbomb'), of = feeds.byId('openfootball_txt');
  assert.match(R.permittedUse(sb, 'film'), /Not established/); assert.match(R.permittedUse(of, 'film'), /No connector/);
  assert.match(R.permittedUse(of, 'lineup'), /Not provided/); assert.match(R.permittedUse(feeds.byId('football_data'), 'result'), /Not permitted/);
  assert.match(R.permittedUse(sb, 'result'), /Unknown/);
});

// ---- import of the small test fixture through the real adapter (injected fetch) ----
test('import of the test fixture: reference mismatch flagged, awarded kept, duplicate counted', async () => {
  const r = await run(); assert.strictEqual(r.status, 200); assert.ok(urls.every(u => u.startsWith('https://raw.githubusercontent.com/')));
  const rep = (await call('/open/reconciliation?source=openfootball_txt', {}, 'u_ad')).body;
  const src = rep.sources.find(s => s.source === 'openfootball_txt'), ds = src.datasets[0], rc = ds.reconciliation, by = Object.fromEntries(rc.stages.map(s => [s.stage, s]));
  assert.strictEqual(ds.expectation.basis, 'built_in_reference'); assert.match(ds.expectation.evidence_label, /not verified/);
  assert.deepStrictEqual([by.regular.imported, by.championship.imported, by.relegation.imported], [5, 1, 1]);
  assert.strictEqual(by.championship.duplicate, 1); assert.strictEqual(by.regular.missing, 177); assert.strictEqual(by.championship.missing, 29); assert.strictEqual(by.relegation.missing, 27);
  assert.strictEqual(rc.total.imported, 7); assert.strictEqual(rc.total.awarded, 1); assert.strictEqual(rc.review_required, true);
  assert.strictEqual(rc.header_declared, 8); assert.ok(!rc.flags.some(f => f.code === 'header_mismatch'), '7 distinct + 1 duplicate = 8 declared');
  const aw = q.get("SELECT * FROM open_fixtures WHERE tenant_id=? AND home='Apollon Limassol'", T);
  assert.strictEqual(aw.status, 'awarded'); assert.strictEqual(aw.match_date, '2024-09-15'); assert.strictEqual(aw.home_goals, 3); assert.strictEqual(aw.away_goals, 0);
  assert.strictEqual(q.get('SELECT COUNT(*) AS n FROM open_player_matches WHERE tenant_id=?', T).n, 0);
  const cov = (await call('/open/coverage?source=openfootball_txt', {}, 'u_ad')).body.rows.find(x => x.home === 'Apollon Limassol');
  assert.strictEqual(cov.minutes.state, 'not_available'); assert.strictEqual(cov.lineups.state, 'not_available'); assert.strictEqual(cov.score.basis, 'awarded result, not played');
  assert.strictEqual(by.regular.availability.minutes.known, 0);
});
test('fields stay separate: result known, lineup/minutes/event not available, film unknown and never verified', async () => {
  const ds = (await call('/open/reconciliation?source=openfootball_txt', {}, 'u_ad')).body.sources[0].datasets[0], f = ds.fields;
  assert.strictEqual(f.result.known, 6); assert.strictEqual(f.result.unknown, 1, 'the unplayed fixture has no result: unknown, not 0-0'); assert.strictEqual(f.result.import_state, 'partly imported');
  for (const k of ['lineup', 'minutes', 'event']) { assert.strictEqual(f[k].known, 0); assert.strictEqual(f[k].source_can_provide, false); assert.strictEqual(f[k].import_state, 'none imported'); }
  assert.strictEqual(f.film.known, 0); assert.strictEqual(f.film.unknown, 7); assert.match(f.film.permitted_use, /Not established/);
  for (const k of ['result', 'lineup', 'minutes', 'event', 'film']) assert.strictEqual(f[k].verified, false);
});
test('the source and the last successful run are persisted with the snapshot', async () => {
  const s = q.get('SELECT * FROM fixture_recon_snapshots WHERE tenant_id=? ORDER BY taken_at DESC', T), okRun = q.get("SELECT id FROM feed_runs WHERE tenant_id=? AND status='ok' ORDER BY started DESC", T);
  assert.strictEqual(s.source, 'openfootball_txt'); assert.strictEqual(s.dataset, PATH); assert.strictEqual(s.feed_run_id, okRun.id); assert.ok(s.run_finished_at); assert.strictEqual(s.review_required, 1);
  const rep = (await call('/open/reconciliation', {}, 'u_ad')).body, src = rep.sources.find(x => x.source === 'openfootball_txt');
  assert.strictEqual(src.connector.last_successful_run.id, okRun.id); assert.strictEqual(src.datasets[0].last_snapshot.feed_run_id, okRun.id);
  assert.throws(() => q.run('UPDATE fixture_recon_snapshots SET review_required=0'), /append-only/); assert.throws(() => q.run('DELETE FROM fixture_recon_snapshots'), /append-only/);
});
test('an enabled connector with nothing imported reads as nothing imported, not as coverage', async () => {
  const rep = (await call('/open/reconciliation', {}, 'u_ad')).body, sb = rep.sources.find(x => x.source === 'official_upload');
  assert.strictEqual(sb.connector.enabled, true); assert.strictEqual(sb.coverage_state, 'nothing imported'); assert.deepStrictEqual(sb.datasets, []);
  assert.ok(rep.notes.some(n => /not verified coverage/.test(n))); assert.ok(rep.notes.some(n => /permission to show or store footage/.test(n)));
});
test('a repeat import keeps stable fixture ids and counts', async () => {
  const before = q.all('SELECT id, source_id FROM open_fixtures WHERE tenant_id=? ORDER BY id', T);
  const r = await run(); assert.strictEqual(r.status, 200); assert.strictEqual(r.body.rows_new, 0);
  const after = q.all('SELECT id, source_id FROM open_fixtures WHERE tenant_id=? ORDER BY id', T);
  assert.deepStrictEqual(after, before); assert.strictEqual(after.length, 7);
  const snaps = q.all('SELECT * FROM fixture_recon_snapshots WHERE tenant_id=? ORDER BY taken_at, rowid', T);
  assert.strictEqual(snaps.length, 2); assert.strictEqual(snaps[1].stable_vs_previous, 1); assert.strictEqual(snaps[1].ids_added, 0); assert.strictEqual(snaps[1].ids_removed, 0); assert.strictEqual(snaps[0].ids_digest, snaps[1].ids_digest);
  assert.strictEqual(JSON.parse(snaps[1].result_json).total.imported, 7); assert.strictEqual(JSON.parse(snaps[1].result_json).total.duplicate, 1);
});
test('typed expected counts that match the file reconcile cleanly; a typed expectation needs a reference and permission', async () => {
  const good = { source: 'openfootball_txt', dataset: PATH, season: '2024-25', stages: { regular: 5, championship: 1, relegation: 1 }, reference_label: 'TEST: counts of the hand-written test fixture file, not the real season' };
  assert.strictEqual((await call('/open/expectations', { body: { ...good, reference_label: '' } }, 'u_ad')).status, 422);
  assert.strictEqual((await call('/open/expectations', { body: { ...good, stages: { regular: -1 } } }, 'u_ad')).status, 422);
  assert.strictEqual((await call('/open/expectations', { body: good }, 'u_sd')).status, 403, 'director cannot run feeds');
  assert.strictEqual((await call('/open/expectations', { body: good }, 'u_an')).status, 200);
  const ds = (await call('/open/reconciliation?source=openfootball_txt', {}, 'u_ad')).body.sources[0].datasets[0];
  assert.strictEqual(ds.expectation.basis, 'typed'); assert.strictEqual(ds.reconciliation.total.missing, 0);
  assert.deepStrictEqual(ds.reconciliation.flags.map(f => f.code), ['duplicates'], 'the duplicate line is still flagged');
  assert.throws(() => q.run('UPDATE fixture_expectations SET expected=1'), /append-only/);
  assert.ok(q.get("SELECT 1 AS x FROM audit WHERE action='fixtures.expectation_set'"));
});
test('a re-dated fixture changes the id list and the next snapshot says so', async () => {
  const old = FILE; const redated = FILE.replace('Sat Sep 21', 'Sun Sep 22');
  feeds.setFetch(async () => new Response(redated, { status: 200 })); await run();
  const snaps = q.all('SELECT * FROM fixture_recon_snapshots WHERE tenant_id=? ORDER BY taken_at, rowid', T), last = snaps[snaps.length - 1];
  assert.strictEqual(q.get('SELECT COUNT(*) AS n FROM open_fixtures WHERE tenant_id=?', T).n, 7);
  assert.strictEqual(last.stable_vs_previous, 0); assert.strictEqual(last.ids_added, 1); assert.strictEqual(last.ids_removed, 1);
  assert.ok(old);
});
test('reconciliation endpoints are scoped to t_open and need feeds.view', async () => {
  assert.strictEqual((await call('/open/reconciliation', {}, 'u_s1')).status, 403);
  assert.strictEqual(q.get('SELECT COUNT(*) AS n FROM fixture_recon_snapshots WHERE tenant_id<>?', T).n, 0); assert.strictEqual(q.get('SELECT COUNT(*) AS n FROM fixture_expectations WHERE tenant_id<>?', T).n, 0);
});
