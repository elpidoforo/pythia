'use strict';
// TOOLS A / 3: Coach Evidence Sheet. Structured observations about a head coach or candidate.
// A criterion is scored only when at least two INDEPENDENT sources exist (distinct source_ref, label not 'unknown');
// otherwise it reads 'insufficient'. There is no automated verdict.
const { q, migrate } = require('../lib/db'); const { uid, now, HttpError } = require('../lib/util'); const audit = require('../lib/audit');
migrate('coachevidence_001', `
CREATE TABLE coach_subjects (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL, is_synthetic INTEGER NOT NULL DEFAULT 0);
CREATE TABLE coach_observations (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, coach_id TEXT NOT NULL, criterion TEXT NOT NULL, observation TEXT NOT NULL, evidence_label TEXT NOT NULL, source_ref TEXT NOT NULL, rating INTEGER, observer TEXT NOT NULL, created_at TEXT NOT NULL, is_synthetic INTEGER NOT NULL DEFAULT 0);
CREATE INDEX coach_obs_c ON coach_observations(tenant_id, coach_id);
`);
const LABELS = ['club-confirmed', 'vendor-described', 'research-method', 'proposed for our product', 'unknown'];
const CRITERIA = [{ key: 'build_up_style', label: 'Build-up style' }, { key: 'pressing', label: 'Pressing' }, { key: 'squad_rotation', label: 'Squad rotation' }, { key: 'youth_minutes', label: 'Youth minutes' }, { key: 'in_game_changes', label: 'In-game changes' }];
const CK = CRITERIA.map(c => c.key), MIN_INDEPENDENT = 2, STRENGTH_CAP = 4;
const NO_VERDICT = 'No automated verdict. This sheet organises evidence for a human decision; it never ranks or recommends a coach.';
const must = (id, tenant) => { const c = q.get('SELECT * FROM coach_subjects WHERE id=? AND tenant_id=?', id, tenant); if (!c) throw new HttpError(404, 'Coach not found'); return c; };
const normRef = (s) => String(s).trim().toLowerCase().replace(/\s+/g, ' ');
// Group observations by independent source; a criterion score is the mean of per-source mean ratings, only with >= 2 sources.
function sheet(c, tenant) {
  const obs = q.all('SELECT * FROM coach_observations WHERE coach_id=? AND tenant_id=? ORDER BY created_at, id', c.id, tenant);
  const criteria = CRITERIA.map(cr => {
    const list = obs.filter(o => o.criterion === cr.key).map(o => ({ ...o, is_synthetic: !!o.is_synthetic }));
    const counting = list.filter(o => o.evidence_label !== 'unknown'), bySrc = new Map();
    for (const o of counting) { const k = normRef(o.source_ref); if (!bySrc.has(k)) bySrc.set(k, []); bySrc.get(k).push(o); }
    const n = bySrc.size, rated = [...bySrc.values()].map(g => g.filter(o => o.rating != null).map(o => o.rating)).filter(r => r.length).map(r => r.reduce((a, b) => a + b, 0) / r.length);
    let score = 'insufficient', reason = null;
    if (n < MIN_INDEPENDENT) reason = `${n} independent source${n === 1 ? '' : 's'}; ${MIN_INDEPENDENT} needed${list.length > counting.length ? ' (observations labelled unknown do not count)' : ''}`;
    else if (rated.length < MIN_INDEPENDENT) reason = `${n} independent sources but only ${rated.length} carry a rating; ${MIN_INDEPENDENT} rated sources needed`;
    else score = +(rated.reduce((a, b) => a + b, 0) / rated.length).toFixed(2);
    return { key: cr.key, label: cr.label, score, insufficient_reason: reason, independent_sources: n, rated_sources: rated.length, evidence_strength: +Math.min(1, n / STRENGTH_CAP).toFixed(2), labels: [...new Set(list.map(o => o.evidence_label))], observations: list };
  });
  return { coach: { id: c.id, name: c.name, kind: c.kind, is_synthetic: !!c.is_synthetic }, is_synthetic: !!c.is_synthetic, criteria, verdict: null, verdict_note: NO_VERDICT, rule: `A score appears only with at least ${MIN_INDEPENDENT} independent sources (distinct source_ref, label not unknown) carrying a 1-5 rating. Strength bar = independent sources / ${STRENGTH_CAP}.` };
}
function insertObs(tenant, actor, coach_id, b, synthetic) {
  if (!CK.includes(b.criterion)) throw new HttpError(422, 'criterion must be one of ' + CK.join(', '));
  if (!b.observation || !String(b.observation).trim()) throw new HttpError(400, 'observation required');
  if (!LABELS.includes(b.evidence_label)) throw new HttpError(422, 'evidence_label must be one of ' + LABELS.join(', '));
  if (!b.source_ref || !String(b.source_ref).trim()) throw new HttpError(422, 'source_ref required: an unsourced observation cannot be checked');
  let rating = null; if (b.rating != null && b.rating !== '') { rating = Number(b.rating); if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new HttpError(422, 'rating must be an integer 1-5 or empty'); }
  const id = uid('co'); q.run('INSERT INTO coach_observations VALUES(?,?,?,?,?,?,?,?,?,?,?)', id, tenant, coach_id, b.criterion, String(b.observation).trim(), b.evidence_label, String(b.source_ref).trim(), rating, actor, now(), synthetic ? 1 : 0);
  audit.log(tenant, actor, 'coach.observe', 'coach', coach_id, { observation: id, criterion: b.criterion, label: b.evidence_label, rated: rating != null }); return id;
}
function seedOnce() {
  if (q.get('SELECT 1 AS x FROM coach_subjects LIMIT 1')) return;
  const T = 't_demo', P = 'proposed for our product';
  for (const [id, n, k] of [['coach_a', 'Coach A (Synthetic sample)', 'candidate'], ['coach_b', 'Coach B (Synthetic sample)', 'candidate']]) { q.run('INSERT INTO coach_subjects VALUES(?,?,?,?,?,?,1)', id, T, n, k, 'system', now()); audit.log(T, 'system', 'coach.create', 'coach', id, { name: n, synthetic: true }); }
  const o = (c, cr, obs, label, src, r) => insertObs(T, 'system', c, { criterion: cr, observation: obs, evidence_label: label, source_ref: src, rating: r }, true);
  o('coach_a', 'build_up_style', 'Builds short from the goalkeeper in the three matches reviewed', P, 'SYN-match-A1', 4); o('coach_a', 'build_up_style', 'Centre-backs split wide with the pivot dropping between them', P, 'SYN-match-A2', 4); o('coach_a', 'build_up_style', 'Described by a placeholder interview as possession-first', 'unknown', 'SYN-interview-A', 5);
  o('coach_a', 'pressing', 'High press triggered by back passes in two reviewed matches', P, 'SYN-match-A1', 3); o('coach_a', 'pressing', 'Press drops to a mid block when leading', P, 'SYN-match-A3', 4);
  o('coach_a', 'youth_minutes', 'Placeholder club record lists academy minutes for the last season', 'club-confirmed', 'SYN-club-record-A', 5);
  o('coach_b', 'build_up_style', 'Goes long to the target forward after goal kicks', P, 'SYN-match-B1', 2); o('coach_b', 'build_up_style', 'Wide centre-backs play direct diagonals', P, 'SYN-match-B2', 3);
  o('coach_b', 'squad_rotation', 'Changed six starters between two consecutive league matches', P, 'SYN-match-B3', 4); o('coach_b', 'squad_rotation', 'Placeholder club record shows a stable first eleven in the last ten matches', 'club-confirmed', 'SYN-club-record-B', 2); o('coach_b', 'squad_rotation', 'Rotation pattern observed in cup rounds', P, 'SYN-match-B4', 4);
  o('coach_b', 'in_game_changes', 'Switched to a back three at half time in one reviewed match', P, 'SYN-match-B2', 4);
}
function register(router) {
  seedOnce();
  router.get('/coach-evidence/meta', 'coach.view', () => ({ criteria: CRITERIA, labels: LABELS, min_independent: MIN_INDEPENDENT, strength_cap: STRENGTH_CAP, verdict_note: NO_VERDICT }));
  router.get('/coach-evidence/compare', 'coach.view', ({ tenant, query }) => {
    if (!query.a || !query.b) throw new HttpError(400, 'a and b coach ids required');
    return { a: sheet(must(query.a, tenant), tenant), b: sheet(must(query.b, tenant), tenant), verdict: null, verdict_note: NO_VERDICT };
  });
  router.get('/coach-evidence', 'coach.view', ({ tenant }) => q.all('SELECT * FROM coach_subjects WHERE tenant_id=? ORDER BY created_at, id', tenant).map(c => { const s = sheet(c, tenant); return { id: c.id, name: c.name, kind: c.kind, is_synthetic: !!c.is_synthetic, observations: s.criteria.reduce((a, x) => a + x.observations.length, 0), scored_criteria: s.criteria.filter(x => typeof x.score === 'number').length }; }));
  router.post('/coach-evidence', 'coach.write', ({ tenant, user, body }) => {
    if (!body.name || !String(body.name).trim()) throw new HttpError(400, 'name required');
    const kind = body.kind || 'candidate'; if (!['candidate', 'incumbent'].includes(kind)) throw new HttpError(422, 'kind must be candidate or incumbent');
    const id = uid('coach'); q.run('INSERT INTO coach_subjects VALUES(?,?,?,?,?,?,0)', id, tenant, String(body.name).trim(), kind, user.id, now());
    audit.log(tenant, user.id, 'coach.create', 'coach', id, { name: body.name, kind }); return sheet(must(id, tenant), tenant);
  });
  router.get('/coach-evidence/:id', 'coach.view', ({ tenant, params }) => sheet(must(params.id, tenant), tenant));
  router.post('/coach-evidence/:id/observations', 'coach.write', ({ tenant, user, params, body }) => { must(params.id, tenant); const id = insertObs(tenant, user.id, params.id, body, false); return { id, sheet: sheet(must(params.id, tenant), tenant) }; });
  router.del('/coach-evidence/observations/:oid', 'coach.write', ({ tenant, user, params }) => {
    const r = q.get('SELECT * FROM coach_observations WHERE id=? AND tenant_id=?', params.oid, tenant); if (!r) throw new HttpError(404, 'Observation not found');
    q.run('DELETE FROM coach_observations WHERE id=?', r.id); audit.log(tenant, user.id, 'coach.delete_observation', 'coach', r.coach_id, { observation: r.id, criterion: r.criterion }); return { ok: true };
  });
}
module.exports = { register, CRITERIA };
