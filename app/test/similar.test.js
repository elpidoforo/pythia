'use strict';
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-sim-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db');
const test = require('node:test'); const assert = require('node:assert');
const S = require('../lib/similarity'); const { rng } = require('../lib/util');
const { server } = require('../server'); const { q } = require('../lib/db');
const M = ['a', 'b', 'c'];
const mk = (id, position, group, minutes, vals, extra = {}) => ({ id, name: 'P ' + id, position, league: 'L' + group, league_group: group, minutes, metrics: Object.fromEntries(M.map((k, i) => [k, vals ? vals[i] : null])), ...extra });
function pool(n = 20, seed = 3) { const r = rng(seed); return Array.from({ length: n }, (_, i) => mk('x' + String(i).padStart(2, '0'), 'CB', 'tier 1', 1500, [10 + r.normal() * 2, 5 + r.normal(), 100 + r.normal() * 20])); }

test('standardise: z-scores have mean 0 and sd 1 within each position and league group', () => {
  const ps = [...pool(20, 1), ...pool(20, 2).map((p, i) => ({ ...p, id: 'y' + i, league_group: 'tier 2', metrics: { a: p.metrics.a * 3 + 50, b: p.metrics.b * 2 - 4, c: p.metrics.c / 10 } }))];
  const { z, excluded } = S.standardise(ps, M, { minMinutes: 900 }); assert.strictEqual(excluded.length, 0);
  for (const prefix of ['x', 'y']) for (const k of M) { const v = ps.filter(p => p.id.startsWith(prefix)).map(p => z.get(p.id)[k]), m = v.reduce((a, b) => a + b) / v.length, sd = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (v.length - 1)); assert.ok(Math.abs(m) < 1e-9 && Math.abs(sd - 1) < 1e-9); }
});
test('standardise: a different position gets its own scale', () => {
  const cb = pool(10, 4), fb = pool(10, 5).map((p, i) => ({ ...p, id: 'f' + i, position: 'FB', metrics: { a: p.metrics.a + 40, b: p.metrics.b, c: p.metrics.c } }));
  const { z } = S.standardise([...cb, ...fb], M, {}); const m = (arr, k) => arr.reduce((s, p) => s + z.get(p.id)[k], 0) / arr.length;
  assert.ok(Math.abs(m(fb, 'a')) < 1e-9 && Math.abs(m(cb, 'a')) < 1e-9);
});
test('cosineSimilarity: known values and undefined cases return null, not zero', () => {
  assert.ok(Math.abs(S.cosineSimilarity([1, 0], [1, 0]) - 1) < 1e-12); assert.ok(Math.abs(S.cosineSimilarity([1, 0], [0, 1])) < 1e-12); assert.ok(Math.abs(S.cosineSimilarity([1, 2, 3], [-1, -2, -3]) + 1) < 1e-12);
  assert.ok(Math.abs(S.cosineSimilarity([1, 1], [1, 0]) - Math.SQRT1_2) < 1e-12); assert.ok(Math.abs(S.cosineSimilarity([2, 4], [1, 2]) - 1) < 1e-12, 'scale does not matter');
  assert.strictEqual(S.cosineSimilarity([0, 0], [1, 2]), null); assert.strictEqual(S.cosineSimilarity([1, null], [1, 2]), null); assert.strictEqual(S.cosineSimilarity([1], [1, 2]), null); assert.strictEqual(S.cosineSimilarity([], []), null); assert.strictEqual(S.cosineSimilarity([NaN, 1], [1, 1]), null);
});
test('nearestNeighbours: finds a planted near-duplicate first, orders by similarity, is deterministic', () => {
  const ps = pool(25, 7), target = ps[0], twin = { ...ps[0], id: 'twin', name: 'Twin', metrics: { a: target.metrics.a + 0.01, b: target.metrics.b - 0.01, c: target.metrics.c + 0.05 } };
  const all = [...ps, twin], r = S.nearestNeighbours(target.id, all, { k: 5, minMinutes: 900 }), r2 = S.nearestNeighbours(target.id, all, { k: 5, minMinutes: 900 });
  assert.strictEqual(r.abstain, false); assert.strictEqual(r.neighbours[0].id, 'twin'); assert.ok(r.neighbours[0].similarity > 0.99); assert.strictEqual(r.neighbours.length, 5);
  for (let i = 1; i < r.neighbours.length; i++) assert.ok(r.neighbours[i - 1].similarity >= r.neighbours[i].similarity); assert.ok(!r.neighbours.some(n => n.id === target.id), 'never matches itself'); assert.deepStrictEqual(r, r2);
});
test('insufficient minutes and missing metrics are excluded and listed, never scored as zero', () => {
  const ps = pool(20, 9), target = ps[0];
  const low = mk('low', 'CB', 'tier 1', 300, [target.metrics.a, target.metrics.b, target.metrics.c]), miss = mk('miss', 'CB', 'tier 1', 2500, [target.metrics.a, null, target.metrics.c]), unkMin = mk('nomin', 'CB', 'tier 1', 2500, [1, 2, 3], { minutes: null });
  const r = S.nearestNeighbours(target.id, [...ps, low, miss, unkMin], { k: 30, minMinutes: 900 });
  const ids = r.neighbours.map(n => n.id); assert.ok(!ids.includes('low') && !ids.includes('miss') && !ids.includes('nomin'));
  const ex = Object.fromEntries(r.excluded.map(e => [e.id, e])); assert.match(ex.low.reasons[0], /300 min is below the 900/); assert.match(ex.miss.reasons[0], /missing metric: b/); assert.strictEqual(ex.nomin.minutes, null); assert.match(ex.nomin.reasons[0], /minutes unknown/);
  // z-scores of the others must not change because an excluded player exists (a zero-fill would shift the mean)
  const base = S.nearestNeighbours(target.id, ps, { k: 30, minMinutes: 900 }); assert.deepStrictEqual(r.target.z, base.target.z);
  assert.deepStrictEqual(r.neighbours.map(n => n.similarity), base.neighbours.map(n => n.similarity));
});
test('abstains with a reason: target below minutes, target missing a metric, unknown id, group too small, no candidates', () => {
  const ps = pool(20, 11), lowT = mk('lowt', 'CB', 'tier 1', 100, [1, 2, 3]), missT = mk('misst', 'CB', 'tier 1', 3000, [1, undefined, 3]);
  const a = S.nearestNeighbours('lowt', [...ps, lowT], {}); assert.strictEqual(a.abstain, true); assert.match(a.reason, /below the 900/);
  const b = S.nearestNeighbours('misst', [...ps, missT], {}); assert.strictEqual(b.abstain, true); assert.match(b.reason, /missing metric/);
  assert.strictEqual(S.nearestNeighbours('nope', ps, {}).abstain, true);
  const tiny = pool(4, 12); const c = S.nearestNeighbours(tiny[0].id, tiny, {}); assert.strictEqual(c.abstain, true); assert.match(c.reason, /only 4 usable players/);
  const gk = mk('gk', 'GK', 'tier 1', 2000, [1, 2, 3]), d = S.nearestNeighbours(ps[0], [...ps.filter(p => p.id !== ps[0].id).map(p => ({ ...p, position: 'ST' })), ps[0]], {}); assert.strictEqual(d.abstain, true); assert.ok(gk);
});
test('cross-league: the limitation is stated and flagged on each neighbour', () => {
  const t1 = pool(12, 13), t2 = pool(12, 14).map((p, i) => ({ ...p, id: 'z' + i, league: 'Ltier 2', league_group: 'tier 2' }));
  const r = S.nearestNeighbours(t1[0].id, [...t1, ...t2], { k: 20 }); assert.ok(r.notes.some(n => /ignores league strength/.test(n))); assert.ok(r.neighbours.some(n => n.cross_league) && r.neighbours.some(n => !n.cross_league));
  assert.ok(r.neighbours.every(n => n.cross_league === (n.league !== r.target.league)));
});

