'use strict';
// Frozen Reports (feature F31; was shown as Signed Reports, internal keys, routes and table names keep the old name): a frozen, dated report on one player, built from rows already in the platform; export rights are
// rechecked every time a report is retrieved; a correction is a NEW report that supersedes the original, once per recipient.
//
// HONEST LIMITS (also shown on the page):
//  * This is a hash-chained database record, NOT a cryptographic signature. Each report stores SHA-256 of its frozen body and a chain
//    hash that covers the previous report's chain hash. Anyone who can write to the database can rebuild the whole chain, so the chain
//    shows accidental or partial edits, not a determined insider. Deleting the newest report is not detectable by the chain alone.
//  * Real signing exists only if env PYTHIA_REPORT_KEY is set: then each new report also gets an HMAC-SHA256 of its chain hash.
//    HMAC is symmetric (anyone holding the key can forge) and is not a public-key signature. Unset key => 'hash only, unsigned'.
//  * Immutability: no update or delete route exists, and SQLite triggers abort UPDATE/DELETE on the report and retrieval tables.
//    A person with direct database access can drop the triggers; verify then reports tamper.
//  * Rights recheck mirrors the per-source export flag that 40_rights.js uses (sources.export_allowed=1, unknown = not exportable).
//    40_rights.js exports no reusable function (only register), so the one-line rule is mirrored here rather than called.
//    It checks the licence flag only. It is not legal advice and does not read the agreement text.
const crypto = require('node:crypto');
const auth = require('../lib/auth');
const { q, migrate } = require('../lib/db'); const { uid, now, sha256, HttpError } = require('../lib/util'); const audit = require('../lib/audit');
const SYN = 'Synthetic sample';
const SYN_LABEL = SYN + ': invented players and numbers, not real people';
const KIND_NOTE = 'Hash-chained database record. Not a cryptographic signature unless a report key is configured on the server.';

migrate('signedreports_001', `
CREATE TABLE signed_reports (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, tenant_id TEXT NOT NULL, player_id TEXT NOT NULL, kind TEXT NOT NULL, version INTEGER NOT NULL,
  supersedes TEXT, correction_recipient TEXT, recipient_key TEXT, correction_reason TEXT, author TEXT NOT NULL, created_at TEXT NOT NULL, body TEXT NOT NULL,
  content_hash TEXT NOT NULL, previous_hash TEXT NOT NULL, chain_hash TEXT NOT NULL, signature TEXT, signature_mode TEXT NOT NULL, is_synthetic INTEGER NOT NULL DEFAULT 0, label TEXT NOT NULL);
CREATE INDEX signed_reports_t ON signed_reports(tenant_id, seq);
CREATE UNIQUE INDEX signed_reports_once ON signed_reports(tenant_id, supersedes, recipient_key) WHERE supersedes IS NOT NULL;
CREATE TABLE signed_report_retrievals (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, report_id TEXT NOT NULL, recipient TEXT NOT NULL, retrieved_by TEXT NOT NULL, ts TEXT NOT NULL, outcome TEXT NOT NULL, reason TEXT);
CREATE INDEX signed_report_retrievals_t ON signed_report_retrievals(tenant_id, report_id);
CREATE TRIGGER signed_reports_no_update BEFORE UPDATE ON signed_reports BEGIN SELECT RAISE(ABORT, 'signed_reports is append-only'); END;
CREATE TRIGGER signed_reports_no_delete BEFORE DELETE ON signed_reports BEGIN SELECT RAISE(ABORT, 'signed_reports is append-only'); END;
CREATE TRIGGER signed_report_retrievals_no_update BEFORE UPDATE ON signed_report_retrievals BEGIN SELECT RAISE(ABORT, 'signed_report_retrievals is append-only'); END;
CREATE TRIGGER signed_report_retrievals_no_delete BEFORE DELETE ON signed_report_retrievals BEGIN SELECT RAISE(ABORT, 'signed_report_retrievals is append-only'); END;
`);

