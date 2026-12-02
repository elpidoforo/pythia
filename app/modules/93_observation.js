'use strict';
// Observation Coverage (F17): for one player in one match, which minutes were actually watched, entered by a person from the clips they hold.
// The arithmetic is lib/observation.js (pure, tested). This module stores the records, applies caps and permissions, and writes the audit log.
//
// RULES (also shown on the page):
//  * A record is one clip: a source clip reference (text only, no video is opened or stored), the match length, optional half-time minute, and one or more intervals in MATCH-CLOCK minutes.
//  * Clock offsets and camera coverage are UNKNOWN to the tool. The person converts video time to match time; a "clock aligned" tick records that they did. Nothing is assumed.
//  * Observed minutes are the union of all active clips of that player in that match (0-20 and 15-30 give 30, not 35).
//  * Unknown stays null, never 0. A half with no footage has unknown action totals. Counts are never scaled from observed minutes to unobserved ones.
//  * All records, retractions and counts are append-only (database triggers). A correction retracts the old record (with a reason) and adds a new one.
//  * All clips of one match must agree on the match length and half-time minute; otherwise the save is refused (422) so two clips cannot quietly disagree.
const { q, migrate } = require('../lib/db'); const { uid, now, sha256, HttpError } = require('../lib/util'); const audit = require('../lib/audit'); const auth = require('../lib/auth');
const O = require('../lib/observation'); const collectors = require('../lib/collectors');
const SYN = 'Synthetic sample';

migrate('observation_001', `
CREATE TABLE observation_records (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, player_id TEXT NOT NULL, match_key TEXT NOT NULL, fixture_id INTEGER, match_label TEXT NOT NULL, match_length_u INTEGER NOT NULL, half_at_u INTEGER,
  clock_aligned INTEGER NOT NULL, clip_ref TEXT NOT NULL, intervals_json TEXT NOT NULL, note TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL, is_synthetic INTEGER NOT NULL DEFAULT 0);
CREATE INDEX observation_records_t ON observation_records(tenant_id, player_id, match_key);
CREATE TABLE observation_retractions (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, record_id TEXT NOT NULL UNIQUE, reason TEXT NOT NULL, replaced_by TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE observation_counts (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, player_id TEXT NOT NULL, match_key TEXT NOT NULL, half TEXT NOT NULL, label TEXT NOT NULL, count_n INTEGER NOT NULL, observed_u INTEGER NOT NULL,
  counted_by TEXT NOT NULL, counted_at TEXT NOT NULL, is_synthetic INTEGER NOT NULL DEFAULT 0);
CREATE INDEX observation_counts_t ON observation_counts(tenant_id, player_id, match_key);
CREATE TRIGGER observation_records_no_update BEFORE UPDATE ON observation_records BEGIN SELECT RAISE(ABORT, 'observation_records is append-only'); END;
CREATE TRIGGER observation_records_no_delete BEFORE DELETE ON observation_records BEGIN SELECT RAISE(ABORT, 'observation_records is append-only'); END;
CREATE TRIGGER observation_retractions_no_update BEFORE UPDATE ON observation_retractions BEGIN SELECT RAISE(ABORT, 'observation_retractions is append-only'); END;
CREATE TRIGGER observation_retractions_no_delete BEFORE DELETE ON observation_retractions BEGIN SELECT RAISE(ABORT, 'observation_retractions is append-only'); END;
CREATE TRIGGER observation_counts_no_update BEFORE UPDATE ON observation_counts BEGIN SELECT RAISE(ABORT, 'observation_counts is append-only'); END;
CREATE TRIGGER observation_counts_no_delete BEFORE DELETE ON observation_counts BEGIN SELECT RAISE(ABORT, 'observation_counts is append-only'); END;
`);

