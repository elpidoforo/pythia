'use strict';
// Claim Reconciler: an analyst enters a source (agent pitch, trialist CV, club statement) and structured claims about one player. Each claim is checked against rows
// already in the workspace and labelled supported, contradicted or not_checkable. The row comparison is lib/claimcheck.js verifyReport (exact numbers, no tolerance).
//
// RULES (also shown on the page):
//  * supported      the stored value equals the claim under the per-type rule in RULES below.
//  * contradicted   a stored value exists and differs. Both values are shown.
//  * not_checkable  no row, no stored field, or the field is unknown (null). This is NOT a finding that the claim is false, and unknown is never zero.
//  * No numeric trust score is produced. The summary counts the three states; under 3 checkable claims it says there are too few to judge the source.
// HONEST LIMIT: player_seasons holds minutes and club per season, players holds position and date of birth. There is NO stored field for starts, appearances, goals,
// assists or clean sheets per season, so those claims are not_checkable today. (open_player_matches has goals but is keyed by a source player name, with no season and no
// link to a player id, so it is not used.) checkClaim already compares those types if a season row ever carries the field.
// Immutability: sources, claims, checks and results are append-only (SQLite triggers). A re-check adds a NEW check; the earlier ones stay.
const { q, migrate } = require('../lib/db'); const { uid, now, sha256, HttpError } = require('../lib/util'); const audit = require('../lib/audit'); const auth = require('../lib/auth');
const { verifyReport } = require('../lib/claimcheck');
const SYN = 'Synthetic sample', MIN_CHECKABLE = 3;

migrate('claimrec_001', `
CREATE TABLE claimrec_sources (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, player_id TEXT NOT NULL, source_kind TEXT NOT NULL, source_name TEXT NOT NULL, source_date TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL, is_synthetic INTEGER NOT NULL DEFAULT 0);
CREATE INDEX claimrec_sources_t ON claimrec_sources(tenant_id, created_at);
CREATE TABLE claimrec_claims (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, source_id TEXT NOT NULL, pos INTEGER NOT NULL, claim_type TEXT NOT NULL, value_json TEXT NOT NULL, season TEXT, UNIQUE(source_id, pos));
CREATE TABLE claimrec_checks (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, source_id TEXT NOT NULL, seq INTEGER NOT NULL, trigger TEXT NOT NULL, checked_by TEXT NOT NULL, checked_at TEXT NOT NULL, UNIQUE(source_id, seq));
CREATE TABLE claimrec_results (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, check_id TEXT NOT NULL, claim_id TEXT NOT NULL, status TEXT NOT NULL, reason_code TEXT, reason TEXT, row_value_json TEXT, row_ref TEXT, UNIQUE(check_id, claim_id));
CREATE INDEX claimrec_results_t ON claimrec_results(tenant_id, check_id);
CREATE TRIGGER claimrec_sources_no_update BEFORE UPDATE ON claimrec_sources BEGIN SELECT RAISE(ABORT, 'claimrec_sources is append-only'); END;
CREATE TRIGGER claimrec_sources_no_delete BEFORE DELETE ON claimrec_sources BEGIN SELECT RAISE(ABORT, 'claimrec_sources is append-only'); END;
CREATE TRIGGER claimrec_claims_no_update BEFORE UPDATE ON claimrec_claims BEGIN SELECT RAISE(ABORT, 'claimrec_claims is append-only'); END;
CREATE TRIGGER claimrec_claims_no_delete BEFORE DELETE ON claimrec_claims BEGIN SELECT RAISE(ABORT, 'claimrec_claims is append-only'); END;
CREATE TRIGGER claimrec_checks_no_update BEFORE UPDATE ON claimrec_checks BEGIN SELECT RAISE(ABORT, 'claimrec_checks is append-only'); END;
CREATE TRIGGER claimrec_checks_no_delete BEFORE DELETE ON claimrec_checks BEGIN SELECT RAISE(ABORT, 'claimrec_checks is append-only'); END;
CREATE TRIGGER claimrec_results_no_update BEFORE UPDATE ON claimrec_results BEGIN SELECT RAISE(ABORT, 'claimrec_results is append-only'); END;
CREATE TRIGGER claimrec_results_no_delete BEFORE DELETE ON claimrec_results BEGIN SELECT RAISE(ABORT, 'claimrec_results is append-only'); END;
`);

