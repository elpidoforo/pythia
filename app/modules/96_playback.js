'use strict';
// Tagged Playback (F16): playlists of tagged clips for a player or brief, with a per-clip decision on whether the stored link may be opened.
// Pythia never serves, fetches, embeds or checks video. It decides from grants a person typed in, and returns the stored link only when the decision is allow.
//   Grants are user-entered per source (link, embed, clip, download), never assumed: a licence label in the Rights Register is shown as context but is not a grant,
//   and one grant type never implies another. Unknown start or expiry is treated as unknown and denied (lib/playback.js, tested).
//   When playback is denied the permitted text (tag, match time as minute within the half, note) stays visible.
// Grants, playlists, playlist items and opens are append-only (SQLite triggers). A later grant row for the same source and type supersedes the earlier one; the history stays.
// Every row carries tenant_id. Synthetic rows (is_synthetic=1, labelled "Synthetic sample") exist only in a synthetic tenant; a real workspace starts empty.
const { q, migrate } = require('../lib/db'); const { uid, now, HttpError } = require('../lib/util'); const audit = require('../lib/audit'); const auth = require('../lib/auth');
const P = require('../lib/playback'); const FS = require('../lib/filmstatus'); const collectors = require('../lib/collectors');

migrate('playback_001', `
CREATE TABLE playback_grants (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, source_key TEXT NOT NULL, source_id TEXT, source_label TEXT NOT NULL, grant_type TEXT NOT NULL, status TEXT NOT NULL, valid_from TEXT, expires_at TEXT, evidence_note TEXT, recorded_by TEXT NOT NULL, recorded_at TEXT NOT NULL, is_synthetic INTEGER NOT NULL DEFAULT 0);
CREATE INDEX playback_grants_t ON playback_grants(tenant_id, source_key);
CREATE TABLE playback_playlists (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, title TEXT NOT NULL, player_id TEXT, brief_id TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL, is_synthetic INTEGER NOT NULL DEFAULT 0);
CREATE INDEX playback_playlists_t ON playback_playlists(tenant_id, created_at);
CREATE TABLE playback_items (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, playlist_id TEXT NOT NULL, seq INTEGER NOT NULL, clip_ref TEXT NOT NULL, clip_url TEXT, source_key TEXT, source_label TEXT, use_type TEXT NOT NULL, tag TEXT, note TEXT, half INTEGER, minute_in_half INTEGER, offset_s REAL, clip_length_s REAL, added_by TEXT NOT NULL, created_at TEXT NOT NULL, is_synthetic INTEGER NOT NULL DEFAULT 0, UNIQUE(playlist_id, seq));
CREATE INDEX playback_items_t ON playback_items(tenant_id, playlist_id);
CREATE TABLE playback_opens (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, item_id TEXT NOT NULL, user_id TEXT NOT NULL, allowed INTEGER NOT NULL, reason TEXT NOT NULL, at TEXT NOT NULL);
CREATE INDEX playback_opens_u ON playback_opens(tenant_id, user_id, at);
${['grants', 'playlists', 'items', 'opens'].map(t => `CREATE TRIGGER playback_${t}_no_update BEFORE UPDATE ON playback_${t} BEGIN SELECT RAISE(ABORT, 'playback_${t} is append-only'); END;
CREATE TRIGGER playback_${t}_no_delete BEFORE DELETE ON playback_${t} BEGIN SELECT RAISE(ABORT, 'playback_${t} is append-only'); END;`).join('\n')}
`);