const METRICS = [
  { key: 'm_prog_passes', label: 'Progressive passes /90' }, { key: 'm_aerials_won', label: 'Aerials won /90' }, { key: 'm_def_actions', label: 'Defensive actions /90' },
  { key: 'm_final_third_passes', label: 'Final-third passes /90' }, { key: 'm_av90', label: 'Action value /90 (AV90)' },
];
const NOT_SHOWN = [
  'The report freezes the stored rows as they were at the creation time. It does not say they are correct, only what the platform held.',
  'A missing figure is stored as unknown (null). It is never filled with zero.',
  'The hash chain shows edits made without rebuilding the chain. It is not a cryptographic signature and does not prove who wrote the report.',
  'A player flagged as a minor is shown by initials only, unless your role may view minors (sporting director). The stored body keeps the full name; only the display is masked.',
  'Export rights are rechecked against the current source register at each retrieval. The check reads the licence flag only, not the agreement text.',
];

const isSyn = (tenant) => !!q.get('SELECT 1 AS x FROM tenants WHERE id=? AND is_synthetic=1', tenant);
const clean = (v) => String(v == null ? '' : v).normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
const recipientParam = (v) => { const s = clean(v); if (!s) throw new HttpError(422, 'recipient required'); if (s.length > 120) throw new HttpError(422, 'recipient must be at most 120 characters'); return s; };
const recipientKey = (s) => clean(s).toLowerCase();
// Caps (overridable by env so tests can use small numbers). Read at call time.
const cap = (name, def) => { const v = parseInt(process.env['PYTHIA_CAP_' + name], 10); return Number.isInteger(v) && v >= 0 ? v : def; };
const CAPS = { reports: () => cap('SR_REPORTS', 2000), corrections: () => cap('SR_CORRECTIONS', 200), perReportRetrievals: () => cap('SR_RETRIEVALS_PER_REPORT', 500), perUserHour: () => cap('SR_RETRIEVALS_PER_USER_HOUR', 60) };
const pageParams = (query) => {
  const num = (v, def, max, name) => { if (v == null || v === '') return def; if (!/^\d+$/.test(String(v))) throw new HttpError(422, `${name} must be a whole number`); return Math.min(max, Number(v)); };
  const limit = num(query.limit, 200, 500, 'limit'); return { limit: Math.max(1, limit), offset: num(query.offset, 0, 1e9, 'offset') };
};

// ------------------------------------------------------------------ signing (optional, real node:crypto HMAC)
const signingKey = () => process.env.PYTHIA_REPORT_KEY || '';
const hmac = (key, text) => crypto.createHmac('sha256', key).update(text).digest('hex');
const modeNow = () => (signingKey() ? 'hmac-sha256' : 'hash only, unsigned');
function chainInput(r) { // everything except the body (covered by content_hash); a JSON array, so no field can shift into another through a separator
  return JSON.stringify([r.previous_hash, r.content_hash, r.id, r.tenant_id, r.player_id, r.kind, Number(r.version), r.supersedes || '', r.correction_recipient || '', sha256(r.correction_reason || ''), r.author, r.created_at, r.is_synthetic ? 1 : 0, r.label || '']);
}
const chainHashOf = (r) => sha256(chainInput(r));

