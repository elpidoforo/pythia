'use strict';
// Cohort Coverage (F26, group Pathways). Cohorts are competition x season x age group x gender. For each cohort and metric the tool states the sample size (peers with a known value),
// returns a percentile and rank ONLY when that sample reaches a stated minimum (default 10, configurable, shown on screen), and otherwise withholds them with the reason
// 'withheld: cohort too small' and proposes an observation task from fixed templates (lib/cohort.js, pure and tested). The task is created through the existing
// Assignments module (createTask in modules/87_assignments.js) and linked here. Cohorts are never compared with each other. No overall score exists.
// DATA: no licensed Cyprus women's sample is held (unknown whether one exists or what it would cost). The demo workspace has an INVENTED women's sample labelled Synthetic sample;
// any other workspace (t_open) shows an honest empty state that names the missing sample. There is no import route in this build, so a real workspace stays empty until one is built.
const { q, migrate } = require('../lib/db'); const { uid, now, sha256, rng, HttpError } = require('../lib/util'); const audit = require('../lib/audit'); const auth = require('../lib/auth');
const C = require('../lib/cohort'); const A = require('./87_assignments');
const SYN = 'Synthetic sample';

migrate('cohortcoverage_001', `
CREATE TABLE cohort_peers (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, competition TEXT NOT NULL, season TEXT NOT NULL, age_group TEXT NOT NULL, gender TEXT NOT NULL, name TEXT NOT NULL, minor INTEGER NOT NULL DEFAULT 0,
  v_prog_passes REAL, v_def_actions REAL, v_aerials_won REAL, is_synthetic INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
CREATE INDEX cohort_peers_t ON cohort_peers(tenant_id, competition, season, age_group, gender);
CREATE TABLE cohort_tasks (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, cohort_key TEXT NOT NULL, cohort_label TEXT NOT NULL, metric TEXT NOT NULL, task_id TEXT NOT NULL, min_n INTEGER NOT NULL, n_known INTEGER NOT NULL,
  template_code TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX cohort_tasks_t ON cohort_tasks(tenant_id, cohort_key, metric);
CREATE TRIGGER cohort_peers_no_update BEFORE UPDATE ON cohort_peers BEGIN SELECT RAISE(ABORT, 'cohort_peers is append-only'); END;
CREATE TRIGGER cohort_peers_no_delete BEFORE DELETE ON cohort_peers BEGIN SELECT RAISE(ABORT, 'cohort_peers is append-only'); END;
CREATE TRIGGER cohort_tasks_no_update BEFORE UPDATE ON cohort_tasks BEGIN SELECT RAISE(ABORT, 'cohort_tasks is append-only'); END;
CREATE TRIGGER cohort_tasks_no_delete BEFORE DELETE ON cohort_tasks BEGIN SELECT RAISE(ABORT, 'cohort_tasks is append-only'); END;
`);

