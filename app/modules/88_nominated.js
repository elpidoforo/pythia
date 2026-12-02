'use strict';
// Nominated Players (handoff F02): a club nominates a named player against a brief. The brief's own filters are re-run on that player and every
// pass, fail and unknown is shown. A failed filter becomes an explicit EXCEPTION: the club's stated reason, the analyst's assessment and a decision
// (assess / decline) with who and when. The exception is recorded BESIDE the search result and score; it never changes either. Missing data is
// unknown, never a pass and never a fail-as-zero. Response cadence by club is computed here in tested code and abstains below 3 responses.
const { q, migrate } = require('../lib/db'); const { uid, now, sha256, rng, quantile, HttpError } = require('../lib/util'); const audit = require('../lib/audit'); const auth = require('../lib/auth');
const { modelScore } = require('./20_scoring'); const { ageOn } = require('./71_succession');

migrate('nominated_001', `
CREATE TABLE nominations (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, brief_id TEXT NOT NULL, brief_version INTEGER NOT NULL, player_id TEXT NOT NULL, club TEXT NOT NULL, club_reason TEXT, nominated_by TEXT NOT NULL, nominated_at TEXT NOT NULL, is_synthetic INTEGER NOT NULL DEFAULT 0, UNIQUE(brief_id, player_id, club));
CREATE INDEX nominations_t ON nominations(tenant_id, brief_id);
CREATE TABLE nomination_responses (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, nomination_id TEXT NOT NULL UNIQUE, decision TEXT NOT NULL, assessment TEXT NOT NULL, decided_by TEXT NOT NULL, decided_at TEXT NOT NULL, is_synthetic INTEGER NOT NULL DEFAULT 0);
`);

// Club names are compared after trimming, collapsing spaces and lower-casing (JS, so Greek letters fold too); club_key holds that form.
// Added by a second migration. The unique index covers new rows; a pre-existing case-variant duplicate is left with a NULL key (skipped by the index) and the code check still applies.
migrate('nominated_002', `
ALTER TABLE nominations ADD COLUMN club_key TEXT;
CREATE UNIQUE INDEX nominations_club_key ON nominations(tenant_id, brief_id, player_id, club_key);
`);
const cleanClub = (s) => String(s ?? '').normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
const clubKey = (s) => cleanClub(s).toLowerCase();
for (const r of q.all('SELECT id,club FROM nominations WHERE club_key IS NULL')) { try { q.run('UPDATE nominations SET club_key=? WHERE id=?', clubKey(r.club), r.id); } catch { /* legacy duplicate: left NULL, the code check still guards new rows */ } }
const cap = (name, def) => { const v = parseInt(process.env['PYTHIA_CAP_' + name], 10); return Number.isInteger(v) && v >= 0 ? v : def; };
const CAP_NOMINATIONS = () => cap('NOMINATED', 5000);
const SYN = 'Synthetic sample', MIN_RESPONSES = 3, DECISIONS = ['assess', 'decline'], DAY_MS = 86400000;
const EVIDENCE = 'proposed for our product (filter re-check on the brief spec; club reason is club-stated and not verified by Pythia)';
const NOT_SHOWN = [
  'A nomination exception does not change the player\'s search result, score or rank. It is a record beside them.',
  'A filter with missing data is shown as unknown. It is not counted as a pass and not as a fail.',
  'The fee budget is not checked per player: no asking fee is stored. The Decision Room checks fee ranges.',
  'The club reason is the nominator\'s own words. Pythia has not verified it.',
  'A player flagged as a minor is shown by initials only, unless your role may view minors (sporting director).',
  'Response cadence is days from nomination to the analyst response; it is not a measure of the quality of the assessment.',
];
const isSyn = (tenant) => !!q.get('SELECT 1 AS x FROM tenants WHERE id=? AND is_synthetic=1', tenant);

