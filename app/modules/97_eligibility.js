'use strict';
// Eligibility: the data side of the shared rule in lib/eligibility.js, plus the append-only exception record.
// An exception is a club decision to accept a player who FAILS one brief criterion (for example a player slightly over the age limit). It records the criterion,
// who approved it (typed by a person) and why, and who entered it. It never changes the filters, the criterion result or any score: the failure stays visible and the
// exception is shown beside it. A later row with status "withdrawn" ends an exception; nothing is updated or deleted (database triggers). Permission: the existing decision.write.
const { q, migrate } = require('../lib/db'); const { uid, now, HttpError } = require('../lib/util'); const audit = require('../lib/audit'); const auth = require('../lib/auth');
const E = require('../lib/eligibility');

migrate('eligibility_001', `
CREATE TABLE eligibility_exceptions (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, brief_id TEXT NOT NULL, player_id TEXT NOT NULL, criterion TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('granted','withdrawn')),
  approved_by TEXT NOT NULL, reason TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL, is_synthetic INTEGER NOT NULL DEFAULT 0);
CREATE INDEX eligibility_exceptions_t ON eligibility_exceptions(tenant_id, brief_id, player_id);
CREATE TRIGGER eligibility_exceptions_no_update BEFORE UPDATE ON eligibility_exceptions BEGIN SELECT RAISE(ABORT, 'eligibility_exceptions is append-only'); END;
CREATE TRIGGER eligibility_exceptions_no_delete BEFORE DELETE ON eligibility_exceptions BEGIN SELECT RAISE(ABORT, 'eligibility_exceptions is append-only'); END;
`);
const PERMS = {}; // no new permissions: writing uses decision.write, reading uses decision.view (both in lib/auth.js)
const CRITERIA = ['role', 'style', 'age_min', 'age_max', 'wage_ceiling_eur', 'budget_eur'];
const cap = (name, def) => { const v = parseInt(process.env['PYTHIA_CAP_' + name], 10); return Number.isInteger(v) && v >= 0 ? v : def; };
const CAPS = { rows: () => cap('ELIGIBILITY_EXCEPTIONS', 2000), perPlayer: () => cap('ELIGIBILITY_EXCEPTIONS_PER_PLAYER', 20), userDay: () => cap('ELIGIBILITY_EXCEPTIONS_USER_DAY', 50), text: 500 };
const clean = (v) => String(v == null ? '' : v).normalize('NFC').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').trim();

const decisionsOf = (tenant, briefId, playerId) => q.all('SELECT id,state,ts,reason,owner,actor,reopens_id FROM decisions WHERE tenant_id=? AND brief_id=? AND player_id=? ORDER BY ts, rowid', tenant, briefId, playerId);
// The one place the rule is applied to stored rows. Every view calls this (or eligibilityMany).
// asOf (optional ISO timestamp, inclusive): evaluate the decision log as it stood then (a pack passes its creation time; see E.TIE_BREAK). The funnel row keeps only its CURRENT stage
// (it is updated in place, not append-only), so stage_as_of_exact is false when the row changed after asOf: the stage is then only the current one and is used for the conflict flag alone.
function eligibilityFor(tenant, briefId, playerId, asOf) {
  const f = q.get('SELECT stage, updated_at FROM funnel WHERE tenant_id=? AND brief_id=? AND player_id=?', tenant, briefId, playerId);
  return { ...E.currentEligibility({ stage: f ? f.stage : null, decisions: decisionsOf(tenant, briefId, playerId), asOf }), stage_as_of_exact: !(asOf && f && String(f.updated_at) > String(asOf)) };
}
const exceptionRows = (tenant, briefId, playerId) => q.all('SELECT id,criterion,status,approved_by,reason,created_by,created_at FROM eligibility_exceptions WHERE tenant_id=? AND brief_id=? AND player_id=? ORDER BY created_at, rowid', tenant, briefId, playerId);
const activeExceptionsFor = (tenant, briefId, playerId, asOf) => E.activeExceptions(exceptionRows(tenant, briefId, playerId).filter(r => !asOf || String(r.created_at) <= String(asOf)));