const PERMS = { sporting_director: ['playback.view', 'playback.write'], analyst: ['playback.view', 'playback.write'], head_coach: ['playback.view'], scout: ['playback.view'], admin: ['playback.view'] };
const SYN = 'Synthetic sample';
const cap = (name, def) => { const v = parseInt(process.env['PYTHIA_CAP_PLAYBACK_' + name], 10); return Number.isInteger(v) && v >= 0 ? v : def; };
const CAPS = { playlists: () => cap('PLAYLISTS', 500), items: () => cap('ITEMS', 200), grants: () => cap('GRANTS', 2000), userDay: () => cap('USER_DAY', 200), opensUserDay: () => cap('OPENS_USER_DAY', 500), text: 500 };
const isSyn = (tenant) => !!q.get('SELECT 1 AS x FROM tenants WHERE id=? AND is_synthetic=1', tenant);
const clean = (v) => String(v == null ? '' : v).normalize('NFC').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').trim();
const NOT_SHOWN = [
  'Pythia never plays, embeds, fetches or checks a video. It decides from grants a person typed in, and returns the stored link only when the decision is allowed. A link may be out of date or point to something else.',
  'A grant is never assumed. A licence label or an export flag in the Rights Register is shown as context only and is not a grant. A grant of one type (link, embed, clip, download) never implies another.',
  'An unknown expiry, an unknown start or a missing grant is not permission: playback is denied and the reason is shown.',
  'A bare expiry date runs to the end of that day (UTC). The decision uses the clock at the moment you open the clip.',
  'When playback is denied the permitted text stays visible: the tag, the match time as the minute within the half, and the note. That text is the club\'s own tagging, not a licensed feed.',
  'The match time is the half and the minute within that half (for example second half, 22nd minute). A 45th minute is read as the first half; a minute beyond 90 is not placed in a half.',
  'The opening offset is only offered when it lies inside the clip length. With an unknown clip length no offset is offered.',
  'The source of a clip is stated by a person. The clip index does not record one.',
  'Grants, playlists, playlist items and opens are never edited or deleted. A later grant for the same source and type replaces the earlier one in the decision; the history stays.',
  'A player flagged as a minor is shown by initials only, and free text on that player\'s items is withheld, unless your role may view minors. Without player.view (admin) no names, tags, notes or links are shown, only statuses and counts.',
];

const keyOf = (b) => {
  if (b.source_id != null && b.source_id !== '') { if (typeof b.source_id !== 'string') throw new HttpError(422, 'source_id must be a string'); return { key: 's:' + b.source_id, id: b.source_id, label: null }; }
  const l = clean(b.source_label); if (!l) return { key: null, id: null, label: null };
  if (l.length > 120) throw new HttpError(422, 'source_label must be at most 120 characters');
  return { key: 'l:' + l.toLowerCase().replace(/\s+/g, ' '), id: null, label: l };
};
// Resolves a source for a write: a Rights Register source of this tenant (its name becomes the label) or a typed label.
function resolveSource(tenant, b, required) {
  const k = keyOf(b);
  if (k.id) { const s = q.get('SELECT id,name FROM sources WHERE id=? AND tenant_id=?', k.id, tenant); if (!s) throw new HttpError(404, 'Source not found'); return { ...k, label: s.name }; }
  if (required && !k.key) throw new HttpError(422, 'source_id or source_label required');
  return k;
}
const dateField = (v, name) => { if (v == null || v === '') return null; if (typeof v !== 'string' || P.toMs(v, false) == null || !/^\d{4}-\d{2}-\d{2}$/.test(v.trim())) throw new HttpError(422, `${name} must be a date as YYYY-MM-DD, or empty for unknown`); return v.trim(); };
const numField = (v, name, max) => { if (v == null || v === '') return null; if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > max) throw new HttpError(422, `${name} must be a number from 0 to ${max}`); return v; };
const urlField = (v) => { const s = clean(v); if (!s) return null; if (s.length > 500) throw new HttpError(422, 'clip_url must be at most 500 characters'); if (/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^https?:/i.test(s)) throw new HttpError(422, 'clip_url must be an http(s) address or a plain local path label; it is stored as text and never fetched'); return s; };
const allGrants = (tenant) => q.all('SELECT * FROM playback_grants WHERE tenant_id=? ORDER BY rowid', tenant);
const grantRows = (rows) => rows.map(g => ({ source_key: g.source_key, grant_type: g.grant_type, status: g.status, valid_from: g.valid_from, expires_at: g.expires_at, recorded_at: g.recorded_at }));