const PERMS = { sporting_director: ['observation.view', 'observation.write'], analyst: ['observation.view', 'observation.write'], admin: ['observation.view'], head_coach: ['observation.view'] };
const cap = (name, def) => { const v = parseInt(process.env['PYTHIA_CAP_OBSERVATION_' + name], 10); return Number.isInteger(v) && v >= 0 ? v : def; };
const CAPS = { records: () => cap('RECORDS', 2000), userDay: () => cap('USER_DAY', 200), intervals: () => Math.min(50, cap('INTERVALS', 20)), perMatch: () => cap('PER_MATCH', 50), counts: () => cap('COUNTS', 5000), list: () => cap('LIST', 100) };
const isSyn = (tenant) => !!q.get('SELECT 1 AS x FROM tenants WHERE id=? AND is_synthetic=1', tenant);
const clean = (v) => String(v == null ? '' : v).normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
const NOT_SHOWN = [
  'Observed minutes are the minutes of the match you have footage of, as typed in by a person. They say nothing about how well the player played in those minutes.',
  'Overlapping clips are counted once: clips at 0-20 and 15-30 give 30 minutes observed, not 35.',
  'The tool does not know the clock offset of any clip or what a camera covered. Minutes are match-clock minutes as entered; the clock-aligned tick only records that the person aligned them.',
  'Unknown is never zero. A half with no footage has unknown action totals, and a half watched only in part has an unknown total.',
  'An action count is only a count over the minutes watched. It is never scaled up to the minutes not watched, and no rate per observed minute is given.',
  'A match total exists only when both halves were watched in full and counted. Otherwise it is unknown.',
  'If the watched minutes of a half change after a count was entered, that count is marked out of date and the total becomes unknown until it is counted again.',
  'Saved records, retractions and counts cannot be edited or deleted. A correction retracts the old record with a reason and adds a new one.',
  'A player flagged as a minor is shown by initials only, unless your role may view minors (sporting director). A role that cannot view players sees no names, clip references or notes, only the minutes.',
];

// ---------------------------------------------------------------- match and player helpers
function readMatch(tenant, src) {
  const hasF = src.fixture_id != null && src.fixture_id !== '', hasL = src.match_label != null && clean(src.match_label) !== '';
  if (hasF === hasL) throw new HttpError(422, 'give either fixture_id or match_label, not both and not neither');
  if (hasF) {
    if (!/^\d+$/.test(String(src.fixture_id))) throw new HttpError(422, 'fixture_id must be a whole number');
    const f = q.get('SELECT id,home,away,match_date FROM open_fixtures WHERE id=? AND tenant_id=?', Number(src.fixture_id), tenant); if (!f) throw new HttpError(404, 'Fixture not found');
    return { key: 'fx:' + f.id, fixture_id: f.id, label: `${f.home} v ${f.away}` + (f.match_date ? ` (${f.match_date})` : '') };
  }
  const label = clean(src.match_label); if (label.length > 80) throw new HttpError(422, 'match_label must be at most 80 characters');
  return { key: 'lb:' + label.toLowerCase(), fixture_id: null, label };
}
const getPlayer = (tenant, id) => { if (typeof id !== 'string' || !id) throw new HttpError(422, 'player_id must be a non-empty string'); const p = q.get('SELECT id,name,minor,position FROM players WHERE id=? AND tenant_id=?', id, tenant); if (!p) throw new HttpError(404, 'Player not found'); return p; };
const retracted = (tenant) => new Set(q.all('SELECT record_id FROM observation_retractions WHERE tenant_id=?', tenant).map(r => r.record_id));
const recordsOf = (tenant, playerId, key) => q.all('SELECT * FROM observation_records WHERE tenant_id=? AND player_id=? AND match_key=? ORDER BY created_at, rowid', tenant, playerId, key);
const retractionOf = (tenant, id) => q.get('SELECT * FROM observation_retractions WHERE tenant_id=? AND record_id=?', tenant, id);
const activeOf = (tenant, playerId, key) => recordsOf(tenant, playerId, key).filter(r => !retractionOf(tenant, r.id));

// All active records of the same match (any player) must agree on match length and half-time minute.
function consistency(tenant, key, lenU, halfU, ignoreIds = []) {
  const other = q.all('SELECT id,match_length_u,half_at_u FROM observation_records WHERE tenant_id=? AND match_key=?', tenant, key).filter(r => !ignoreIds.includes(r.id) && !retractionOf(tenant, r.id));
  const bad = other.find(r => r.match_length_u !== lenU || (r.half_at_u ?? null) !== (halfU ?? null));
  if (bad) throw new HttpError(422, `This match already has footage records with match length ${O.toMin(bad.match_length_u)} minutes and half-time ${bad.half_at_u == null ? 'not entered' : 'at minute ' + O.toMin(bad.half_at_u)}. All clips of one match must agree. Retract the earlier records first if they were wrong.`);
}

