'use strict';
// Brief Builder (lock + versioning), Sealed Club List, Funnel Tracker, Decision Log.
const { checkDealSpec } = require('../lib/deal'); const ELIG = require('./97_eligibility'); const auth = require('../lib/auth'); const A = require('./87_assignments'); const { q, migrate } = require('../lib/db'); const { uid, now, sha256, HttpError } = require('../lib/util'); const audit = require('../lib/audit');
migrate('briefs_001', `
CREATE TABLE briefs (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, title TEXT NOT NULL, role TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE brief_versions (id TEXT PRIMARY KEY, brief_id TEXT NOT NULL, tenant_id TEXT NOT NULL, version INTEGER NOT NULL, spec TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft', locked_at TEXT, lock_hash TEXT, created_at TEXT NOT NULL);
CREATE TABLE club_lists (id TEXT PRIMARY KEY, brief_id TEXT NOT NULL, tenant_id TEXT NOT NULL, clubs TEXT NOT NULL, sealed_at TEXT NOT NULL, seal_hash TEXT NOT NULL, sealed_by TEXT NOT NULL);
CREATE TABLE funnel (id TEXT PRIMARY KEY, brief_id TEXT NOT NULL, tenant_id TEXT NOT NULL, player_id TEXT NOT NULL, stage TEXT NOT NULL, owner TEXT, updated_at TEXT NOT NULL, UNIQUE(brief_id, player_id));
CREATE TABLE decisions (id TEXT PRIMARY KEY, brief_id TEXT NOT NULL, tenant_id TEXT NOT NULL, player_id TEXT NOT NULL, state TEXT NOT NULL, reason TEXT, actor TEXT NOT NULL, ts TEXT NOT NULL);
`);
// Decision log v2: reopening, evidence reference, objection and review date; append-only (see briefs_003 triggers).
migrate('briefs_002', `
ALTER TABLE decisions ADD COLUMN owner TEXT;
ALTER TABLE decisions ADD COLUMN objection TEXT;
ALTER TABLE decisions ADD COLUMN review_date TEXT;
ALTER TABLE decisions ADD COLUMN evidence_kind TEXT;
ALTER TABLE decisions ADD COLUMN evidence_ref TEXT;
ALTER TABLE decisions ADD COLUMN reopens_id TEXT;
ALTER TABLE decisions ADD COLUMN is_synthetic INTEGER NOT NULL DEFAULT 0;
`);
const SYN = 'Synthetic sample';
// One-off repair of the seeded sample rows (synthetic tenants only), run before the append-only triggers exist.
// A reopening must FOLLOW the rejection it resolves (R4-4): never earlier than it, whatever the sample date.
const reopenTs = (rejTs) => { const fixed = '2026-11-26T10:00:00.000Z'; return String(rejTs) < fixed ? fixed : new Date(Date.parse(rejTs) + 3600000).toISOString(); };
function backfillSample() {
  const rows = q.all("SELECT d.* FROM decisions d JOIN tenants t ON t.id=d.tenant_id WHERE t.is_synthetic=1 AND d.state='recommended' AND (d.reason IS NULL OR d.reason='') AND d.evidence_ref IS NULL");
  for (const d of rows) {
    const clip = q.get('SELECT id FROM clips WHERE tenant_id=? AND player_id=? ORDER BY id LIMIT 1', d.tenant_id, d.player_id);
    q.run('UPDATE decisions SET reason=?, evidence_kind=?, evidence_ref=?, is_synthetic=1 WHERE id=?', SYN + ': recommended to the shortlist as a worked example of the log; not a real scouting judgement.', clip ? 'clip' : 'player', clip ? clip.id : d.player_id, d.id);
  }
  // A rejected player still sitting in an active stage with no reopening gets a labelled sample reopening, so the log explains the stage.
  for (const d of q.all("SELECT d.* FROM decisions d JOIN tenants t ON t.id=d.tenant_id WHERE t.is_synthetic=1 AND d.state='rejected'")) {
    const last = q.get('SELECT state FROM decisions WHERE brief_id=? AND player_id=? ORDER BY ts DESC, rowid DESC LIMIT 1', d.brief_id, d.player_id);
    const f = q.get('SELECT stage, owner FROM funnel WHERE brief_id=? AND player_id=?', d.brief_id, d.player_id);
    if (last && last.state === 'rejected' && f && f.stage !== 'rejected') q.run('INSERT INTO decisions(id,brief_id,tenant_id,player_id,state,reason,actor,ts,owner,reopens_id,is_synthetic) VALUES(?,?,?,?,?,?,?,?,?,?,1)', uid('d'), d.brief_id, d.tenant_id, d.player_id, 'reopened', SYN + ': negotiations resumed after the wage position was revisited; example of a dated reopening.', 'u_sd', reopenTs(d.ts), f.owner || 'u_sd', d.id);
  }
}
try { q.tx(backfillSample); } catch (e) { console.warn('briefs backfill skipped:', e.message); }
migrate('briefs_003', `
CREATE TRIGGER decisions_no_update BEFORE UPDATE ON decisions BEGIN SELECT RAISE(ABORT, 'decisions is append-only'); END;
CREATE TRIGGER decisions_no_delete BEFORE DELETE ON decisions BEGIN SELECT RAISE(ABORT, 'decisions is append-only'); END;
`);
const STAGES = ['long_list', 'shortlist', 'approached', 'negotiating', 'signed', 'rejected'];
const DECISIONS = ['shown', 'recommended', 'approached', 'signed', 'rejected', 'reopened'];
const EVIDENCE_KINDS = ['player', 'clip', 'source', 'upload'];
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
  checkDealSpec(spec); // deal_type purchase|loan and the loan fields (unset stays unknown)
}
const text = (v, max, name) => { const t = v == null ? '' : String(v).trim(); if (t.length > max) throw new HttpError(422, `${name} is longer than ${max} characters`); return t || null; };
const lastDecision = (brief, tenant, player) => q.get('SELECT * FROM decisions WHERE brief_id=? AND tenant_id=? AND player_id=? ORDER BY ts DESC, rowid DESC LIMIT 1', brief, tenant, player);
function setStage(brief, tenant, player, stage, owner) {
  const ex = q.get('SELECT id FROM funnel WHERE brief_id=? AND player_id=?', brief, player);
  if (ex) q.run('UPDATE funnel SET stage=?, owner=?, updated_at=? WHERE id=?', stage, owner, now(), ex.id);
  else q.run('INSERT INTO funnel VALUES(?,?,?,?,?,?,?)', uid('f'), brief, tenant, player, stage, owner, now());
}
// Compares the current funnel stage with the latest club decision. "conflict" means the two disagree and the log has no reopening to explain it.
function reconcile(stage, d) {
  if (!d) return 'no_decision';
  if (d.state === 'rejected' && stage !== 'rejected') return 'conflict';
  if (stage === 'rejected' && d.state !== 'rejected') return 'conflict';
  return 'ok';
}
// Staff name and role come from the workspace user row; the evidence reference is resolved so the log shows what it points at.
function decisionView(tenant, d) {
  const u = q.get('SELECT name, role FROM users WHERE id=? AND tenant_id=?', d.actor, tenant);
  let evidence = null;
  if (d.evidence_kind) { const r = A.resolveRef(tenant, d.evidence_kind, d.evidence_ref), hide = r && r.rights && r.rights.restricted && !r.rights.allowed; evidence = { kind: d.evidence_kind, ref_id: d.evidence_ref, exists: !!r, label: r && !hide ? r.label : null, label_withheld: !!hide }; }
  return { ...d, is_synthetic: !!d.is_synthetic, actor_name: u ? u.name : null, actor_role: u ? u.role : null, evidence };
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
    const id = uid('b'), spec = { role: body.role || 'CB', style: body.style || null, age_min: body.age_min ?? null, age_max: body.age_max ?? null, budget_eur: body.budget_eur ?? null, wage_ceiling_eur: body.wage_ceiling_eur ?? null, deal_type: body.deal_type ?? null, proposed_fee_eur: body.proposed_fee_eur ?? null, at_ceiling_scenario: body.at_ceiling_scenario ?? null, loan_fee_eur: body.loan_fee_eur ?? null, loan_months: body.loan_months ?? null, wage_share_pct: body.wage_share_pct ?? null, contract_years: body.contract_years ?? null, success_target: body.success_target || null, notes: body.notes || '' };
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
    const rows = q.all('SELECT f.*, p.name, p.minor FROM funnel f JOIN players p ON p.id=f.player_id WHERE f.brief_id=? AND f.tenant_id=?', params.id, tenant).map(r => {
      const d = lastDecision(params.id, tenant, r.player_id), ld = d && decisionView(tenant, d);
      const el = ELIG.eligibilityFor(tenant, params.id, r.player_id); // the shared eligibility rule (lib/eligibility.js)
      return { ...r, name: auth.playerName(user, r), minor: undefined, latest_decision: ld, reconciliation: reconcile(r.stage, d), eligibility: { state: el.state, active: el.active, reason_code: el.reason_code, since: el.since, stage_conflict: el.stage_conflict, reopening: el.reopening, rejection: el.rejection } };
    });
    return { stages: STAGES, can: { move: auth.can(user, 'pool.edit'), decide: auth.can(user, 'decision.write'), view_decisions: auth.can(user, 'decision.view') }, rows, counts: Object.fromEntries(STAGES.map(s => [s, rows.filter(r => r.stage === s).length])), eligibility_counts: Object.fromEntries(['active_target', 'reopened', 'rejected', 'unknown'].map(k => [k, rows.filter(r => r.eligibility.state === k).length])) };
  });
  router.post('/briefs/:id/funnel', 'pool.edit', ({ tenant, user, params, body }) => {
    must(params.id, tenant);
    if (!STAGES.includes(body.stage)) throw new HttpError(400, 'bad stage');
    if (!body.owner) throw new HttpError(422, 'Every stage needs a named owner');
    if (!q.get('SELECT 1 AS x FROM players WHERE id=? AND tenant_id=?', body.player_id, tenant)) throw new HttpError(404, 'player not found');
    const last = ELIG.eligibilityFor(tenant, params.id, body.player_id).reason_code === 'rejected_not_reopened' ? { state: 'rejected' } : null; // shared rule: the latest rejection or reopening decides
    if (last && last.state === 'rejected' && body.stage !== 'rejected') throw new HttpError(409, 'This player was rejected. Record a reopening (owner and reason) in the decision log before moving the player out of rejected.', { code: 'reopen_required' });
    q.tx(() => { setStage(params.id, tenant, body.player_id, body.stage, body.owner);
      audit.log(tenant, user.id, 'funnel.move', 'player', body.player_id, { brief: params.id, stage: body.stage, owner: body.owner }); });
    return { ok: true };
  });
  router.post('/briefs/:id/decisions', 'decision.write', ({ tenant, user, params, body }) => {
    must(params.id, tenant); body = body || {};
    if (!q.get('SELECT 1 AS x FROM players WHERE id=? AND tenant_id=?', body.player_id, tenant)) throw new HttpError(404, 'Player not found');
    if (!DECISIONS.includes(body.state)) throw new HttpError(400, 'bad state');
    const reason = text(body.reason, 500, 'reason'), objection = text(body.objection, 500, 'objection'), owner = text(body.owner, 80, 'owner');
    let review = body.review_date == null || body.review_date === '' ? null : body.review_date;
    if (review != null && !A.validDate(review)) throw new HttpError(422, 'review_date must be a real date as YYYY-MM-DD');
    let ek = null, er = null, reopens = null, stage = null;
    if (body.state === 'rejected' && !reason) throw new HttpError(422, 'A rejection needs a reason');
    if (body.state === 'recommended') {
      if (!reason) throw new HttpError(422, 'A recommendation needs one reason');
      ek = body.evidence_kind; er = typeof body.evidence_ref === 'string' ? body.evidence_ref.trim() : '';
      if (!EVIDENCE_KINDS.includes(ek) || !er) throw new HttpError(422, 'A recommendation needs one evidence reference (kind: ' + EVIDENCE_KINDS.join(', ') + ')');
      if (!A.resolveRef(tenant, ek, er)) throw new HttpError(422, 'Evidence must reference an existing row of this workspace (player, clip, source or upload)');
    }
    if (body.state === 'reopened') {
      const last = lastDecision(params.id, tenant, body.player_id);
      if (!last || last.state !== 'rejected') throw new HttpError(409, 'Only a player whose latest decision is a rejection can be reopened');
      if (!reason) throw new HttpError(422, 'A reopening needs a reason');
      if (!owner) throw new HttpError(422, 'A reopening needs a named owner');
      stage = body.stage || 'shortlist'; if (!STAGES.includes(stage) || stage === 'rejected') throw new HttpError(422, 'stage must be one of ' + STAGES.filter(s => s !== 'rejected').join(', '));
      reopens = last.id;
    }
    const id = uid('d');
    q.tx(() => {
      q.run('INSERT INTO decisions(id,brief_id,tenant_id,player_id,state,reason,actor,ts,owner,objection,review_date,evidence_kind,evidence_ref,reopens_id,is_synthetic) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,0)', id, params.id, tenant, body.player_id, body.state, reason, user.id, now(), owner, objection, review, ek, er, reopens);
      // The funnel follows the log: a rejection moves the player to rejected, a reopening moves the player to the stated stage under the stated owner.
      if (body.state === 'rejected') { const f = q.get('SELECT owner FROM funnel WHERE brief_id=? AND player_id=?', params.id, body.player_id); setStage(params.id, tenant, body.player_id, 'rejected', (f && f.owner) || user.id); }
      if (body.state === 'reopened') setStage(params.id, tenant, body.player_id, stage, owner);
      audit.log(tenant, user.id, 'decision.' + body.state, 'player', body.player_id, { brief: params.id, reason, owner, objection, review_date: review, evidence_kind: ek, evidence_ref: er, reopens, stage });
    });
    return { id };
  });
  router.get('/briefs/:id/decisions', 'decision.view', ({ tenant, user, params }) => { must(params.id, tenant); return q.all('SELECT d.*, p.name, p.minor AS p_minor FROM decisions d JOIN players p ON p.id=d.player_id WHERE d.brief_id=? AND d.tenant_id=? ORDER BY d.ts DESC, d.rowid DESC', params.id, tenant).map(d => { const v = decisionView(tenant, d); v.name = auth.playerName(user, { name: d.name, minor: d.p_minor }); delete v.p_minor; return v; }); });
  router.get('/audit', 'ledger.view', ({ tenant }) => ({ verify: audit.verify(tenant), events: q.all('SELECT seq,ts,actor,action,entity,entity_id,hash FROM audit WHERE tenant_id=? ORDER BY seq DESC LIMIT 100', tenant) }));
}
module.exports = { register, TARGETS };