function grantView(g, user) {
  const seeText = auth.can(user, 'video.view'), src = g.source_id ? q.get('SELECT name,licence_type,commercial_use,export_allowed,renewal_date FROM sources WHERE id=? AND tenant_id=?', g.source_id, g.tenant_id) : null;
  return { id: g.id, source_key: g.source_key, source_id: g.source_id, source_label: g.source_label, grant_type: g.grant_type, status: g.status, valid_from: g.valid_from, expires_at: g.expires_at, expiry_known: g.expires_at != null, evidence_note: seeText ? g.evidence_note : null, recorded_by: g.recorded_by, recorded_at: g.recorded_at, is_synthetic: !!g.is_synthetic,
    rights_register: src ? { name: src.name, licence_type: src.licence_type, commercial_use: src.commercial_use, export_allowed: !!src.export_allowed, renewal_date: src.renewal_date, note: 'Context from the Rights Register. It is not a grant and sets no date here.' } : null };
}
// Everything an item needs from existing rows: the clip index row, the player, the stored link.
function clipFacts(tenant, item) {
  const clip = q.get('SELECT clip_ref,player_id,minute,tag,length_s FROM clips WHERE tenant_id=? AND clip_ref=?', tenant, item.clip_ref);
  const tagRow = q.get("SELECT clip_url,player_id FROM cliptag_tags WHERE tenant_id=? AND clip_ref=? AND clip_url IS NOT NULL AND clip_url<>'' ORDER BY rowid DESC LIMIT 1", tenant, item.clip_ref);
  return { clip, link: item.clip_url || (tagRow && tagRow.clip_url) || null, player_id: (clip && clip.player_id) || null };
}
function evalItem(tenant, item, grants, at) {
  const f = clipFacts(tenant, item), ht = item.half == null && f.clip && f.clip.minute != null ? P.halfTime(f.clip.minute) : null;
  const e = P.evaluateItem({ tag: item.tag || (f.clip && f.clip.tag) || null, note: item.note, half: item.half != null ? item.half : ht && ht.ok ? ht.half : null, minute_in_half: item.minute_in_half != null ? item.minute_in_half : ht && ht.ok ? ht.minute_in_half : null,
    offset_s: item.offset_s, clip_length_s: item.clip_length_s != null ? item.clip_length_s : f.clip ? f.clip.length_s : null, source_key: item.source_key, use: item.use_type, link: f.link }, grants, at);
  return { e, link: f.link };
}
// A clip is masked when its own player is a flagged minor and the viewer lacks minor.view, whatever the playlist is for.
function clipOwnerMasked(tenant, user, item) { const f = clipFacts(tenant, item); const o = f.player_id ? playerOf(tenant, f.player_id) : null; return !!(o && auth.isMinor(o) && !auth.can(user, 'minor.view')); }
function itemView(tenant, user, item, grants, at, playerMasked0) {
  const playerMasked = playerMasked0 || clipOwnerMasked(tenant, user, item);
  const { e, link: stored } = evalItem(tenant, item, grants, at), film = FS.classifyFilm({ exists: true, link: stored, decision: e.decision }), seePlayers = auth.can(user, 'player.view'), seeText = seePlayers && !playerMasked;
  return { id: item.id, seq: item.seq, clip_ref: seePlayers ? item.clip_ref : null, use: item.use_type, source_label: item.source_label, source_key: item.source_key,
    text: seeText ? e.text : { tag: null, note: null, match_time: e.text.match_time, match_time_reason: e.text.match_time_reason }, text_withheld: !seeText, second_half: e.second_half,
    decision: { allow: e.decision.allow, reason: e.decision.reason, detail: e.decision.detail, grant: e.decision.grant }, open_at: e.open_at, has_stored_link: !!stored, film_status: film.status, film_reason: film.reason, playable: film.status === 'playable_authorized', added_by: item.added_by, created_at: item.created_at, is_synthetic: !!item.is_synthetic };
}
function playerOf(tenant, id) { return id ? q.get('SELECT id,name,minor FROM players WHERE id=? AND tenant_id=?', id, tenant) : null; }
function playlistView(tenant, user, pl, full) {
  const at = now(), grants = grantRows(allGrants(tenant)), seePlayers = auth.can(user, 'player.view'), p = playerOf(tenant, pl.player_id), masked = !!(p && auth.isMinor(p) && !auth.can(user, 'minor.view'));
  const items = q.all('SELECT * FROM playback_items WHERE tenant_id=? AND playlist_id=? ORDER BY seq', tenant, pl.id).map(i => itemView(tenant, user, i, grants, at, masked));
  const brief = pl.brief_id ? q.get('SELECT id,title FROM briefs WHERE id=? AND tenant_id=?', pl.brief_id, tenant) : null;
  const out = { id: pl.id, title: seePlayers && !masked ? pl.title : null, title_withheld: !(seePlayers && !masked), player: p ? { id: seePlayers ? p.id : auth.aliasId(tenant, p.id), name: seePlayers ? auth.playerName(user, p) : null, name_hidden: !seePlayers, initials_only: seePlayers && masked } : null,
    brief: brief && seePlayers ? { id: brief.id, title: brief.title } : null, created_by: pl.created_by, created_at: pl.created_at, is_synthetic: !!pl.is_synthetic, label: pl.is_synthetic ? SYN : null, summary: P.summarise(items.map(i => ({ decision: i.decision }))), decided_at: at };
  return full ? { ...out, items } : out;
}
const getPlaylist = (tenant, id) => { const r = q.get('SELECT * FROM playback_playlists WHERE id=? AND tenant_id=?', id, tenant); if (!r) throw new HttpError(404, 'Playlist not found'); return r; };
const userDayWrites = (tenant, uid_, ts) => { const d = ts.slice(0, 10) + 'T00:00:00.000Z'; return q.get('SELECT (SELECT COUNT(*) FROM playback_grants WHERE tenant_id=? AND recorded_by=? AND recorded_at>=?) + (SELECT COUNT(*) FROM playback_playlists WHERE tenant_id=? AND created_by=? AND created_at>=?) + (SELECT COUNT(*) FROM playback_items WHERE tenant_id=? AND added_by=? AND created_at>=?) AS n', tenant, uid_, d, tenant, uid_, d, tenant, uid_, d).n; };

