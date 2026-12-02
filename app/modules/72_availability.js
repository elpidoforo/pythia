'use strict';
// Availability board: club-approved OPERATIONAL status only. No diagnosis, body part, or injury prediction is stored (research M03: club staff status is the label of record).
const { q, migrate } = require('../lib/db'); const { uid, now, rng, HttpError } = require('../lib/util'); const audit = require('../lib/audit'); const auth = require('../lib/auth');
const succ = require('./71_succession');
migrate('availability_001', `
CREATE TABLE availability_log (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, player_id TEXT NOT NULL, status TEXT NOT NULL, window_from TEXT, window_to TEXT, source_label TEXT NOT NULL, evidence_label TEXT NOT NULL DEFAULT 'club-confirmed', entered_by TEXT NOT NULL, entered_by_role TEXT NOT NULL, entered_at TEXT NOT NULL);
CREATE INDEX availability_player ON availability_log(tenant_id, player_id, entered_at);
`);
const STATUSES = ['available', 'doubtful', 'injured', 'suspended', 'unknown'];
const SOURCES = { club_staff_approved: 'Club staff (approved status)', head_coach: 'Head coach', club_announcement: 'Club official announcement', disciplinary_record: 'Competition disciplinary record' };
const FORBIDDEN = ['note', 'notes', 'diagnosis', 'injury', 'injury_type', 'body_part', 'detail', 'details', 'medical', 'reason', 'comment', 'description', 'severity_detail'];
const STALE_DAYS = 14;
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s));

