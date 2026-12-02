'use strict';
// Season-specific youth formats (F29). A table of match lengths by season, age category and competition, and a calculator that verifies season and category before it
// shows the share of a match a player played (60 played minutes in an 80-minute fixture is 75 percent). Pure logic: lib/youthformat.js.
//
// HARD RULE: no match length is invented. A length is in the table only if (a) the seed took it from the handoff files (Sources.csv ids 5.5 and 5.6, via evidence line A02),
// or (b) a user typed it, labelled either "assumption" or "cited by user" with a source. Without a stored rule the calculator says 'unknown: no rule for this season/category'.
// Rows are append-only (triggers). A newer row for the same season, category and competition supersedes the older one; the older stays visible.
const { q, migrate } = require('../lib/db'); const { uid, now, HttpError } = require('../lib/util'); const audit = require('../lib/audit'); const auth = require('../lib/auth');
const Y = require('../lib/youthformat');
const SYN = 'Synthetic sample';
const PERMS = { sporting_director: ['youthformat.view', 'youthformat.write'], analyst: ['youthformat.view', 'youthformat.write'], admin: ['youthformat.view'], head_coach: ['youthformat.view'] };

migrate('youthformat_001', `
CREATE TABLE youthformat_rows (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, season TEXT NOT NULL, category TEXT NOT NULL, competition TEXT NOT NULL, length_minutes INTEGER NOT NULL, source TEXT NOT NULL, evidence_label TEXT NOT NULL, note TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL, is_synthetic INTEGER NOT NULL DEFAULT 0);
CREATE INDEX youthformat_rows_t ON youthformat_rows(tenant_id, season, category);
CREATE TRIGGER youthformat_rows_no_update BEFORE UPDATE ON youthformat_rows BEGIN SELECT RAISE(ABORT, 'youthformat_rows is append-only'); END;
CREATE TRIGGER youthformat_rows_no_delete BEFORE DELETE ON youthformat_rows BEGIN SELECT RAISE(ABORT, 'youthformat_rows is append-only'); END;
`);
const cap = (name, def) => { const v = parseInt(process.env['PYTHIA_CAP_' + name], 10); return Number.isInteger(v) && v >= 0 ? v : def; };
const CAPS = { rows: () => cap('YOUTHFORMAT_ROWS', 500), userDay: () => cap('YOUTHFORMAT_USER_DAY', 50), list: () => cap('YOUTHFORMAT_LIST', 500) };
const isSyn = (tenant) => !!q.get('SELECT 1 AS x FROM tenants WHERE id=? AND is_synthetic=1', tenant);
const LABELS = { cited_handoff: 'Cited in the handoff sources, not independently verified', cited_user: 'Cited by a user (source typed in)', assumption: 'User assumption, not a verified rule' };
const USER_LABELS = ['cited_user', 'assumption'];
const NOT_SHOWN = [
  'No match length is built in. A length appears only if it was found in a cited source or typed by a user as a labelled assumption.',
  'When no rule is stored for the season and category the answer is "unknown: no rule for this season/category" and no share is computed.',
  'The 70 and 80 minute lengths come from two Cyprus FA youth regulations quoted in the handoff (source ids 5.5 and 5.6). The regulations themselves were not read here, and the handoff does not name the competition, so check the rulebook before relying on them.',
  'Current rules for each competition, including girls\' competitions, are not stored. They are the open question of this feature.',
  'The share is played minutes divided by the scheduled match length. Extra time, a shortened or abandoned match and film coverage are not modelled. Film coverage is a separate measure.',
  'Played minutes above the match length are flagged and no share is shown.',
  'An assumed length typed into the calculator is used for that calculation only, is labelled as an assumption and is not saved.',
  'Saved rows cannot be edited or deleted. A newer row for the same season, category and competition supersedes the older one; the older stays in the table.',
];
const SEED = [
  { season: '2018/19', category: 'U15', length: 70, source: 'Cyprus FA, youth competition rules 2018/19 (Sources.csv id 5.5, page 9)', note: 'Handoff evidence line A02: "70 minutes for one U15 competition in 2018/19". The competition is not named in the handoff.' },
  { season: '2025/26', category: 'U15', length: 80, source: 'Cyprus FA, youth competition rules 2025/26 (Sources.csv id 5.6, page 12)', note: 'Handoff evidence line A02: "80 in the 2025/26 youth rules". The handoff does not name the competition; the U15 category is read from the feature register entry F29.' },
];
const SEED_COMPETITION = 'Not named in the handoff';

const rowsOf = (tenant) => q.all('SELECT * FROM youthformat_rows WHERE tenant_id=? ORDER BY created_at, rowid', tenant);
const present = (r) => ({ id: r.id, season: r.season, category: r.category, competition: r.competition, length_minutes: r.length_minutes, source: r.source, evidence_label: r.evidence_label, evidence_text: LABELS[r.evidence_label] || r.evidence_label, note: r.note, created_by: r.created_by, created_at: r.created_at, is_synthetic: !!r.is_synthetic, label: r.is_synthetic ? SYN : null });