// ---------------------------------------------------------------- filters
// The brief spec (modules/10_briefs.js) is the filter set. Age uses ageOn from 71_succession; the score is modelScore from 20_scoring (display only).
// Statuses: pass | fail | unknown (data missing) | withheld (viewer lacks fees.view) | not_set (brief has no such filter) | not_checked (cannot be checked per player).
function evaluateFilters(spec, p, onDate, opts = {}) {
  const num = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v)), out = [];
  const age = p.dob ? ageOn(p.dob, onDate) : NaN, ageOk = Number.isFinite(age), ageR = ageOk ? +age.toFixed(1) : null;
  const F = (key, status, value, rule, why) => out.push({ key, status, value, rule, why: why || null });
  // role
  if (!spec.role) F('role', 'not_set', p.position || null, null); else F('role', !p.position ? 'unknown' : p.position === spec.role ? 'pass' : 'fail', p.position || null, spec.role, !p.position ? 'no_value' : null);
  // style (brief style vs the player's stored role description)
  if (!spec.style) F('style', 'not_set', p.role || null, null); else F('style', !p.role ? 'unknown' : p.role === spec.style ? 'pass' : 'fail', p.role || null, spec.style, !p.role ? 'no_value' : null);
  // age band, measured on the nomination date
  const lo = num(spec.age_min), hi = num(spec.age_max);
  if (lo == null) F('age_min', 'not_set', ageR, null); else F('age_min', !ageOk ? 'unknown' : age >= lo ? 'pass' : 'fail', ageR, lo, !ageOk ? 'no_value' : null);
  if (hi == null) F('age_max', 'not_set', ageR, null); else F('age_max', !ageOk ? 'unknown' : age <= hi ? 'pass' : 'fail', ageR, hi, !ageOk ? 'no_value' : null);
  // wage ceiling
  const wc = num(spec.wage_ceiling_eur), w = num(p.wage_eur);
  if (wc == null) F('wage_ceiling_eur', 'not_set', null, null);
  else if (opts.hideWage) F('wage_ceiling_eur', 'withheld', null, wc, 'no_fees_view');
  else F('wage_ceiling_eur', w == null ? 'unknown' : w <= wc ? 'pass' : 'fail', w, wc, w == null ? 'wage_unknown' : null);
  // fee budget: no per-player fee is stored, so it is stated, not guessed
  if (num(spec.budget_eur) == null) F('budget_eur', 'not_set', null, null); else F('budget_eur', 'not_checked', null, num(spec.budget_eur), 'fee_not_per_player');
  return out;
}
function summarise(filters) {
  const by = (s) => filters.filter(f => f.status === s).map(f => f.key), failed = by('fail'), passed = by('pass'), unknown = [...by('unknown'), ...by('withheld')];
  const verdict = failed.length ? 'fail' : unknown.length ? 'unknown' : passed.length ? 'pass' : 'no_filters';
  return { verdict, passed, failed, unknown, n_set: passed.length + failed.length + unknown.length };
}

// ---------------------------------------------------------------- cadence (computed here, tested)
const round2 = (x) => Math.round(x * 100) / 100;
function stat(days, n_pending, n_invalid) {
  const s = [...days].sort((a, b) => a - b), n = s.length, base = { responded: n, pending: n_pending, invalid: n_invalid };
  if (n < MIN_RESPONSES) return { ...base, abstain: true, median_days: null, min_days: null, max_days: null, reason: `Only ${n} response${n === 1 ? '' : 's'}; a median needs at least ${MIN_RESPONSES}. No figure is shown.` };
  return { ...base, abstain: false, median_days: round2(quantile(s, 0.5)), min_days: round2(s[0]), max_days: round2(s[n - 1]), reason: null };
}
// rows: [{ club, nominated_at, responded_at|null }]. Unparseable or negative spans are counted as invalid and left out, never as zero days.
function cadence(rows) {
  const groups = new Map(), all = { days: [], pending: 0, invalid: 0 };
  for (const r of rows || []) {
    const club = r.club || 'unknown club', g = groups.get(club) || groups.set(club, { days: [], pending: 0, invalid: 0 }).get(club);
    if (r.responded_at == null) { g.pending++; all.pending++; continue; }
    const d = (Date.parse(r.responded_at) - Date.parse(r.nominated_at)) / DAY_MS;
    if (!Number.isFinite(d) || d < 0) { g.invalid++; all.invalid++; continue; }
    g.days.push(d); all.days.push(d);
  }
  return { unit: 'days', min_responses: MIN_RESPONSES, overall: stat(all.days, all.pending, all.invalid),
    by_club: [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([club, g]) => ({ club, nominated: g.days.length + g.pending + g.invalid, ...stat(g.days, g.pending, g.invalid) })) };
}

