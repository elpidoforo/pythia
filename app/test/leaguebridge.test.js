'use strict';
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pythia-lb-')); process.env.DATA_DIR = dir; process.env.PYTHIA_DB = path.join(dir, 't.db');
const test = require('node:test'); const assert = require('node:assert');
const { server } = require('../server'); const { q } = require('../lib/db'); const auth = require('../lib/auth'); const L = require('../modules/91_leaguebridge');

const LN = Math.log;
// ---------- pure code ----------
test('t quantile matches textbook values', () => {
  assert.ok(Math.abs(L.tQuantile(0.95, 4) - 2.1318) < 1e-3); assert.ok(Math.abs(L.tQuantile(0.95, 9) - 1.8331) < 1e-3); assert.ok(Math.abs(L.tQuantile(0.975, 29) - 2.0452) < 1e-3);
});
test('factor: a planted ratio of 0.9 is recovered, shrunk toward 1 by n/(n+10), interval contains it', () => {
  const f = L.computeFactor(new Array(20).fill(LN(0.9)));
  assert.strictEqual(f.abstain, false); assert.strictEqual(f.n, 20); assert.strictEqual(f.raw_factor, 0.9); assert.strictEqual(f.sd_log_ratio, 0);
  assert.ok(Math.abs(f.weight_on_data - 20 / 30) < 1e-4); assert.ok(Math.abs(f.factor - Math.pow(0.9, 20 / 30)) < 1e-4, 'shrunk factor = 0.9^(2/3)');
  assert.ok(f.factor > 0.9 && f.factor < 1); assert.ok(f.interval[0] <= f.factor && f.factor <= f.interval[1]); assert.ok(f.interval[0] <= 0.9 + 1e-4, 'interval is not narrower than the data allow');
  // symmetric noise around ln 0.8: mean log ratio is exactly the planted value
  const x = []; for (let i = 0; i < 12; i++) x.push(LN(0.8) + (i % 2 ? 0.1 : -0.1));
  const g = L.computeFactor(x); assert.strictEqual(g.raw_factor, 0.8); assert.ok(g.sd_log_ratio > 0.09 && g.interval[0] < g.factor && g.interval[1] >= g.factor);
  assert.ok(g.individual_range && g.individual_range.factor_low < g.factor && g.individual_range.factor_high > g.factor);
  // more data pulls the shrunk factor toward the raw one
  assert.ok(Math.abs(L.computeFactor(new Array(200).fill(LN(0.9))).factor - 0.9) < Math.abs(f.factor - 0.9));
});
test('abstains with a reason under 5 movers, warns under 10, and the boundary is exact', () => {
  const a = L.computeFactor(new Array(4).fill(LN(0.9))); assert.strictEqual(a.abstain, true); assert.strictEqual(a.reason, 'too few comparable movers'); assert.strictEqual(a.n, 4); assert.strictEqual(a.factor, undefined);
  assert.strictEqual(L.computeFactor([]).abstain, true);
  const five = L.computeFactor(new Array(5).fill(LN(0.9))); assert.strictEqual(five.abstain, false); assert.strictEqual(five.low_link, true); assert.match(five.warning, /low link: only 5 movers/);
  assert.strictEqual(L.computeFactor(new Array(9).fill(LN(0.9))).low_link, true);
  const ten = L.computeFactor(new Array(10).fill(LN(0.9))); assert.strictEqual(ten.low_link, false); assert.strictEqual(ten.warning, null);
});
const mover = (i, ratio, o = {}) => ({ id: 'm' + i, minutes_before: 1500, minutes_after: 1500, before: Object.fromEntries(L.METRICS.map(m => [m.key, 5])), after: Object.fromEntries(L.METRICS.map(m => [m.key, 5 * ratio])), ...o });
test('pair summary: counts only movers with enough minutes, abstains and warns at the pair level', () => {
  const ts = [...Array.from({ length: 12 }, (_, i) => mover(i, 0.9)), mover(98, 0.9, { minutes_after: 300 }), mover(99, 0.9, { minutes_before: null })];
  const s = L.pairSummary(ts, { minMinutes: 900 }); assert.strictEqual(s.n_movers, 12); assert.strictEqual(s.n_seen, 14); assert.strictEqual(s.n_below_minutes, 2); assert.strictEqual(s.abstain, false); assert.strictEqual(s.low_link, false);
  assert.strictEqual(s.metrics.m_av90.raw_factor, 0.9);
  assert.strictEqual(L.pairSummary(ts, { minMinutes: 0 }).n_movers, 13, 'unknown minutes is never read as zero or as enough, even with a zero threshold');
  const few = L.pairSummary(ts.slice(0, 4)); assert.strictEqual(few.abstain, true); assert.match(few.reason, /too few comparable movers/); assert.ok(Object.values(few.metrics).every(m => m.abstain && m.factor === undefined));
  assert.strictEqual(L.pairSummary(ts.slice(0, 7)).low_link, true); assert.match(L.pairSummary(ts.slice(0, 7)).warning, /low link/);
});
test('unknown is not zero: a missing or non-positive value drops out of that metric only', () => {
  const ts = Array.from({ length: 8 }, (_, i) => mover(i, 0.9));
  ts[0].after.m_aerials_won = null; ts[1].before.m_aerials_won = 0; ts[2].after.m_aerials_won = 0; ts[3].before.m_aerials_won = undefined;
  const s = L.pairSummary(ts, { minMinutes: 0 }); assert.strictEqual(s.n_movers, 8); assert.strictEqual(s.metrics.m_prog_passes.n, 8);
  assert.strictEqual(s.metrics.m_aerials_won.abstain, true, '4 usable < 5'); assert.strictEqual(s.metrics.m_aerials_won.n, 4); assert.strictEqual(s.metrics.m_aerials_won.code, 'too_few_metric');
  const ts2 = Array.from({ length: 8 }, (_, i) => mover(i, 0.9)); ts2[0].after.m_aerials_won = null; const s2 = L.pairSummary(ts2, { minMinutes: 0 });
  assert.strictEqual(s2.metrics.m_aerials_won.n, 7); assert.strictEqual(s2.metrics.m_aerials_won.raw_factor, 0.9, 'a null is left out, not averaged in as a zero ratio');
  assert.strictEqual(L.project(null, s2.metrics.m_aerials_won).abstain, true); assert.strictEqual(L.project(null, s2.metrics.m_aerials_won).projected, undefined);
  const p = L.project(4, s2.metrics.m_aerials_won); assert.strictEqual(p.abstain, false); assert.ok(p.projected < 4 && p.projected > 3.5);
  assert.strictEqual(L.project(4, { abstain: true, reason: 'x' }).abstain, true);
});
test('transitions: only consecutive seasons and direct moves; no chaining; ambiguous seasons skipped', () => {
  const row = (pid, season, comp, min = 1500) => ({ player_id: pid, season, competition_id: comp, club_id: 'k', minutes: min, m_prog_passes: 5, m_aerials_won: 3, m_def_actions: 9, m_final_third_passes: 6, m_av90: 0.5 });
  const { transitions, excluded } = L.transitionsFromRows([row('a', '2023/24', 'X'), row('a', '2024/25', 'Y'), row('a', '2025/26', 'Z'),   // X to Y and Y to Z, never X to Z
    row('b', '2022/23', 'X'), row('b', '2025/26', 'Y'),                                                          // gap in seasons: not a move
    row('c', '2024/25', 'X'), row('c', '2024/25', 'Y'), row('c', '2025/26', 'Z'),                                   // two rows in one season: ambiguous
    row('d', '2024/25', 'X'), row('d', '2025/26', 'X'), row('e', 'soon', 'X'), row('e', '2025/26', 'Y')]);
  assert.deepStrictEqual(transitions.map(t => t.from + '>' + t.to).sort(), ['X>Y', 'Y>Z']); assert.strictEqual(excluded.ambiguous_season, 1); assert.strictEqual(excluded.unparsable_season, 1);
});