const cap = (name, def) => { const v = parseInt(process.env['PYTHIA_CAP_' + name], 10); return Number.isInteger(v) && v >= 0 ? v : def; };
const CAPS = { sources: () => cap('CLAIMREC_SOURCES', 2000), userDay: () => cap('CLAIMREC_USER_DAY', 100), claims: () => Math.min(30, cap('CLAIMREC_CLAIMS', 30)), checks: () => cap('CLAIMREC_CHECKS', 50) }; // 30 = verifyReport's own claim limit
const isSyn = (tenant) => !!q.get('SELECT 1 AS x FROM tenants WHERE id=? AND is_synthetic=1', tenant);
const clean = (v) => String(v == null ? '' : v).normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
const seasonKey = (s) => clean(s).toLowerCase().replace(/[‐-―-]/g, '/');
const validDate = (s) => { if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false; const d = new Date(s + 'T00:00:00Z'); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s; };

// Completed years from calendar dates (ageOn in 71_succession divides by 365.25 days, which is off by a day around birthdays; an age claim needs the exact birthday rule).
function ageYears(dob, on) { const [y1, m1, d1] = dob.split('-').map(Number), [y2, m2, d2] = on.split('-').map(Number), a = y2 - y1 - (m2 < m1 || (m2 === m1 && d2 < d1) ? 1 : 0); return a; }
const SOURCE_KINDS = ['agent_pitch', 'trialist_cv', 'club_statement', 'other'];
// kind: count (non-negative whole number), text (string), date, other. Per-type rule text is shown on the page.
const CLAIM_TYPES = {
  starts: { kind: 'count', max: 200, season: 'required', checkable: false, field: 'starts', rule: 'Season row field "starts" equal to the claim. No such field is stored today, so not checkable.' },
  appearances: { kind: 'count', max: 200, season: 'required', checkable: false, field: 'appearances', rule: 'Season row field "appearances" equal to the claim. No such field is stored today, so not checkable.' },
  minutes: { kind: 'count', max: 10000, season: 'required', field: 'minutes', rule: 'Minutes in the season (sum of that season\'s rows) must equal the claim exactly (plus or minus 0). A season is required.' },
  goals: { kind: 'count', max: 200, season: 'required', checkable: false, field: 'goals', rule: 'Season row field "goals" equal to the claim. No such field is stored per season today, so not checkable.' },
  assists: { kind: 'count', max: 200, season: 'required', checkable: false, field: 'assists', rule: 'Season row field "assists" equal to the claim. No such field is stored today, so not checkable.' },
  clean_sheets: { kind: 'count', max: 200, season: 'required', checkable: false, field: 'clean_sheets', rule: 'Season row field "clean_sheets" equal to the claim. No such field is stored today, so not checkable.' },
  club: { kind: 'text', season: 'optional', rule: 'With a season: the player has a row for that season at the claimed club (names compared ignoring case and spacing). A row for the season at other clubs only is contradicted. Without a season: supported if any stored season row is at that club; otherwise not checkable, because the rows may not cover every club.' },
  position: { kind: 'text', season: 'none', rule: 'Equal to the stored position code of the player (case ignored). Use the stored codes, for example CB.' },
  age: { kind: 'count', min: 10, max: 60, season: 'none', rule: 'Age in whole years on the source date (completed years, from the stored date of birth) equal to the claim.' },
  dob: { kind: 'date', season: 'none', rule: 'Date of birth equal to the stored date of birth (YYYY-MM-DD).' },
  other: { kind: 'other', season: 'none', rule: 'Free text such as "great leader" has no data field. It is stored as not checkable.' },
};
for (const t of Object.values(CLAIM_TYPES)) if (t.checkable !== false) t.checkable = true;
const TYPE_KEYS = Object.keys(CLAIM_TYPES);
const PLACEHOLDER_SOURCE = 'Source name withheld';
const REASONS = {
  no_data_field: 'No data field for this claim type is stored in the workspace. Not a finding that the claim is false.',
  season_required: 'A season is needed to check this claim type. Not a finding that the claim is false.',
  no_row: 'No stored row for this player and season. Not a finding that the claim is false.',
  value_unknown: 'The stored value is unknown (null). Unknown is not zero and not a mismatch. Not a finding that the claim is false.',
  club_not_in_rows: 'The club is not among the stored season rows, which may not cover every club. Not a finding that the claim is false.',
  no_player_record: 'No player record exists for this source. Not a finding that the claim is false.',
  invalid_claim: 'The claim could not be read. Not a finding that the claim is false.',
  club_name_unrecognised: 'No match: club name not recognised, possible spelling difference. Not a finding that the claim is false.',
  value_mismatch: 'A stored value exists and it differs from the claim.',
};
const NOT_SHOWN = [
  'Not checkable is not a finding that the claim is false. It means the workspace has no row or field to compare with.',
  'Unknown stored values are never treated as zero and never as a mismatch.',
  'No trust score is given. With fewer than 3 checkable claims the tool says the source cannot be judged.',
  'Starts, appearances, goals, assists and clean sheets are not stored per season in this workspace today, so those claims are not checkable.',
  'A contradicted claim shows both values. It can still be the stored row that is wrong; check the source of the row before concluding.',
  'A player flagged as a minor is shown by initials only, unless your role may view minors (sporting director).',
  'Saved sources and checks cannot be edited or deleted. A re-check adds a new check beside the earlier ones.',
  'Date of birth and age claims about a minor cannot be entered or checked by a role that may not view minors. A role that cannot view players sees no source name and no free-text values, only the statuses.',
  'A club name that matches no known club of this workspace is not checkable (possible spelling difference); it is never counted as a contradiction.',
];