const cap = (name, def) => { const v = parseInt(process.env['PYTHIA_CAP_' + name], 10); return Number.isInteger(v) && v >= 0 ? v : def; };
const CAPS = { peers: () => cap('COHORT_PEERS', 20000), rows: () => cap('COHORT_ROWS', 500), tasks: () => cap('COHORT_TASKS', 500), userDay: () => cap('COHORT_USER_DAY', 50), list: () => cap('COHORT_TASK_LIST', 200) };
// The minimum is configurable per request (min_n) and per deployment (PYTHIA_COHORT_MIN_N); the default is lib/cohort.js DEFAULT_MIN_N. The source is stated on screen.
const envMin = () => { const v = process.env.PYTHIA_COHORT_MIN_N; if (v == null || v === '') return null; try { return C.minN(v); } catch { return null; } };
const MIN_SOURCE = { default: 'default', env: 'set by PYTHIA_COHORT_MIN_N', caller: 'chosen on this page' };
function resolveMin(query) {
  const caller = query && query.min_n != null && query.min_n !== '' ? query.min_n : null;
  try { if (caller != null) return { min_n: C.minN(caller), source: 'caller' }; } catch (e) { throw new HttpError(422, e.message); }
  const e = envMin(); return e != null ? { min_n: e, source: 'env' } : { min_n: C.DEFAULT_MIN_N, source: 'default' };
}
const METRICS = [{ key: 'prog_passes', col: 'v_prog_passes', label: 'Progressive passes /90' }, { key: 'def_actions', col: 'v_def_actions', label: 'Defensive actions /90' }, { key: 'aerials_won', col: 'v_aerials_won', label: 'Aerials won /90' }];
const METRIC = new Map(METRICS.map(m => [m.key, m]));
const isSyn = (tenant) => !!q.get('SELECT 1 AS x FROM tenants WHERE id=? AND is_synthetic=1', tenant);
const EVIDENCE = 'coverage rule on counts (no model): sample size per cohort and metric, percentile only from the stated minimum; not a validated method of ranking players';
const MISSING = "No licensed Cyprus women's player sample is held in this workspace. Whether such a sample exists, who holds it and on what licence is unknown. Nothing is invented to fill the gap. Until a licensed sample is obtained and loaded, this tool has no real cohort to describe.";
const NOT_SHOWN = [
  'A percentile and a rank are shown only when a cohort has at least the stated minimum of peers with a known value on that metric. Below it they are withheld and only the sample size is shown.',
  'A peer with no value on a metric is excluded and counted. It is never read as zero and never ranked last.',
  'A cohort is one competition, one season, one age group and one gender. Players are never compared across cohorts, and cohorts are never merged to reach the minimum.',
  'There is no overall score. A percentile is per metric and per cohort, and says nothing about quality outside that cohort.',
  'The minimum of 10 is a stated default, not a validated threshold. Change it on this page; the value in use is always shown.',
  'An observation task is a work item for a person, created in Analyst Assignments from a fixed template. It makes no claim about any player.',
  "The women's sample in the demo workspace is invented (Synthetic sample). Its numbers and cohort sizes say nothing about real women's football in Cyprus or anywhere else.",
  "No licensed Cyprus women's sample is held, so a real workspace shows no cohorts. There is no import route in this build.",
  'A player flagged as a minor is shown by initials only, unless your role may view minors (sporting director). Names and per-player rows need the player.view permission; admin sees cohort counts only.',
];
const cohortId = (tenant, key) => 'co_' + sha256(tenant + '|' + key).slice(0, 12);
const clean = (v) => String(v == null ? '' : v).normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();

// ---------------------------------------------------------------- data access
function loadPeers(tenant) {
  const lim = CAPS.peers(), rows = q.all('SELECT * FROM cohort_peers WHERE tenant_id=? ORDER BY competition, season, age_group, gender, id LIMIT ?', tenant, lim + 1), truncated = rows.length > lim; if (truncated) rows.length = lim;
  const peers = rows.map(r => ({ id: r.id, name: r.name, minor: r.minor, is_synthetic: !!r.is_synthetic, cohort: { competition: r.competition, season: r.season, age_group: r.age_group, gender: r.gender }, values: Object.fromEntries(METRICS.map(m => [m.key, r[m.col]])) }));
  return { peers, truncated };
}
function groups(tenant) {
  const { peers, truncated } = loadPeers(tenant), by = new Map();
  for (const p of peers) { const k = C.cohortKey(p.cohort); if (!by.has(k)) by.set(k, []); by.get(k).push(p); }
  return { by, truncated, total_peers: peers.length };
}
const head = (tenant, min) => ({ tenant_id: tenant, evidence_label: EVIDENCE, min_n: min.min_n, min_n_source: MIN_SOURCE[min.source], min_n_default: C.DEFAULT_MIN_N, min_n_range: [C.MIN_N_FLOOR, C.MIN_N_CEIL], metrics: METRICS.map(m => ({ key: m.key, label: m.label })), not_shown: NOT_SHOWN });