// ---------------------------------------------------------------- data access
function briefSpec(brief_id, tenant, version) {
  const v = version != null ? q.get('SELECT * FROM brief_versions WHERE brief_id=? AND tenant_id=? AND version=?', brief_id, tenant, version)
    : q.get("SELECT * FROM brief_versions WHERE brief_id=? AND tenant_id=? ORDER BY (status='locked') DESC, version DESC LIMIT 1", brief_id, tenant);
  return v ? { version: v.version, status: v.status, spec: JSON.parse(v.spec) } : null;
}
function present(n, user) {
  const p = q.get('SELECT p.*, c.name AS club_name FROM players p LEFT JOIN clubs c ON c.id=p.club_id AND c.tenant_id=p.tenant_id WHERE p.id=? AND p.tenant_id=?', n.player_id, n.tenant_id) || {};
  const b = q.get('SELECT id,title FROM briefs WHERE id=? AND tenant_id=?', n.brief_id, n.tenant_id), bv = briefSpec(n.brief_id, n.tenant_id, n.brief_version);
  const filters = bv ? evaluateFilters(bv.spec, p, n.nominated_at, { hideWage: !auth.can(user, 'fees.view') }) : [], search_result = summarise(filters);
  const r = q.get('SELECT * FROM nomination_responses WHERE tenant_id=? AND nomination_id=?', n.tenant_id, n.id), days = r ? (Date.parse(r.decided_at) - Date.parse(n.nominated_at)) / DAY_MS : null;
  const seeName = auth.can(user, 'player.view');
  const score = seeName ? modelScore(n.player_id, n.tenant_id) : { hidden: true, reason: 'Your role cannot view player scores.' };
  return { id: n.id, is_synthetic: !!n.is_synthetic, brief: b ? { id: b.id, title: b.title, version: n.brief_version, status: bv ? bv.status : null } : null,
    player: { id: n.player_id, name: seeName ? (p.name ? auth.playerName(user, p) : null) : null, name_hidden: !seeName, name_initials_only: seeName && auth.isMinor(p) && !auth.can(user, 'minor.view'), position: p.position || null, current_club: seeName ? (p.club_name || null) : null, age_at_nomination: p.dob ? +ageOn(p.dob, n.nominated_at).toFixed(1) : null },
    club: n.club, nominated_by: n.nominated_by, nominated_at: n.nominated_at, filters, search_result, score, evidence_label: EVIDENCE,
    exception: search_result.failed.length ? { failed_filters: search_result.failed, club_reason: n.club_reason || null, club_reason_note: 'Club-stated; not verified by Pythia.', analyst_assessment: r ? r.assessment : null, decision: r ? r.decision : null, decided_by: r ? r.decided_by : null, decided_at: r ? r.decided_at : null,
      recorded_only: true, note: 'Recorded beside the search result. It does not change the filters, the score or the rank.' } : null,
    club_reason: n.club_reason || null,
    response: r ? { decision: r.decision, assessment: r.assessment, decided_by: r.decided_by, decided_at: r.decided_at, days_to_response: days != null && Number.isFinite(days) && days >= 0 ? round2(days) : null } : null,
    status: r ? (r.decision === 'assess' ? 'assessed' : 'declined') : 'pending' };
}
function list(tenant, user, briefId, limit = 200, offset = 0) {
  const where = briefId ? 'tenant_id=? AND brief_id=?' : 'tenant_id=?', args = briefId ? [tenant, briefId] : [tenant];
  const total = q.get(`SELECT COUNT(*) AS n FROM nominations WHERE ${where}`, ...args).n;
  const rows = q.all(`SELECT * FROM nominations WHERE ${where} ORDER BY nominated_at DESC, id LIMIT ? OFFSET ?`, ...args, limit, offset);
  return { total, items: rows.map(n => present(n, user)), truncated: offset + rows.length < total };
}
function pageParams(query) {
  const num = (v, def, max, name) => { if (v == null || v === '') return def; if (!/^\d+$/.test(String(v))) throw new HttpError(422, `${name} must be a whole number`); return Math.min(max, Number(v)); };
  return { limit: Math.max(1, num(query.limit, 200, 500, 'limit')), offset: num(query.offset, 0, 1e9, 'offset') };
}
function cadenceFor(tenant, briefId) {
  const sql = `SELECT n.club, n.nominated_at, r.decided_at AS responded_at FROM nominations n LEFT JOIN nomination_responses r ON r.nomination_id=n.id AND r.tenant_id=n.tenant_id WHERE n.tenant_id=?${briefId ? ' AND n.brief_id=?' : ''}`;
  return cadence(briefId ? q.all(sql, tenant, briefId) : q.all(sql, tenant));
}
const text = (v, name, max, required) => { const s = typeof v === 'string' ? v.trim() : ''; if (required && !s) throw new HttpError(422, `${name} required`); if (s.length > max) throw new HttpError(422, `${name} must be at most ${max} characters`); return s || null; };