// ---------------------------------------------------------------- pure, tested computation
const numOf = (v) => (v == null || v === '' ? null : (typeof v === 'number' || /^\d+$/.test(String(v).trim())) && Number.isFinite(Number(v)) ? Number(v) : null);
// evidence = { player: { position, dob } | null, seasons: [{ season, club, minutes, ...optional extra fields }] }
function checkClaim(claim, evidence, opts = {}) {
  const t = CLAIM_TYPES[claim.type], base = { type: claim.type, season: claim.season || null, claimed: claim.value };
  const out = (status, code, row_value = null, row_ref = null) => ({ ...base, status, reason_code: code, reason: REASONS[code] || null, row_value, row_ref });
  if (!t) return out('not_checkable', 'invalid_claim');
  if (claim.type === 'other') return out('not_checkable', 'no_data_field');
  const sk = claim.season ? seasonKey(claim.season) : null, rows = (evidence.seasons || []).filter(s => !sk || seasonKey(s.season) === sk);
  let rowId, field, ev, claimed = claim.value;
  if (['position', 'age', 'dob'].includes(claim.type)) {
    const p = evidence.player; if (!p) return out('not_checkable', 'no_player_record');
    rowId = 'player'; field = claim.type;
    if (claim.type === 'position') ev = p.position ? String(p.position) : null;
    else if (claim.type === 'dob') ev = validDate(String(p.dob || '').slice(0, 10)) ? String(p.dob).slice(0, 10) : null;
    else { const d = validDate(String(p.dob || '').slice(0, 10)) && validDate(opts.on_date) ? ageYears(String(p.dob).slice(0, 10), opts.on_date) : NaN; ev = Number.isFinite(d) && d >= 0 ? d : null; }
  } else {
    if (!sk && t.season === 'required') return out('not_checkable', 'season_required');
    // a club name that matches no known club of the workspace is more likely a spelling difference than a different club: never a contradiction
    if (claim.type === 'club' && Array.isArray(evidence.clubs) && !evidence.clubs.some(n => clean(n).toLowerCase() === clean(claimed).toLowerCase())) return out('not_checkable', 'club_name_unrecognised');
    if (!rows.length) return out('not_checkable', 'no_row');
    rowId = 'season'; field = claim.type;
    if (claim.type === 'club') {
      const names = [...new Set(rows.map(r => clean(r.club)).filter(Boolean))].sort(), want = clean(claimed).toLowerCase(), hit = names.find(n => n.toLowerCase() === want);
      if (!names.length) return out('not_checkable', 'value_unknown', null, 'season ' + (claim.season || 'all'));
      if (!sk && !hit) return out('not_checkable', 'club_not_in_rows', names.join(', '), 'all seasons');
      if (!hit && rows.some(r => !clean(r.club))) return out('not_checkable', 'value_unknown', null, 'season ' + (claim.season || 'all')); // a row at an unknown club could be the claimed one
      ev = hit || names.join(', '); if (hit) claimed = hit;
    } else if (claim.type === 'minutes') ev = rows.some(r => r.minutes == null) ? null : rows.reduce((a, r) => a + Number(r.minutes), 0);
    else { if (!rows.some(r => Object.hasOwn(r, field))) return out('not_checkable', 'no_data_field'); const vals = rows.map(r => r[field]); ev = vals.some(v => v == null) ? null : vals.reduce((a, v) => a + Number(v), 0); }
  }
  const ref = rowId === 'player' ? 'player record' : 'season ' + (claim.season || 'all');
  if (ev == null) return out('not_checkable', 'value_unknown', null, ref);
  // the shared checker: exact numbers (rel 0), case-insensitive strings, unknown never a match
  const text = claim.type + ' ' + claimed;
  const v = verifyReport({ rows: [{ row_id: rowId, label: ref, fields: { [field]: ev } }] }, { claims: [{ row_id: rowId, field, value: typeof ev === 'number' ? Number(claimed) : String(claimed), text }] }, { rel: 0 });
  const c = v.claims[0];
  if (c && c.status === 'verified') return out('supported', null, ev, ref);
  if (c && (c.reason === 'value_mismatch')) return out('contradicted', 'value_mismatch', ev, ref);
  return out('not_checkable', 'invalid_claim', ev, ref); // wrong type or unreadable: never counted as a contradiction
}
const checkClaims = (claims, evidence, opts) => (claims || []).map(c => checkClaim(c, evidence || {}, opts));
// Counts of the three states, computed here. No score, ratio or percentage is produced, by design.
function summarise(results) {
  const n = (s) => (results || []).filter(r => r.status === s).length, supported = n('supported'), contradicted = n('contradicted'), not_checkable = n('not_checkable'), checkable = supported + contradicted;
  const judged = checkable >= MIN_CHECKABLE;
  return { total: (results || []).length, supported, contradicted, not_checkable, checkable, min_checkable: MIN_CHECKABLE, judged,
    message_code: judged ? 'counts_only' : 'too_few',
    message: judged ? 'Counts only. No score is given: look at each contradicted claim yourself.' : 'Too few checkable claims to judge the source.' };
}