// ---------------------------------------------------------------- film status (one status everywhere: lib/filmstatus.js)
// The status of one clip for this workspace at this moment. Candidates: every playlist item for the clip (each decided by the grants now), or, when no item covers it,
// the newest Clip Tagger link with no decision. playable_authorized needs an allowing decision AND a non-placeholder http(s) link. The stored link itself is never returned.
// restricted: the latest grant for the clip's source was withdrawn, or its Rights Register source is not exportable. Restricted clips are omitted from exports.
function filmStatus(tenant, clipRef, ctx) {
  ctx = ctx || {}; const grants = ctx.grants || grantRows(allGrants(tenant)), at = ctx.at || now();
  const clip = q.get('SELECT clip_ref,player_id FROM clips WHERE tenant_id=? AND clip_ref=?', tenant, clipRef), tag = q.get('SELECT player_id FROM cliptag_tags WHERE tenant_id=? AND clip_ref=? ORDER BY rowid DESC LIMIT 1', tenant, clipRef);
  const items = q.all('SELECT * FROM playback_items WHERE tenant_id=? AND clip_ref=? ORDER BY rowid DESC', tenant, clipRef), exists = !!(clip || tag || items.length);
  let cands = items.map(it => { const { e, link } = evalItem(tenant, it, grants, at); const c = FS.classifyFilm({ exists, link, decision: e.decision }); return { ...c, item_id: it.id, decision_reason: e.decision.reason, open_at: e.open_at, source_key: it.source_key }; });
  if (!cands.length) { const t = q.get("SELECT clip_url FROM cliptag_tags WHERE tenant_id=? AND clip_ref=? AND clip_url IS NOT NULL AND clip_url<>'' ORDER BY rowid DESC LIMIT 1", tenant, clipRef); cands = [{ ...FS.classifyFilm({ exists, link: t ? t.clip_url : null, decision: null }), item_id: null, decision_reason: null, open_at: null, source_key: null }]; }
  const b = FS.best(cands);
  let restricted = null;
  if (!b || b.status !== 'playable_authorized') { if (cands.some(c => c.decision_reason === 'withdrawn')) restricted = 'grant_withdrawn'; }
  for (const c of cands) { if (c.source_key && c.source_key.startsWith('s:')) { const s = q.get('SELECT export_allowed FROM sources WHERE id=? AND tenant_id=?', c.source_key.slice(2), tenant); if (s && !s.export_allowed) restricted = restricted || 'source_not_exportable'; } }
  const playable = b.status === 'playable_authorized';
  return { clip_ref: clipRef, status: b.status, reason: b.reason, placeholder_reason: b.placeholder_reason, has_link: b.has_link, decision_reason: b.decision_reason, playback_item_id: playable ? b.item_id : null, open_at: playable ? b.open_at : null, restricted: !!restricted, restricted_reason: restricted };
}