// ---------------------------------------------------------------- group of (player, match)
function groupOf(tenant, playerId, key) {
  const all = recordsOf(tenant, playerId, key), active = all.filter(r => !retractionOf(tenant, r.id)), ref = (active[0] || all[0]);
  if (!ref) return null;
  const pooled = active.flatMap(r => JSON.parse(r.intervals_json).map(([s, e]) => [O.toMin(s), O.toMin(e)]));
  const cov = O.coverage({ intervals: pooled, match_length_min: O.toMin(ref.match_length_u), half_at_min: O.toMin(ref.half_at_u) });
  const cs = q.all('SELECT * FROM observation_counts WHERE tenant_id=? AND player_id=? AND match_key=? ORDER BY counted_at, rowid', tenant, playerId, key), byLabel = new Map();
  for (const c of cs) { const m = byLabel.get(c.label) || {}; m[c.half] = { count: c.count_n, observed_min: O.toMin(c.observed_u), counted_by: c.counted_by, counted_at: c.counted_at }; byLabel.set(c.label, m); } // latest per half wins
  const actions = [...byLabel.entries()].map(([label, counts]) => ({ label, counts, ...O.actionTotals(cov, counts) }));
  return { player_id: playerId, match_key: key, fixture_id: ref.fixture_id, match_label: ref.match_label, is_synthetic: all.some(r => r.is_synthetic), records_total: all.length, records_active: active.length,
    clock_aligned: active.length ? active.every(r => r.clock_aligned === 1) : null, clock_aligned_count: active.filter(r => r.clock_aligned === 1).length, coverage: cov, actions, last_at: all[all.length - 1].created_at, _all: all };
}
function present(g, user, detail, tenant = user.tenant_id) {
  const p = q.get('SELECT id,name,minor,position FROM players WHERE id=? AND tenant_id=?', g.player_id, tenant), seePlayers = auth.can(user, 'player.view'), initialsOnly = seePlayers && !!p && auth.isMinor(p) && !auth.can(user, 'minor.view');
  const out = { player: { id: seePlayers ? g.player_id : auth.aliasId(tenant, g.player_id), name: seePlayers && p ? auth.playerName(user, p) : null, name_hidden: !seePlayers, name_initials_only: initialsOnly, position: seePlayers && p ? p.position : null },
    match_key: g.match_key, fixture_id: g.fixture_id, match_label: g.match_label, is_synthetic: g.is_synthetic, label: g.is_synthetic ? SYN : null, records_total: g.records_total, records_active: g.records_active,
    clock_aligned: g.clock_aligned, clock_aligned_count: g.clock_aligned_count, coverage: g.coverage, actions: g.actions, last_at: g.last_at };
  if (detail) out.records = g._all.map(r => { const rt = retractionOf(tenant, r.id);
    return { id: r.id, clip_ref: seePlayers ? r.clip_ref : null, clip_ref_withheld: !seePlayers, remark: seePlayers ? r.note : null, intervals: JSON.parse(r.intervals_json).map(([s, e]) => ({ start: O.toMin(s), end: O.toMin(e) })), clock_aligned: r.clock_aligned === 1,
      active: !rt, retracted_reason: rt && seePlayers ? rt.reason : null, retracted_at: rt ? rt.created_at : null, created_by: r.created_by, created_at: r.created_at, is_synthetic: !!r.is_synthetic }; });
  return out;
}
const pageParams = (query) => {
  const num = (v, def, max, name) => { if (v == null || v === '') return def; if (!/^\d+$/.test(String(v))) throw new HttpError(422, `${name} must be a whole number`); return Math.min(max, Number(v)); };
  return { limit: Math.max(1, num(query.limit, CAPS.list(), 200, 'limit')), offset: num(query.offset, 0, 1e9, 'offset') };
};
const wrap = (fn) => { try { return fn(); } catch (e) { if (e instanceof O.ObservationError) throw new HttpError(422, e.message, { code: e.code }); throw e; } };