let seeded = false;
function ensureSeed() {
  succ.ensureSeed(); if (seeded) return; if (!q.get("SELECT 1 AS x FROM tenants WHERE id='t_demo'")) return; seeded = true;
  if (q.get("SELECT 1 AS x FROM availability_log WHERE tenant_id='t_demo'")) return; // once-only
  const squad = q.all("SELECT id FROM players WHERE tenant_id='t_demo' AND id LIKE 'sq_%' ORDER BY id"); if (squad.length < 12) return;
  const r = rng(72072), d = (days) => new Date(Date.now() - days * 864e5).toISOString(), day = (off) => new Date(Date.now() + off * 864e5).toISOString().slice(0, 10);
  const ins = (pid, status, wf, wt, src, by, role, ago) => q.run('INSERT INTO availability_log VALUES(?,?,?,?,?,?,?,?,?,?,?)', uid('av'), 't_demo', pid, status, wf, wt, src, 'club-confirmed', by, role, d(ago));
  q.tx(() => {
    const special = new Set([1, 3, 5, 7, 9, 12]);
    squad.forEach((p, i) => { if (i % 6 === 5 || special.has(i)) return; ins(p.id, 'available', null, null, 'club_staff_approved', 'u_hc', 'head_coach', r.int(3, 9)); }); // i%6==5 -> no status yet (unknown)
    const s = squad.map(p => p.id);
    ins(s[1], 'doubtful', null, day(3), 'head_coach', 'u_hc', 'head_coach', 6); ins(s[1], 'injured', day(-2), day(21), 'club_staff_approved', 'u_hc', 'head_coach', 2);
    ins(s[3], 'injured', day(-10), day(35), 'club_staff_approved', 'u_sd', 'sporting_director', 10);
    ins(s[7], 'injured', null, null, 'club_staff_approved', 'u_hc', 'head_coach', 4); // return window unknown
    ins(s[9], 'suspended', day(-1), day(6), 'disciplinary_record', 'u_hc', 'head_coach', 1);
    ins(s[12], 'doubtful', null, null, 'head_coach', 'u_hc', 'head_coach', 20); // stale
    ins(s[5], 'injured', day(-30), day(-5), 'club_staff_approved', 'u_hc', 'head_coach', 28); ins(s[5], 'available', null, null, 'club_staff_approved', 'u_sd', 'sporting_director', 5);
    audit.log('t_demo', 'system', 'availability.seed', 'club', succ.DEMO_CLUB, { note: 'Synthetic sample statuses' });
  });
}
function current(tenant, pid) { return q.get('SELECT * FROM availability_log WHERE tenant_id=? AND player_id=? ORDER BY entered_at DESC, rowid DESC LIMIT 1', tenant, pid); }
function names(tenant) { return Object.fromEntries(q.all('SELECT id,name FROM users WHERE tenant_id=?', tenant).map(u => [u.id, u.name])); }
function board(tenant, club, user) {
  const un = names(tenant), asof = Date.now();
  const players = q.all('SELECT id,name,position,dob FROM players WHERE tenant_id=? AND club_id=? ORDER BY position,id', tenant, club);
  const cards = players.map(p => {
    const c = current(tenant, p.id), age = +succ.ageOn(p.dob, new Date()).toFixed(1);
    if (!c) return { player_id: p.id, name: p.name, position: p.position, age, status: 'unknown', window_from: null, window_to: null, window_text: 'no status entered', source: null, entered_by: null, entered_at: null, age_days: null, stale: false, entered: false };
    const days = Math.floor((asof - Date.parse(c.entered_at)) / 864e5);
    const wt = c.status === 'injured' ? (c.window_to ? `return window ${c.window_from || '?'} to ${c.window_to}` : 'return window unknown') : c.status === 'suspended' ? (c.window_to ? `until ${c.window_to}` : 'end date unknown') : c.status === 'doubtful' ? (c.window_to ? `decision by ${c.window_to}` : null) : null;
    return { player_id: p.id, name: p.name, position: p.position, age, status: c.status, window_from: c.window_from, window_to: c.window_to, window_text: wt, source: SOURCES[c.source_label] || c.source_label, evidence_label: c.evidence_label, entered_by: un[c.entered_by] || c.entered_by, entered_by_role: c.entered_by_role, entered_at: c.entered_at, age_days: days, stale: c.status !== 'unknown' && days > STALE_DAYS, entered: true };
  });
  const lanes = Object.fromEntries(STATUSES.map(s => [s, cards.filter(c => c.status === s)]));
  return { is_synthetic: true, evidence_label: 'club-confirmed (synthetic sample entries)', club_id: club, statuses: STATUSES, sources: SOURCES, stale_days: STALE_DAYS, can_edit: auth.can(user, 'availability.edit'),
    counts: Object.fromEntries(STATUSES.map(s => [s, lanes[s].length])), total: cards.length, lanes, no_medical_note: 'Operational status only. No diagnosis or medical detail is stored, and no injuries are predicted.' };
}
function register(router) {
  router.get('/availability', 'availability.view', ({ tenant, user, query }) => { ensureSeed(); return board(tenant, query.club_id || succ.squadClub(tenant), user); });
  router.get('/availability/:player_id/history', 'availability.view', ({ tenant, params }) => {
    ensureSeed(); const p = q.get('SELECT id,name,position FROM players WHERE id=? AND tenant_id=?', params.player_id, tenant); if (!p) throw new HttpError(404, 'Player not found');
    const un = names(tenant);
    return { is_synthetic: true, player: p, history: q.all('SELECT * FROM availability_log WHERE tenant_id=? AND player_id=? ORDER BY entered_at DESC, rowid DESC', tenant, p.id).map(h => ({ id: h.id, status: h.status, window_from: h.window_from, window_to: h.window_to, source: SOURCES[h.source_label] || h.source_label, evidence_label: h.evidence_label, entered_by: un[h.entered_by] || h.entered_by, entered_by_role: h.entered_by_role, entered_at: h.entered_at })) };
  });
  router.post('/availability', 'availability.edit', ({ tenant, user, body }) => {
    ensureSeed();
    const bad = FORBIDDEN.filter(k => k in body); if (bad.length) throw new HttpError(400, 'No medical detail is stored: free-text or diagnosis fields are rejected', { rejected_fields: bad });
    const p = q.get('SELECT * FROM players WHERE id=? AND tenant_id=?', body.player_id, tenant); if (!p) throw new HttpError(404, 'Player not found');
    if (p.club_id !== succ.squadClub(tenant)) throw new HttpError(422, 'Club-approved statuses apply to the club\'s own squad only. External players use observed participation, not built here.');
    if (!STATUSES.includes(body.status)) throw new HttpError(422, 'status must be one of ' + STATUSES.join(', '));
    const src = body.source_label || (body.status === 'unknown' ? 'club_staff_approved' : null); if (!SOURCES[src]) throw new HttpError(422, 'source_label required: ' + Object.keys(SOURCES).join(', '));
    const wf = body.window_from || null, wt = body.window_to || null;
    if ((wf && !isDate(wf)) || (wt && !isDate(wt))) throw new HttpError(422, 'Dates must be YYYY-MM-DD');
    if (wf && wt && wf > wt) throw new HttpError(422, 'window_from must not be after window_to');
    if ((wf || wt) && !['injured', 'suspended', 'doubtful'].includes(body.status)) throw new HttpError(422, 'A window only applies to injured, suspended or doubtful');
    const cur = current(tenant, p.id); if (cur && cur.status === body.status && cur.window_from === wf && cur.window_to === wt && cur.source_label === src) throw new HttpError(409, 'No change from the current status');
    const id = uid('av'), ts = now();
    q.run('INSERT INTO availability_log VALUES(?,?,?,?,?,?,?,?,?,?,?)', id, tenant, p.id, body.status, wf, wt, src, 'club-confirmed', user.id, user.role, ts);
    audit.log(tenant, user.id, 'availability.set', 'player', p.id, { status: body.status, window_from: wf, window_to: wt, source: src, previous: cur ? cur.status : null });
    return { id, player_id: p.id, status: body.status, window_from: wf, window_to: wt, source_label: src, entered_by: user.id, entered_at: ts };
  });
}
module.exports = { register, ensureSeed, STATUSES, SOURCES, current };
