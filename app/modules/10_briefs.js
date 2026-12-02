'use strict';
// Brief Builder (lock + versioning), Sealed Club List, Funnel Tracker, Decision Log.
const auth = require('../lib/auth'); const { q, migrate } = require('../lib/db'); const { uid, now, sha256, HttpError } = require('../lib/util'); const audit = require('../lib/audit');
migrate('briefs_001', `
CREATE TABLE briefs (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, title TEXT NOT NULL, role TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE brief_versions (id TEXT PRIMARY KEY, brief_id TEXT NOT NULL, tenant_id TEXT NOT NULL, version INTEGER NOT NULL, spec TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft', locked_at TEXT, lock_hash TEXT, created_at TEXT NOT NULL);
CREATE TABLE club_lists (id TEXT PRIMARY KEY, brief_id TEXT NOT NULL, tenant_id TEXT NOT NULL, clubs TEXT NOT NULL, sealed_at TEXT NOT NULL, seal_hash TEXT NOT NULL, sealed_by TEXT NOT NULL);
CREATE TABLE funnel (id TEXT PRIMARY KEY, brief_id TEXT NOT NULL, tenant_id TEXT NOT NULL, player_id TEXT NOT NULL, stage TEXT NOT NULL, owner TEXT, updated_at TEXT NOT NULL, UNIQUE(brief_id, player_id));
CREATE TABLE decisions (id TEXT PRIMARY KEY, brief_id TEXT NOT NULL, tenant_id TEXT NOT NULL, player_id TEXT NOT NULL, state TEXT NOT NULL, reason TEXT, actor TEXT NOT NULL, ts TEXT NOT NULL);
`);
const STAGES = ['long_list', 'shortlist', 'approached', 'negotiating', 'signed', 'rejected'];
const DECISIONS = ['shown', 'recommended', 'approached', 'signed', 'rejected'];
const TARGETS = { A: { label: '450 min within 180 days', minutes: 450, days: 180 }, B: { label: '900 min within 12 months', minutes: 900, days: 365 } };
function latest(brief, tenant) { return q.get('SELECT * FROM brief_versions WHERE brief_id=? AND tenant_id=? ORDER BY version DESC LIMIT 1', brief, tenant); }
const b_id = (p) => p.id;
// Range checks on brief fields. null/undefined means "not set" and is allowed (unknown is not zero).
function checkSpec(spec) {
  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
  for (const k of ['budget_eur', 'wage_ceiling_eur', 'age_min', 'age_max']) if (spec[k] != null && !isNum(spec[k])) throw new HttpError(422, `${k} must be a number`);
  if (spec.budget_eur != null && spec.budget_eur < 0) throw new HttpError(422, 'budget_eur cannot be below 0');
  if (spec.wage_ceiling_eur != null && spec.wage_ceiling_eur < 0) throw new HttpError(422, 'wage_ceiling_eur cannot be below 0');
  if (spec.age_max != null && (spec.age_max < 0 || spec.age_max > 60)) throw new HttpError(422, 'age_max must be between 0 and 60');
  if (spec.age_min != null && (spec.age_min < 0 || spec.age_min > 60)) throw new HttpError(422, 'age_min must be between 0 and 60');
  if (spec.age_min != null && spec.age_max != null && spec.age_min > spec.age_max) throw new HttpError(422, 'age_min cannot be above age_max');
}
function must(id, tenant) { const b = q.get('SELECT * FROM briefs WHERE id=? AND tenant_id=?', id, tenant); if (!b) throw new HttpError(404, 'Brief not found'); return b; }
function view(b, tenant) {
  const v = q.all('SELECT id,version,status,locked_at,lock_hash,spec,created_at FROM brief_versions WHERE brief_id=? ORDER BY version', b.id).map(x => ({ ...x, spec: JSON.parse(x.spec) }));
  return { ...b, versions: v, current: v[v.length - 1], club_list: q.get('SELECT id,sealed_at,seal_hash,sealed_by,clubs FROM club_lists WHERE brief_id=? ORDER BY sealed_at DESC LIMIT 1', b.id) };
}
function register(router) {
  router.get('/targets', null, () => TARGETS);
  router.get('/briefs', 'pool.view', ({ tenant }) => q.all('SELECT * FROM briefs WHERE tenant_id=? ORDER BY created_at DESC', tenant).map(b => view(b, tenant)));
  router.get('/briefs/:id', 'pool.view', ({ tenant, params }) => view(must(params.id, tenant), tenant));
  router.post('/briefs', 'brief.write', ({ tenant, user, body }) => {
    if (!body.title) throw new HttpError(400, 'title required');
    const id = uid('b'), spec = { role: body.role || 'CB', style: body.style || null, age_min: body.age_min ?? null, age_max: body.age_max ?? null, budget_eur: body.budget_eur ?? null, wage_ceiling_eur: body.wage_ceiling_eur ?? null, success_target: body.success_target || null, notes: body.notes || '' };
    checkSpec(spec);
    q.tx(() => { q.run('INSERT INTO briefs VALUES(?,?,?,?,?,?)', id, tenant, body.title, spec.role, user.id, now()); q.run('INSERT INTO brief_versions VALUES(?,?,?,?,?,?,?,?,?)', uid('bv'), id, tenant, 1, JSON.stringify(spec), 'draft', null, null, now()); audit.log(tenant, user.id, 'brief.create', 'brief', id, { title: body.title }); });
    return view(must(id, tenant), tenant);
  });
  // Editing a locked brief creates a new draft version; locked versions are never mutated.
  router.post('/briefs/:id/edit', 'brief.write', ({ tenant, user, params, body }) => {
    const b = must(params.id, tenant), cur = latest(b.id, tenant), spec = { ...JSON.parse(cur.spec), ...(body.spec || {}) };
    checkSpec(spec);
    if (spec.success_target && !TARGETS[spec.success_target]) throw new HttpError(400, 'success_target must be A or B');
    if (cur.status === 'draft') q.run('UPDATE brief_versions SET spec=? WHERE id=?', JSON.stringify(spec), cur.id);
    else q.run('INSERT INTO brief_versions VALUES(?,?,?,?,?,?,?,?,?)', uid('bv'), b.id, tenant, cur.version + 1, JSON.stringify(spec), 'draft', null, null, now());
    audit.log(tenant, user.id, 'brief.edit', 'brief', b.id, { fields: Object.keys(body.spec || {}) });
    return view(b, tenant);
  });
  router.post('/briefs/:id/lock', 'brief.lock', ({ tenant, user, params }) => {
    const b = must(params.id, tenant), cur = latest(b.id, tenant), spec = JSON.parse(cur.spec);
    if (cur.status === 'locked') throw new HttpError(409, 'Already locked');
    const missing = ['success_target', 'budget_eur', 'age_max'].filter(k => spec[k] == null);
    if (missing.length) throw new HttpError(422, 'Cannot lock: unresolved fields', { missing });
    const ts = now(), hash = sha256([b.id, cur.version, cur.spec, ts]);
    q.run("UPDATE brief_versions SET status='locked', locked_at=?, lock_hash=? WHERE id=?", ts, hash, cur.id);
    audit.log(tenant, user.id, 'brief.lock', 'brief', b.id, { version: cur.version, hash });
    return view(b, tenant);
  });
  router.post('/briefs/:id/club-list', 'clublist.seal', ({ tenant, user, params, body }) => {
    const b = must(params.id, tenant), cur = q.get("SELECT * FROM brief_versions WHERE brief_id=? AND status='locked' ORDER BY version DESC LIMIT 1", b_id(params));
    if (!cur) throw new HttpError(409, 'Lock the brief before sealing the club list');
    if (!Array.isArray(body.clubs) || !body.clubs.length) throw new HttpError(400, 'clubs[] required');
    const clubs = [...new Set(body.clubs)].sort(), ts = now(), hash = sha256([b.id, cur.version, clubs.join(','), ts]), id = uid('cl');
    q.run('INSERT INTO club_lists VALUES(?,?,?,?,?,?,?)', id, b.id, tenant, JSON.stringify(clubs), ts, hash, user.id);
    audit.log(tenant, user.id, 'clublist.seal', 'brief', b.id, { hash, n: clubs.length, brief_version: cur.version });
    return { id, sealed_at: ts, seal_hash: hash, clubs };
  });
  router.get('/briefs/:id/funnel', 'pool.view', ({ tenant, user, params }) => {
    must(params.id, tenant);
    const rows = q.all('SELECT f.*, p.name FROM funnel f JOIN players p ON p.id=f.player_id WHERE f.brief_id=? AND f.tenant_id=?', params.id, tenant);
    return { stages: STAGES, can: { move: auth.can(user, 'pool.edit') }, rows, counts: Object.fromEntries(STAGES.map(s => [s, rows.filter(r => r.stage === s).length])) };
  });
  router.post('/briefs/:id/funnel', 'pool.edit', ({ tenant, user, params, body }) => {
    must(params.id, tenant);
    if (!STAGES.includes(body.stage)) throw new HttpError(400, 'bad stage');
    if (!body.owner) throw new HttpError(422, 'Every stage needs a named owner');
    if (!q.get('SELECT 1 AS x FROM players WHERE id=? AND tenant_id=?', body.player_id, tenant)) throw new HttpError(404, 'player not found');
    const ex = q.get('SELECT id FROM funnel WHERE brief_id=? AND player_id=?', params.id, body.player_id);
    if (ex) q.run('UPDATE funnel SET stage=?, owner=?, updated_at=? WHERE id=?', body.stage, body.owner, now(), ex.id);
    else q.run('INSERT INTO funnel VALUES(?,?,?,?,?,?,?)', uid('f'), params.id, tenant, body.player_id, body.stage, body.owner, now());
    audit.log(tenant, user.id, 'funnel.move', 'player', body.player_id, { brief: params.id, stage: body.stage, owner: body.owner });
    return { ok: true };
  });
  router.post('/briefs/:id/decisions', 'decision.write', ({ tenant, user, params, body }) => {
    must(params.id, tenant);
    if (!q.get('SELECT 1 AS x FROM players WHERE id=? AND tenant_id=?', body.player_id, tenant)) throw new HttpError(404, 'Player not found');
    if (!DECISIONS.includes(body.state)) throw new HttpError(400, 'bad state');
    if (body.state === 'rejected' && !body.reason) throw new HttpError(422, 'A rejection needs a reason');
    const id = uid('d'); q.run('INSERT INTO decisions VALUES(?,?,?,?,?,?,?,?)', id, params.id, tenant, body.player_id, body.state, body.reason || null, user.id, now());
    audit.log(tenant, user.id, 'decision.' + body.state, 'player', body.player_id, { brief: params.id, reason: body.reason || null });
    return { id };
  });
  router.get('/briefs/:id/decisions', 'decision.view', ({ tenant, params }) => { must(params.id, tenant); return q.all('SELECT d.*, p.name FROM decisions d JOIN players p ON p.id=d.player_id WHERE d.brief_id=? AND d.tenant_id=? ORDER BY ts DESC', params.id, tenant); });
  router.get('/audit', 'ledger.view', ({ tenant }) => ({ verify: audit.verify(tenant), events: q.all('SELECT seq,ts,actor,action,entity,entity_id,hash FROM audit WHERE tenant_id=? ORDER BY seq DESC LIMIT 100', tenant) }));
}
module.exports = { register, TARGETS };