// ---------------------------------------------------------------- synthetic sample (deterministic, idempotent, synthetic tenants only)
function ensure(tenant) {
  if (!isSyn(tenant)) return { skipped: true, note: 'Synthetic observation records are only created for a synthetic tenant.' };
  if (q.get('SELECT 1 AS x FROM observation_records WHERE tenant_id=? AND is_synthetic=1 LIMIT 1', tenant)) return { skipped: false, seeded: false };
  collectors.ensure('fixtures', tenant); // outside our transaction
  const pl = q.all("SELECT id FROM players WHERE tenant_id=? AND id LIKE 'p\\_%' ESCAPE '\\' AND minor=0 ORDER BY id LIMIT 3", tenant), fx = q.all("SELECT id,home,away,match_date FROM open_fixtures WHERE tenant_id=? AND source='synthetic' ORDER BY id LIMIT 3", tenant);
  if (pl.length < 3 || fx.length < 3) return { skipped: true, note: 'Not enough synthetic players or fixtures to build the sample.' };
  const at = '2026-11-20T10:00:00.000Z', U = O.SCALE;
  // A: the F17 example (clips at 0-20 and 15-30 give 30 minutes, second half unknown). B: first half whole, second half in part. C: whole match watched.
  const plan = [
    { p: pl[0].id, f: fx[0], clips: [['Synthetic clip A1', [[0, 20]], 1], ['Synthetic clip A2', [[15, 30]], 1]], counts: [] },
    { p: pl[1].id, f: fx[1], clips: [['Synthetic clip B1', [[0, 45]], 1], ['Synthetic clip B2', [[60, 75]], 0]], counts: [['first', 14, 45], ['second', 6, 15]] },
    { p: pl[2].id, f: fx[2], clips: [['Synthetic clip C1', [[0, 90]], 1]], counts: [['first', 19, 45], ['second', 22, 45]] },
  ];
  q.tx(() => {
    plan.forEach((s, i) => {
      s.clips.forEach(([ref, ivs, aligned], j) => q.run('INSERT INTO observation_records(id,tenant_id,player_id,match_key,fixture_id,match_label,match_length_u,half_at_u,clock_aligned,clip_ref,intervals_json,note,created_by,created_at,is_synthetic) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,1)',
        `ob_syn_${i + 1}_${j + 1}_${tenant}`, tenant, s.p, 'fx:' + s.f.id, s.f.id, `${s.f.home} v ${s.f.away} (${s.f.match_date})`, 90 * U, 45 * U, aligned, ref, JSON.stringify(ivs.map(([a, b]) => [a * U, b * U])), SYN + ': invented clip, not real footage', 'system', at));
      s.counts.forEach(([half, n, obs], j) => q.run('INSERT INTO observation_counts VALUES(?,?,?,?,?,?,?,?,?,?,1)', `oc_syn_${i + 1}_${j + 1}_${tenant}`, tenant, s.p, 'fx:' + s.f.id, half, 'passes', n, obs * U, 'system', at));
    });
    audit.log(tenant, 'system', 'observation.sample_seeded', 'tenant', tenant, { groups: plan.length, label: SYN });
  });
  return { skipped: false, seeded: true };
}