// ---------------------------------------------------------------- synthetic sample (invented, deterministic, idempotent, synthetic tenants only)
const FIRST = ['Aria', 'Nia', 'Lena', 'Mira', 'Tala', 'Rhea', 'Sana', 'Dora', 'Ilka', 'Zora', 'Veda', 'Kira', 'Elin', 'Yara'], LAST = ['Vale', 'Orrin', 'Marlow', 'Tessen', 'Quill', 'Harrow', 'Dunmore', 'Falk', 'Lorne', 'Pryce', 'Stroud', 'Wren', 'Ashby', 'Brandt'];
const SAMPLE = [ // competition, season, age group, number of peers, minors among them (first ones). All names, clubs and numbers are invented.
  ["Synthetic Women's League A", '2025/26', 'Senior', 14, 0], ["Synthetic Women's League A", '2024/25', 'Senior', 10, 0], ["Synthetic Women's League A", '2025/26', 'U19', 9, 3],
  ["Synthetic Women's League A", '2025/26', 'U17', 3, 3], ["Synthetic Women's Cup B", '2025/26', 'Senior', 1, 0]];
function ensure(tenant) {
  if (!isSyn(tenant)) return { skipped: true, note: "The invented women's sample is only created for a synthetic tenant." };
  if (q.get('SELECT 1 AS x FROM cohort_peers WHERE tenant_id=? AND is_synthetic=1 LIMIT 1', tenant)) return { skipped: false, seeded: false };
  const r = rng(20261207), at = '2026-12-02T09:00:00.000Z';
  q.tx(() => {
    let n = 0;
    SAMPLE.forEach(([comp, season, age, size, minors], ci) => {
      for (let j = 0; j < size; j++) {
        // prog_passes is always known; defensive actions unknown for every 7th peer from the 4th; aerials unknown for every 5th peer from the 5th (so a cohort of 10 can have only 8 known)
        const pp = Math.round((2 + r() * 7) * 10) / 10, da = j % 7 === 3 ? null : Math.round((3 + r() * 8) * 10) / 10, ae = j % 5 === 4 ? null : Math.round((0.5 + r() * 4) * 10) / 10;
        q.run('INSERT INTO cohort_peers VALUES(?,?,?,?,?,?,?,?,?,?,?,1,?)', `cp_syn_${ci + 1}_${String(j + 1).padStart(2, '0')}_${tenant}`, tenant, comp, season, age, 'women', `${FIRST[(ci * 5 + j) % FIRST.length]} ${LAST[(ci * 3 + j * 2) % LAST.length]}`, j < minors ? 1 : 0, pp, da, ae, at); n++;
      }
    });
    audit.log(tenant, 'system', 'cohortcoverage.sample_seeded', 'tenant', tenant, { peers: n, cohorts: SAMPLE.length, label: SYN });
  });
  return { skipped: false, seeded: true };
}

// ---------------------------------------------------------------- views
const cohortView = (tenant, g, min) => { const first = g[0], s = C.coverage(g, METRICS, { min_n: min.min_n }).rows[0];
  return { cohort_id: cohortId(tenant, s.cohort_key), competition: first.cohort.competition, season: first.cohort.season, age_group: first.cohort.age_group, gender: first.cohort.gender, label: C.cohortLabel(first.cohort),
    is_synthetic: g.every(p => p.is_synthetic), n_peers: s.n_peers, metrics: s.metrics, withheld_any: s.metrics.some(m => !m.sufficient) }; };
function findCohort(tenant, id) {
  const { by, truncated } = groups(tenant);
  for (const [k, g] of by) if (cohortId(tenant, k) === id) return { key: k, peers: g, truncated };
  throw new HttpError(404, 'Cohort not found');
}
const nameFor = (user, p) => (auth.can(user, 'player.view') ? auth.playerName(user, { name: p.name, minor: p.minor }) : null);