function register(router) {
  router.get('/briefs/:id/exceptions', 'decision.view', ({ tenant, user, params, query }) => {
    if (!q.get('SELECT 1 AS x FROM briefs WHERE id=? AND tenant_id=?', params.id, tenant)) throw new HttpError(404, 'Brief not found');
    const see = auth.can(user, 'player.view'), pid = query && query.player_id ? String(query.player_id) : null;
    const rows = q.all(`SELECT * FROM eligibility_exceptions WHERE tenant_id=? AND brief_id=?${pid ? ' AND player_id=?' : ''} ORDER BY created_at DESC, rowid DESC LIMIT 500`, ...[tenant, params.id, ...(pid ? [pid] : [])]);
    return { criteria: CRITERIA, note: 'An exception never changes a criterion result. The failure stays visible and the exception is shown beside it.', rows: rows.map(r => ({ ...r, is_synthetic: !!r.is_synthetic, player_id: see ? r.player_id : auth.aliasId(tenant, r.player_id), approved_by: see ? r.approved_by : null, reason: see ? r.reason : null, text_withheld: !see })) };
  });
  router.post('/briefs/:id/exceptions', 'decision.write', ({ tenant, user, params, body }) => {
    body = body || {};
    if (!q.get('SELECT 1 AS x FROM briefs WHERE id=? AND tenant_id=?', params.id, tenant)) throw new HttpError(404, 'Brief not found');
    if (typeof body.player_id !== 'string' || !q.get('SELECT 1 AS x FROM funnel WHERE tenant_id=? AND brief_id=? AND player_id=?', tenant, params.id, body.player_id)) throw new HttpError(422, 'player_id must be a player on this brief\'s funnel');
    if (!CRITERIA.includes(body.criterion)) throw new HttpError(422, 'criterion must be one of ' + CRITERIA.join(', '));
    const status = body.status == null ? 'granted' : body.status; if (!['granted', 'withdrawn'].includes(status)) throw new HttpError(422, 'status must be granted or withdrawn');
    const approved = clean(body.approved_by), reason = clean(body.reason);
    if (!approved) throw new HttpError(422, 'approved_by is required: the name of the person at the club who approved the exception'); if (approved.length > 120) throw new HttpError(422, 'approved_by must be at most 120 characters');
    if (!reason) throw new HttpError(422, 'reason is required: why the club accepts this exception'); if (reason.length > CAPS.text) throw new HttpError(422, `reason must be at most ${CAPS.text} characters`);
    const id = uid('exc'), ts = now(); let out;
    q.tx(() => {
      if (status === 'withdrawn' && !activeExceptionsFor(tenant, params.id, body.player_id).some(e => e.criterion === body.criterion)) throw new HttpError(409, 'There is no active exception for this criterion to withdraw');
      if (q.get('SELECT COUNT(*) AS n FROM eligibility_exceptions WHERE tenant_id=?', tenant).n >= CAPS.rows()) throw new HttpError(429, `This workspace has reached its limit of exception records (${CAPS.rows()}).`);
      if (q.get('SELECT COUNT(*) AS n FROM eligibility_exceptions WHERE tenant_id=? AND brief_id=? AND player_id=?', tenant, params.id, body.player_id).n >= CAPS.perPlayer()) throw new HttpError(429, `This player has reached the limit of exception records for this brief (${CAPS.perPlayer()}).`);
      if (q.get('SELECT COUNT(*) AS n FROM eligibility_exceptions WHERE tenant_id=? AND created_by=? AND created_at>=?', tenant, user.id, ts.slice(0, 10) + 'T00:00:00.000Z').n >= CAPS.userDay()) throw new HttpError(429, `You have reached your daily limit of exception records (${CAPS.userDay()}).`);
      q.run('INSERT INTO eligibility_exceptions(id,tenant_id,brief_id,player_id,criterion,status,approved_by,reason,created_by,created_at,is_synthetic) VALUES(?,?,?,?,?,?,?,?,?,?,0)', id, tenant, params.id, body.player_id, body.criterion, status, approved, reason, user.id, ts);
      audit.log(tenant, user.id, 'eligibility.exception_' + status, 'player', body.player_id, { brief: params.id, criterion: body.criterion, approved_by: approved, reason });
      out = { id };
    });
    return { ...out, status, criterion: body.criterion, approved_by: approved, reason, created_by: user.id, created_at: ts };
  });
}
module.exports = { register, PERMS, CRITERIA, eligibilityFor, decisionsOf, activeExceptionsFor, exceptionRows };
