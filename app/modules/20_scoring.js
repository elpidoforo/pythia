'use strict';
// Independent-first scoring (scouts blind to model until submit), arbitration log, flags/dossier register, video verdicts.
const { q, migrate } = require('../lib/db'); const { uid, now, HttpError } = require('../lib/util'); const audit = require('../lib/audit'); const auth = require('../lib/auth');
migrate('scoring_001', `
CREATE TABLE scouts_scores (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, brief_id TEXT NOT NULL, player_id TEXT NOT NULL, scout_id TEXT NOT NULL, score REAL NOT NULL, note TEXT, submitted_at TEXT NOT NULL, UNIQUE(brief_id, player_id, scout_id));
CREATE TABLE arbitration (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, brief_id TEXT NOT NULL, player_id TEXT NOT NULL, spread REAL NOT NULL, resolution TEXT, resolver TEXT, ts TEXT NOT NULL);
CREATE TABLE flags (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, player_id TEXT NOT NULL, kind TEXT NOT NULL, detail TEXT NOT NULL, evidence_label TEXT NOT NULL, raised_by TEXT NOT NULL, ts TEXT NOT NULL);
CREATE TABLE video_verdicts (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, player_id TEXT NOT NULL, clip_ref TEXT NOT NULL, verdict TEXT NOT NULL, note TEXT, scout_id TEXT NOT NULL, ts TEXT NOT NULL);
`);
const LABELS = ['club-confirmed', 'vendor-described', 'research-method', 'proposed for our product', 'unknown'];
const LEGACY = { proposed: 'proposed for our product' }; // old label, same meaning
// Transparent baseline "model score": z-scored role metrics, 0-100. Not a forecast. Computed from the player's latest season.
function modelScore(pid, tenant) {
  const s = q.get('SELECT * FROM player_seasons WHERE player_id=? AND tenant_id=? ORDER BY season DESC LIMIT 1', pid, tenant);
  if (!s) return null;
  if ([s.m_av90, s.m_prog_passes, s.m_def_actions, s.m_aerials_won].some(v => v == null)) return { abstain: true, reason: 'One or more role metrics are unknown for this player, so no score is shown (unknown is not zero).', season: s.season };
  const z = (v, m, sd) => (v - m) / sd;
  const raw = 0.35 * z(s.m_av90, 0.55, 0.12) + 0.25 * z(s.m_prog_passes, 5, 1.5) + 0.2 * z(s.m_def_actions, 9, 1.4) + 0.2 * z(s.m_aerials_won, 3, 0.8);
  return { score: +(50 + 15 * raw).toFixed(1), minutes: s.minutes, season: s.season, method: 'Transparent z-score baseline of 4 role metrics (synthetic data). Not a forecast.' };
}
function register(router) {
  router.get('/players', 'pool.view', ({ tenant, query, user }) => {
    const pos = query.position || 'CB';
    return q.all('SELECT p.id,p.name,p.dob,p.role,p.foot,p.contract_end,p.wage_eur,p.wage_status,p.availability,c.name AS club FROM players p LEFT JOIN clubs c ON c.id=p.club_id WHERE p.tenant_id=? AND p.position=? ORDER BY p.id', tenant, pos).map(r => { if (!auth.can(user, 'fees.view')) { delete r.wage_eur; delete r.wage_status; } return r; });
  });
  router.get('/players/:id', 'player.view', ({ tenant, params, user }) => {
    const p = q.get('SELECT * FROM players WHERE id=? AND tenant_id=?', params.id, tenant); if (!p) throw new HttpError(404, 'Player not found');
    const seasons = q.all('SELECT * FROM player_seasons WHERE player_id=? AND tenant_id=? ORDER BY season', params.id, tenant);
    const mine = q.get('SELECT 1 AS x FROM scouts_scores WHERE player_id=? AND scout_id=? AND tenant_id=?', params.id, user.id, tenant);
    if (!auth.can(user, 'fees.view')) { delete p.wage_eur; delete p.wage_status; }
    return { player: p, seasons, flags: q.all('SELECT * FROM flags WHERE player_id=? AND tenant_id=?', params.id, tenant), is_synthetic: true,
      // Scouts do not see the model score until they have submitted their own.
      model: user.role === 'scout' && !mine ? { hidden: true, reason: 'Submit your own score first (independent-first scoring).' } : modelScore(params.id, tenant) };
  });
  router.post('/briefs/:id/scores', 'video.score', ({ tenant, user, params, body }) => {
    if (typeof body.score !== 'number' || !(body.score >= 0 && body.score <= 100)) throw new HttpError(400, 'score must be a number from 0 to 100'); const s = body.score;
    if (!q.get('SELECT 1 AS x FROM briefs WHERE id=? AND tenant_id=?', params.id, tenant)) throw new HttpError(404, 'Brief not found');
    if (!q.get('SELECT 1 AS x FROM players WHERE id=? AND tenant_id=?', body.player_id, tenant)) throw new HttpError(404, 'Player not found');
    try { q.run('INSERT INTO scouts_scores VALUES(?,?,?,?,?,?,?,?)', uid('ss'), tenant, params.id, body.player_id, user.id, s, body.note || null, now()); } catch (e) { if (!/UNIQUE|constraint/i.test(String(e.message))) throw e; throw new HttpError(409, 'You already submitted a score; it cannot be changed after the model is revealed'); }
    audit.log(tenant, user.id, 'score.submit', 'player', body.player_id, { brief: params.id, score: s });
    const all = q.all('SELECT score FROM scouts_scores WHERE brief_id=? AND player_id=? AND tenant_id=?', params.id, body.player_id, tenant).map(x => x.score);
    if (all.length >= 2) { const spread = Math.max(...all) - Math.min(...all); if (spread >= 15 && !q.get('SELECT 1 AS x FROM arbitration WHERE brief_id=? AND player_id=? AND resolution IS NULL', params.id, body.player_id)) q.run('INSERT INTO arbitration VALUES(?,?,?,?,?,?,?,?)', uid('ar'), tenant, params.id, body.player_id, spread, null, null, now()); }
    return { ok: true, model: modelScore(body.player_id, tenant) };
  });
  router.get('/briefs/:id/scores', 'pool.view', ({ tenant, params, user }) => {
    const rows = q.all('SELECT * FROM scouts_scores WHERE brief_id=? AND tenant_id=?', params.id, tenant);
    // scouts only see their own until they have submitted; others see all.
    return user.role === 'scout' ? rows.filter(r => r.scout_id === user.id) : rows;
  });
  router.get('/briefs/:id/arbitration', 'pool.view', ({ tenant, params }) => q.all('SELECT a.*, p.name FROM arbitration a JOIN players p ON p.id=a.player_id WHERE a.brief_id=? AND a.tenant_id=?', params.id, tenant));
  router.post('/arbitration/:id/resolve', 'decision.write', ({ tenant, user, params, body }) => {
    if (!body.resolution) throw new HttpError(422, 'resolution required');
    q.run('UPDATE arbitration SET resolution=?, resolver=? WHERE id=? AND tenant_id=?', body.resolution, user.id, params.id, tenant);
    audit.log(tenant, user.id, 'arbitration.resolve', 'arbitration', params.id, { resolution: body.resolution }); return { ok: true };
  });
  router.post('/players/:id/flags', 'video.score', ({ tenant, user, params, body }) => {
    if (!q.get('SELECT 1 AS x FROM players WHERE id=? AND tenant_id=?', params.id, tenant)) throw new HttpError(404, 'Player not found');
    if (LEGACY[body.evidence_label]) body = { ...body, evidence_label: LEGACY[body.evidence_label] };
    if (!LABELS.includes(body.evidence_label)) throw new HttpError(422, 'evidence_label must be one of ' + LABELS.join(', '));
    if (!body.detail) throw new HttpError(400, 'detail required');
    const id = uid('fl'); q.run('INSERT INTO flags VALUES(?,?,?,?,?,?,?,?)', id, tenant, params.id, body.kind || 'general', body.detail, body.evidence_label, user.id, now());
    audit.log(tenant, user.id, 'flag.raise', 'player', params.id, { kind: body.kind, label: body.evidence_label }); return { id };
  });
  router.post('/players/:id/verdicts', 'video.clip', ({ tenant, user, params, body }) => {
    if (!q.get('SELECT 1 AS x FROM players WHERE id=? AND tenant_id=?', params.id, tenant)) throw new HttpError(404, 'Player not found');
    if (!['pass', 'watch', 'reject'].includes(body.verdict)) throw new HttpError(400, 'verdict pass|watch|reject');
    const id = uid('vv'); q.run('INSERT INTO video_verdicts VALUES(?,?,?,?,?,?,?,?)', id, tenant, params.id, body.clip_ref || 'unreferenced', body.verdict, body.note || null, user.id, now());
    audit.log(tenant, user.id, 'video.verdict', 'player', params.id, { verdict: body.verdict }); return { id };
  });
  router.get('/players/:id/verdicts', 'video.view', ({ tenant, params }) => q.all('SELECT * FROM video_verdicts WHERE player_id=? AND tenant_id=?', params.id, tenant));
}
module.exports = { register, modelScore };