// ------------------------------------------------------------------ frozen body
function snapshot(tenant, playerId, correction) {
  const p = q.get('SELECT p.id,p.name,p.position,c.name AS club FROM players p LEFT JOIN clubs c ON c.id=p.club_id AND c.tenant_id=p.tenant_id WHERE p.id=? AND p.tenant_id=?', playerId, tenant);
  if (!p) throw new HttpError(404, 'Player not found');
  const rows = q.all(`SELECT s.season,s.minutes,s.m_prog_passes,s.m_aerials_won,s.m_def_actions,s.m_final_third_passes,s.m_av90,s.source_id,c.name AS club,k.name AS competition,
      r.name AS source_name,r.kind AS source_kind,r.licence_type AS source_licence
    FROM player_seasons s LEFT JOIN clubs c ON c.id=s.club_id AND c.tenant_id=s.tenant_id LEFT JOIN competitions k ON k.id=s.competition_id AND k.tenant_id=s.tenant_id
    LEFT JOIN sources r ON r.id=s.source_id AND r.tenant_id=s.tenant_id WHERE s.player_id=? AND s.tenant_id=? ORDER BY s.season, s.id`, playerId, tenant);
  if (!rows.length) throw new HttpError(422, `${p.name} has no season rows, so there is nothing to report. No report is made from unknown data.`);
  const syn = isSyn(tenant);
  const seasons = rows.map(r => ({
    season: r.season, club: r.club ?? null, competition: r.competition ?? null, minutes: r.minutes ?? null,
    metrics: Object.fromEntries(METRICS.map(m => [m.key, r[m.key] ?? null])),
    source_id: r.source_id ?? null, evidence_label: r.source_id ? `Source: ${r.source_name ?? 'not in the source register'} (${r.source_kind ?? 'unknown kind'}); licence: ${r.source_licence ?? 'unknown'}` : 'Source unknown: no source recorded for this row',
  }));
  const ids = [...new Set(seasons.map(s => s.source_id).filter(Boolean))].sort();
  const body = {
    schema: 'pythia.signed_report.v1', is_synthetic: syn, label: syn ? SYN_LABEL : 'Real tenant data: figures are stored rows as held at creation time',
    player: { id: p.id, name: p.name, position: p.position, club: p.club ?? null }, metric_labels: METRICS, seasons,
    source_ids: ids, rows_without_source: seasons.filter(s => !s.source_id).length, not_shown: NOT_SHOWN,
  };
  if (correction) body.correction = correction;
  return body;
}