// ---------------------------------------------------------------- synthetic sample (deterministic, idempotent, synthetic tenants only)
// Dates are fixed so the sample reads the same on any day: one grant runs to 2099, one ended on 2026-06-30, one has no expiry on record.
function ensure(tenant) {
  if (!isSyn(tenant)) return { skipped: true, note: 'A synthetic sample is only created for a synthetic tenant.' };
  if (q.get('SELECT 1 AS x FROM playback_grants WHERE tenant_id=? AND is_synthetic=1 LIMIT 1', tenant)) return { skipped: false, seeded: false };
  collectors.ensure('clips', tenant);
  const rows = q.all("SELECT c.clip_ref, c.player_id, c.minute FROM clips c JOIN players p ON p.id=c.player_id AND p.tenant_id=c.tenant_id WHERE c.tenant_id=? AND c.is_synthetic=1 AND p.minor=0 AND p.id LIKE 'p\\_%' ESCAPE '\\' ORDER BY c.player_id, c.id", tenant);
  const by = {}; rows.forEach(r => { (by[r.player_id] = by[r.player_id] || []).push(r); });
  const pid = Object.keys(by).sort((a, b) => by[b].filter(c => c.minute > 45).length - by[a].filter(c => c.minute > 45).length || (a < b ? -1 : 1))[0];
  if (!pid) return { skipped: true, note: 'No synthetic clips to build the sample from.' };
  const clips = by[pid], at = '2026-12-02T09:00:00.000Z', L = (s) => `${SYN}: ${s}`;
  const grants = [['source A (stated link and embed grants)', 'link', 'granted', '2026-01-01', '2099-12-31'], ['source A (stated link and embed grants)', 'embed', 'granted', '2026-01-01', '2026-06-30'], ['source B (expiry not recorded)', 'link', 'granted', '2026-01-01', null], ['source C (clip grant only)', 'clip', 'granted', '2026-01-01', '2099-12-31']];
  const plan = [[0, 'source A (stated link and embed grants)', 'link'], [1 % clips.length, 'source A (stated link and embed grants)', 'embed'], [2 % clips.length, 'source B (expiry not recorded)', 'link'], [0, 'source C (clip grant only)', 'download'], [1 % clips.length, 'source E (no grant entered)', 'link']];
  q.tx(() => {
    grants.forEach(([label, type, status, from, to], i) => { const l = L(label); q.run('INSERT INTO playback_grants VALUES(?,?,?,?,?,?,?,?,?,?,?,?,1)', 'pbg_syn_' + (i + 1) + '_' + tenant, tenant, 'l:' + l.toLowerCase(), null, l, type, status, from, to, L('invented grant terms for the worked example'), 'system', at); });
    q.run('INSERT INTO playback_playlists VALUES(?,?,?,?,NULL,?,?,1)', 'pbl_syn_' + tenant, tenant, L('second-half clips, worked example'), pid, 'system', at);
    plan.forEach(([ci, label, use], i) => {
      const c = clips[ci], l = L(label), cl = q.get('SELECT length_s FROM clips WHERE tenant_id=? AND clip_ref=?', tenant, c.clip_ref);
      q.run('INSERT INTO playback_items VALUES(?,?,?,?,?,?,?,?,?,?,?,NULL,NULL,?,NULL,?,?,1)', 'pbi_syn_' + (i + 1) + '_' + tenant, tenant, 'pbl_syn_' + tenant, i + 1, c.clip_ref, 'https://example.invalid/synthetic-playback/' + c.clip_ref, 'l:' + l.toLowerCase(), l, use, null, L('invented note for the worked example'), cl && cl.length_s ? Math.floor(cl.length_s / 2) : null, 'system', at);
    });
    audit.log(tenant, 'system', 'playback.sample_seeded', 'player', pid, { grants: grants.length, items: plan.length, label: SYN });
  });
  return { skipped: false, seeded: true };
}