function ensure(tenant) {
  if (!isSyn(tenant)) return { skipped: true, note: 'Sample rows are only created for a synthetic tenant.' };
  if (q.get('SELECT 1 AS x FROM youthformat_rows WHERE tenant_id=? AND is_synthetic=1 LIMIT 1', tenant)) return { skipped: false, seeded: false };
  q.tx(() => {
    SEED.forEach((s, i) => q.run('INSERT INTO youthformat_rows(id,tenant_id,season,category,competition,length_minutes,source,evidence_label,note,created_by,created_at,is_synthetic) VALUES(?,?,?,?,?,?,?,?,?,?,?,1)',
      'yf_syn_' + (i + 1) + '_' + tenant, tenant, s.season, s.category, SEED_COMPETITION, s.length, s.source, 'cited_handoff', s.note, 'system', '2026-12-02T10:0' + i + ':00.000Z'));
    audit.log(tenant, 'system', 'youthformat.sample_seeded', 'tenant', tenant, { rows: SEED.length, label: SYN, lengths_from: 'handoff Sources.csv 5.5 and 5.6' });
  });
  return { skipped: false, seeded: true };
}

function register(router) {
  router.get('/youthformat', 'youthformat.view', ({ tenant, user }) => {
    ensure(tenant);
    const total = q.get('SELECT COUNT(*) AS n FROM youthformat_rows WHERE tenant_id=?', tenant).n, syn = isSyn(tenant), rows = q.all('SELECT * FROM youthformat_rows WHERE tenant_id=? ORDER BY season DESC, category, competition, created_at DESC, rowid DESC LIMIT ?', tenant, CAPS.list());
    return { is_synthetic: syn, label: syn ? SYN + ': the two lengths shown are quoted from the handoff sources (ids 5.5 and 5.6), none is invented; the example player is invented' : null, can_write: auth.can(user, 'youthformat.write'),
      unknown_message: Y.UNKNOWN, length_bounds: { min: Y.LENGTH_MIN, max: Y.LENGTH_MAX }, evidence_labels: LABELS, user_labels: USER_LABELS, not_shown: NOT_SHOWN,
      empty: total === 0, empty_note: total ? null : 'No youth formats have been recorded in this workspace. Nothing is invented to fill the gap: add a format with its source, or enter an assumed length in the calculator.',
      rows: rows.map(present), total, truncated: total > rows.length };
  });
  // Calculator: verifies season and category, finds the format, then computes. Read only.
  router.get('/youthformat/calc', 'youthformat.view', ({ tenant, query }) => {
    ensure(tenant);
    const rows = rowsOf(tenant), r = Y.compute({ season: query.season, category: query.category, competition: query.competition, played: query.played, assumed_length: query.assumed_length }, rows);
    return { ...r, format: r.format && { ...r.format, row: r.format.row ? present(r.format.row) : undefined }, label: isSyn(tenant) ? SYN : null };
  });
  router.post('/youthformat', 'youthformat.write', ({ tenant, user, body }) => {
    body = body || {};
    const season = Y.normSeason(body.season), category = Y.normCategory(body.category), competition = Y.clean(body.competition), source = Y.clean(body.source), note = Y.clean(body.note) || null;
    if (!season) throw new HttpError(422, 'season must look like 2025/26 (two consecutive years)');
    if (!category) throw new HttpError(422, 'category must look like U15 (U5 to U23)');
    if (!competition || competition.length > 120) throw new HttpError(422, 'competition is required (at most 120 characters); write "Unspecified" if the rule does not name one');
    const len = typeof body.length_minutes === 'number' ? body.length_minutes : /^\d+$/.test(String(body.length_minutes == null ? '' : body.length_minutes).trim()) ? Number(body.length_minutes) : NaN;
    if (!Y.validLength(len)) throw new HttpError(422, `length_minutes must be a whole number from ${Y.LENGTH_MIN} to ${Y.LENGTH_MAX}`);
    if (!USER_LABELS.includes(body.evidence_label)) throw new HttpError(422, 'evidence_label must be one of ' + USER_LABELS.join(', ') + ' (a length is either cited with a source or a labelled assumption)');
    if (source.length < 3 || source.length > 300) throw new HttpError(422, 'source is required (3 to 300 characters): the document and page for a citation, or who assumed it and why');
    if (note && note.length > 300) throw new HttpError(422, 'note must be at most 300 characters');
    const id = uid('yf'), ts = now();
    q.tx(() => {
      if (q.get('SELECT COUNT(*) AS n FROM youthformat_rows WHERE tenant_id=? AND created_by=? AND created_at>=?', tenant, user.id, ts.slice(0, 10) + 'T00:00:00.000Z').n >= CAPS.userDay()) throw new HttpError(429, `You have reached your daily limit of new format rows (${CAPS.userDay()}). Try again tomorrow (UTC).`);
      if (q.get('SELECT COUNT(*) AS n FROM youthformat_rows WHERE tenant_id=? AND is_synthetic=0', tenant).n >= CAPS.rows()) throw new HttpError(429, `This workspace has reached its limit of format rows (${CAPS.rows()}).`);
      const prior = q.get('SELECT COUNT(*) AS n FROM youthformat_rows WHERE tenant_id=? AND season=? AND category=? AND lower(competition)=lower(?)', tenant, season, category, competition).n;
      q.run('INSERT INTO youthformat_rows(id,tenant_id,season,category,competition,length_minutes,source,evidence_label,note,created_by,created_at,is_synthetic) VALUES(?,?,?,?,?,?,?,?,?,?,?,0)', id, tenant, season, category, competition, len, source, body.evidence_label, note, user.id, ts);
      audit.log(tenant, user.id, 'youthformat.add', 'youthformat', id, { season, category, competition, length_minutes: len, evidence_label: body.evidence_label, source, supersedes_rows: prior });
    });
    return present(q.get('SELECT * FROM youthformat_rows WHERE id=? AND tenant_id=?', id, tenant));
  });
}
module.exports = { register, ensure, PERMS, LABELS, NOT_SHOWN };