// ---------------------------------------------------------------- data access
function evidenceFor(tenant, playerId) {
  const p = q.get('SELECT position,dob FROM players WHERE id=? AND tenant_id=?', playerId, tenant);
  const seasons = q.all('SELECT s.season,s.minutes,c.name AS club FROM player_seasons s LEFT JOIN clubs c ON c.id=s.club_id AND c.tenant_id=s.tenant_id WHERE s.player_id=? AND s.tenant_id=? ORDER BY s.season,s.id', playerId, tenant);
  const clubs = q.all('SELECT name FROM clubs WHERE tenant_id=?', tenant).map(c => c.name);
  return { player: p || null, seasons, clubs };
}
const claimsOf = (sourceId, tenant) => q.all('SELECT * FROM claimrec_claims WHERE source_id=? AND tenant_id=? ORDER BY pos', sourceId, tenant).map(c => ({ id: c.id, pos: c.pos, type: c.claim_type, value: JSON.parse(c.value_json), season: c.season }));
// Appends one check with its results (inside the caller's transaction). Returns the check row and results.
function runCheck(tenant, src, by, trigger, at) {
  const claims = claimsOf(src.id, tenant), results = checkClaims(claims, evidenceFor(tenant, src.player_id), { on_date: src.source_date });
  const seq = q.get('SELECT COALESCE(MAX(seq),0)+1 AS n FROM claimrec_checks WHERE source_id=? AND tenant_id=?', src.id, tenant).n, id = uid('ck');
  q.run('INSERT INTO claimrec_checks VALUES(?,?,?,?,?,?,?)', id, tenant, src.id, seq, trigger, by, at);
  results.forEach((r, i) => q.run('INSERT INTO claimrec_results VALUES(?,?,?,?,?,?,?,?,?)', uid('cr'), tenant, id, claims[i].id, r.status, r.reason_code, r.reason, r.row_value == null ? null : JSON.stringify(r.row_value), r.row_ref));
  return { id, seq, results };
}
function checksOf(src, tenant, claims, viewer, hideValues, limit) {
  const rows = q.all('SELECT * FROM claimrec_checks WHERE source_id=? AND tenant_id=? ORDER BY seq DESC' + (limit ? ' LIMIT ' + limit : ''), src.id, tenant);
  return rows.map(k => {
    const res = q.all('SELECT * FROM claimrec_results WHERE check_id=? AND tenant_id=?', k.id, tenant), by = new Map(res.map(r => [r.claim_id, r]));
    const results = claims.map(c => { const r = by.get(c.id) || {}; const sensitive = hideValues || (['dob', 'age', 'club'].includes(c.type) && viewer.mask);
      return { claim_id: c.id, status: r.status, reason_code: r.reason_code || null, reason: r.reason || null, row_value: sensitive || r.row_value_json == null ? null : JSON.parse(r.row_value_json), row_value_withheld: !!sensitive && r.row_value_json != null, row_ref: r.row_ref || null }; });
    return { id: k.id, seq: k.seq, trigger: k.trigger, checked_by: k.checked_by, checked_at: k.checked_at, results, summary: summarise(results) };
  });
}
function present(src, user, full) {
  const p = q.get('SELECT id,name,minor,position FROM players WHERE id=? AND tenant_id=?', src.player_id, src.tenant_id), seePlayers = auth.can(user, 'player.view'), minorMasked = !!p && auth.isMinor(p) && !auth.can(user, 'minor.view');
  const claims = claimsOf(src.id, src.tenant_id).map(c => ({ ...c, season: c.season || null })), total = q.get('SELECT COUNT(*) AS n FROM claimrec_checks WHERE source_id=? AND tenant_id=?', src.id, src.tenant_id).n;
  const checks = checksOf(src, src.tenant_id, claims, { mask: minorMasked }, !seePlayers, full ? 0 : 1), latest = checks[0] || null;
  // change since the previous check, per claim (history is kept; this only points at it)
  if (full) for (let i = 0; i < checks.length; i++) { const prev = checks[i + 1]; checks[i].changes = prev ? checks[i].results.filter((r, j) => r.status !== prev.results[j].status).map(r => ({ claim_id: r.claim_id, from: prev.results.find(x => x.claim_id === r.claim_id).status, to: r.status })) : []; }
  // A masked viewer (minor without minor.view, or no player.view) gets no source name and no free-text values: they can carry the name or other identifying detail. Statuses stay visible.
  const hideText = minorMasked || !seePlayers, maskVal = (c) => (hideText && ['dob', 'age', 'club', 'other'].includes(c.type) ? { ...c, value: null, value_withheld: true } : c);
  return { id: src.id, is_synthetic: !!src.is_synthetic, label: src.is_synthetic ? SYN : null, source_kind: src.source_kind, source_name: hideText ? PLACEHOLDER_SOURCE : src.source_name, source_name_withheld: hideText, source_date: src.source_date, created_by: src.created_by, created_at: src.created_at,
    player: { id: src.player_id, name: seePlayers ? (p ? auth.playerName(user, p) : null) : null, name_hidden: !seePlayers, name_initials_only: seePlayers && minorMasked, position: seePlayers && p ? p.position : null },
    claims: claims.map(maskVal), checks_total: total, latest: latest ? { ...latest } : null, ...(full ? { checks } : {}) };
}
const pageParams = (query) => {
  const num = (v, def, max, name) => { if (v == null || v === '') return def; if (!/^\d+$/.test(String(v))) throw new HttpError(422, `${name} must be a whole number`); return Math.min(max, Number(v)); };
  return { limit: Math.max(1, num(query.limit, 100, 200, 'limit')), offset: num(query.offset, 0, 1e9, 'offset') };
};
const getSource = (tenant, id) => { const s = q.get('SELECT * FROM claimrec_sources WHERE id=? AND tenant_id=?', id, tenant); if (!s) throw new HttpError(404, 'Source not found'); return s; };