// ---------- API ----------
const base = () => 'http://127.0.0.1:' + server.address().port + '/api';
const get = async (p, u = 'u_an') => { const r = await fetch(base() + p, { headers: { 'x-pythia-user': u } }); return { status: r.status, body: await r.json() }; };
const countAll = () => Object.fromEntries(['players', 'player_seasons', 'transfers', 'competitions', 'clubs', 'match_events', 'open_fixtures'].map(t => [t, q.get(`SELECT COUNT(*) n FROM ${t}`).n]));
let before;
test.before(async () => { before = countAll(); await new Promise(r => server.listen(0, r)); });
test.after(() => { server.close(); });

// A second synthetic tenant with planted real-style movers (player_seasons rows), so the factor path is tested end to end.
const T2 = 't_lbx';
function addPlayer(id, o = {}) { q.run('INSERT INTO players VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)', id, T2, o.name || 'Test Person ' + id, '2000-01-01', 'CM', null, 'R', 'k', null, null, 'unknown', 'unknown', o.minor ? 1 : 0); }
function addSeason(pid, season, comp, minutes, v) { q.run('INSERT INTO player_seasons(tenant_id,player_id,season,competition_id,club_id,minutes,m_prog_passes,m_aerials_won,m_def_actions,m_final_third_passes,m_av90) VALUES(?,?,?,?,?,?,?,?,?,?,?)', T2, pid, season, comp, 'k', minutes, v, v, v, v, v === null ? null : v / 10); }
function addMovers(prefix, from, to, n, ratio) { for (let i = 0; i < n; i++) { const id = prefix + i; addPlayer(id, { name: 'Mover ' + id, minor: prefix === 'm' && i === 0 }); addSeason(id, '2024/25', from, 1500, 5); addSeason(id, '2025/26', to, 1500, 5 * ratio); } }
test('setup of a planted tenant', () => {
  q.run("INSERT INTO tenants(id,name,is_synthetic) VALUES(?,?,1)", T2, 'LB test tenant (synthetic)');
  for (const [id, u, role] of [['u_lbsd', 'sd', 'sporting_director'], ['u_lban', 'an', 'analyst'], ['u_lbhc', 'hc', 'head_coach'], ['u_lbad', 'ad', 'admin'], ['u_lbsc', 'sc', 'scout']]) q.run('INSERT INTO users VALUES(?,?,?,?)', id, T2, u, role);
  for (const c of ['kA', 'kB', 'kC', 'kD']) q.run('INSERT INTO competitions VALUES(?,?,?,?,?)', c, T2, 'League ' + c, 1, 0);
  addMovers('m', 'kA', 'kB', 12, 0.9);   // planted ratio 0.9, one mover is a minor
  addMovers('n', 'kB', 'kC', 12, 1.1);   // second leg; kA to kC has NO direct movers
  addMovers('f', 'kC', 'kD', 4, 0.8);    // only 4 movers: must abstain
  addMovers('g', 'kD', 'kA', 7, 0.95);   // low link
  for (const id of ['solo', 'nullval', 'lowmin']) addPlayer(id);
  addSeason('solo', '2025/26', 'kA', 1500, 6); addSeason('nullval', '2025/26', 'kA', 1500, null); addSeason('lowmin', '2025/26', 'kA', 200, 6);
});
test('permissions: sporting director, analyst, head coach and admin can view; scout cannot', async () => {
  for (const r of ['sporting_director', 'analyst', 'head_coach', 'admin']) assert.ok(auth.PERMS[r].includes('leaguebridge.view'), r);
  assert.ok(!auth.PERMS.scout.includes('leaguebridge.view')); for (const r of ['sporting_director', 'analyst', 'head_coach', 'admin']) assert.ok(!auth.PERMS[r].some(p => /^leaguebridge\.(write|edit)/.test(p)), 'view only');
  for (const u of ['u_lbsd', 'u_lban', 'u_lbhc', 'u_lbad']) assert.strictEqual((await get('/leaguebridge/overview', u)).status, 200, u);
  for (const p of ['/leaguebridge/overview', '/leaguebridge/pair?from=kA&to=kB', '/leaguebridge/project?player_id=solo&to=kB']) assert.strictEqual((await get(p, 'u_lbsc')).status, 403, p);
});
test('API: the planted ratio comes back through player_seasons; n movers shown per pair; abstain and low link by pair', async () => {
  const o = (await get('/leaguebridge/overview', 'u_lban')).body, P = (a, b) => o.pairs.find(p => p.from === a && p.to === b);
  assert.strictEqual(o.is_synthetic, true); assert.strictEqual(o.empty, false); assert.match(o.evidence_label, /Dinsdale and Gallagher, Transfer Portal, arXiv 2201\.11533/); assert.match(o.evidence_label, /not validated/); assert.match(o.evidence_label, /2310\.11459/);
  const ab = P('kA', 'kB'); assert.strictEqual(ab.n_movers, 12); assert.strictEqual(ab.abstain, false); assert.strictEqual(ab.low_link, false); assert.strictEqual(ab.metrics.m_prog_passes.raw_factor, 0.9);
  assert.ok(Math.abs(ab.metrics.m_prog_passes.factor - Math.pow(0.9, 12 / 22)) < 1e-4);
  const bc = P('kB', 'kC'); assert.strictEqual(bc.metrics.m_av90.raw_factor, 1.1);
  const cd = P('kC', 'kD'); assert.strictEqual(cd.n_movers, 4); assert.strictEqual(cd.abstain, true); assert.match(cd.reason, /too few comparable movers/); assert.strictEqual(cd.metrics.m_prog_passes.factor, undefined);
  const da = P('kD', 'kA'); assert.strictEqual(da.n_movers, 7); assert.strictEqual(da.abstain, false); assert.strictEqual(da.low_link, true); assert.match(da.warning, /low link/);
  assert.ok(!P('kA', 'kC'), 'no pair is invented by chaining'); assert.ok(o.not_shown.some(n => n.code === 'survivorship' && /only the players who moved/.test(n.en))); assert.ok(o.not_shown.some(n => n.code === 'no_chaining'));
  const hi = (await get('/leaguebridge/overview?min_minutes=2000', 'u_lban')).body; assert.strictEqual(hi.pairs.find(p => p.from === 'kA' && p.to === 'kB').n_movers, 0, 'minutes gate applies on both sides'); assert.strictEqual(hi.pairs.find(p => p.from === 'kA' && p.to === 'kB').abstain, true);
});
test('API: no chaining, a pair with no direct movers has no factor even when both legs exist', async () => {
  const d = (await get('/leaguebridge/pair?from=kA&to=kC', 'u_lban')).body; assert.strictEqual(d.n_movers, 0); assert.strictEqual(d.abstain, true); assert.strictEqual(d.chaining.done, false); assert.strictEqual(d.chaining.via_third_league_exists, true); assert.deepStrictEqual(d.chaining.via, ['League kB']);
  assert.ok(Object.values(d.metrics).every(m => m.abstain && m.factor === undefined));
  const p = (await get('/leaguebridge/project?player_id=solo&to=kC', 'u_lban')).body; assert.strictEqual(p.abstain, true); assert.strictEqual(p.projection, null); assert.strictEqual(p.code, 'no_direct_movers'); assert.match(p.reason, /^no projection/); assert.match(p.reason, /does not chain/);
  assert.ok(p.metrics.every(m => m.projected === null && m.factor === undefined)); assert.strictEqual(p.chaining.done, false);
  assert.ok(!/factor/.test(JSON.stringify(p.metrics)), 'no factor field anywhere in an abstained projection');
});
test('API: projection applies the factor and interval to the player; abstains for 4 movers; unknown stays unknown', async () => {
  const p = (await get('/leaguebridge/project?player_id=solo&to=kB', 'u_lban')).body, m = p.metrics.find(x => x.key === 'm_prog_passes');
  assert.strictEqual(p.abstain, false); assert.strictEqual(p.from, 'kA'); assert.strictEqual(m.value, 6); assert.ok(Math.abs(m.factor - 0.9 ** (12 / 22)) < 1e-4); assert.ok(Math.abs(m.projected - 6 * m.factor) < 2e-3);
  assert.ok(m.projected_range[0] <= m.projected && m.projected <= m.projected_range[1]); assert.strictEqual(m.individual_range, null, 'the planted movers all share one ratio (sd 0): no individual range is given'); assert.match(m.individual_range_note, /no spread/);
  const none = (await get('/leaguebridge/project?player_id=solo&to=kA', 'u_lban')); assert.strictEqual(none.status, 422, 'target equals current league');
  // kD to kA has 7 movers (low link): shown, with a warning. kC to kD has 4: a player in kC gets no projection.
  addPlayer('inC'); addSeason('inC', '2025/26', 'kC', 1500, 6);
  const c = (await get('/leaguebridge/project?player_id=inC&to=kD', 'u_lban')).body; assert.strictEqual(c.abstain, true); assert.strictEqual(c.projection, null); assert.strictEqual(c.code, 'too_few_movers'); assert.match(c.reason, /^no projection: too few comparable movers \(4, need 5\)/); assert.ok(c.metrics.every(x => x.projected === null));
  addPlayer('inD'); addSeason('inD', '2025/26', 'kD', 1500, 6); const lo = (await get('/leaguebridge/project?player_id=inD&to=kA', 'u_lban')).body; assert.strictEqual(lo.abstain, false); assert.strictEqual(lo.pair.low_link, true); assert.match(lo.pair.warning, /low link/);
  const nv = (await get('/leaguebridge/project?player_id=nullval&to=kB', 'u_lban')).body; assert.strictEqual(nv.abstain, true, 'every own value is unknown'); assert.ok(nv.metrics.every(x => x.value === null && x.projected === null && x.abstain === true && x.code === 'value_unknown'));
  const lm = (await get('/leaguebridge/project?player_id=lowmin&to=kB', 'u_lban')).body; assert.strictEqual(lm.abstain, true); assert.strictEqual(lm.code, 'player_minutes'); assert.strictEqual(lm.projection, null);
  addPlayer('noseason'); const ns = (await get('/leaguebridge/project?player_id=noseason&to=kB', 'u_lban')).body; assert.strictEqual(ns.abstain, true); assert.strictEqual(ns.code, 'no_season');
});
test('validation: 422 for bad input, 404 for unknown ids', async () => {
  assert.strictEqual((await get('/leaguebridge/overview?min_minutes=abc', 'u_lban')).status, 422); assert.strictEqual((await get('/leaguebridge/overview?min_minutes=-5', 'u_lban')).status, 422); assert.strictEqual((await get('/leaguebridge/overview?min_minutes=99999', 'u_lban')).status, 422);
  assert.strictEqual((await get('/leaguebridge/pair?from=kA', 'u_lban')).status, 422); assert.strictEqual((await get('/leaguebridge/pair?from=kA&to=kA', 'u_lban')).status, 422); assert.strictEqual((await get('/leaguebridge/pair?from=kA&to=nope', 'u_lban')).status, 404);
  assert.strictEqual((await get('/leaguebridge/project?to=kB', 'u_lban')).status, 422); assert.strictEqual((await get('/leaguebridge/project?player_id=solo', 'u_lban')).status, 422); assert.strictEqual((await get('/leaguebridge/project?player_id=ghost&to=kB', 'u_lban')).status, 404); assert.strictEqual((await get('/leaguebridge/project?player_id=solo&to=nope', 'u_lban')).status, 404);
});
test('tenant isolation: the planted tenant never sees demo data and the demo tenant never sees the planted movers', async () => {
  const o = (await get('/leaguebridge/overview', 'u_lban')).body; assert.ok(o.pairs.every(p => /^k[A-D]$/.test(p.from) && /^k[A-D]$/.test(p.to)));
  const d = (await get('/leaguebridge/overview', 'u_an')).body; assert.ok(d.pairs.every(p => /^c_/.test(p.from))); assert.strictEqual((await get('/leaguebridge/project?player_id=solo&to=c_gr', 'u_an')).status, 404);
});
test('minors masked and admin sees no names; sporting director sees full names', async () => {
  const names = async (u) => (await get('/leaguebridge/pair?from=kA&to=kB', u)).body.movers;
  const an = await names('u_lban'), sd = await names('u_lbsd'), ad = await names('u_lbad');
  const mi = an.find(m => m.id === 'm0'); assert.strictEqual(mi.name, 'M. M.'); assert.strictEqual(mi.name_initials_only, true); assert.ok(!JSON.stringify(an).includes('Mover m0'), 'full minor name never reaches an analyst');
  assert.strictEqual(sd.find(m => m.id === 'm0').name, 'Mover m0'); assert.strictEqual(an.find(m => m.id === 'm1').name, 'Mover m1');
  assert.deepStrictEqual(ad, [], 'no per-player rows or ids without player.view'); assert.ok(!JSON.stringify(ad).includes('Mover m'));
  const adp = (await get('/leaguebridge/pair?from=kA&to=kB', 'u_lbad')).body; assert.strictEqual(adp.movers_withheld, 12); assert.strictEqual(adp.n_movers, 12, 'the aggregate is unchanged'); assert.ok(adp.metrics.m_prog_passes.factor);
  const ov = (await get('/leaguebridge/overview', 'u_lbad')).body; assert.strictEqual(ov.players_hidden, true); assert.deepStrictEqual(ov.players, []); assert.ok(ov.pairs.length > 0, 'admin still sees the aggregate factors');
  const pr = (await get('/leaguebridge/project?player_id=solo&to=kB', 'u_lbad')).body; assert.strictEqual(pr.player.name, null); assert.strictEqual(pr.player.name_hidden, true); assert.notStrictEqual(pr.player.id, 'solo'); assert.strictEqual(pr.player.position, null); assert.strictEqual(pr.withheld, true); assert.strictEqual(pr.projection, null); assert.ok(!JSON.stringify(pr).includes('projected') && !JSON.stringify(pr).includes('solo'));
  const ovan = (await get('/leaguebridge/overview', 'u_lban')).body; assert.strictEqual(ovan.players.find(p => p.id === 'm0').name, 'M. M.');
});
test('cap: PYTHIA_CAP_LEAGUEBRIDGE_MOVERS limits the movers listed, not the factor', async () => {
  process.env.PYTHIA_CAP_LEAGUEBRIDGE_MOVERS = '3'; try { const d = (await get('/leaguebridge/pair?from=kA&to=kB', 'u_lban')).body; assert.strictEqual(d.movers_shown, 3); assert.strictEqual(d.movers_total, 12); assert.strictEqual(d.n_movers, 12); } finally { delete process.env.PYTHIA_CAP_LEAGUEBRIDGE_MOVERS; }
});

