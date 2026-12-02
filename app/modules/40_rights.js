'use strict';
// Rights Register (restricted data not exportable), Identity Resolver (unmatched held), Coverage Auditor, Club-Owned Export, Vortex data.
const auth = require('../lib/auth'); const { q, migrate } = require('../lib/db'); const { uid, now, HttpError } = require('../lib/util'); const audit = require('../lib/audit'); const ELIG = require('./97_eligibility');
migrate('rights_001', `CREATE TABLE identity_queue (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, source_id TEXT NOT NULL, raw_name TEXT NOT NULL, raw_dob TEXT, candidate_player_id TEXT, status TEXT NOT NULL, ts TEXT NOT NULL);`);
function norm(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, ''); }
const fs = require('node:fs'), path = require('node:path');
// Own-squad centre-backs (ids sq_*) are excluded; only CB records are drawn. Names need player.view; minors are initials unless minor.view.
const STAGES_V = ['unassigned', 'long_list', 'shortlist', 'approached', 'negotiating', 'signed', 'rejected'];
function vortexView(tenant, user, briefId) {
  let brief = null;
  if (briefId) { brief = q.get('SELECT id,title FROM briefs WHERE id=? AND tenant_id=?', String(briefId), tenant); if (!brief) throw new HttpError(404, 'Brief not found'); }
  const see = auth.can(user, 'player.view');
  const players = q.all("SELECT p.id,p.name,p.position,p.minor,c.name AS club FROM players p LEFT JOIN clubs c ON c.id=p.club_id WHERE p.tenant_id=? AND p.position='CB' AND p.id NOT LIKE 'sq\\_%' ESCAPE '\\' ORDER BY p.id", tenant);
  const fr = brief ? q.all('SELECT player_id,stage,owner,brief_id FROM funnel WHERE tenant_id=? AND brief_id=?', tenant, brief.id) : q.all('SELECT player_id,stage,owner,brief_id FROM funnel WHERE tenant_id=?', tenant);
  const fun = Object.fromEntries(fr.map(f => [f.player_id, f]));
  const cols = q.all('PRAGMA table_info(decisions)').map(c => c.name), hasReview = cols.includes('review_date');
  const dots = players.map(p => ({ id: see ? p.id : auth.aliasId(tenant, p.id), name: see ? auth.playerName(user, p) : null, stage: fun[p.id] ? fun[p.id].stage : 'unassigned' }));
  const short = players.filter(p => fun[p.id] && fun[p.id].stage === 'shortlist');
  const rows = !see ? [] : short.map(p => {
    const d = q.get(`SELECT state,ts,reason${hasReview ? ',review_date' : ''} FROM decisions WHERE tenant_id=?${brief ? ' AND brief_id=?' : ''} AND player_id=? ORDER BY ts DESC, rowid DESC LIMIT 1`, ...[tenant, ...(brief ? [brief.id] : []), p.id]);
    const el = ELIG.eligibilityFor(tenant, fun[p.id].brief_id, p.id); // the shared eligibility rule: a stage of shortlist is not the same as an active target
    return { id: p.id, name: auth.playerName(user, p), initials_only: auth.isMinor(p) && !auth.can(user, 'minor.view'), club: p.club || null, position: p.position || null, stage: 'shortlist', owner: fun[p.id].owner || null,
      eligibility: { state: el.state, active: el.active, reason_code: el.reason_code, since: el.since, stage_conflict: el.stage_conflict },
      next_action: d && d.review_date ? { kind: 'review', date: d.review_date } : null, last_decision: d ? { state: d.state, ts: d.ts, reason: d.reason || null } : null };
  });
  return { is_synthetic: true, stages: STAGES_V, dots,
    scope: { position: 'CB', own_squad_excluded: true, brief: brief ? { id: brief.id, title: brief.title } : null },
    shortlist: { count: short.length, names_hidden: !see, rows, not_active_count: short.filter(p => !ELIG.eligibilityFor(tenant, fun[p.id].brief_id, p.id).active).length } };
}
function register(router) {
  // Reference registry of REAL data sources researched on 2 Dec 2026 (not workspace data, not synthetic). Read-only.
  router.get('/registry', 'rights.view', () => {
    const f = path.join(__dirname, '..', 'seed', 'sources_registry.json');
    const rows = JSON.parse(fs.readFileSync(f, 'utf8'));
    return { checked_on: '2026-12-02', note: 'Terms were read only where the page could be opened; everything else is unknown. Cyprus coverage "confirmed" means fixtures/competition data seen, not events, video or tracking.', rows };
  });
  router.get('/sources', 'rights.view', ({ tenant }) => q.all('SELECT * FROM sources WHERE tenant_id=?', tenant));
  router.post('/sources', 'rights.manage', ({ tenant, user, body }) => {
    if (!body.name || !body.kind) throw new HttpError(400, 'name and kind required');
    const id = uid('s'); // Unknown licence terms default to NOT exportable.
    q.run('INSERT INTO sources VALUES(?,?,?,?,?,?,?,?,?)', id, tenant, body.name, body.kind, body.licence_type || 'unknown', body.commercial_use || 'unknown', body.export_allowed === true ? 1 : 0, body.renewal_date || null, body.notes || null);
    audit.log(tenant, user.id, 'source.add', 'source', id, { name: body.name }); return { id };
  });
  router.del('/sources/:id', 'rights.manage', ({ tenant, user, params }) => { q.run('DELETE FROM sources WHERE id=? AND tenant_id=?', params.id, tenant); audit.log(tenant, user.id, 'source.delete', 'source', params.id, {}); return { ok: true }; });
  router.post('/identity/resolve', 'pool.edit', ({ tenant, user, body }) => {
    const out = [];
    for (const r of body.records || []) {
      const c = q.all("SELECT id,name,dob FROM players WHERE tenant_id=?", tenant).filter(p => norm(p.name) === norm(r.name) && (!r.dob || p.dob === r.dob));
      const status = c.length === 1 ? 'matched' : 'held';
      q.run('INSERT INTO identity_queue VALUES(?,?,?,?,?,?,?,?)', uid('iq'), tenant, r.source_id || 'unknown', r.name, r.dob || null, c.length === 1 ? c[0].id : null, status, now());
      out.push({ name: r.name, status, player_id: c.length === 1 ? c[0].id : null, reason: c.length === 0 ? 'no candidate' : c.length > 1 ? 'ambiguous: multiple candidates' : null });
    }
    audit.log(tenant, user.id, 'identity.resolve', 'batch', null, { n: out.length, held: out.filter(o => o.status === 'held').length }); return out;
  });
  router.get('/identity/held', 'pool.view', ({ tenant }) => q.all("SELECT * FROM identity_queue WHERE tenant_id=? AND status='held'", tenant));
  router.get('/coverage', 'pool.view', ({ tenant }) => {
    const rows = q.all("SELECT k.id, k.name, COUNT(DISTINCT p.id) AS players, SUM(CASE WHEN ps.minutes>=900 THEN 1 ELSE 0 END) AS with_900 FROM competitions k LEFT JOIN player_seasons ps ON ps.competition_id=k.id AND ps.tenant_id=k.tenant_id LEFT JOIN players p ON p.id=ps.player_id WHERE k.tenant_id=? GROUP BY k.id", tenant);
    return { is_synthetic: true, note: 'Coverage of the synthetic dataset only. Real Cyprus event-level coverage is unconfirmed.', not_coverage: 'A listed supplier, a source in the register or an enabled connector is neither verified coverage nor permission for footage. Imported fixtures per season and stage, and the availability of result, lineup, minutes, events and film, are on the Data Feeds page (GET /api/open/reconciliation).', rows };
  });
  router.get('/export/players', 'export', ({ tenant, user }) => {
    const restricted = q.all('SELECT name FROM sources WHERE tenant_id=? AND export_allowed=0', tenant).map(s => s.name);
    const rows = q.all("SELECT p.id,p.name,p.dob,p.position,ps.season,ps.minutes,ps.m_av90,ps.source_id FROM players p JOIN player_seasons ps ON ps.player_id=p.id WHERE p.tenant_id=? AND ps.source_id IN (SELECT id FROM sources WHERE tenant_id=? AND export_allowed=1)", tenant, tenant);
    audit.log(tenant, user.id, 'export.players', 'export', null, { rows: rows.length, withheld_sources: restricted });
    return { is_synthetic: true, exported_rows: rows.length, withheld_sources: restricted, withheld_note: 'Rows from sources whose licence does not allow export are excluded. Synthetic sample data: not real players.', rows };
  });
  // Vortex: one dot per real record in the DB, positioned by funnel stage. ?brief=ID limits the stage to that brief's funnel and adds the named shortlist.
  router.get('/vortex', 'pool.view', ({ tenant, user, query }) => vortexView(tenant, user, query && query.brief));
}
module.exports = { register, vortexView };
