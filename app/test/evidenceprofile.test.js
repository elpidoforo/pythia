'use strict';
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-ep-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db');
const test = require('node:test'); const assert = require('node:assert');
const E = require('../lib/evidenceprofile'); const auth = require('../lib/auth'); const { rng } = require('../lib/util');
const M = require('../modules/90_evidenceprofile'); const { server } = require('../server'); const { q } = require('../lib/db');

// ---------- pure code ----------
// Planted pool: true level ~ N(10, 1) (tau2 = 1), noise variance per 90 = 16 (s2 = 16), two seasons per player with different minutes.
function planted(n = 60, seed = 11, s2 = 16, tau = 1) {
  const r = rng(seed); return Array.from({ length: n }, () => { const th = 10 + tau * r.normal(), m1 = r.int(300, 3000), m2 = r.int(300, 3000), y = (m) => th + Math.sqrt(s2 * 90 / m) * r.normal(), a = y(m1), b = y(m2), M = m1 + m2;
    return { y: (a * m1 + b * m2) / M, minutes: M, seasons: [{ y: a, minutes: m1 }, { y: b, minutes: m2 }] }; });
}
test('fitNormalPrior: recovers the planted mean, true spread and noise roughly; states its model', () => {
  const f = E.fitNormalPrior(planted(400, 5)); assert.strictEqual(f.abstain, false); assert.match(f.model, /normal-normal/);
  assert.ok(Math.abs(f.mean - 10) < 0.3, 'mean ' + f.mean); assert.ok(f.noise_var_per90 > 10 && f.noise_var_per90 < 24, 's2 ' + f.noise_var_per90); assert.ok(f.tau2 > 0.4 && f.tau2 < 2, 'tau2 ' + f.tau2);
});
test('fitNormalPrior: abstains with a reason (too few players, no season pairs, no true spread); unknowns are skipped, not zero', () => {
  assert.match(E.fitNormalPrior(planted(5)).reason, /only 5 players/);
  assert.match(E.fitNormalPrior(planted(30).map(u => ({ ...u, seasons: [u.seasons[0]] }))).reason, /two seasons/);
  const flat = E.fitNormalPrior(planted(60, 3, 16, 0)); assert.ok(flat.abstain || flat.tau2 < 0.6);
  const flat2 = E.fitNormalPrior(planted(300, 4, 16, 0)); assert.strictEqual(flat2.abstain, true); assert.match(flat2.reason, /not identifiable|no larger/);
  const withNull = [...planted(40), { y: null, minutes: 900, seasons: [] }, { y: 5, minutes: 0, seasons: [] }]; assert.strictEqual(E.fitNormalPrior(withNull).units, 40);
});
const prior = { abstain: false, mean: 10, tau2: 1, noise_var_per90: 16, units: 50, pairs: 50 };
test('shrinkage: the same raw value is pulled toward the pool mean more with fewer minutes; weight on data rises with minutes', () => {
  const lo = E.shrinkRate({ raw: 14, minutes: 500, seasons: 1 }, prior), hi = E.shrinkRate({ raw: 14, minutes: 3000, seasons: 1 }, prior);
  assert.ok(lo.shrunk < hi.shrunk && lo.shrunk > 10 && hi.shrunk < 14, JSON.stringify([lo.shrunk, hi.shrunk])); assert.ok(lo.weight_on_data < hi.weight_on_data);
  assert.ok(lo.upper - lo.lower > hi.upper - hi.lower, 'fewer minutes: wider interval'); assert.strictEqual(lo.level, 0.9);
  // exact check of the normal-normal formulas
  const e = 3000 / 90, v = 16 / e, B = 1 / (1 + v); assert.ok(Math.abs(hi.weight_on_data - B) < 1e-12); assert.ok(Math.abs(hi.shrunk - (10 + B * 4)) < 1e-12);
  assert.ok(Math.abs((hi.upper - hi.lower) / 2 - 1.6448536 * Math.sqrt(1 * v / (1 + v))) < 1e-4);
});
test('verdicts: above, below, cannot be told apart (interval contains the pool mean)', () => {
  const up = E.shrinkRate({ raw: 14, minutes: 3000, seasons: 2 }, prior), dn = E.shrinkRate({ raw: 6, minutes: 3000, seasons: 2 }, prior), mid = E.shrinkRate({ raw: 10.4, minutes: 3000, seasons: 2 }, prior), thin = E.shrinkRate({ raw: 14, minutes: 500, seasons: 1 }, prior);
  assert.strictEqual(up.verdict, 'above average'); assert.ok(up.lower > 10); assert.strictEqual(dn.verdict, 'below average'); assert.ok(dn.upper < 10);
  assert.strictEqual(mid.verdict, 'cannot be told apart from average'); assert.ok(mid.lower <= 10 && mid.upper >= 10);
  assert.strictEqual(thin.verdict, 'cannot be told apart from average', 'a big raw value on few minutes is not enough to separate from average'); assert.ok(thin.lower <= 10);
});
test('abstention: below the minutes threshold shows raw only, with the reason; a missing prior also abstains', () => {
  const r = E.shrinkRate({ raw: 14, minutes: 300, seasons: 1 }, prior, { minMinutes: 450 }); assert.strictEqual(r.verdict, 'insufficient minutes'); assert.strictEqual(r.raw, 14); assert.strictEqual(r.shrunk, null); assert.strictEqual(r.lower, null); assert.strictEqual(r.upper, null);
  assert.match(r.reason, /300 minutes is below the 450/); assert.strictEqual(r.minutes_to_threshold, 150); assert.strictEqual(E.shrinkRate({ raw: 14, minutes: 450, seasons: 1 }, prior, { minMinutes: 450 }).verdict !== 'insufficient minutes', true);
  const np = E.shrinkRate({ raw: 14, minutes: 3000, seasons: 1 }, { abstain: true, reason: 'too small' }); assert.strictEqual(np.shrunk, null); assert.match(np.reason, /too small/); assert.strictEqual(np.raw, 14);
});
test('unknown is not zero: no raw value gives raw null, no estimate and verdict unknown (0 is a real value)', () => {
  for (const x of [{ raw: null, minutes: 900 }, { raw: undefined, minutes: 900 }, { raw: NaN, minutes: 900 }, { raw: 5, minutes: null }, { raw: 5, minutes: 0 }]) { const r = E.shrinkRate({ ...x, seasons: 0 }, prior); assert.strictEqual(r.verdict, 'unknown'); assert.strictEqual(r.raw, null); assert.strictEqual(r.shrunk, null); assert.strictEqual(r.lower, null); assert.match(r.reason, /unknown, not zero/); }
  const z = E.shrinkRate({ raw: 0, minutes: 3000, seasons: 1 }, prior); assert.strictEqual(z.raw, 0); assert.strictEqual(z.verdict, 'below average');
});
test('interval overlap comparison: overlap means cannot be separated; no ranking when overlapping; unknown abstains', () => {
  const a = E.shrinkRate({ raw: 11, minutes: 800, seasons: 1 }, prior), b = E.shrinkRate({ raw: 9, minutes: 800, seasons: 1 }, prior), c = E.compareIntervals(a, b);
  assert.strictEqual(c.overlap, true); assert.strictEqual(c.verdict, 'cannot be separated'); assert.ok(!('higher' in c)); assert.ok(c.overlap_low <= c.overlap_high);
  const hi = E.shrinkRate({ raw: 16, minutes: 3000, seasons: 2 }, prior), lo = E.shrinkRate({ raw: 4, minutes: 3000, seasons: 2 }, prior), s = E.compareIntervals(hi, lo); assert.strictEqual(s.overlap, false); assert.strictEqual(s.verdict, 'intervals do not overlap'); assert.strictEqual(s.higher, 'a'); assert.strictEqual(E.compareIntervals(lo, hi).higher, 'b');
  assert.strictEqual(E.compareIntervals({ lower: 1, upper: 2 }, { lower: 2, upper: 3 }).overlap, true, 'touching intervals overlap');
  const u = E.compareIntervals(a, E.shrinkRate({ raw: null, minutes: null }, prior)); assert.strictEqual(u.abstain, true); assert.match(u.reason, /no interval/);
});
test('minutes to halve the interval: monotone in current minutes, exact, and it really halves the width', () => {
  const ms = [450, 900, 1500, 2500, 4000].map(m => E.minutesToHalve(m, prior)); for (let i = 1; i < ms.length; i++) assert.ok(ms[i] > ms[i - 1], 'increasing ' + ms);
  for (const m of [450, 1200, 3000]) { const w = (x) => { const r = E.shrinkRate({ raw: 10, minutes: x, seasons: 1 }, prior, { minMinutes: 0 }); return r.upper - r.lower; }, extra = E.minutesToHalve(m, prior); assert.ok(Math.abs(w(m + extra) / w(m) - 0.5) < 1e-9, 'halves at ' + m); }
  assert.ok(E.minutesToHalve(1000, { ...prior, noise_var_per90: 32 }) > E.minutesToHalve(1000, prior), 'noisier metric needs more minutes');
  assert.strictEqual(E.minutesToHalve(1000, { abstain: true }), null); assert.strictEqual(E.minutesToHalve(null, prior), null);
  const r = E.shrinkRate({ raw: 12, minutes: 1500, seasons: 2 }, prior); assert.strictEqual(r.minutes_to_halve, E.minutesToHalve(1500, prior));
});