// ---------- synthetic sample in the demo tenant ----------
test('demo tenant: ensure adds a labelled deterministic sample in its own table, idempotently, without changing any other tool\'s counts', async () => {
  const after1 = countAll(); // demo tenant has no movers of its own, so nothing is added to any shared table
  L.ensure('t_demo'); const n1 = q.get("SELECT COUNT(*) n FROM bridge_movers WHERE tenant_id='t_demo'").n; assert.strictEqual(n1, L.PLAN.reduce((s, p) => s + p[2], 0));
  assert.strictEqual(L.ensure('t_demo').seeded, false); assert.strictEqual(q.get("SELECT COUNT(*) n FROM bridge_movers WHERE tenant_id='t_demo'").n, n1);
  const after2 = countAll(); assert.deepStrictEqual(after2, after1, 'players, player_seasons, transfers and the rest are untouched');
  assert.ok(q.all("SELECT label,is_synthetic FROM bridge_movers WHERE tenant_id='t_demo'").every(r => r.is_synthetic === 1 && /^Synthetic sample mover/.test(r.label)));
  assert.strictEqual(q.get("SELECT COUNT(*) n FROM bridge_movers WHERE tenant_id<>'t_demo'").n, 0);
  const o = (await get('/leaguebridge/overview', 'u_an')).body, P = (a, b) => o.pairs.find(p => p.from === a && p.to === b);
  assert.strictEqual(o.is_synthetic, true); assert.match(o.label, /^Synthetic sample/); assert.strictEqual(P('c_cy2', 'c_cy1').abstain, false); assert.strictEqual(P('c_cy2', 'c_cy1').low_link, false);
  assert.strictEqual(P('c_gr', 'c_cy1').low_link, true); assert.strictEqual(P('c_cy1', 'c_be').abstain, true); assert.ok(P('c_cy1', 'c_be').n_movers < 5);
  assert.ok(P('c_cy1', 'c_gr').metrics.m_av90.factor < 1, 'planted decline is recovered in direction');
  assert.ok(P('c_cy1', 'c_gr').n_below_minutes >= 1 && P('c_cy1', 'c_gr').metrics.m_aerials_won.n === P('c_cy1', 'c_gr').n_movers - 1, 'a planted unknown aerials value is left out, not zero');
  const pr = (await get('/leaguebridge/project?player_id=p_001&to=c_nl', 'u_an')).body; assert.strictEqual(pr.abstain, true); assert.strictEqual(pr.projection, null); assert.match(pr.reason, /^no projection/);
});
test('ensure does nothing when the tenant already has plenty of real movers, seeds when it has none, and refuses a real tenant', () => {
  const plan = [['kE', 'kF', 6, [-0.1, 0, 0, 0, 0]]], T3 = 't_lbbig', T4 = 't_lbnone';
  for (const t of [T3, T4]) { q.run('INSERT INTO tenants(id,name,is_synthetic) VALUES(?,?,1)', t, t); }
  q.run('INSERT INTO competitions VALUES(?,?,?,?,?)', 'kE', T3, 'kE', 1, 0); q.run('INSERT INTO competitions VALUES(?,?,?,?,?)', 'kF', T3, 'kF', 1, 0);
  q.run('INSERT INTO competitions VALUES(?,?,?,?,?)', 'kE4', T4, 'kE', 1, 0); q.run('INSERT INTO competitions VALUES(?,?,?,?,?)', 'kF4', T4, 'kF', 1, 0);
  for (let i = 0; i < 30; i++) { q.run('INSERT INTO players VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)', 'b' + i, T3, 'B' + i, '2000-01-01', 'CM', null, 'R', 'k', null, null, 'unknown', 'unknown', 0); for (const [s, c] of [['2024/25', 'kE'], ['2025/26', 'kF']]) q.run('INSERT INTO player_seasons(tenant_id,player_id,season,competition_id,club_id,minutes,m_prog_passes) VALUES(?,?,?,?,?,?,?)', T3, 'b' + i, s, c, 'k', 1500, 5); }
  const r = L.ensure(T3, plan); assert.strictEqual(r.seeded, false); assert.strictEqual(r.skipped, true); assert.match(r.note, /Not needed/); assert.strictEqual(q.get('SELECT COUNT(*) n FROM bridge_movers WHERE tenant_id=?', T3).n, 0);
  assert.strictEqual(L.ensure(T4, [['kE', 'kF', 6, [-0.1, 0, 0, 0, 0]]]).skipped, true, 'plan competitions missing in this tenant: nothing is written');
  q.run("INSERT OR IGNORE INTO tenants(id,name,is_synthetic) VALUES('t_open','Open real data (t_open)',0)"); assert.strictEqual(L.ensure('t_open').skipped, true); assert.strictEqual(q.get("SELECT COUNT(*) n FROM bridge_movers WHERE tenant_id='t_open'").n, 0);
});
test('real tenant t_open: honest empty state, nothing invented, no sample written', async () => {
  q.run("INSERT OR IGNORE INTO tenants(id,name,is_synthetic) VALUES('t_open','Open real data (t_open)',0)"); q.run("INSERT INTO users VALUES('u_open_lb','t_open','Open analyst','analyst')");
  const o = (await get('/leaguebridge/overview', 'u_open_lb')).body; assert.strictEqual(o.is_synthetic, false); assert.strictEqual(o.label, null); assert.strictEqual(o.empty, true); assert.deepStrictEqual(o.pairs, []); assert.strictEqual(o.n_moves_seen, 0); assert.match(o.empty_note, /Nothing is invented/);
  assert.strictEqual(q.get("SELECT COUNT(*) n FROM bridge_movers WHERE tenant_id='t_open'").n, 0); assert.strictEqual((await get('/leaguebridge/pair?from=a&to=b', 'u_open_lb')).status, 404);
  assert.strictEqual((await get('/leaguebridge/project?player_id=p_001&to=c_gr', 'u_open_lb')).status, 404, 'demo players are not visible in the real tenant');
});
test('the page registers League Bridge with order 69 in group Prove, has EN and GR, and no guillemets', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'pages', 'leaguebridge.js'), 'utf8');
  assert.match(src, /PY\.register\('leaguebridge', 'League Bridge', 69, 'Prove'/); assert.ok(!/[«»]/.test(src)); assert.ok(/[α-ω]{4}/.test(src) && /const T = \(en, el\)/.test(src));
  assert.ok(!/[«»]/.test(fs.readFileSync(path.join(__dirname, '..', 'modules', '91_leaguebridge.js'), 'utf8')));
  assert.ok(before.players >= 110);
});