// ---------- API ----------
const get = (p) => new Promise((res, rej) => { require('node:http').get({ port: server.address().port, path: '/api' + p }, (r) => { let b = ''; r.on('data', c => b += c); r.on('end', () => res({ status: r.statusCode, body: JSON.parse(b) })); }).on('error', rej); });
test('GET /similar/overview: synthetic label, counts, excluded listed with reasons', async () => {
  await new Promise(r => server.listen(0, r));
  const { status, body } = await get('/similar/overview'); assert.strictEqual(status, 200);
  assert.strictEqual(body.is_synthetic, true); assert.match(body.label, /Synthetic sample/); assert.strictEqual(body.n_players, body.players.length); assert.strictEqual(body.n_usable + body.n_excluded, body.n_players);
  assert.ok(body.n_usable >= 20 && body.n_excluded > 0); assert.ok(body.excluded.every(e => e.reasons.length)); assert.ok(body.not_shown.some(n => /league strength/.test(n))); assert.ok(body.example && body.example.neighbours.length > 0);
  assert.ok(body.excluded.some(e => /missing metric/.test(e.reasons[0])), 'seeded squad players with unknown metrics are not zero-filled');
  const hi = (await get('/similar/overview?min_minutes=2500')).body; assert.ok(hi.n_usable < body.n_usable);
});
test('GET /similar?player_id=: neighbours with raw values, same position, k respected, errors handled', async () => {
  const { status, body } = await get('/similar?player_id=p_001&k=4'); assert.strictEqual(status, 200); assert.strictEqual(body.abstain, false); assert.strictEqual(body.neighbours.length, 4); assert.strictEqual(body.is_synthetic, true);
  assert.ok(body.notes.some(n => /ignores league strength/.test(n)));
  const pos = q.get("SELECT position FROM players WHERE id='p_001'").position;
  for (const n of body.neighbours) { assert.strictEqual(q.get('SELECT position FROM players WHERE id=?', n.id).position, pos); const row = q.get("SELECT m_prog_passes FROM player_seasons WHERE player_id=? AND season='2025/26'", n.id); assert.strictEqual(n.raw.m_prog_passes, row.m_prog_passes); }
  const low = q.get("SELECT player_id FROM player_seasons WHERE season='2025/26' AND minutes<900 AND player_id LIKE 'p\\_%' ESCAPE '\\' LIMIT 1").player_id;
  const a = await get('/similar?player_id=' + low); assert.strictEqual(a.status, 200); assert.strictEqual(a.body.abstain, true); assert.match(a.body.reason, /below the 900/); assert.deepStrictEqual(a.body.neighbours || [], []);
  assert.strictEqual((await get('/similar')).status, 400); assert.strictEqual((await get('/similar?player_id=nope')).status, 404); assert.strictEqual((await get('/similar?player_id=p_001&k=0')).status, 422); assert.strictEqual((await get('/similar?player_id=p_001&min_minutes=abc')).status, 422);
  assert.strictEqual((await get('/similar?player_id=sq_01')).body.abstain, true, 'a player whose metrics are unknown is not scored');
});
test('a metric turned into NULL removes the player from results instead of counting as zero', async () => {
  const before = (await get('/similar?player_id=p_001&k=20')).body, victim = before.neighbours[0].id;
  q.run("UPDATE player_seasons SET m_av90=NULL WHERE player_id=? AND season='2025/26'", victim);
  const after = (await get('/similar?player_id=p_001&k=20')).body;
  assert.ok(!after.neighbours.some(n => n.id === victim)); assert.ok(after.excluded.some(e => e.id === victim && /missing metric: m_av90/.test(e.reasons[0])));
});
test.after(() => { server.close(); });
test('magnitude guard: a near-average target is flagged low-contrast, distance is shown next to cosine, strong profiles are not flagged', () => {
  const base = pool(30, 9), r0 = S.nearestNeighbours(base[0].id, base, { k: 5 });
  // plant a target at the group mean (z about 0 with a tiny tilt) and a strong neighbour pointing the same way
  const t = S.standardise(base, M, {}), mean = Object.fromEntries(M.map(k => [k, t.stats['CB|tier 1'][k].mean])), sd = Object.fromEntries(M.map(k => [k, t.stats['CB|tier 1'][k].sd]));
  const avg = mk('avg', 'CB', 'tier 1', 1500, M.map(k => mean[k] + 0.1 * sd[k])), strong = mk('strong', 'CB', 'tier 1', 1500, M.map(k => mean[k] + 2 * sd[k]));
  const r = S.nearestNeighbours('avg', [...base, avg, strong], { k: 30 }); assert.strictEqual(r.target.low_contrast, true); assert.ok(r.target.rms_z < S.LOW_RMS);
  const s = r.neighbours.find(n => n.id === 'strong'); assert.ok(s.similarity > 0.9, 'cosine alone says near-identical'); assert.ok(s.flags.includes('low-contrast profile')); assert.ok(s.distance > 2 && s.size_ratio > S.SIZE_RATIO);
  assert.ok(r.neighbours.every(n => typeof n.distance === 'number' && n.distance >= 0)); assert.ok(r.notes.some(n => /Low-contrast profile/.test(n)));
  assert.strictEqual(r0.target.low_contrast, r0.target.rms_z < S.LOW_RMS);
  const sdist = Math.sqrt(M.reduce((a, k) => a + ((r.target.z[k] - s.z[k]) ** 2), 0)); assert.ok(Math.abs(sdist - s.distance) < 1e-9);
  const big = mk('big', 'CB', 'tier 1', 1500, M.map(k => mean[k] + 1.5 * sd[k])), big2 = mk('big2', 'CB', 'tier 1', 1500, M.map(k => mean[k] + 1.6 * sd[k])), rb = S.nearestNeighbours('big', [...base, big, big2], { k: 30 });
  assert.strictEqual(rb.target.low_contrast, false); assert.deepStrictEqual(rb.neighbours.find(n => n.id === 'big2').flags, []);
});
test('feature correlation is computed in code and a collinear pair is called out as correlated, not independent', () => {
  const r = rng(11), ps = Array.from({ length: 25 }, (_, i) => { const x = r.normal(); return mk('c' + i, 'CB', 'tier 1', 1500, [x * 2 + 10, x * 3 + 20 + r.normal() * 0.05, r.normal()]); });
  const res = S.nearestNeighbours('c0', ps, { k: 3 }), fc = res.feature_correlations; assert.strictEqual(fc.n, 25); const ab = fc.pairs.find(p => p.a === 'a' && p.b === 'b'); assert.ok(ab.r > 0.99 && ab.high);
  assert.ok(fc.high_pairs.length === 1); assert.ok(res.notes.some(n => /correlated, not independent/.test(n) && /r = (0\.99|1\.00)/.test(n)));
  assert.ok(Math.abs(S.pearson([1, 2, 3, 4], [2, 4, 6, 8]) - 1) < 1e-12); assert.ok(Math.abs(S.pearson([1, 2, 3, 4], [4, 3, 2, 1]) + 1) < 1e-12); assert.strictEqual(S.pearson([1, 1, 1], [1, 2, 3]), null);
  const none = S.featureCorrelations([{ a: 1, b: 2 }, { a: 2, b: 1 }, { a: 3, b: 5 }, { a: 4, b: 3 }], ['a', 'b']); assert.strictEqual(none.high_pairs.length, 0);
});