// ---------- API ----------
const base = () => 'http://127.0.0.1:' + server.address().port + '/api';
const call = async (p, u = 'u_an') => { const r = await fetch(base() + p, { headers: { 'x-pythia-user': u } }); return { status: r.status, body: await r.json() }; };
test.before(async () => { await new Promise(r => server.listen(0, r)); });
test.after(() => { server.close(); });
const walk = (o, f, k = '') => { if (Array.isArray(o)) o.forEach(x => walk(x, f, k)); else if (o && typeof o === 'object') for (const [kk, v] of Object.entries(o)) { f(kk, v); walk(v, f, kk); } };
let cbs; // CB players with a fitted prior for most metrics
test('overview: synthetic sample is labelled, lists players, states the evidence label and the model', async () => {
  const r = await call('/evidenceprofile/overview'); assert.strictEqual(r.status, 200); const b = r.body;
  assert.strictEqual(b.is_synthetic, true); assert.match(b.label, /^Synthetic sample/); assert.match(b.evidence_label, /research method/); assert.match(b.evidence_label, /arXiv 2511\.23072/); assert.match(b.evidence_label, /arXiv 2412\.05911/); assert.match(b.evidence_label, /no code released, reimplemented from the general method, equations not verified against the papers/);
  assert.match(b.model, /normal-normal/); assert.strictEqual(b.players.length, 132); assert.deepStrictEqual(b.metrics.map(m => m.key), require('../modules/84_similar').KEYS);
  assert.ok(b.players.every(p => p.id && p.name)); cbs = b.players.filter(p => p.position === 'CB' && p.metrics_known === 5).sort((x, y) => x.minutes - y.minutes);
  assert.ok(cbs.length > 30); assert.ok(b.not_shown.some(n => /no overall rating/.test(n)));
});
test('profile: every metric has raw, minutes, seasons, coverage line, level; verdicts follow the interval; shrinkage is toward the pool mean', async () => {
  let fitted = 0, shrunkMore = 0;
  for (const pl of cbs.slice(0, 40)) {
    const r = await call('/evidenceprofile?player_id=' + pl.id); assert.strictEqual(r.status, 200); const b = r.body; assert.strictEqual(b.level, 0.9); assert.strictEqual(b.metrics.length, 5);
    for (const m of b.metrics) {
      assert.ok(m.raw != null && m.minutes > 0 && m.seasons >= 1); assert.match(m.coverage, /minutes over \d season/);
      if (m.verdict_code === 'insufficient_minutes') { assert.strictEqual(m.shrunk, null); assert.ok(m.minutes < b.min_minutes); continue; }
      if (m.shrunk == null) { assert.strictEqual(m.verdict_code, 'unknown'); assert.strictEqual(m.prior.abstain, true); assert.match(m.reason, /prior not fitted/); continue; }
      fitted++; const mean = m.prior.mean; assert.ok(m.lower <= m.shrunk && m.shrunk <= m.upper);
      assert.ok(Math.abs(m.shrunk - mean) <= Math.abs(m.raw - mean) + 1e-9, 'shrunk lies between raw and the pool mean'); if (Math.abs(m.shrunk - mean) < Math.abs(m.raw - mean) - 1e-12) shrunkMore++;
      assert.strictEqual(m.verdict_code, m.lower > mean ? 'above' : m.upper < mean ? 'below' : 'indistinguishable'); assert.ok(m.minutes_to_halve > 0); assert.ok(m.weight_on_data > 0 && m.weight_on_data < 1);
    }
  }
  assert.ok(fitted > 40, 'enough fitted metrics to be meaningful: ' + fitted); assert.ok(shrunkMore > 0.9 * fitted);
});
test('API: lower-minute players are shrunk harder (weight on data rises with minutes) within one metric and group', async () => {
  const ws = []; for (const pl of cbs) { const r = (await call('/evidenceprofile?player_id=' + pl.id + '&min_minutes=0')).body, m = r.metrics.find(x => x.key === 'm_prog_passes'); if (r.group === 'CB|tier 1' && m.weight_on_data != null) ws.push([m.minutes, m.weight_on_data, m.upper - m.lower]); }
  assert.ok(ws.length > 20); ws.sort((a, b) => a[0] - b[0]); for (let i = 1; i < ws.length; i++) assert.ok(ws[i][1] >= ws[i - 1][1] - 1e-12, 'weight is non-decreasing in minutes within one group');
  assert.ok(ws[ws.length - 1][1] > ws[0][1] && ws[ws.length - 1][2] < ws[0][2] + 1e-9);
});
test('abstention through the API: a high minimum shows raw only with a reason; min_minutes 0 gives an estimate', async () => {
  const pl = cbs[0], hi = (await call('/evidenceprofile?player_id=' + pl.id + '&min_minutes=5000')).body; assert.ok(hi.metrics.every(m => m.verdict_code === 'insufficient_minutes' && m.shrunk == null && m.raw != null && /below the 5000/.test(m.reason)));
  const lo = (await call('/evidenceprofile?player_id=' + pl.id + '&min_minutes=0')).body; assert.ok(lo.metrics.some(m => m.shrunk != null));
});
test('unknown metric is unknown, not zero: a player whose stored seasons have no metrics shows unknown for all five', async () => {
  const none = (await call('/evidenceprofile/overview')).body.players.find(p => p.metrics_known === 0); assert.ok(none, 'the sample has players with no stored metrics');
  const r = (await call('/evidenceprofile?player_id=' + none.id)).body;
  assert.ok(r.metrics.every(m => m.raw === null && m.shrunk === null && m.lower === null && m.upper === null && m.verdict_code === 'unknown' && m.minutes === null && m.seasons === 0 && /unknown, not zero/.test(m.reason) && /not stored/.test(m.coverage)));
  // a single null metric on an outfield player stays unknown while the others are shown
  const pid = cbs[cbs.length - 1].id, before = q.all('SELECT id, m_def_actions d FROM player_seasons WHERE player_id=?', pid); q.run('UPDATE player_seasons SET m_def_actions=NULL WHERE player_id=?', pid);
  try { const x = (await call('/evidenceprofile?player_id=' + pid)).body; assert.strictEqual(x.metrics.find(m => m.key === 'm_def_actions').verdict_code, 'unknown'); assert.strictEqual(x.metrics.find(m => m.key === 'm_def_actions').raw, null); assert.ok(x.metrics.find(m => m.key === 'm_av90').raw != null); }
  finally { for (const b of before) q.run('UPDATE player_seasons SET m_def_actions=? WHERE id=?', b.d, b.id); }
});
test('comparison endpoint: per-metric overlap, no ranking, no overall result; same player and bad input are 422', async () => {
  const a = cbs[cbs.length - 1].id, b = cbs[cbs.length - 2].id, r = await call(`/evidenceprofile/compare?a=${a}&b=${b}`); assert.strictEqual(r.status, 200); assert.strictEqual(r.body.rows.length, 5);
  for (const row of r.body.rows) { if (row.abstain) continue; assert.strictEqual(row.overlap, !(row.a.lower > row.b.upper || row.b.lower > row.a.upper)); assert.ok(['cannot_separate', 'separated'].includes(row.verdict_code)); assert.strictEqual(row.overlap, row.verdict_code === 'cannot_separate'); }
  assert.ok(r.body.rows.some(x => x.overlap === true), 'thin synthetic evidence: at least one metric cannot be separated');
  assert.strictEqual((await call(`/evidenceprofile/compare?a=${a}&b=${a}`)).status, 422); assert.strictEqual((await call(`/evidenceprofile/compare?a=${a}`)).status, 422); assert.strictEqual((await call(`/evidenceprofile/compare?a=${a}&b=nope`)).status, 404);
  assert.strictEqual((await call(`/evidenceprofile?player_id=${a}&level=2`)).status, 422); assert.strictEqual((await call(`/evidenceprofile?player_id=${a}&min_minutes=x`)).status, 422); assert.strictEqual((await call(`/evidenceprofile?player_id=${a}&min_minutes=1.5`)).status, 422);
  assert.strictEqual((await call('/evidenceprofile')).status, 422); assert.strictEqual((await call('/evidenceprofile?player_id=nope')).status, 404);
  const gk = (await call('/evidenceprofile/overview')).body.players.find(p => p.metrics_known === 0).id, g = (await call(`/evidenceprofile/compare?a=${a}&b=${gk}`)).body; assert.ok(g.rows.every(x => x.abstain === true && /no interval/.test(x.reason)));
});
test('no overall rating or single score anywhere in any response', async () => {
  const bodies = [(await call('/evidenceprofile/overview')).body, (await call('/evidenceprofile?player_id=' + cbs[5].id)).body, (await call(`/evidenceprofile/compare?a=${cbs[5].id}&b=${cbs[6].id}`)).body];
  for (const b of bodies) walk(b, (k) => assert.ok(!/overall|^score|rating|^rank|total_score|composite/i.test(k), 'forbidden key ' + k));
});
test('perms: sporting director, analyst and head coach may view; scout may not; admin may view but sees no names', async () => {
  const id = cbs[3].id; for (const u of ['u_sd', 'u_an', 'u_hc']) assert.strictEqual((await call('/evidenceprofile?player_id=' + id, u)).status, 200, u);
  for (const u of ['u_s1', 'u_s2']) for (const p of ['/evidenceprofile/overview', '/evidenceprofile?player_id=' + id, `/evidenceprofile/compare?a=${id}&b=${cbs[4].id}`]) assert.strictEqual((await call(p, u)).status, 403, u + p);
  assert.ok(auth.PERMS.admin.includes('evidenceprofile.view') && !auth.PERMS.scout.some(p => p.startsWith('evidenceprofile.'))); assert.ok(!auth.PERMS.admin.includes('player.view'));
  const ad = (await call('/evidenceprofile/overview', 'u_ad')).body, names = q.all("SELECT name FROM players WHERE tenant_id='t_demo'").map(p => p.name); assert.deepStrictEqual(ad.players, [], 'no per-player rows without player.view'); assert.strictEqual(ad.players_hidden, true); assert.strictEqual(ad.total, 132, 'the count is an aggregate and stays');
  const prof = (await call('/evidenceprofile?player_id=' + id, 'u_ad')).body; assert.strictEqual(prof.player.name, null); assert.strictEqual(prof.withheld, true); assert.ok(!prof.metrics.some(m => 'shrunk' in m || 'raw' in m)); assert.strictEqual(prof.player.position, null); assert.notStrictEqual(prof.player.id, id);
  const cmp = (await call(`/evidenceprofile/compare?a=${id}&b=${cbs[4].id}`, 'u_ad')).body; assert.strictEqual(cmp.withheld, true); assert.ok(!cmp.a && !cmp.rows); const txt = JSON.stringify([ad, prof, cmp]); assert.ok(!names.some(n => txt.includes('"' + n + '"')));
  const an = (await call('/evidenceprofile?player_id=' + id)).body; assert.ok(an.player.name && an.player.name_hidden === false);
});
test('minors are shown by initials unless the role has minor.view (list, profile and comparison)', async () => {
  const id = cbs[2].id, other = cbs[1].id, full = q.get('SELECT name FROM players WHERE id=?', id).name; q.run('UPDATE players SET minor=1 WHERE id=?', id);
  try {
    for (const u of ['u_an', 'u_hc']) { const p = (await call('/evidenceprofile?player_id=' + id, u)).body, o = (await call('/evidenceprofile/overview', u)).body, c = (await call(`/evidenceprofile/compare?a=${id}&b=${other}`, u)).body;
      assert.strictEqual(p.player.name, auth.initials(full)); assert.strictEqual(p.player.name_initials_only, true); assert.strictEqual(c.a.name, auth.initials(full)); assert.ok(!JSON.stringify([p, o, c]).includes('"' + full + '"'), u); }
    assert.strictEqual((await call('/evidenceprofile?player_id=' + id, 'u_sd')).body.player.name, full);
  } finally { q.run('UPDATE players SET minor=0 WHERE id=?', id); }
});
test('tenant isolation: another synthetic tenant cannot read this tenant\'s players', async () => {
  q.run("INSERT OR IGNORE INTO tenants(id,name,is_synthetic) VALUES('t_other','Other synthetic',1)"); q.run("INSERT OR IGNORE INTO users VALUES('u_other','t_other','Other analyst','analyst')");
  assert.strictEqual((await call('/evidenceprofile?player_id=' + cbs[0].id, 'u_other')).status, 404);
});
test('real tenant (t_open): honest empty state with a reason, nothing computed or written', async () => {
  q.run("INSERT OR IGNORE INTO tenants(id,name,is_synthetic) VALUES('t_open','Open real data (t_open)',0)"); q.run("INSERT OR IGNORE INTO users VALUES('u_open','t_open','Open analyst','analyst')");
  const ps = q.get("SELECT COUNT(*) n FROM player_seasons WHERE tenant_id='t_open'").n, pl = q.get("SELECT COUNT(*) n FROM players WHERE tenant_id='t_open'").n;
  for (const p of ['/evidenceprofile/overview', '/evidenceprofile?player_id=p_001', '/evidenceprofile/compare?a=p_001&b=p_002']) { const r = await call(p, 'u_open'); assert.strictEqual(r.status, 200, p); assert.strictEqual(r.body.is_synthetic, false); assert.strictEqual(r.body.label, null); assert.strictEqual(r.body.empty, true); assert.match(r.body.empty_note, /no profile is computed/); assert.ok(!r.body.metrics.some(m => 'shrunk' in m)); assert.match(r.body.evidence_label, /research method/); }
  assert.deepStrictEqual((await call('/evidenceprofile/overview', 'u_open')).body.players, []); assert.strictEqual(M.ensure('t_open').skipped, true);
  assert.strictEqual(q.get("SELECT COUNT(*) n FROM player_seasons WHERE tenant_id='t_open'").n, ps); assert.strictEqual(q.get("SELECT COUNT(*) n FROM players WHERE tenant_id='t_open'").n, pl);
});
test('caps: PYTHIA_CAP_EVIDENCEPROFILE_PLAYERS limits the picker list and flags truncation; read-only (no table written)', async () => {
  const snap = () => JSON.stringify([q.get('SELECT COUNT(*) n FROM player_seasons').n, q.get('SELECT COUNT(*) n FROM players').n, q.get('SELECT COUNT(*) n FROM audit').n]), s0 = snap();
  process.env.PYTHIA_CAP_EVIDENCEPROFILE_PLAYERS = '10'; try { const o = (await call('/evidenceprofile/overview')).body; assert.strictEqual(o.players.length, 10); assert.strictEqual(o.truncated, true); assert.strictEqual(o.total, 132); } finally { delete process.env.PYTHIA_CAP_EVIDENCEPROFILE_PLAYERS; }
  process.env.PYTHIA_CAP_EVIDENCEPROFILE_POOL = '30'; try { assert.strictEqual((await call('/evidenceprofile/overview')).body.total <= 30, true); } finally { delete process.env.PYTHIA_CAP_EVIDENCEPROFILE_POOL; }
  assert.strictEqual(snap(), s0);
});