// Field-by-field difference between the original frozen body and the rows as they are now. Only data fields are compared (not the notes).
// Seasons are matched by season label plus order within that season. A missing value is null, never zero.
const MAX_CHANGES = 100;
function diffBodies(a, b) {
  const out = [], put = (path, from, to) => { if (JSON.stringify(from ?? null) !== JSON.stringify(to ?? null)) out.push({ path, from: from ?? null, to: to ?? null }); };
  for (const k of ['is_synthetic', 'label']) put(k, a[k], b[k]);
  for (const k of ['name', 'position', 'club']) put('player.' + k, (a.player || {})[k], (b.player || {})[k]);
  const key = (list) => { const seen = {}; return new Map((list || []).map(x => { seen[x.season] = (seen[x.season] || 0) + 1; return [x.season + '#' + seen[x.season], x]; })); };
  const ma = key(a.seasons), mb = key(b.seasons);
  for (const [k, x] of ma) {
    const y = mb.get(k), label = 'season ' + k.replace(/#1$/, '');
    if (!y) { out.push({ path: label, from: 'present', to: 'removed' }); continue; }
    for (const f of ['club', 'competition', 'minutes', 'source_id', 'evidence_label']) put(label + '.' + f, x[f], y[f]);
    for (const m of METRICS) put(label + '.' + m.key, (x.metrics || {})[m.key], (y.metrics || {})[m.key]);
  }
  for (const k of mb.keys()) if (!ma.has(k)) out.push({ path: 'season ' + k.replace(/#1$/, ''), from: 'absent', to: 'added' });
  return out;
}

// ------------------------------------------------------------------ issue (create or correct): the only write path
function issue(tenant, author, playerId, opts = {}) {
  let snap;
  if (opts.original) {
    const fresh = snapshot(tenant, playerId, null), changes = diffBodies(JSON.parse(opts.original.body), fresh);
    if (!changes.length && !opts.allowUnchanged) throw new HttpError(422, 'Nothing changed: the stored rows are identical to the original report, so a correction would not correct anything.', { code: 'nothing_changed' });
    snap = { ...fresh, correction: { supersedes: opts.original.id, supersedes_content_hash: opts.original.content_hash, recipient: opts.recipient, reason: opts.reason, changes_total: changes.length, changes: changes.slice(0, MAX_CHANGES), changes_truncated: changes.length > MAX_CHANGES } };
  } else snap = snapshot(tenant, playerId, null);
  const body = JSON.stringify(snap);
  try {
    return q.tx(() => {
      if (opts.idempotent) {
        const newest = q.get("SELECT * FROM signed_reports WHERE tenant_id=? AND player_id=? AND kind='report' ORDER BY seq DESC LIMIT 1", tenant, playerId);
        if (newest && newest.content_hash === sha256(body)) return { ...newest, existing: true };
      }
      if (opts.cap != null) { if (q.get('SELECT COUNT(*) AS n FROM signed_reports WHERE tenant_id=?', tenant).n >= opts.cap) throw new HttpError(429, 'This workspace has reached its limit of frozen reports.'); }
      const prev = q.get('SELECT chain_hash FROM signed_reports WHERE tenant_id=? ORDER BY seq DESC LIMIT 1', tenant);
      const n = opts.original ? q.get('SELECT COUNT(*) AS n FROM signed_reports WHERE tenant_id=? AND supersedes=?', tenant, opts.original.id).n : 0;
      if (opts.original && opts.correctionCap != null && n >= opts.correctionCap) throw new HttpError(429, 'This report has reached its limit of corrections.');
      const r = {
        id: opts.id || uid('sr'), tenant_id: tenant, player_id: playerId, kind: opts.original ? 'correction' : 'report', version: opts.original ? 2 + n : 1,
        supersedes: opts.original ? opts.original.id : null, correction_recipient: opts.original ? opts.recipient : null, recipient_key: opts.original ? recipientKey(opts.recipient) : null,
        correction_reason: opts.original ? opts.reason : null, author, created_at: opts.created_at || now(), body, content_hash: sha256(body), previous_hash: prev ? prev.chain_hash : 'GENESIS',
      };
      const syn = isSyn(tenant) ? 1 : 0; r.is_synthetic = syn; r.label = syn ? SYN_LABEL : 'Real tenant report'; r.chain_hash = chainHashOf(r);
      const key = signingKey(); r.signature = key ? hmac(key, r.chain_hash) : null; r.signature_mode = key ? 'hmac-sha256' : 'hash only, unsigned';
      q.run('INSERT INTO signed_reports(id,tenant_id,player_id,kind,version,supersedes,correction_recipient,recipient_key,correction_reason,author,created_at,body,content_hash,previous_hash,chain_hash,signature,signature_mode,is_synthetic,label) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        r.id, tenant, playerId, r.kind, r.version, r.supersedes, r.correction_recipient, r.recipient_key, r.correction_reason, author, r.created_at, body, r.content_hash, r.previous_hash, r.chain_hash, r.signature, r.signature_mode, syn, r.label);
      if (opts.onIssued) opts.onIssued(r);
      return r;
    });
  } catch (e) {
    if (/UNIQUE constraint failed: signed_reports\.tenant_id, signed_reports\.supersedes/.test(e.message) || /signed_reports_once/.test(e.message)) throw new HttpError(409, `A correction for recipient "${opts.recipient}" was already issued for this report. Each recipient gets one correction per original.`);
    throw e;
  }
}

// ------------------------------------------------------------------ views
const meta = (r) => ({ id: r.id, player_id: r.player_id, kind: r.kind, version: r.version, author: r.author, created_at: r.created_at, content_hash: r.content_hash, previous_hash: r.previous_hash, chain_hash: r.chain_hash, signature_mode: r.signature_mode, supersedes: r.supersedes, correction_recipient: r.correction_recipient, correction_reason: r.correction_reason, is_synthetic: !!r.is_synthetic, label: r.label });
function corrections(tenant, id) { return q.all('SELECT id,correction_recipient AS recipient,correction_reason AS reason,created_at,version FROM signed_reports WHERE tenant_id=? AND supersedes=? ORDER BY seq', tenant, id); }
const getReport = (tenant, id) => { const r = q.get('SELECT * FROM signed_reports WHERE id=? AND tenant_id=?', id, tenant); if (!r) throw new HttpError(404, 'Report not found'); return r; };

// Rights recheck, run at every retrieval against the CURRENT source register. Unknown or missing => not exportable (same default as 40_rights.js).
function rightsCheck(tenant, bodyObj) {
  // The source set and the unsourced-row count are derived from the frozen rows (seasons[].source_id), never from the stored summary fields.
  const seasons = Array.isArray(bodyObj.seasons) ? bodyObj.seasons : [], reasons = [], sources = [];
  const sourceIds = [...new Set(seasons.map(x => x && x.source_id).filter(v => typeof v === 'string' && v))].sort();
  const withoutSource = seasons.filter(x => !x || typeof x.source_id !== 'string' || !x.source_id).length;
  for (const id of sourceIds) {
    const s = q.get('SELECT id,name,export_allowed FROM sources WHERE id=? AND tenant_id=?', id, tenant);
    if (!s) { sources.push({ id, name: null, export_allowed_now: null }); reasons.push(`Source ${id} is no longer in the source register, so its export rights are unknown and treated as not exportable.`); continue; }
    sources.push({ id, name: s.name, export_allowed_now: s.export_allowed === 1 });
    if (s.export_allowed !== 1) reasons.push(`Source "${s.name}" is not exportable under the current rights register.`);
  }
  if (withoutSource > 0) reasons.push(`${withoutSource} row(s) have no recorded source, so their export rights are unknown and treated as not exportable.`);
  if (!seasons.length) reasons.push('The report lists no season rows, so its export rights are unknown.');
  return { allowed: reasons.length === 0, checked_at: now(), reasons, sources };
}

function verifyReport(tenant, r) {
  const content_ok = sha256(r.body) === r.content_hash;
  const chain_hash_ok = chainHashOf(r) === r.chain_hash;
  const prev = q.get('SELECT chain_hash FROM signed_reports WHERE tenant_id=? AND seq<? ORDER BY seq DESC LIMIT 1', tenant, r.seq);
  const link_ok = r.previous_hash === (prev ? prev.chain_hash : 'GENESIS');
  let signature = { mode: r.signature_mode, ok: null, note: 'Unsigned: hash only, no key was configured when this report was made.' };
  if (r.signature) {
    const key = signingKey();
    if (!key) signature = { mode: r.signature_mode, ok: null, note: 'Signed with HMAC, but PYTHIA_REPORT_KEY is not set on this server, so the signature cannot be checked now.' };
    else { const a = Buffer.from(hmac(key, r.chain_hash)), b = Buffer.from(String(r.signature)); const ok = a.length === b.length && crypto.timingSafeEqual(a, b); signature = { mode: r.signature_mode, ok, note: ok ? 'HMAC matches (symmetric key: this shows the key holder signed it, not who).' : 'HMAC does not match.' }; }
  }
  const reasons = []; if (!content_ok) reasons.push('Stored body no longer matches its content hash.'); if (!chain_hash_ok) reasons.push('Chain hash does not match the stored fields.'); if (!link_ok) reasons.push('Previous hash does not match the report before it (a report was edited, removed or inserted).'); if (signature.ok === false) reasons.push('Signature check failed.');
  return { id: r.id, tamper: reasons.length > 0, content_hash_ok: content_ok, chain_hash_ok, link_ok, signature, reasons, recomputed_content_hash: sha256(r.body), stored_content_hash: r.content_hash, note: KIND_NOTE };
}
function verifyChain(tenant) {
  let prev = 'GENESIS', n = 0;
  for (const r of q.all('SELECT * FROM signed_reports WHERE tenant_id=? ORDER BY seq', tenant)) {
    n++; if (r.previous_hash !== prev || sha256(r.body) !== r.content_hash || chainHashOf(r) !== r.chain_hash) return { ok: false, checked: n, broken_at: r.id };
    prev = r.chain_hash;
  }
  return { ok: true, checked: n, broken_at: null };
}

// ------------------------------------------------------------------ deterministic synthetic seed (idempotent; synthetic tenants only)
const SEED_TIMES = ['2026-11-20T09:00:00.000Z', '2026-11-21T10:30:00.000Z', '2026-11-22T14:15:00.000Z', '2026-11-25T11:00:00.000Z'];
function ensure(tenant) {
  if (!isSyn(tenant)) return false;
  if (q.get('SELECT 1 AS x FROM signed_reports WHERE tenant_id=? LIMIT 1', tenant)) return false;
  const ids = q.all("SELECT DISTINCT p.id FROM players p JOIN player_seasons s ON s.player_id=p.id AND s.tenant_id=p.tenant_id WHERE p.tenant_id=? AND p.id LIKE 'p\\_%' ESCAPE '\\' ORDER BY p.id LIMIT 3", tenant).map(r => r.id);
  if (ids.length < 3) return false;
  const author = q.get("SELECT id FROM users WHERE tenant_id=? AND role='analyst' ORDER BY id LIMIT 1", tenant), who = author ? author.id : 'system';
  const sd = q.get("SELECT id FROM users WHERE tenant_id=? AND role='sporting_director' ORDER BY id LIMIT 1", tenant);
  const made = ids.map((pid, i) => issue(tenant, i === 1 && sd ? sd.id : who, pid, { id: 'sr_syn_' + String(i + 1).padStart(3, '0'), created_at: SEED_TIMES[i] }));
  issue(tenant, who, ids[1], { id: 'sr_syn_004', created_at: SEED_TIMES[3], original: made[1], recipient: 'Synthetic recipient A (invented club board)', reason: `${SYN}: demonstration correction. Invented reason, no figure was actually wrong.`, allowUnchanged: true });
  audit.log(tenant, 'system', 'signedreports.seed', 'tenant', tenant, { reports: 4, synthetic: true });
  return true;
}

// ------------------------------------------------------------------ routes
function register(router) {
  const EMPTY_REAL = 'No frozen reports exist in this workspace yet. Nothing is shown until a report is created from real player rows; no sample data is mixed in.';
  const needPlayerView = (user) => { if (!auth.can(user, 'player.view')) throw new HttpError(403, 'Your role cannot view player details (player.view). You can still verify reports, read the chain and the retrieval log.'); };
  router.get('/signedreports', 'signedreport.view', ({ tenant, user, query }) => {
    ensure(tenant); const syn = isSyn(tenant), { limit, offset } = pageParams(query), seePlayers = auth.can(user, 'player.view');
    const where = query.player_id ? 'tenant_id=? AND player_id=?' : 'tenant_id=?', args = query.player_id ? [tenant, String(query.player_id)] : [tenant];
    const total = q.get(`SELECT COUNT(*) AS n FROM signed_reports WHERE ${where}`, ...args).n;
    const rows = q.all(`SELECT * FROM signed_reports WHERE ${where} ORDER BY seq DESC LIMIT ? OFFSET ?`, ...args, limit, offset);
    const sup = {}, verOf = {}; for (const r of q.all('SELECT id,version FROM signed_reports WHERE tenant_id=?', tenant)) verOf[r.id] = r.version; // lookup only: lets the page say "Corrects version M" / "Superseded by version N"
    for (const r of q.all('SELECT id,supersedes,correction_recipient,correction_reason,created_at,version FROM signed_reports WHERE tenant_id=? AND supersedes IS NOT NULL ORDER BY seq', tenant)) (sup[r.supersedes] = sup[r.supersedes] || []).push({ id: r.id, recipient: r.correction_recipient, version: r.version, created_at: r.created_at, correction_reason: r.correction_reason });
    const names = seePlayers ? Object.fromEntries(q.all('SELECT id,name,minor FROM players WHERE tenant_id=?', tenant).map(p => [p.id, auth.playerName(user, p)])) : {};
    return { is_synthetic: syn, label: syn ? SYN_LABEL : 'Real tenant: no sample data', empty: total === 0, message: total ? null : (syn ? 'No reports yet. Create one from a player.' : EMPTY_REAL), note: KIND_NOTE, signing: modeNow(), not_shown: NOT_SHOWN,
      total, limit, offset, truncated: offset + rows.length < total, player_names_hidden: !seePlayers,
      reports: rows.map(r => ({ ...meta(r), player_name: names[r.player_id] ?? null, superseded: !!sup[r.id], superseded_by: sup[r.id] || [], supersedes_version: r.supersedes ? (verOf[r.supersedes] ?? null) : null })) };
  });
  router.get('/signedreports/players', 'signedreport.view', ({ tenant, user }) => {
    needPlayerView(user);
    const rows = q.all('SELECT DISTINCT p.id,p.name,p.position,p.minor FROM players p JOIN player_seasons s ON s.player_id=p.id AND s.tenant_id=p.tenant_id WHERE p.tenant_id=? ORDER BY p.id LIMIT 300', tenant).map(r => ({ id: r.id, name: auth.playerName(user, r), position: r.position }));
    return { is_synthetic: isSyn(tenant), players: rows, empty: rows.length === 0, message: rows.length ? null : 'No players with season rows in this workspace.' };
  });
  router.get('/signedreports/chain', 'signedreport.view', ({ tenant }) => ({ ...verifyChain(tenant), note: KIND_NOTE }));
  router.post('/signedreports', 'signedreport.write', ({ tenant, user, body }) => {
    const pid = clean(body.player_id); if (!pid) throw new HttpError(400, 'player_id required');
    const r = issue(tenant, user.id, pid, { idempotent: true, cap: CAPS.reports(), onIssued: (x) => { if (!x.existing) audit.log(tenant, user.id, 'signedreport.create', 'signed_report', x.id, { player_id: pid, content_hash: x.content_hash, version: x.version }); } });
    return { ...meta(r), ...(r.existing ? { existing: true } : {}), note: KIND_NOTE };
  });
  router.post('/signedreports/:id/correct', 'signedreport.write', ({ tenant, user, params, body }) => {
    const orig = getReport(tenant, params.id);
    if (orig.kind !== 'report') throw new HttpError(422, 'Only an original report can be corrected; correct the original instead.');
    const recipient = recipientParam(body.recipient), reason = clean(body.reason);
    if (!reason) throw new HttpError(422, 'reason required'); if (reason.length > 1000) throw new HttpError(422, 'reason must be at most 1000 characters');
    const r = issue(tenant, user.id, orig.player_id, { original: orig, recipient, reason, correctionCap: CAPS.corrections(), onIssued: (x) => audit.log(tenant, user.id, 'signedreport.correct', 'signed_report', x.id, { supersedes: orig.id, recipient, content_hash: x.content_hash }) });
    const cb = JSON.parse(r.body).correction || {};
    return { ...meta(r), changes: cb.changes || [], changes_total: cb.changes_total ?? 0, note: KIND_NOTE };
  });
  router.get('/signedreports/:id/verify', 'signedreport.view', ({ tenant, params }) => verifyReport(tenant, getReport(tenant, params.id)));
  router.get('/signedreports/:id/retrievals', 'signedreport.view', ({ tenant, params }) => { getReport(tenant, params.id); return { retrievals: q.all('SELECT id,report_id,recipient,retrieved_by,ts,outcome,reason FROM signed_report_retrievals WHERE tenant_id=? AND report_id=? ORDER BY ts DESC, rowid DESC LIMIT 500', tenant, params.id) }; });
  // Retrieval: verifies the hash and chain first (tamper => 409, nothing delivered), then rechecks export rights now, and records the retrieval
  // (delivered or blocked) for this recipient. A GET with a logged side effect, on purpose. The body names a player, so it needs player.view.
  router.get('/signedreports/:id', 'signedreport.view', ({ tenant, user, params, query }) => {
    needPlayerView(user);
    const r = getReport(tenant, params.id), recipient = recipientParam(query.recipient);
    if (q.get('SELECT COUNT(*) AS n FROM signed_report_retrievals WHERE tenant_id=? AND report_id=?', tenant, r.id).n >= CAPS.perReportRetrievals()) throw new HttpError(429, 'This report has reached its limit of recorded retrievals.');
    const since = new Date(Date.now() - 3600000).toISOString();
    if (q.get('SELECT COUNT(*) AS n FROM signed_report_retrievals WHERE tenant_id=? AND retrieved_by=? AND ts>=?', tenant, user.id, since).n >= CAPS.perUserHour()) throw new HttpError(429, 'Too many retrievals in the last hour for this user. Try again later.');
    const ver = verifyReport(tenant, r), rid = uid('srr'), ts = now();
    if (ver.tamper) {
      q.tx(() => {
        q.run('INSERT INTO signed_report_retrievals VALUES(?,?,?,?,?,?,?,?)', rid, tenant, r.id, recipient, user.id, ts, 'blocked_tamper', ver.reasons.join(' | '));
        audit.log(tenant, user.id, 'signedreport.blocked_tamper', 'signed_report', r.id, { recipient, reasons: ver.reasons });
      });
      throw new HttpError(409, 'Retrieval blocked: this report failed its integrity check. No body is delivered.', { blocked: true, tamper: true, reasons: ver.reasons, retrieval_id: rid, report_id: r.id });
    }
    const b = JSON.parse(r.body), rights = rightsCheck(tenant, b);
    q.tx(() => {
      q.run('INSERT INTO signed_report_retrievals VALUES(?,?,?,?,?,?,?,?)', rid, tenant, r.id, recipient, user.id, ts, rights.allowed ? 'delivered' : 'blocked', rights.allowed ? null : rights.reasons.join(' | '));
      audit.log(tenant, user.id, rights.allowed ? 'signedreport.retrieve' : 'signedreport.blocked', 'signed_report', r.id, { recipient, allowed: rights.allowed });
    });
    if (!rights.allowed) throw new HttpError(403, 'Export blocked: ' + rights.reasons[0], { blocked: true, reasons: rights.reasons, rights, retrieval_id: rid, report_id: r.id });
    const pm = q.get('SELECT name,minor FROM players WHERE id=? AND tenant_id=?', r.player_id, tenant);
    if (pm && auth.isMinor(pm) && !auth.can(user, 'minor.view') && b.player) { b.player = { ...b.player, name: auth.initials(b.player.name), name_initials_only: true }; } // display only: the stored body and its hash are untouched
    const cs = corrections(tenant, r.id), mine = cs.find(c => recipientKey(c.recipient) === recipientKey(recipient)) || null;
    return { blocked: false, report: meta(r), body: b, rights, retrieval: { id: rid, recipient, ts },
      status: { superseded: cs.length > 0, superseded_by: cs, corrected_for_this_recipient: mine ? mine.id : null, note: cs.length ? 'This original stays retrievable, but a correction exists. Use the linked correction.' : null }, note: KIND_NOTE };
  });
}
module.exports = { register, ensure, issue, verifyReport, verifyChain, rightsCheck, METRICS };