// ---------------------------------------------------------------- API
function register(router) {
  router.get('/observation', 'observation.view', ({ tenant, user, query }) => {
    ensure(tenant);
    const { limit, offset } = pageParams(query), syn = isSyn(tenant), canWrite = auth.can(user, 'observation.write');
    const keys = q.all('SELECT player_id,match_key,MAX(created_at) AS last_at FROM observation_records WHERE tenant_id=? GROUP BY player_id,match_key ORDER BY last_at DESC, player_id, match_key LIMIT ? OFFSET ?', tenant, limit, offset);
    const total = q.get('SELECT COUNT(*) AS n FROM (SELECT 1 FROM observation_records WHERE tenant_id=? GROUP BY player_id,match_key)', tenant).n;
    return { is_synthetic: syn, label: syn ? SYN + ': invented players, matches and clips, not real footage' : null, can_write: canWrite, not_shown: NOT_SHOWN, max_match_min: O.MAX_MATCH_MIN,
      caps: { intervals: CAPS.intervals(), per_match: CAPS.perMatch() },
      empty: total === 0, empty_note: total ? null : 'No footage has been recorded in this workspace. Nothing is invented to fill the gap: minutes observed are unknown, not zero.',
      groups: keys.map(k => present(groupOf(tenant, k.player_id, k.match_key), user, false, tenant)), total, limit, offset, truncated: offset + keys.length < total,
      players: canWrite ? q.all('SELECT id,name,position,minor FROM players WHERE tenant_id=? ORDER BY id LIMIT 500', tenant).map(r => ({ id: r.id, name: auth.playerName(user, r), position: r.position })) : [],
      fixtures: canWrite ? q.all('SELECT id,home,away,match_date,competition FROM open_fixtures WHERE tenant_id=? ORDER BY match_date, id LIMIT 300', tenant).map(f => ({ id: f.id, label: `${f.home} v ${f.away}`, match_date: f.match_date, competition: f.competition })) : [] };
  });
  router.get('/observation/coverage', 'observation.view', ({ tenant, user, query }) => {
    const p = getPlayer(tenant, query.player_id), m = readMatch(tenant, query), g = groupOf(tenant, p.id, m.key);
    if (!g) return { player: { id: p.id }, match_key: m.key, match_label: m.label, records_total: 0, records_active: 0, coverage: null, actions: [], unknown: true, unknown_note: 'No footage has been recorded for this player in this match. Minutes observed are unknown, not zero.' };
    return present(g, user, true, tenant);
  });
  router.post('/observation', 'observation.write', ({ tenant, user, body }) => {
    body = body || {}; const p = getPlayer(tenant, body.player_id), m = readMatch(tenant, body);
    const clip = clean(body.clip_ref); if (!clip) throw new HttpError(422, 'clip_ref required (a reference to the clip, text only)'); if (clip.length > 120) throw new HttpError(422, 'clip_ref must be at most 120 characters');
    const note = body.note == null ? null : clean(body.note); if (note && note.length > 200) throw new HttpError(422, 'note must be at most 200 characters');
    if (typeof body.clock_aligned !== 'boolean') throw new HttpError(422, 'clock_aligned must be true or false: true only if you converted the clip time to match-clock minutes yourself');
    let lenU, halfU, ivs;
    wrap(() => { lenU = O.matchLengthUnits(body.match_length_min); halfU = O.halfAtUnits(body.half_at_min, lenU); ivs = O.normalize(body.intervals, body.match_length_min, { max: CAPS.intervals() }); });
    let replaces = null; if (body.replaces != null && body.replaces !== '') { replaces = q.get('SELECT * FROM observation_records WHERE id=? AND tenant_id=?', String(body.replaces), tenant);
      if (!replaces || replaces.player_id !== p.id || replaces.match_key !== m.key) throw new HttpError(422, 'replaces must be a record of the same player and match'); if (retractionOf(tenant, replaces.id)) throw new HttpError(422, 'that record is already retracted'); }
    const id = uid('ob'), ts = now();
    q.tx(() => {
      if (q.get('SELECT COUNT(*) AS n FROM observation_records WHERE tenant_id=? AND created_by=? AND created_at>=?', tenant, user.id, ts.slice(0, 10) + 'T00:00:00.000Z').n >= CAPS.userDay()) throw new HttpError(429, `You have reached your daily limit of footage records (${CAPS.userDay()}). Try again tomorrow (UTC).`);
      if (q.get('SELECT COUNT(*) AS n FROM observation_records WHERE tenant_id=? AND is_synthetic=0', tenant).n >= CAPS.records()) throw new HttpError(429, `This workspace has reached its limit of footage records (${CAPS.records()}).`);
      if (activeOf(tenant, p.id, m.key).length - (replaces ? 1 : 0) >= CAPS.perMatch()) throw new HttpError(429, `This player and match already have ${CAPS.perMatch()} active clips.`);
      consistency(tenant, m.key, lenU, halfU, replaces ? [replaces.id] : []);
      q.run('INSERT INTO observation_records(id,tenant_id,player_id,match_key,fixture_id,match_label,match_length_u,half_at_u,clock_aligned,clip_ref,intervals_json,note,created_by,created_at,is_synthetic) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,0)',
        id, tenant, p.id, m.key, m.fixture_id, m.label, lenU, halfU, body.clock_aligned ? 1 : 0, clip, JSON.stringify(ivs), note || null, user.id, ts);
      if (replaces) q.run('INSERT INTO observation_retractions VALUES(?,?,?,?,?,?,?)', uid('or'), tenant, replaces.id, 'replaced by a corrected record', id, user.id, ts);
      const g = groupOf(tenant, p.id, m.key);
      audit.log(tenant, user.id, 'observation.create', 'player', p.id, { record: id, match_key: m.key, clip_ref_sha256: sha256(clip), intervals: ivs.length, clock_aligned: !!body.clock_aligned, replaces: replaces ? replaces.id : null, observed_min: g.coverage.observed_min });
    });
    return present(groupOf(tenant, p.id, m.key), user, true, tenant);
  });
  router.post('/observation/:id/retract', 'observation.write', ({ tenant, user, params, body }) => {
    const r = q.get('SELECT * FROM observation_records WHERE id=? AND tenant_id=?', params.id, tenant); if (!r) throw new HttpError(404, 'Record not found');
    const reason = clean((body || {}).reason); if (!reason) throw new HttpError(422, 'reason required'); if (reason.length > 200) throw new HttpError(422, 'reason must be at most 200 characters');
    if (retractionOf(tenant, r.id)) throw new HttpError(422, 'that record is already retracted');
    const ts = now();
    q.tx(() => { q.run('INSERT INTO observation_retractions VALUES(?,?,?,?,?,?,?)', uid('or'), tenant, r.id, reason, null, user.id, ts); const g = groupOf(tenant, r.player_id, r.match_key);
      audit.log(tenant, user.id, 'observation.retract', 'player', r.player_id, { record: r.id, match_key: r.match_key, reason_sha256: sha256(reason), observed_min: g.coverage.observed_min }); });
    return present(groupOf(tenant, r.player_id, r.match_key), user, true, tenant);
  });
  router.post('/observation/counts', 'observation.write', ({ tenant, user, body }) => {
    body = body || {}; const p = getPlayer(tenant, body.player_id), m = readMatch(tenant, body), g0 = groupOf(tenant, p.id, m.key);
    if (!g0 || !g0.records_active) throw new HttpError(422, 'no active footage record for this player and match: nothing to count; the totals stay unknown');
    const label = clean(body.label); if (!label) throw new HttpError(422, 'label required, for example "passes"'); if (label.length > 40) throw new HttpError(422, 'label must be at most 40 characters');
    const count = typeof body.count === 'string' && /^\d+$/.test(body.count.trim()) ? Number(body.count) : body.count;
    const h = wrap(() => O.checkCountAllowed(g0.coverage, body.half, count)), ts = now(), id = uid('oc');
    q.tx(() => {
      if (q.get('SELECT COUNT(*) AS n FROM observation_counts WHERE tenant_id=? AND is_synthetic=0', tenant).n >= CAPS.counts()) throw new HttpError(429, `This workspace has reached its limit of counts (${CAPS.counts()}).`);
      q.run('INSERT INTO observation_counts VALUES(?,?,?,?,?,?,?,?,?,?,0)', id, tenant, p.id, m.key, body.half, label, count, Math.round(h.observed_min * O.SCALE), user.id, ts);
      audit.log(tenant, user.id, 'observation.count', 'player', p.id, { count: id, match_key: m.key, half: body.half, label_sha256: sha256(label), value: count, observed_min: h.observed_min });
    });
    return present(groupOf(tenant, p.id, m.key), user, true, tenant);
  });
}
module.exports = { register, ensure, PERMS, NOT_SHOWN, groupOf, CAPS };