// ---------------------------------------------------------------- validation
// A date-of-birth or age claim is a yes/no probe of a stored date of birth. For a minor, a user without minor.view must not be able to run it (the answer would reveal the date).
const MINOR_PROBES = ['dob', 'age'];
const minorGuard = (user, playerId, tenant, types) => {
  const p = q.get('SELECT id,minor FROM players WHERE id=? AND tenant_id=?', playerId, tenant);
  if (p && auth.isMinor(p) && !auth.can(user, 'minor.view') && types.some(t => MINOR_PROBES.includes(t))) throw new HttpError(422, 'dob and age claims are withheld for minors: your role may not check them (reason: withheld for minors)');
};
const positionCodes = (tenant) => q.all("SELECT DISTINCT position FROM players WHERE tenant_id=? AND position IS NOT NULL AND position<>'' ORDER BY position", tenant).map(r => r.position);
function readClaim(c, i, codes) {
  const bad = (m) => new HttpError(422, `claim ${i + 1}: ${m}`);
  if (!c || typeof c !== 'object' || Array.isArray(c)) throw bad('must be an object');
  const t = CLAIM_TYPES[c.type]; if (!t) throw bad('type must be one of ' + TYPE_KEYS.join(', '));
  let season = c.season == null || c.season === '' ? null : clean(c.season); if (season && season.length > 20) throw bad('season must be at most 20 characters');
  if (t.season === 'none' && season) throw bad('season does not apply to ' + c.type);
  if (t.season === 'required' && !season) throw bad('season is required for ' + c.type);
  let value;
  if (t.kind === 'count') { value = numOf(c.value); if (value == null || !Number.isInteger(value) || value < (t.min || 0) || value > t.max) throw bad(`value must be a whole number from ${t.min || 0} to ${t.max}`); }
  else if (t.kind === 'date') { value = typeof c.value === 'string' ? c.value.trim() : ''; if (!validDate(value)) throw bad('value must be a date as YYYY-MM-DD'); }
  else { value = clean(c.value); if (!value) throw bad('value required'); if (value.length > (t.kind === 'other' ? 300 : 120)) throw bad('value is too long'); }
  if (c.type === 'position' && codes && codes.length && !codes.some(x => x.toLowerCase() === value.toLowerCase())) throw bad('position must be one of the stored codes: ' + codes.join(', '));
  return { type: c.type, value, season };
}