// ---------- review fixes ----------
test('project(): a stored value of zero or below is value_unknown, never projected; no spread among movers means no individual range', () => {
  const f = L.computeFactor(new Array(12).fill(LN(0.9)));
  for (const v of [0, -1, -0.001, null, NaN]) { const r = L.project(v, f); assert.strictEqual(r.abstain, true, String(v)); assert.strictEqual(r.code, 'value_unknown'); }
  assert.strictEqual(L.project(5, f).abstain, false);
  assert.strictEqual(f.individual_range, null); assert.match(f.individual_range_note, /no spread/); assert.strictEqual(L.project(5, f).individual_range, null);
  const x = []; for (let i = 0; i < 12; i++) x.push(LN(0.8) + (i % 2 ? 0.1 : -0.1)); const g = L.computeFactor(x); assert.ok(g.individual_range); assert.strictEqual(g.individual_range_note, null);
});
test('API: a stored zero is value_unknown in the projection, and the project response carries the truncated flag', async () => {
  addPlayer('zeroval'); addSeason('zeroval', '2025/26', 'kA', 1500, 0);
  const z = (await get('/leaguebridge/project?player_id=zeroval&to=kB', 'u_lban')).body; assert.strictEqual(z.abstain, true); assert.ok(z.metrics.every(m => m.value === 0 && m.projected === null && m.code === 'value_unknown'), 'zero is not projected');
  assert.strictEqual(z.truncated, false); assert.strictEqual((await get('/leaguebridge/project?player_id=solo&to=kB', 'u_lban')).body.truncated, false);
  const total = q.get("SELECT COUNT(*) n FROM player_seasons WHERE tenant_id=?", T2).n; process.env.PYTHIA_CAP_LEAGUEBRIDGE = '10';
  try { assert.strictEqual((await get('/leaguebridge/project?player_id=solo&to=kB', 'u_lban')).body.truncated, true); assert.strictEqual((await get('/leaguebridge/project?player_id=lowmin&to=kB', 'u_lban')).body.truncated, true, 'also on an early abstention'); assert.strictEqual((await get('/leaguebridge/pair?from=kA&to=kB', 'u_lban')).body.truncated, true); assert.ok(total > 10); }
  finally { delete process.env.PYTHIA_CAP_LEAGUEBRIDGE; }
});
test('demo seed writes an audit line once, and GET requests that find the seed in place add none', async () => {
  L.ensure('t_demo'); const n = () => q.get("SELECT COUNT(*) n FROM audit WHERE action='leaguebridge.sample_seeded' AND tenant_id='t_demo'").n; assert.strictEqual(n(), 1);
  const au = q.get("SELECT * FROM audit WHERE action='leaguebridge.sample_seeded' ORDER BY seq DESC LIMIT 1"); assert.strictEqual(au.actor, 'system'); assert.strictEqual(JSON.parse(au.payload).movers, L.PLAN.reduce((s, p) => s + p[2], 0));
  await get('/leaguebridge/overview', 'u_an'); await get('/leaguebridge/pair?from=c_cy2&to=c_cy1', 'u_an'); assert.strictEqual(n(), 1);
});
test('page: the evidence label pill wraps instead of being clipped', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'pages', 'leaguebridge.js'), 'utf8'); assert.match(src, /white-space:normal;max-width:100%/); assert.ok(!/[«»]/.test(src));
});