// ---------------------------------------------------------------- API
function register(router) {
  const V = 'playback.view', W = 'playback.write';
  router.get('/playback', V, ({ tenant, user, query }) => {
    ensure(tenant);
    const syn = isSyn(tenant), num = (v, def, max) => (v == null || v === '' ? def : /^\d+$/.test(String(v)) ? Math.min(max, Number(v)) : (() => { throw new HttpError(422, 'limit and offset must be whole numbers'); })());
    const limit = Math.max(1, num(query.limit, 50, 200)), offset = num(query.offset, 0, 1e9), seePlayers = auth.can(user, 'player.view');
    const total = q.get('SELECT COUNT(*) AS n FROM playback_playlists WHERE tenant_id=?', tenant).n;
    const pls = q.all('SELECT * FROM playback_playlists WHERE tenant_id=? ORDER BY created_at DESC, id LIMIT ? OFFSET ?', tenant, limit, offset).map(p => playlistView(tenant, user, p, false));
    const grants = q.all('SELECT * FROM playback_grants WHERE tenant_id=? ORDER BY rowid DESC LIMIT 500', tenant).map(g => grantView(g, user));
    const canWrite = auth.can(user, W);
    return { is_synthetic: syn, label: syn ? SYN + ': invented players, sources, grants and dates, not real rights' : null, can_write: canWrite, can_see_players: seePlayers, can_open: auth.can(user, 'video.view'), grant_types: P.GRANT_TYPES, reasons: P.REASONS, not_shown: NOT_SHOWN,
      caps: { playlists: CAPS.playlists(), items_per_playlist: CAPS.items(), grants: CAPS.grants(), writes_per_user_day: CAPS.userDay(), opens_per_user_day: CAPS.opensUserDay() },
      empty: total === 0 && grants.length === 0, empty_note: total === 0 && grants.length === 0 ? 'No grant and no playlist has been entered in this workspace. Grants are typed in per source and are never assumed; nothing is invented to fill the gap.' : null,
      playlists: pls, total, limit, offset, truncated: offset + pls.length < total, grants,
      sources: canWrite ? q.all('SELECT id,name,licence_type,export_allowed,renewal_date FROM sources WHERE tenant_id=? ORDER BY name LIMIT 200', tenant).map(s => ({ ...s, export_allowed: !!s.export_allowed })) : [],
      players: canWrite && seePlayers ? q.all('SELECT id,name,minor FROM players WHERE tenant_id=? ORDER BY id LIMIT 200', tenant).map(p => ({ id: p.id, name: auth.playerName(user, p) })) : [],
      clips: canWrite && seePlayers ? q.all('SELECT clip_ref,player_id,minute,tag,length_s FROM clips WHERE tenant_id=? ORDER BY clip_ref LIMIT 300', tenant) : [] };
  });
  router.get('/playback/playlists/:id', V, ({ tenant, user, params }) => playlistView(tenant, user, getPlaylist(tenant, params.id), true));
  router.post('/playback/grants', W, ({ tenant, user, body }) => {
    body = body || {}; const src = resolveSource(tenant, body, true);
    if (!P.GRANT_TYPES.includes(body.grant_type)) throw new HttpError(422, 'grant_type must be one of ' + P.GRANT_TYPES.join(', '), { allowed: P.GRANT_TYPES });
    if (!P.STATUSES.includes(body.status || 'granted')) throw new HttpError(422, 'status must be granted or withdrawn');
    const status = body.status || 'granted', from = dateField(body.valid_from, 'valid_from'), to = dateField(body.expires_at, 'expires_at');
    if (from && to && P.toMs(to, true) < P.toMs(from, false)) throw new HttpError(422, 'expires_at is before valid_from');
    const note = clean(body.evidence_note); if (note.length > CAPS.text) throw new HttpError(422, `evidence_note must be at most ${CAPS.text} characters`);
    const warnings = []; if (status === 'granted' && !from) warnings.push('No start date: playback stays denied (start_unknown) until a start date is entered.'); if (status === 'granted' && !to) warnings.push('No expiry date: playback stays denied (expiry_unknown) until an expiry date is entered.');
    const ts = now(), id = uid('pbg');
    q.tx(() => {
      if (userDayWrites(tenant, user.id, ts) >= CAPS.userDay()) throw new HttpError(429, `You have reached your daily limit of playback entries (${CAPS.userDay()}). Try again tomorrow (UTC).`);
      if (q.get('SELECT COUNT(*) AS n FROM playback_grants WHERE tenant_id=? AND is_synthetic=0', tenant).n >= CAPS.grants()) throw new HttpError(429, `This workspace has reached its limit of grant records (${CAPS.grants()}).`);
      q.run('INSERT INTO playback_grants VALUES(?,?,?,?,?,?,?,?,?,?,?,?,0)', id, tenant, src.key, src.id, src.label, body.grant_type, status, from, to, note || null, user.id, ts);
      audit.log(tenant, user.id, 'playback.grant', 'source', src.key, { grant_id: id, grant_type: body.grant_type, status, valid_from: from, expires_at: to, expiry_known: to != null });
    });
    return { ...grantView(q.get('SELECT * FROM playback_grants WHERE id=?', id), user), warnings };
  });
  router.post('/playback/playlists', W, ({ tenant, user, body }) => {
    body = body || {}; const title = clean(body.title); if (!title) throw new HttpError(422, 'title required'); if (title.length > 120) throw new HttpError(422, 'title must be at most 120 characters');
    let player = null, brief = null;
    if (body.player_id != null && body.player_id !== '') { if (typeof body.player_id !== 'string' || !q.get('SELECT 1 AS x FROM players WHERE id=? AND tenant_id=?', body.player_id, tenant)) throw new HttpError(404, 'Player not found'); player = body.player_id; }
    if (body.brief_id != null && body.brief_id !== '') { if (typeof body.brief_id !== 'string' || !q.get('SELECT 1 AS x FROM briefs WHERE id=? AND tenant_id=?', body.brief_id, tenant)) throw new HttpError(404, 'Brief not found'); brief = body.brief_id; }
    if (!player && !brief) throw new HttpError(422, 'A playlist is for a player or a brief: player_id or brief_id required');
    const ts = now(), id = uid('pbl');
    q.tx(() => {
      if (userDayWrites(tenant, user.id, ts) >= CAPS.userDay()) throw new HttpError(429, `You have reached your daily limit of playback entries (${CAPS.userDay()}). Try again tomorrow (UTC).`);
      if (q.get('SELECT COUNT(*) AS n FROM playback_playlists WHERE tenant_id=? AND is_synthetic=0', tenant).n >= CAPS.playlists()) throw new HttpError(429, `This workspace has reached its limit of playlists (${CAPS.playlists()}).`);
      q.run('INSERT INTO playback_playlists VALUES(?,?,?,?,?,?,?,0)', id, tenant, title, player, brief, user.id, ts);
      audit.log(tenant, user.id, 'playback.playlist', 'playlist', id, { player_id: player, brief_id: brief });
    });
    return playlistView(tenant, user, getPlaylist(tenant, id), true);
  });
  router.post('/playback/playlists/:id/items', W, ({ tenant, user, params, body }) => {
    body = body || {}; const pl = getPlaylist(tenant, params.id), ref = clean(body.clip_ref);
    if (!ref || ref.length > 120) throw new HttpError(422, 'clip_ref required (at most 120 characters)');
    const clip = q.get('SELECT clip_ref,player_id,minute,tag,length_s FROM clips WHERE tenant_id=? AND clip_ref=?', tenant, ref), tagged = q.get('SELECT player_id FROM cliptag_tags WHERE tenant_id=? AND clip_ref=? ORDER BY rowid DESC LIMIT 1', tenant, ref);
    if (!clip && !tagged) throw new HttpError(404, 'Clip not found in this workspace: add it in Clip Tagger first');
    const clipPlayer = (clip && clip.player_id) || (tagged && tagged.player_id) || null; if (pl.player_id && clipPlayer && clipPlayer !== pl.player_id) throw new HttpError(422, 'This clip belongs to a different player than the playlist');
    if (!P.GRANT_TYPES.includes(body.use)) throw new HttpError(422, 'use must be one of ' + P.GRANT_TYPES.join(', '), { allowed: P.GRANT_TYPES });
    const src = resolveSource(tenant, body, false), url = urlField(body.clip_url), tag = clean(body.tag) || null, note = clean(body.note) || null;
    if ((tag && tag.length > 60) || (note && note.length > CAPS.text)) throw new HttpError(422, `tag must be at most 60 and note at most ${CAPS.text} characters`);
    let half = null, mih = null;
    if (body.half != null || body.minute_in_half != null) { const t = P.inHalf(body.half ?? null, body.minute_in_half ?? null); if (!t.ok) throw new HttpError(422, 'half must be 1 or 2 and minute_in_half a whole number from 0 to ' + P.MAX_IN_HALF + ' (' + t.reason + ')', { reason: t.reason }); half = t.half; mih = t.minute_in_half; }
    const off = numField(body.offset_s, 'offset_s', 36000), len = numField(body.clip_length_s, 'clip_length_s', 36000); if (len === 0) throw new HttpError(422, 'clip_length_s must be above 0');
    const knownLen = len != null ? len : clip && clip.length_s ? clip.length_s : null; if (off != null && knownLen != null && off > knownLen) throw new HttpError(422, `offset_s ${off} is beyond the clip length ${knownLen} s`, { reason: 'offset_out_of_bounds' });
    const ts = now(), id = uid('pbi'); let seq;
    q.tx(() => {
      if (userDayWrites(tenant, user.id, ts) >= CAPS.userDay()) throw new HttpError(429, `You have reached your daily limit of playback entries (${CAPS.userDay()}). Try again tomorrow (UTC).`);
      const n = q.get('SELECT COUNT(*) AS n, COALESCE(MAX(seq),0) AS m FROM playback_items WHERE tenant_id=? AND playlist_id=?', tenant, pl.id); if (n.n >= CAPS.items()) throw new HttpError(429, `This playlist has reached its limit of items (${CAPS.items()}).`);
      seq = n.m + 1; q.run('INSERT INTO playback_items VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0)', id, tenant, pl.id, seq, ref, url, src.key, src.label, body.use, tag, note, half, mih, off, len, user.id, ts);
      audit.log(tenant, user.id, 'playback.item', 'playlist', pl.id, { item_id: id, seq, clip_ref: ref, use: body.use, source_key: src.key, half, minute_in_half: mih, offset_s: off });
    });
    return playlistView(tenant, user, pl, true);
  });
  // The only route that returns a stored link. The decision is made at this moment, audited either way, and the link is returned only when allowed.
  router.post('/playback/items/:id/open', V, ({ tenant, user, params }) => {
    auth.require(user, 'video.view');
    const item = q.get('SELECT * FROM playback_items WHERE id=? AND tenant_id=?', params.id, tenant); if (!item) throw new HttpError(404, 'Item not found');
    const ts = now(), { e, link } = evalItem(tenant, item, grantRows(allGrants(tenant)), ts), id = uid('pbo');
    q.tx(() => {
      const d = ts.slice(0, 10) + 'T00:00:00.000Z';
      if (q.get('SELECT COUNT(*) AS n FROM playback_opens WHERE tenant_id=? AND user_id=? AND at>=?', tenant, user.id, d).n >= CAPS.opensUserDay()) throw new HttpError(429, `You have reached your daily limit of open requests (${CAPS.opensUserDay()}). Try again tomorrow (UTC).`);
      q.run('INSERT INTO playback_opens VALUES(?,?,?,?,?,?,?)', id, tenant, item.id, user.id, e.decision.allow ? 1 : 0, e.decision.reason, ts);
      audit.log(tenant, user.id, 'playback.open', 'item', item.id, { allow: e.decision.allow, reason: e.decision.reason, use: item.use_type, clip_ref: item.clip_ref });
    });
    const film = FS.classifyFilm({ exists: true, link, decision: e.decision });
    const p = playerOf(tenant, q.get('SELECT player_id FROM playback_playlists WHERE id=?', item.playlist_id).player_id), masked = !!(p && auth.isMinor(p) && !auth.can(user, 'minor.view')) || clipOwnerMasked(tenant, user, item);
    return { item_id: item.id, allow: e.decision.allow, reason: e.decision.reason, detail: e.decision.detail, grant: e.decision.grant, text: masked ? { ...e.text, note: null } : e.text, text_visible: true, open_at: e.open_at, link: e.decision.allow && film && film.status === 'playable_authorized' ? link : null, film_status: film.status, playable: film.status === 'playable_authorized', decided_at: ts, note: 'Pythia does not open or check the link. It is the text stored for this clip.' + (film.status === 'demonstration_placeholder' ? ' This stored address is a demonstration placeholder (reserved or synthetic): it does not resolve and is not playable footage.' : '') };
  });
}
module.exports = { register, ensure, PERMS, NOT_SHOWN, CAPS, filmStatus, grantsOf: (tenant) => grantRows(allGrants(tenant)) };