// ---------------------------------------------------------------- synthetic sample (deterministic, idempotent, synthetic tenants only)
// Three invented sources about three different synthetic players. The claims are built from the stored rows so the outcome mix is known:
// source 1 mixes supported, contradicted and not checkable; source 2 has contradictions; source 3 has fewer than 3 checkable claims.
function ensure(tenant) {
  if (!isSyn(tenant)) return { skipped: true, note: 'Synthetic sources are only created for a synthetic tenant.' };
  if (q.get('SELECT 1 AS x FROM claimrec_sources WHERE tenant_id=? AND is_synthetic=1 LIMIT 1', tenant)) return { skipped: false, seeded: false };
  const cand = q.all("SELECT p.id FROM players p WHERE p.tenant_id=? AND p.id LIKE 'p\\_%' ESCAPE '\\' AND p.minor=0 ORDER BY p.id", tenant).filter(x => new Set(evidenceFor(tenant, x.id).seasons.map(s => s.season)).size >= 2).slice(0, 3);
  if (cand.length < 3) return { skipped: true, note: 'Not enough synthetic players with season rows to build the sample.' };
  const info = cand.map(c => { const ev = evidenceFor(tenant, c.id), ss = [...new Set(ev.seasons.map(s => s.season))], last = ss[ss.length - 1], first = ss[0];
    const min = (s) => ev.seasons.filter(r => r.season === s).reduce((a, r) => a + r.minutes, 0), clubOf = (s) => ev.seasons.find(r => r.season === s).club;
    const dob = String(ev.player.dob).slice(0, 10), otherClub = q.get('SELECT name FROM clubs WHERE tenant_id=? AND name<>? ORDER BY id LIMIT 1', tenant, clubOf(last)).name;
    return { id: c.id, pos: ev.player.position, dob, wrongDob: (Number(dob.slice(0, 4)) + 2) + dob.slice(4), last, first, min, clubOf, otherClub }; });
  const [a, b, c] = info;
  const sources = [
    { player: a.id, name: 'Synthetic sample: Example Agency pitch (invented)', kind: 'agent_pitch', date: '2026-11-10', at: '2026-11-18T10:00:00.000Z', claims: [
      { type: 'minutes', value: a.min(a.last), season: a.last }, { type: 'club', value: a.clubOf(a.last), season: a.last }, { type: 'position', value: a.pos }, { type: 'dob', value: a.dob },
      { type: 'minutes', value: a.min(a.first) + 450, season: a.first }, { type: 'goals', value: 4, season: a.last }, { type: 'other', value: 'Great leader in the dressing room' }] },
    { player: b.id, name: 'Synthetic sample: Example Trialist CV (invented)', kind: 'trialist_cv', date: '2026-11-12', at: '2026-11-19T10:00:00.000Z', claims: [
      { type: 'position', value: b.pos }, { type: 'club', value: b.otherClub, season: b.last }, { type: 'dob', value: b.wrongDob }, { type: 'minutes', value: b.min(b.first), season: b.first }, { type: 'starts', value: 20, season: b.last }] },
    { player: c.id, name: 'Synthetic sample: Example FC statement (invented)', kind: 'club_statement', date: '2026-11-14', at: '2026-11-20T10:00:00.000Z', claims: [
      { type: 'position', value: c.pos }, { type: 'club', value: c.clubOf(c.first), season: c.first }, { type: 'appearances', value: 30, season: c.last }, { type: 'assists', value: 6, season: c.last }, { type: 'other', value: 'Strong character' }] },
  ];
  q.tx(() => {
    sources.forEach((s, i) => {
      const id = 'cs_syn_' + (i + 1) + '_' + tenant, src = { id, tenant_id: tenant, player_id: s.player, source_date: s.date };
      q.run('INSERT INTO claimrec_sources VALUES(?,?,?,?,?,?,?,?,1)', id, tenant, s.player, s.kind, s.name, s.date, 'system', s.at);
      s.claims.forEach((cl, j) => q.run('INSERT INTO claimrec_claims VALUES(?,?,?,?,?,?,?)', 'cc_syn_' + (i + 1) + '_' + (j + 1) + '_' + tenant, tenant, id, j + 1, cl.type, JSON.stringify(cl.value), cl.season || null));
      runCheck(tenant, src, 'system', 'seed', s.at);
    });
    audit.log(tenant, 'system', 'claimrec.sample_seeded', 'tenant', tenant, { sources: sources.length, label: SYN });
  });
  return { skipped: false, seeded: true };
}