// ---------------------------------------------------------------- synthetic sample (deterministic, idempotent, synthetic tenants only)
const SAMPLE_REASONS = ['Strong in the air and the club has watched him for two seasons.', 'Good on the ball; the coach asks for a second opinion on his age.', 'Available on a free next summer; the club says the wage is negotiable.', 'The club believes his recent minutes understate him after an injury.', 'Recommended by the club\'s own scout; the club asks for a review despite the profile.', 'Local interest; the club would like him assessed even though he sits outside the brief.'];
function ensure(tenant) {
  if (!isSyn(tenant)) return { skipped: true, note: 'Synthetic nominations are only created for a synthetic tenant.' };
  if (q.get('SELECT 1 AS x FROM nominations WHERE tenant_id=? AND is_synthetic=1 LIMIT 1', tenant)) return { skipped: false, seeded: false };
  const cbs = q.all("SELECT * FROM players WHERE tenant_id=? AND position='CB' AND id LIKE 'p\\_%' ESCAPE '\\' ORDER BY id", tenant);
  const clubs = q.all("SELECT name FROM clubs WHERE tenant_id=? ORDER BY id LIMIT 4", tenant).map(c => c.name);
  if (cbs.length < 14 || clubs.length < 4) return { skipped: true, note: 'Not enough synthetic players or clubs to build the sample.' };
  const bid = 'b_nomsyn_' + tenant, spec = { role: 'CB', style: null, age_min: 20, age_max: 28, budget_eur: 1500000, wage_ceiling_eur: 100000, success_target: 'A', notes: SYN + ': brief used by the Nominated Players sample.' };
  const r = rng(20261211), shuffled = [...cbs]; for (let i = shuffled.length - 1; i > 0; i--) { const j = r.int(0, i); [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]; }
  // (club index, days after the previous nomination, days to response or null, wanted verdict)
  const PLAN = [[0, 0, 1.5, 'fail'], [0, 2, 3, 'fail'], [0, 4, 4, 'pass'], [0, 6, 6, 'fail'], [0, 8, null, 'unknown'], [1, 10, 2, 'fail'], [1, 12, 7, 'unknown'], [1, 14, 9, 'fail'], [1, 16, null, 'pass'],
    [2, 18, 5, 'fail'], [2, 20, 11, 'pass'], [2, 22, null, 'unknown'], [3, 24, null, 'fail'], [3, 26, null, 'fail']];
  const base = Date.UTC(2026, 8, 7, 9, 0, 0), used = new Set(), rows = [];
  PLAN.forEach(([ci, off, resp, want], i) => {
    const nominated_at = new Date(base + off * DAY_MS).toISOString(), cand = shuffled.filter(p => !used.has(p.id)), pick = cand.find(p => summarise(evaluateFilters(spec, p, nominated_at)).verdict === want) || cand[0];
    used.add(pick.id); rows.push({ i, club: clubs[ci], pick, nominated_at, resp });
  });
  q.tx(() => {
    if (!q.get('SELECT 1 AS x FROM briefs WHERE id=? AND tenant_id=?', bid, tenant)) {
      const ts = '2026-09-01T09:00:00.000Z'; q.run('INSERT INTO briefs VALUES(?,?,?,?,?,?)', bid, tenant, SYN + ': nominated-player brief', 'CB', 'system', ts);
      q.run('INSERT INTO brief_versions VALUES(?,?,?,?,?,?,?,?,?)', 'bv_nomsyn_' + tenant, bid, tenant, 1, JSON.stringify(spec), 'locked', ts, sha256([bid, 1, JSON.stringify(spec), ts]), ts);
    }
    for (const x of rows) {
      const id = 'nm_syn_' + String(x.i + 1).padStart(2, '0') + '_' + tenant, s = summarise(evaluateFilters(spec, x.pick, x.nominated_at));
      q.run('INSERT INTO nominations(id,tenant_id,brief_id,brief_version,player_id,club,club_reason,nominated_by,nominated_at,is_synthetic,club_key) VALUES(?,?,?,?,?,?,?,?,?,1,?)', id, tenant, bid, 1, x.pick.id, x.club, SYN + ': ' + SAMPLE_REASONS[x.i % SAMPLE_REASONS.length], 'system', x.nominated_at, clubKey(x.club));
      if (x.resp != null) {
        const decision = x.i % 3 === 2 ? 'decline' : 'assess', by = x.i % 2 ? 'u_sd' : 'u_an', fails = s.failed.join(', ');
        const assessment = SYN + (decision === 'assess' ? s.failed.length ? `: assessed as an exception (failed: ${fails}). The filter result stands; the player stays outside the search list.` : ': assessed; all set filters passed or are unknown.' : s.failed.length ? `: declined (failed: ${fails}); the club's reason does not outweigh it.` : ': declined; not a priority for this brief.');
        q.run('INSERT INTO nomination_responses VALUES(?,?,?,?,?,?,?,1)', 'nr_syn_' + String(x.i + 1).padStart(2, '0') + '_' + tenant, tenant, id, decision, assessment, by, new Date(Date.parse(x.nominated_at) + x.resp * DAY_MS).toISOString());
      }
    }
    audit.log(tenant, 'system', 'nominated.sample_seeded', 'brief', bid, { rows: rows.length, label: SYN });
  });
  return { skipped: false, seeded: true };
}