// ---------------------------------------------------------------- API
function register(router) {
  router.get('/cohortcoverage', 'cohortcoverage.view', ({ tenant, user, query }) => {
    ensure(tenant); const min = resolveMin(query), syn = isSyn(tenant), { by, truncated, total_peers } = groups(tenant);
    const all = [...by.values()].map(g => cohortView(tenant, g, min)), lim = CAPS.rows(), cohorts = all.slice(0, lim);
    return { ...head(tenant, min), is_synthetic: syn, label: syn ? SYN + ": an invented women's sample, not real players, clubs or numbers" : null, can_write: auth.can(user, 'cohortcoverage.write'), can_see_players: auth.can(user, 'player.view'),
      empty: all.length === 0, empty_note: all.length ? null : MISSING, missing_sample: all.length ? null : "licensed Cyprus women's sample", cohorts, totals: { cohorts: all.length, peers: total_peers, cohorts_withheld_any: all.filter(c => c.withheld_any).length },
      truncated: all.length > lim, peers_truncated: truncated };
  });
  router.get('/cohortcoverage/cohort/:id', 'cohortcoverage.view', ({ tenant, user, params, query }) => {
    ensure(tenant); const min = resolveMin(query), c = findCohort(tenant, params.id), see = auth.can(user, 'player.view'), first = c.peers[0].cohort;
    const sums = METRICS.map(m => { const s = C.sample(c.peers, m.key, { min_n: min.min_n }); return { key: m.key, label: m.label, n_known: s.n_known, n_excluded: s.n_excluded, sufficient: s.sufficient, status: s.sufficient ? 'shown' : 'withheld', reason: s.sufficient ? null : C.REASON_WITHHELD,
      task: s.sufficient ? null : C.observationTask(s, C.cohortLabel(first), m.label) }; });
    return { ...head(tenant, min), cohort_id: params.id, label: C.cohortLabel(first), competition: first.competition, season: first.season, age_group: first.age_group, gender: first.gender, n_peers: c.peers.length, metrics_summary: sums, can_write: auth.can(user, 'cohortcoverage.write'),
      peers_hidden: !see, peers_note: see ? null : 'Per-player rows need the player.view permission. Only counts are shown for your role.', peers: see ? c.peers.map(p => ({ id: p.id, name: nameFor(user, p), name_initials_only: !!p.minor && !auth.can(user, 'minor.view') })) : [], is_synthetic: c.peers.every(p => p.is_synthetic), peers_truncated: c.truncated };
  });
  router.get('/cohortcoverage/player/:id', 'cohortcoverage.view', ({ tenant, user, params, query }) => {
    if (!auth.can(user, 'player.view')) throw new HttpError(403, 'Role ' + user.role + ' lacks permission player.view (a per-player lookup shows one player)');
    ensure(tenant); const min = resolveMin(query), row = q.get('SELECT id,competition,season,age_group,gender FROM cohort_peers WHERE id=? AND tenant_id=?', params.id, tenant); if (!row) throw new HttpError(404, 'Player not found in any cohort');
    const c = findCohort(tenant, cohortId(tenant, C.cohortKey(row))), me = c.peers.find(p => p.id === params.id);
    return { ...head(tenant, min), player: { id: me.id, name: nameFor(user, me), name_initials_only: !!me.minor && !auth.can(user, 'minor.view') }, cohort: { cohort_id: cohortId(tenant, c.key), label: C.cohortLabel(me.cohort), ...me.cohort, n_peers: c.peers.length }, is_synthetic: !!me.is_synthetic,
      compared_with: 'Only the other peers of this one cohort. No other cohort is used.', can_write: auth.can(user, 'cohortcoverage.write'),
      results: METRICS.map(m => { const r = C.lookup(c.peers, me.id, m.key, { min_n: min.min_n, metric_label: m.label }); return { key: m.key, label: m.label, value: r.value, n_peers: r.n_peers, n_known: r.n_known, n_excluded: r.n_excluded, min_n: r.min_n, withheld: r.withheld,
        percentile: r.percentile, rank: r.rank, rank_of: r.rank_of ?? null, reason: r.reason, reason_code: r.reason_code, task: r.task }; }) };
  });
  router.get('/cohortcoverage/tasks', 'cohortcoverage.view', ({ tenant }) => {
    const lim = CAPS.list(), rows = q.all(`SELECT k.*, t.status AS task_status, t.owner AS task_owner, t.due_date AS task_due FROM cohort_tasks k LEFT JOIN assignment_tasks t ON t.id=k.task_id AND t.tenant_id=k.tenant_id WHERE k.tenant_id=? ORDER BY k.created_at DESC, k.id LIMIT ?`, tenant, lim + 1);
    const truncated = rows.length > lim; if (truncated) rows.length = lim;
    return { tasks: rows.map(r => ({ id: r.id, cohort_id: cohortId(tenant, r.cohort_key), cohort_label: r.cohort_label, metric: r.metric, metric_label: (METRIC.get(r.metric) || {}).label || r.metric, task_id: r.task_id, status: r.task_status || 'unknown', due_date: r.task_due || null, n_known_at_creation: r.n_known, min_n: r.min_n, template_code: r.template_code, created_by: r.created_by, created_at: r.created_at })), truncated };
  });
  // Creates an observation task for a cohort and metric whose sample is below the minimum. The task itself is made by Assignments (createTask, its own transaction); the link row and the audit entry are written together in one transaction here.
  router.post('/cohortcoverage/tasks', 'cohortcoverage.write', ({ tenant, user, body }) => {
    body = body || {}; ensure(tenant);
    const metric = METRIC.get(body.metric); if (!metric) throw new HttpError(422, 'metric must be one of ' + METRICS.map(m => m.key).join(', '));
    if (typeof body.cohort_id !== 'string' || !body.cohort_id) throw new HttpError(422, 'cohort_id must be a non-empty string');
    const min = resolveMin({ min_n: body.min_n }), c = findCohort(tenant, body.cohort_id), first = c.peers[0].cohort, s = C.sample(c.peers, metric.key, { min_n: min.min_n }), task = C.observationTask(s, C.cohortLabel(first), metric.label);
    if (!task) throw new HttpError(422, `This cohort already has ${s.n_known} peers with a known value (minimum ${s.min_n}); no observation task is needed.`);
    const dup = q.get(`SELECT k.id FROM cohort_tasks k JOIN assignment_tasks t ON t.id=k.task_id AND t.tenant_id=k.tenant_id WHERE k.tenant_id=? AND k.cohort_key=? AND k.metric=? AND t.status IN ('open','in_progress','handed_over') LIMIT 1`, tenant, c.key, metric.key);
    if (dup) throw new HttpError(409, 'An observation task for this cohort and metric is already open (' + dup.id + ').');
    const ts = now(), day = ts.slice(0, 10) + 'T00:00:00.000Z';
    if (q.get('SELECT COUNT(*) AS n FROM cohort_tasks WHERE tenant_id=?', tenant).n >= CAPS.tasks()) throw new HttpError(429, `This workspace has reached its limit of cohort observation tasks (${CAPS.tasks()}).`);
    if (q.get('SELECT COUNT(*) AS n FROM cohort_tasks WHERE tenant_id=? AND created_by=? AND created_at>=?', tenant, user.id, day).n >= CAPS.userDay()) throw new HttpError(429, `You have reached your daily limit of observation tasks (${CAPS.userDay()}). Try again tomorrow (UTC).`);
    const title = clean(`Observe ${metric.label}: ${C.cohortLabel(first)}`).slice(0, 160), note = task.text.slice(0, 500);
    const made = A.createTask(tenant, user, { kind: 'other', title, owner: body.owner == null || body.owner === '' ? user.id : body.owner, due_date: body.due_date, note });
    const id = uid('ct');
    q.tx(() => {
      q.run('INSERT INTO cohort_tasks VALUES(?,?,?,?,?,?,?,?,?,?,?)', id, tenant, c.key, C.cohortLabel(first), metric.key, made.id, s.min_n, s.n_known, task.code, user.id, ts);
      audit.log(tenant, user.id, 'cohortcoverage.task_created', 'cohort', cohortId(tenant, c.key), { metric: metric.key, task_id: made.id, n_known: s.n_known, n_peers: s.n_peers, min_n: s.min_n, template: task.code });
    });
    return { ok: true, id, task_id: made.id, cohort_id: body.cohort_id, metric: metric.key, template_code: task.code, title, note, due_known: made.due_known, status: 'open' };
  });
}
module.exports = { register, ensure, METRICS, NOT_SHOWN, MISSING, PERMS: { sporting_director: ['cohortcoverage.view', 'cohortcoverage.write'], analyst: ['cohortcoverage.view', 'cohortcoverage.write'], admin: ['cohortcoverage.view'], head_coach: ['cohortcoverage.view'] } };