// ---------- review fixes ----------
test('minutesAsSeasons: exact minutes stay in the lib; seasons are minutes / 2500 rounded; more than 10 seasons is not reachable', () => {
  assert.deepStrictEqual(E.minutesAsSeasons(107554), { seasons: 43, reachable: false, per_season: 2500, max_seasons: 10 });
  assert.strictEqual(E.minutesAsSeasons(2500).seasons, 1); assert.strictEqual(E.minutesAsSeasons(1000).seasons, 0); assert.strictEqual(E.minutesAsSeasons(25000).reachable, true); assert.strictEqual(E.minutesAsSeasons(26250).reachable, false);
  assert.strictEqual(E.minutesAsSeasons(null), null); assert.strictEqual(E.minutesAsSeasons(-1), null);
  const prior = { abstain: false, tau2: 1, noise_var_per90: 16, mean: 10 }, r = E.shrinkRate({ raw: 12, minutes: 1500, seasons: 2 }, prior);
  assert.strictEqual(r.minutes_to_halve, E.minutesToHalve(1500, prior), 'exact figure kept'); assert.deepStrictEqual(r.halve_in_seasons, E.minutesAsSeasons(r.minutes_to_halve)); assert.strictEqual(r.halve_in_seasons.seasons, 4); assert.strictEqual(r.halve_in_seasons.reachable, true); assert.strictEqual(E.shrinkRate({ raw: 12, minutes: 1500, seasons: 2 }, { ...prior, tau2: 0.01 }).halve_in_seasons.reachable, false, 'a tiny true spread needs absurd minutes');
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'pages', 'evidenceprofile.js'), 'utf8'); assert.match(src, /not realistically reachable/); assert.match(src, /δεν είναι ρεαλιστικά εφικτός/); assert.ok(!/[«»]/.test(src));
  assert.ok(/white-space:normal;max-width:100%/.test(src), 'long evidence label wraps');
});
test('mixed tiers: a player whose seasons span tiers is flagged, pooled by the last tier, and the not_shown list says so', async () => {
  const id = cbs[4].id, rows = q.all('SELECT id,competition_id FROM player_seasons WHERE player_id=? ORDER BY season, id', id); assert.ok(rows.length >= 2);
  const t1 = q.get('SELECT id FROM competitions WHERE tier=1 LIMIT 1'), t2 = q.get('SELECT id FROM competitions WHERE tier=2 LIMIT 1'); assert.ok(t1 && t2);
  const a = (await call('/evidenceprofile?player_id=' + id)).body; assert.strictEqual(a.mixed_tiers, false); assert.strictEqual(a.player.mixed_tiers, false);
  q.run('UPDATE player_seasons SET competition_id=? WHERE id=?', t1.id, rows[0].id); q.run('UPDATE player_seasons SET competition_id=? WHERE id=?', t2.id, rows[rows.length - 1].id);
  try { const b = (await call('/evidenceprofile?player_id=' + id)).body; assert.strictEqual(b.mixed_tiers, true); assert.match(b.group, /tier 2$/, 'pooled by the last tier'); assert.ok(b.not_shown.some(x => /more than one league tier/.test(x) && /mixed tiers/.test(x))); }
  finally { for (const r of rows) q.run('UPDATE player_seasons SET competition_id=? WHERE id=?', r.competition_id, r.id); }
});
test('truncated: when the pool LIMIT cuts rows the profile and the overview say so', async () => {
  const id = cbs[0].id; assert.strictEqual((await call('/evidenceprofile?player_id=' + id)).body.truncated, false); assert.strictEqual((await call('/evidenceprofile/overview')).body.pool_truncated, false);
  process.env.PYTHIA_CAP_EVIDENCEPROFILE_POOL = '30';
  try { assert.strictEqual((await call('/evidenceprofile/overview')).body.pool_truncated, true); const first = (await call('/evidenceprofile/overview')).body.players[0].id; assert.strictEqual((await call('/evidenceprofile?player_id=' + first + '&min_minutes=0')).body.truncated, true); }
  finally { delete process.env.PYTHIA_CAP_EVIDENCEPROFILE_POOL; }
});
test('no player.view (admin): no per-player ids, positions, rows or values from overview, profile or comparison; the real id is not echoed', async () => {
  const id = cbs[1].id, o = (await call('/evidenceprofile/overview', 'u_ad')).body, p = (await call('/evidenceprofile?player_id=' + id, 'u_ad')).body, c = (await call(`/evidenceprofile/compare?a=${id}&b=${cbs[2].id}`, 'u_ad')).body;
  for (const b of [o, p, c]) { const t = JSON.stringify(b); assert.ok(!t.includes(id) && !t.includes(cbs[2].id), 'no real id'); assert.ok(!t.includes('"position":"CB"') && !/"raw":|"shrunk":|"lower":/.test(t), 'no position or values'); }
  assert.strictEqual(o.players_hidden, true); assert.strictEqual(p.withheld, true); assert.match(p.reason, /player\.view/); assert.strictEqual(c.withheld, true);
  assert.strictEqual((await call('/evidenceprofile?player_id=' + id + '&level=2', 'u_ad')).status, 422, 'input is still validated');
  const an = (await call('/evidenceprofile?player_id=' + id)).body; assert.strictEqual(an.player.id, id); assert.ok(an.player.position);
});