// ---------------------------------------------------------------- API
function register(router) {
  router.get('/nominated', 'nominated.view', ({ tenant, user, query }) => {
    ensure(tenant);
    const briefs = q.all('SELECT id,title FROM briefs WHERE tenant_id=? ORDER BY created_at DESC', tenant).map(b => { const v = briefSpec(b.id, tenant); return { id: b.id, title: b.title, version: v ? v.version : null, filters_set: v ? evaluateFilters(v.spec, {}, now()).filter(f => f.status !== 'not_set').map(f => f.key) : [] }; });
    if (query.brief_id && !briefs.find(b => b.id === query.brief_id)) throw new HttpError(404, 'Brief not found');
    const { limit, offset } = pageParams(query), page = list(tenant, user, query.brief_id || null, limit, offset), nominations = page.items, syn = isSyn(tenant), canWrite = auth.can(user, 'nominated.write');
    return { is_synthetic: syn, label: syn ? SYN + ': invented players, clubs and nominations, not real people' : null, evidence_label: EVIDENCE, not_shown: NOT_SHOWN, can_write: canWrite,
      empty: !nominations.length, empty_note: nominations.length ? null : 'No nominations have been recorded in this workspace. Nothing is invented to fill the gap.',
      briefs, nominations, total: page.total, limit, offset, truncated: page.truncated, cadence: cadenceFor(tenant, query.brief_id || null),
      players: canWrite ? q.all('SELECT id,name,position,minor FROM players WHERE tenant_id=? ORDER BY id LIMIT 500', tenant).map(r => ({ id: r.id, name: auth.playerName(user, r), position: r.position })) : [] };
  });
  router.post('/nominated', 'nominated.write', ({ tenant, user, body }) => {
    body = body || {};
    if (typeof body.brief_id !== 'string' || !body.brief_id) throw new HttpError(422, 'brief_id must be a non-empty string');
    if (typeof body.player_id !== 'string' || !body.player_id) throw new HttpError(422, 'player_id must be a non-empty string');
    const bv = briefSpec(body.brief_id, tenant);
    if (!bv || !q.get('SELECT 1 AS x FROM briefs WHERE id=? AND tenant_id=?', body.brief_id, tenant)) throw new HttpError(404, 'Brief not found');
    const p = q.get('SELECT * FROM players WHERE id=? AND tenant_id=?', body.player_id, tenant); if (!p) throw new HttpError(404, 'Player not found');
    const club = text(typeof body.club === 'string' ? cleanClub(body.club) : body.club, 'club', 120, true), key = clubKey(club), reason = text(body.reason, 'reason', 2000, false), ts = now();
    const s = summarise(evaluateFilters(bv.spec, p, ts));
    if (s.failed.length && !reason) throw new HttpError(422, 'This player fails a brief filter: the club\'s stated reason is required to record the exception', { failed: s.failed });
    const id = uid('nm');
    try { q.tx(() => {
      if (q.get('SELECT COUNT(*) AS n FROM nominations WHERE tenant_id=?', tenant).n >= CAP_NOMINATIONS()) throw new HttpError(429, `This workspace has reached its limit of nominations (${CAP_NOMINATIONS()}).`);
      if (q.get('SELECT 1 AS x FROM nominations WHERE tenant_id=? AND brief_id=? AND player_id=? AND (club_key=? OR lower(club)=?)', tenant, body.brief_id, p.id, key, key)) throw new HttpError(409, 'This club has already nominated this player for this brief');
      q.run('INSERT INTO nominations(id,tenant_id,brief_id,brief_version,player_id,club,club_reason,nominated_by,nominated_at,is_synthetic,club_key) VALUES(?,?,?,?,?,?,?,?,?,0,?)', id, tenant, body.brief_id, bv.version, p.id, club, reason, user.id, ts, key); audit.log(tenant, user.id, 'nominated.create', 'player', p.id, { nomination: id, brief: body.brief_id, brief_version: bv.version, club, verdict: s.verdict, failed: s.failed, unknown: s.unknown, reason_sha256: reason ? sha256(reason) : null }); }); }
    catch (e) { if (e instanceof HttpError) throw e; if (/UNIQUE|constraint/i.test(String(e.message))) throw new HttpError(409, 'This club has already nominated this player for this brief'); throw e; }
    return present(q.get('SELECT * FROM nominations WHERE id=? AND tenant_id=?', id, tenant), user);
  });
  router.post('/nominated/:id/respond', 'nominated.write', ({ tenant, user, params, body }) => {
    body = body || {}; const n = q.get('SELECT * FROM nominations WHERE id=? AND tenant_id=?', params.id, tenant); if (!n) throw new HttpError(404, 'Nomination not found');
    if (!DECISIONS.includes(body.decision)) throw new HttpError(422, 'decision must be assess or decline');
    const assessment = text(body.assessment, 'assessment', 4000, true);
    if (q.get('SELECT 1 AS x FROM nomination_responses WHERE tenant_id=? AND nomination_id=?', tenant, n.id)) throw new HttpError(409, 'This nomination already has a recorded response; it cannot be changed');
    const before = present(n, user), ts = now();
    try { q.tx(() => { q.run('INSERT INTO nomination_responses VALUES(?,?,?,?,?,?,?,0)', uid('nr'), tenant, n.id, body.decision, assessment, user.id, ts);
      audit.log(tenant, user.id, 'nominated.' + body.decision, 'player', n.player_id, { nomination: n.id, brief: n.brief_id, club: n.club, had_exception: !!before.exception, failed: before.search_result.failed, assessment_sha256: sha256(assessment), days_to_response: round2((Date.parse(ts) - Date.parse(n.nominated_at)) / DAY_MS) }); }); }
    catch (e) { if (/UNIQUE|constraint/i.test(String(e.message))) throw new HttpError(409, 'This nomination already has a recorded response; it cannot be changed'); throw e; }
    return present(n, user);
  });
}
module.exports = { register, ensure, evaluateFilters, summarise, cadence, MIN_RESPONSES };
