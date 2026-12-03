'use strict';
// Independent-first scoring (scouts blind to model until submit), arbitration log, flags/dossier register, video verdicts.
const { q, migrate } = require('../lib/db'); const { uid, now, HttpError } = require('../lib/util'); const audit = require('../lib/audit'); const auth = require('../lib/auth');
migrate('scoring_001', `
CREATE TABLE scouts_scores (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, brief_id TEXT NOT NULL, player_id TEXT NOT NULL, scout_id TEXT NOT NULL, score REAL NOT NULL, note TEXT, submitted_at TEXT NOT NULL, UNIQUE(brief_id, player_id, scout_id));
CREATE TABLE arbitration (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, brief_id TEXT NOT NULL, player_id TEXT NOT NULL, spread REAL NOT NULL, resolution TEXT, resolver TEXT, ts TEXT NOT NULL);
CREATE TABLE flags (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, player_id TEXT NOT NULL, kind TEXT NOT NULL, detail TEXT NOT NULL, evidence_label TEXT NOT NULL, raised_by TEXT NOT NULL, ts TEXT NOT NULL);
CREATE TABLE video_verdicts (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, player_id TEXT NOT NULL, clip_ref TEXT NOT NULL, verdict TEXT NOT NULL, note TEXT, scout_id TEXT NOT NULL, ts TEXT NOT NULL);
`);
const A = require('./87_assignments'); const PB = require('./96_playback');
function playerOrThrow(tenant, id) { const p = q.get('SELECT id FROM players WHERE id=? AND tenant_id=?', id, tenant); if (!p) throw new HttpError(404, 'Player not found'); return p; }
// Fixture is the match id where the clip index records one; the timestamp is the minute. Unknown stays null, never zero.
// Every clip carries ONE film status (lib/filmstatus.js). The stored link is never listed: only a playable_authorized clip offers playback_item_id, and the page
// asks POST /playback/items/:id/open, which re-decides at that moment. Nothing else counts as playable.
function clipsFor(tenant, pid) {
  try { require('../lib/collectors').ensure('clips', tenant); } catch { /* synthetic clip index is optional */ }
  const ctx = { at: now() }; ctx.grants = PB.grantsOf(tenant);
  const film = (ref) => { const f = PB.filmStatus(tenant, ref, ctx); return { film_status: f.status, film_reason: f.reason, film_decision: f.decision_reason, playback_item_id: f.playback_item_id, open_at: f.open_at, restricted: f.restricted, playable: f.status === 'playable_authorized' }; };
  const out = q.all('SELECT id, clip_ref, match_id, minute, tag, length_s, has_video, is_synthetic FROM clips WHERE tenant_id=? AND player_id=? ORDER BY id', tenant, pid)
    .map(c => ({ id: c.id, clip_ref: c.clip_ref, fixture: c.match_id || null, minute: c.minute == null ? null : c.minute, tag: c.tag, length_s: c.length_s, has_video: !!c.has_video, is_synthetic: !!c.is_synthetic, ...film(c.clip_ref), source: 'clip index' }));
  const seen = new Set(out.map(c => c.clip_ref));
  for (const t of q.all('SELECT clip_ref, MIN(minute) AS minute FROM cliptag_tags WHERE tenant_id=? AND player_id=? GROUP BY clip_ref ORDER BY clip_ref', tenant, pid)) {
    if (seen.has(t.clip_ref)) continue;
    const row = q.get('SELECT match_id, is_synthetic FROM clips WHERE tenant_id=? AND clip_ref=?', tenant, t.clip_ref);
    out.push({ id: null, clip_ref: t.clip_ref, fixture: row ? row.match_id || null : null, minute: t.minute, tag: null, length_s: null, has_video: false, is_synthetic: row ? !!row.is_synthetic : false, ...film(t.clip_ref), source: 'clip tagger' });
  }
  return out;
}
// Clip refs tied to this player: clip index rows for the player plus clips tagged to the player in Clip Tagger (the same set clipsFor lists).
function tiedRefs(tenant, pid) {
  return [...new Set([...q.all('SELECT clip_ref FROM clips WHERE tenant_id=? AND player_id=?', tenant, pid), ...q.all('SELECT clip_ref FROM cliptag_tags WHERE tenant_id=? AND player_id=?', tenant, pid)].map(r => r.clip_ref))];
}
// A verdict names a clip (by clip index id or by clip_ref) that is tied to this player. A clip tied only to another player is refused.
function tiedClip(tenant, pid, body) {
  const ref = body.clip_id ? (q.get('SELECT clip_ref FROM clips WHERE id=? AND tenant_id=?', String(body.clip_id), tenant) || {}).clip_ref : (typeof body.clip_ref === 'string' ? body.clip_ref.trim() : '');
  if (!ref) throw new HttpError(422, 'A verdict needs a clip tied to this player. Choose one of the player\'s clips, or request film.', { code: 'clip_required' });
  const mine = clipsFor(tenant, pid).find(c => c.clip_ref === ref);
  if (mine) return mine;
  const other = q.get('SELECT player_id FROM clips WHERE tenant_id=? AND clip_ref=?', tenant, ref) || q.get('SELECT player_id FROM cliptag_tags WHERE tenant_id=? AND clip_ref=? AND player_id IS NOT NULL LIMIT 1', tenant, ref);
  if (other) throw new HttpError(422, 'That clip belongs to another player and cannot support this verdict', { code: 'clip_other_player' });
  throw new HttpError(422, 'That clip is not tied to this player. Choose one of the player\'s clips, or request film.', { code: 'clip_not_tied' });
}
function filmRequests(tenant, pid) {
  return q.all("SELECT t.id, t.status, t.owner, t.due_date, t.created_at, c.kind AS completion_kind, c.reason AS completion_reason, u.name AS owner_name, u.role AS owner_role FROM assignment_tasks t LEFT JOIN assignment_completions c ON c.task_id=t.id AND c.tenant_id=t.tenant_id LEFT JOIN users u ON u.id=t.owner AND u.tenant_id=t.tenant_id WHERE t.tenant_id=? AND t.kind='missing_film' AND t.player_id=? ORDER BY t.rowid DESC", tenant, pid)
    .map(t => ({ ...t, due_known: !!t.due_date, due_date: t.due_date || null }));
}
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
    return { player: p, seasons, flags: q.all('SELECT * FROM flags WHERE player_id=? AND tenant_id=?', params.id, tenant), scored_by_you: !!mine, is_synthetic: true,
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
  // Clips that may support a verdict for this player: clip rows for the player, plus clip refs tagged to the player in the Clip Tagger.
  router.get('/players/:id/clips', 'video.view', ({ tenant, user, params }) => {
    playerOrThrow(tenant, params.id);
    return { player_id: params.id, clips: clipsFor(tenant, params.id), film_requests: filmRequests(tenant, params.id), can_request: auth.can(user, 'video.clip'),
      note: 'Only clips tied to this player can support the verdict. A clip reference is metadata; the server never opens it.' };
  });
  router.post('/players/:id/verdicts', 'video.clip', ({ tenant, user, params, body }) => {
    playerOrThrow(tenant, params.id); body = body || {};
    if (!['pass', 'watch', 'reject'].includes(body.verdict)) throw new HttpError(400, 'verdict pass|watch|reject');
    const clip = tiedClip(tenant, params.id, body);
    if (body.note != null && (typeof body.note !== 'string' || body.note.length > 500)) throw new HttpError(422, 'note must be text of at most 500 characters');
    const note = body.note ? body.note : null, id = uid('vv');
    q.tx(() => { q.run('INSERT INTO video_verdicts VALUES(?,?,?,?,?,?,?,?)', id, tenant, params.id, clip.clip_ref, body.verdict, note, user.id, now());
      audit.log(tenant, user.id, 'video.verdict', 'player', params.id, { verdict: body.verdict, clip_ref: clip.clip_ref }); });
    return { id, clip };
  });
  // No linked footage: ask for it through the Assignments queue (kind missing_film). The requester owns the task; the due date may stay unknown.
  router.post('/players/:id/film-request', 'video.clip', ({ tenant, user, params, body }) => {
    playerOrThrow(tenant, params.id); body = body || {};
    const open = q.get("SELECT id FROM assignment_tasks WHERE tenant_id=? AND kind='missing_film' AND player_id=? AND status IN ('open','in_progress','handed_over') ORDER BY rowid LIMIT 1", tenant, params.id);
    if (open) return { id: open.id, created: false, film_requests: filmRequests(tenant, params.id) };
    const r = A.createTask(tenant, user, { kind: 'missing_film', player_id: params.id, owner: user.id, due_date: body.due_date || null, note: body.note }, { anyOwnerRole: true });
    return { id: r.id, created: true, due_known: r.due_known, film_requests: filmRequests(tenant, params.id) };
  });
  router.get('/players/:id/verdicts', 'video.view', ({ tenant, params }) => q.all('SELECT * FROM video_verdicts WHERE player_id=? AND tenant_id=? ORDER BY ts DESC, rowid DESC', params.id, tenant).map(v => {
    const u = q.get('SELECT name, role FROM users WHERE id=? AND tenant_id=?', v.scout_id, tenant), c = clipsFor(tenant, params.id).find(x => x.clip_ref === v.clip_ref);
    return { ...v, scout_name: u ? u.name : null, scout_role: u ? u.role : null, clip: c || null, clip_tied: !!c };
  }));
}
module.exports = { register, modelScore, clipsFor, tiedRefs };