// ---------------------------------------------------------------- API
function register(router) {
  router.get('/claimrec', 'claimrec.view', ({ tenant, user, query }) => {
    ensure(tenant);
    const { limit, offset } = pageParams(query), total = q.get('SELECT COUNT(*) AS n FROM claimrec_sources WHERE tenant_id=?', tenant).n, syn = isSyn(tenant), canWrite = auth.can(user, 'claimrec.write');
    const rows = q.all('SELECT * FROM claimrec_sources WHERE tenant_id=? ORDER BY created_at DESC, id LIMIT ? OFFSET ?', tenant, limit, offset);
    return { is_synthetic: syn, label: syn ? SYN + ': invented sources and claims about invented players, not real people' : null, can_write: canWrite, not_shown: NOT_SHOWN, min_checkable: MIN_CHECKABLE,
      source_kinds: SOURCE_KINDS, claim_types: TYPE_KEYS.map(k => ({ type: k, kind: CLAIM_TYPES[k].kind, season: CLAIM_TYPES[k].season, rule: CLAIM_TYPES[k].rule, checkable: CLAIM_TYPES[k].checkable, min: CLAIM_TYPES[k].min ?? null, max: CLAIM_TYPES[k].max ?? null })), reasons: REASONS,
      empty: total === 0, empty_note: total ? null : 'No sources have been recorded in this workspace. Nothing is invented to fill the gap.',
      sources: rows.map(s => present(s, user, false)), total, limit, offset, truncated: offset + rows.length < total,
      players: canWrite ? q.all('SELECT id,name,position,minor FROM players WHERE tenant_id=? ORDER BY id LIMIT 500', tenant).map(r => ({ id: r.id, name: auth.playerName(user, r), position: r.position })) : [] };
  });
  router.get('/claimrec/:id', 'claimrec.view', ({ tenant, user, params }) => present(getSource(tenant, params.id), user, true));
  router.post('/claimrec', 'claimrec.write', ({ tenant, user, body }) => {
    body = body || {};
    if (typeof body.player_id !== 'string' || !body.player_id) throw new HttpError(422, 'player_id must be a non-empty string');
    const player = q.get('SELECT id FROM players WHERE id=? AND tenant_id=?', body.player_id, tenant); if (!player) throw new HttpError(404, 'Player not found');
    if (!SOURCE_KINDS.includes(body.source_kind)) throw new HttpError(422, 'source_kind must be one of ' + SOURCE_KINDS.join(', '));
    const name = clean(body.source_name); if (!name) throw new HttpError(422, 'source_name required'); if (name.length > 120) throw new HttpError(422, 'source_name must be at most 120 characters');
    if (!validDate(body.source_date)) throw new HttpError(422, 'source_date must be a date as YYYY-MM-DD');
    if (!Array.isArray(body.claims) || !body.claims.length) throw new HttpError(422, 'claims must be a non-empty list');
    if (body.claims.length > CAPS.claims()) throw new HttpError(422, `claims must have at most ${CAPS.claims()} entries`);
    const codes = positionCodes(tenant), claims = body.claims.map((c, i) => readClaim(c, i, codes));
    minorGuard(user, player.id, tenant, claims.map(c => c.type));
    const id = uid('cs'), ts = now(), src = { id, tenant_id: tenant, player_id: player.id, source_date: body.source_date };
    let made;
    q.tx(() => {
      if (q.get('SELECT COUNT(*) AS n FROM claimrec_sources WHERE tenant_id=? AND created_by=? AND created_at>=?', tenant, user.id, ts.slice(0, 10) + 'T00:00:00.000Z').n >= CAPS.userDay()) throw new HttpError(429, `You have reached your daily limit of new sources (${CAPS.userDay()}). Try again tomorrow (UTC).`);
      if (q.get('SELECT COUNT(*) AS n FROM claimrec_sources WHERE tenant_id=? AND is_synthetic=0', tenant).n >= CAPS.sources()) throw new HttpError(429, `This workspace has reached its limit of sources (${CAPS.sources()}).`);
      q.run('INSERT INTO claimrec_sources VALUES(?,?,?,?,?,?,?,?,0)', id, tenant, player.id, body.source_kind, name, body.source_date, user.id, ts);
      claims.forEach((c, j) => q.run('INSERT INTO claimrec_claims VALUES(?,?,?,?,?,?,?)', uid('cc'), tenant, id, j + 1, c.type, JSON.stringify(c.value), c.season));
      made = runCheck(tenant, src, user.id, 'save', ts); const s = summarise(made.results);
      audit.log(tenant, user.id, 'claimrec.create', 'player', player.id, { source: id, kind: body.source_kind, source_name_sha256: sha256(name), claims: claims.length, claims_sha256: sha256(JSON.stringify(claims)), supported: s.supported, contradicted: s.contradicted, not_checkable: s.not_checkable });
    });
    return present(getSource(tenant, id), user, true);
  });
  router.post('/claimrec/:id/recheck', 'claimrec.write', ({ tenant, user, params }) => {
    const src = getSource(tenant, params.id), ts = now();
    minorGuard(user, src.player_id, tenant, claimsOf(src.id, tenant).map(c => c.type));
    q.tx(() => {
      if (q.get('SELECT COUNT(*) AS n FROM claimrec_checks WHERE source_id=? AND tenant_id=?', src.id, tenant).n >= CAPS.checks()) throw new HttpError(429, `This source has reached its limit of checks (${CAPS.checks()}).`);
      const prev = q.get('SELECT id FROM claimrec_checks WHERE source_id=? AND tenant_id=? ORDER BY seq DESC LIMIT 1', src.id, tenant), before = prev ? q.all('SELECT claim_id,status FROM claimrec_results WHERE check_id=? AND tenant_id=?', prev.id, tenant) : [];
      const made = runCheck(tenant, src, user.id, 'recheck', ts), claims = claimsOf(src.id, tenant), s = summarise(made.results);
      const changed = made.results.map((r, i) => ({ claim: claims[i].id, from: (before.find(b => b.claim_id === claims[i].id) || {}).status || null, to: r.status })).filter(x => x.from !== x.to);
      audit.log(tenant, user.id, 'claimrec.recheck', 'player', src.player_id, { source: src.id, check: made.id, seq: made.seq, supported: s.supported, contradicted: s.contradicted, not_checkable: s.not_checkable, changed });
    });
    return present(src, user, true);
  });
}
module.exports = { register, ensure, checkClaim, checkClaims, summarise, CLAIM_TYPES, MIN_CHECKABLE };
