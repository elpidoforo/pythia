'use strict';
// Sealed player shortlist (P6): a separate, append-only, versioned snapshot of the BUYING club's pre-existing player candidates for one locked brief.
// It does not touch the supplier-club Sealed club list (club_lists, POST /briefs/:id/club-list), which keeps its original purpose (nominations).
//   - Each seal is a new version with a timestamp and a hash chained to the previous version; earlier versions are never edited or removed (SQLite triggers).
//   - Typed entries are resolved by exact player id or exact normalised name. An entry that cannot be tied to exactly one player is stored as unresolved and reported separately.
//   - The comparison with the final shortlist (funnel stages shortlist, approached, negotiating, signed) is computed in lib/sealedplayers.js at read time: existing (overlap),
//     introduced, dropped and unresolved. Prelist A,B and final B,C gives one overlapping name and one new name, C.
//   - "Did a new name prompt a viewing?" is never inferred. Records that exist after the seal (video verdicts, decision-log entries) are shown as candidates; a person records
//     yes or no with links to existing records, append-only. With nothing recorded the answer is "not recorded", which is unknown, not no.
//   - Pre-existing status rests on the club's own statement: Pythia records what was typed and when, and flags a list sealed after shortlist activity had already begun.
const { q, migrate } = require('../lib/db'); const { uid, now, sha256, HttpError } = require('../lib/util'); const audit = require('../lib/audit'); const auth = require('../lib/auth');
const S = require('../lib/sealedplayers');

migrate('sealedplayers_001', `
CREATE TABLE sealed_player_lists (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, brief_id TEXT NOT NULL, brief_version INTEGER NOT NULL, version INTEGER NOT NULL, sealed_at TEXT NOT NULL, sealed_by TEXT NOT NULL,
  source_note TEXT NOT NULL, list_hash TEXT NOT NULL, prev_hash TEXT, entry_count INTEGER NOT NULL, unresolved_count INTEGER NOT NULL, is_synthetic INTEGER NOT NULL DEFAULT 0, UNIQUE(tenant_id, brief_id, version));
CREATE INDEX sealed_player_lists_t ON sealed_player_lists(tenant_id, brief_id);
CREATE TABLE sealed_player_entries (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, list_id TEXT NOT NULL, pos INTEGER NOT NULL, entered_name TEXT, entered_player_id TEXT, player_id TEXT, resolution TEXT NOT NULL, candidates_json TEXT NOT NULL DEFAULT '[]', is_synthetic INTEGER NOT NULL DEFAULT 0);
CREATE INDEX sealed_player_entries_t ON sealed_player_entries(tenant_id, list_id);
CREATE TABLE sealed_player_viewings (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, brief_id TEXT NOT NULL, list_id TEXT NOT NULL, player_id TEXT NOT NULL, prompted TEXT NOT NULL, refs_json TEXT NOT NULL DEFAULT '[]', note TEXT, recorded_by TEXT NOT NULL, recorded_at TEXT NOT NULL, is_synthetic INTEGER NOT NULL DEFAULT 0);
CREATE INDEX sealed_player_viewings_t ON sealed_player_viewings(tenant_id, brief_id, player_id);
${['lists', 'entries', 'viewings'].map(t => `CREATE TRIGGER sealed_player_${t}_no_update BEFORE UPDATE ON sealed_player_${t} BEGIN SELECT RAISE(ABORT, 'sealed_player_${t} is append-only'); END;
CREATE TRIGGER sealed_player_${t}_no_delete BEFORE DELETE ON sealed_player_${t} BEGIN SELECT RAISE(ABORT, 'sealed_player_${t} is append-only'); END;`).join('\n')}
`);

const SYN = 'Synthetic sample', FINAL_STAGES = ['shortlist', 'approached', 'negotiating', 'signed'], STAGES = ['long_list', 'shortlist', 'approached', 'negotiating', 'signed', 'rejected'];
const cap = (name, def) => { const v = parseInt(process.env['PYTHIA_CAP_SEALEDPLAYERS_' + name], 10); return Number.isInteger(v) && v >= 0 ? v : def; };
const CAPS = { entries: () => cap('ENTRIES', 200), versions: () => cap('VERSIONS', 20), lists: () => cap('LISTS', 1000), userDay: () => cap('USER_DAY', 30), viewings: () => cap('VIEWINGS', 2000), refs: () => cap('REFS', 5), text: 300 };
const isSyn = (tenant) => !!q.get('SELECT 1 AS x FROM tenants WHERE id=? AND is_synthetic=1', tenant);
const clean = (v) => String(v == null ? '' : v).normalize('NFC').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').trim();
const NOT_SHOWN = [
  'This list is separate from the Sealed club list on the Brief Builder. That list names supplier clubs for nominations; this one names the buying club\'s own player candidates.',
  'Pre-existing status rests on the club\'s statement. Pythia records what was typed and when, with a hash chained to the previous version. It cannot prove that the club had these names before Pythia was used.',
  'Matching is exact: by player id, or by the exact name after ignoring case, accents and spacing. There is no fuzzy matching. A name that matches no player or more than one player is kept as unresolved and shown separately.',
  'An unresolved entry is never counted as existing, dropped or introduced. While any entry is unresolved, an introduced name might in fact be one of them: the page says so rather than choosing.',
  'The final list is the funnel of the brief at the moment you look (stages shortlist, approached, negotiating, signed). The comparison is recomputed each time; the sealed versions never change.',
  'Whether a new name prompted a viewing is not inferred. Records dated after the seal are shown as candidates only. A person records yes or no and links existing records; with nothing recorded the answer is not recorded, which is unknown, not no.',
  'Each new seal is a new version. Earlier versions stay readable and exportable. Nothing can be edited or deleted.',
  'Without player.view (admin) no names are shown and player ids are replaced by an opaque alias. Players flagged as minors show initials only unless the role has minor.view.',
];

const lockedBrief = (brief, tenant) => q.get("SELECT * FROM brief_versions WHERE brief_id=? AND tenant_id=? AND status='locked' ORDER BY version DESC LIMIT 1", brief, tenant);
function mustBrief(id, tenant) { const b = q.get('SELECT * FROM briefs WHERE id=? AND tenant_id=?', id, tenant); if (!b) throw new HttpError(404, 'Brief not found'); return b; }
const versionsOf = (tenant, brief) => q.all('SELECT * FROM sealed_player_lists WHERE tenant_id=? AND brief_id=? ORDER BY version', tenant, brief);
function pickList(tenant, brief, version) {
  const all = versionsOf(tenant, brief); if (!all.length) return { all, list: null };
  if (version == null || version === '') return { all, list: all[all.length - 1] };
  const v = Number(version), l = all.find(x => x.version === v); if (!Number.isInteger(v) || !l) throw new HttpError(404, 'No such version for this brief');
  return { all, list: l };
}
const finalStagesOf = (query) => { const raw = query && query.stages ? String(query.stages).split(',').map(s => s.trim()).filter(Boolean) : FINAL_STAGES; if (!raw.length || raw.some(s => !STAGES.includes(s))) throw new HttpError(422, 'stages must be a comma list of ' + STAGES.join(', ')); return raw; };
const finalIdsOf = (tenant, brief, stages) => q.all(`SELECT player_id FROM funnel WHERE tenant_id=? AND brief_id=? AND stage IN (${stages.map(() => '?').join(',')}) ORDER BY player_id`, tenant, brief, ...stages).map(r => r.player_id);
const entriesOf = (tenant, listId) => q.all('SELECT * FROM sealed_player_entries WHERE tenant_id=? AND list_id=? ORDER BY pos', tenant, listId).map(e => ({ ...e, candidates: JSON.parse(e.candidates_json) }));

// How a person-visible id/name is shown. Without player.view: alias and no names. A minor shows initials unless minor.view.
function viewer(tenant, user) {
  const see = auth.can(user, 'player.view'), cache = new Map();
  const row = (id) => { if (!cache.has(id)) cache.set(id, q.get('SELECT id,name,minor,position FROM players WHERE id=? AND tenant_id=?', id, tenant) || null); return cache.get(id); };
  return { see, id: (pid) => (pid == null ? null : see ? pid : auth.aliasId(tenant, pid)), name: (pid) => { const p = see && pid ? row(pid) : null; return p ? auth.playerName(user, p) : null; }, position: (pid) => { const p = see && pid ? row(pid) : null; return p ? p.position : null; }, typed: (s) => (see ? s : null) };
}
// Records that exist after the seal for one player on this brief: candidates for "prompted a viewing", never a claim.
function candidateRecords(tenant, brief, pid, sealedAt) {
  const v = q.all('SELECT id,clip_ref,verdict,ts,scout_id FROM video_verdicts WHERE tenant_id=? AND player_id=? AND ts>=? ORDER BY ts', tenant, pid, sealedAt).map(r => ({ kind: 'verdict', id: r.id, at: r.ts, summary: 'video verdict: ' + r.verdict, by: r.scout_id }));
  const d = q.all('SELECT id,state,ts,actor FROM decisions WHERE tenant_id=? AND brief_id=? AND player_id=? AND ts>=? ORDER BY ts', tenant, brief, pid, sealedAt).map(r => ({ kind: 'decision', id: r.id, at: r.ts, summary: 'decision log: ' + r.state, by: r.actor }));
  return [...v, ...d].sort((a, b) => String(a.at).localeCompare(String(b.at)));
}
const viewingState = (tenant, brief, pid, see) => {
  const rows = q.all('SELECT * FROM sealed_player_viewings WHERE tenant_id=? AND brief_id=? AND player_id=? ORDER BY recorded_at, rowid', tenant, brief, pid), last = rows[rows.length - 1];
  return last ? { state: last.prompted, refs: JSON.parse(last.refs_json), note: see === false ? null : last.note, recorded_by: see === false ? null : last.recorded_by, recorded_at: last.recorded_at, history: rows.length } : { state: 'not_recorded', refs: [], note: null, history: 0 };
};

// Full comparison of one sealed version with the final shortlist, masked for the viewer.
function build(tenant, user, brief, list, stages) {
  const V = viewer(tenant, user), entries = entriesOf(tenant, list.id), cmp = S.compare(entries, finalIdsOf(tenant, brief, stages));
  const first = versionsOf(tenant, brief)[0];
  const early = q.get('SELECT MIN(t) AS t FROM (SELECT MIN(updated_at) AS t FROM funnel WHERE tenant_id=? AND brief_id=? UNION ALL SELECT MIN(ts) AS t FROM decisions WHERE tenant_id=? AND brief_id=?)', tenant, brief, tenant, brief).t;
  const person = (pid) => ({ player_id: V.id(pid), name: V.name(pid), position: V.position(pid) });
  const introduced = cmp.introduced.map(pid => ({ ...person(pid), viewing: viewingState(tenant, brief, pid, V.see), candidate_records: candidateRecords(tenant, brief, pid, list.sealed_at) }));
  return {
    brief_id: brief, version: list.version, sealed_at: list.sealed_at, sealed_by: list.sealed_by, list_hash: list.list_hash, final_stages: stages, counts: cmp.counts,
    existing: cmp.existing.map(person), introduced, dropped: cmp.dropped.map(person),
    unresolved: cmp.unresolved.map(e => ({ pos: e.pos, entered_name: V.typed(e.entered_name), entered_player_id: V.typed(e.entered_player_id), resolution: e.resolution, candidates: V.see ? e.candidates : e.candidates.map(c => V.id(c)) })),
    introduced_may_include_unresolved: cmp.introduced_may_include_unresolved,
    sealed_after_shortlist_activity: !!(early && first && early < first.sealed_at), pre_existing_basis: V.see ? 'the club\'s own statement: ' + list.source_note : null,
    viewings_recorded: introduced.filter(i => i.viewing.state !== 'not_recorded').length,
  };
}

function exportRows(c) {
  const rows = [], add = (status, p, extra = {}) => rows.push({ version: c.version, sealed_at: c.sealed_at, status, player_id: p.player_id ?? '', name: p.name ?? '', entered_name: '', resolution: '', prompted_viewing: '', viewing_records: '', ...extra });
  for (const p of c.existing) add('existing', p, { resolution: 'matched' });
  for (const p of c.introduced) add('introduced', p, { resolution: 'matched', prompted_viewing: p.viewing.state, viewing_records: p.viewing.refs.map(r => r.kind + ':' + r.id).join(' ') });
  for (const p of c.dropped) add('sealed_not_on_final', p, { resolution: 'matched' });
  for (const u of c.unresolved) rows.push({ version: c.version, sealed_at: c.sealed_at, status: 'unresolved', player_id: u.entered_player_id ?? '', name: '', entered_name: u.entered_name ?? '', resolution: u.resolution, prompted_viewing: '', viewing_records: '' });
  return rows;
}
const EXPORT_COLS = ['version', 'sealed_at', 'status', 'player_id', 'name', 'entered_name', 'resolution', 'prompted_viewing', 'viewing_records'];

// Synthetic sample for the demo tenant: built on the Decision Pack sample brief (three shortlisted players). All invented, labelled Synthetic sample.
function ensure(tenant) {
  if (!isSyn(tenant)) return { skipped: true, note: 'A sample list is only created for a synthetic tenant.' };
  if (q.get('SELECT 1 AS x FROM sealed_player_lists WHERE tenant_id=? AND is_synthetic=1 LIMIT 1', tenant)) return { skipped: false, seeded: false };
  require('./92_decisionpack').ensure(tenant);
  const bid = 'b_dpsyn_' + tenant; if (!lockedBrief(bid, tenant)) return { skipped: true, note: 'The sample brief does not exist.' };
  const fin = finalIdsOf(tenant, bid, FINAL_STAGES); if (fin.length < 3) return { skipped: true, note: 'Not enough sample shortlist rows.' };
  const spare = q.get("SELECT id FROM players WHERE tenant_id=? AND id LIKE 'p\\_%' ESCAPE '\\' AND minor=0 AND id NOT IN (" + fin.map(() => '?').join(',') + ') ORDER BY id LIMIT 1', tenant, ...fin);
  if (!spare) return { skipped: true, note: 'No spare sample player.' };
  const at = '2026-11-24T09:00:00.000Z', lid = 'spl_syn_1_' + tenant;
  const items = [{ player_id: fin[0] }, { player_id: fin[1] }, { player_id: spare.id }, { name: SYN + ': name that matches no player' }];
  q.tx(() => {
    q.run('INSERT INTO sealed_player_lists(id,tenant_id,brief_id,brief_version,version,sealed_at,sealed_by,source_note,list_hash,prev_hash,entry_count,unresolved_count,is_synthetic) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,1)', lid, tenant, bid, 1, 1, at, 'u_sd', SYN + ': the club list as the club described it, invented for the demo', sha256([bid, 1, JSON.stringify(items), at]), null, items.length, 1);
    items.forEach((it, i) => q.run('INSERT INTO sealed_player_entries(id,tenant_id,list_id,pos,entered_name,entered_player_id,player_id,resolution,candidates_json,is_synthetic) VALUES(?,?,?,?,?,?,?,?,?,1)', `spe_syn_${i + 1}_${tenant}`, tenant, lid, i + 1, it.name || null, it.player_id || null, it.player_id || null, it.player_id ? 'player_id' : 'unmatched', '[]'));
    audit.log(tenant, 'system', 'sealedplayers.sample_seeded', 'brief', bid, { list: lid, label: SYN });
  });
  return { skipped: false, seeded: true };
}

function register(router) {
  const V = 'sealedplayers.view', W = 'sealedplayers.write';
  router.get('/sealedplayers', V, ({ tenant, user }) => {
    ensure(tenant);
    const briefs = q.all("SELECT b.id,b.title,MAX(v.version) AS brief_version FROM briefs b JOIN brief_versions v ON v.brief_id=b.id AND v.tenant_id=b.tenant_id AND v.status='locked' WHERE b.tenant_id=? GROUP BY b.id ORDER BY b.created_at DESC LIMIT 200", tenant)
      .map(b => { const vs = versionsOf(tenant, b.id), last = vs[vs.length - 1]; return { ...b, versions: vs.length, latest_version: last ? last.version : null, latest_sealed_at: last ? last.sealed_at : null }; });
    const syn = isSyn(tenant);
    return { is_synthetic: syn, label: syn ? SYN + ': invented players and lists, not real people' : null, can_write: auth.can(user, W), can_see_players: auth.can(user, 'player.view'), final_stages: FINAL_STAGES, caps: { entries: CAPS.entries(), versions: CAPS.versions() }, not_shown: NOT_SHOWN, briefs,
      empty: !briefs.length, empty_note: briefs.length ? null : 'No brief is locked in this workspace. Lock a brief first; a sealed player list belongs to a locked brief.' };
  });
  router.get('/briefs/:id/sealed-players', V, ({ tenant, user, params, query }) => {
    mustBrief(params.id, tenant); const { all, list } = pickList(tenant, params.id, query.version);
    const versions = all.map(l => ({ version: l.version, sealed_at: l.sealed_at, sealed_by: l.sealed_by, entries: l.entry_count, unresolved: l.unresolved_count, list_hash: l.list_hash, prev_hash: l.prev_hash, source_note: auth.can(user, 'player.view') ? l.source_note : null, is_synthetic: !!l.is_synthetic }));
    const verify = all.map((l, i) => ({ version: l.version, chain_ok: (i === 0 ? l.prev_hash == null : l.prev_hash === all[i - 1].list_hash) }));
    if (!list) return { brief_id: params.id, versions: [], comparison: null, chain: [], note: 'No player list has been sealed for this brief yet. Nothing is inferred: the introduced and existing names cannot be told apart without it.' };
    return { brief_id: params.id, versions, chain: verify, comparison: build(tenant, user, params.id, list, finalStagesOf(query)) };
  });
  router.post('/briefs/:id/sealed-players', W, ({ tenant, user, params, body }) => {
    body = body || {}; mustBrief(params.id, tenant); const lb = lockedBrief(params.id, tenant);
    if (!lb) throw new HttpError(409, 'Lock the brief before sealing the buying club\'s player list');
    if (!Array.isArray(body.entries) || !body.entries.length) throw new HttpError(422, 'entries[] is required: the club\'s existing candidates, each with a name or a player_id');
    if (body.entries.length > CAPS.entries()) throw new HttpError(422, `At most ${CAPS.entries()} entries per list`);
    const note = clean(body.source_note); if (note.length < 5 || note.length > CAPS.text) throw new HttpError(422, `source_note is required (5 to ${CAPS.text} characters): where the club's list came from and when the club made it`);
    const items = body.entries.map((e, i) => { if (!e || typeof e !== 'object') throw new HttpError(422, `entry ${i + 1} must be an object`); const name = clean(e.name).slice(0, 120), pid = clean(e.player_id).slice(0, 80); if (!name && !pid) throw new HttpError(422, `entry ${i + 1} needs a name or a player_id`); return { name, player_id: pid }; });
    const players = q.all('SELECT id,name FROM players WHERE tenant_id=?', tenant), ts = now(), id = uid('spl');
    const res = items.map(it => S.resolveEntry(it, players)), unresolved = res.filter(r => !S.isResolved(r.resolution)).length;
    return q.tx(() => {
      const prior = versionsOf(tenant, params.id), prev = prior[prior.length - 1];
      if (prior.length >= CAPS.versions()) throw new HttpError(429, `This brief has reached its limit of ${CAPS.versions()} sealed versions`);
      if (q.get('SELECT COUNT(*) AS n FROM sealed_player_lists WHERE tenant_id=?', tenant).n >= CAPS.lists()) throw new HttpError(429, 'This workspace has reached its limit of sealed lists');
      if (q.get('SELECT COUNT(*) AS n FROM sealed_player_lists WHERE tenant_id=? AND sealed_by=? AND sealed_at>=?', tenant, user.id, ts.slice(0, 10) + 'T00:00:00.000Z').n >= CAPS.userDay()) throw new HttpError(429, `You have reached your daily limit of ${CAPS.userDay()} sealed lists (UTC)`);
      const version = prev ? prev.version + 1 : 1, hash = sha256([params.id, version, lb.version, JSON.stringify(items.map((it, i) => [it.name, it.player_id, res[i].player_id, res[i].resolution])), ts, prev ? prev.list_hash : '']);
      q.run('INSERT INTO sealed_player_lists(id,tenant_id,brief_id,brief_version,version,sealed_at,sealed_by,source_note,list_hash,prev_hash,entry_count,unresolved_count,is_synthetic) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,0)', id, tenant, params.id, lb.version, version, ts, user.id, note, hash, prev ? prev.list_hash : null, items.length, unresolved);
      items.forEach((it, i) => q.run('INSERT INTO sealed_player_entries(id,tenant_id,list_id,pos,entered_name,entered_player_id,player_id,resolution,candidates_json,is_synthetic) VALUES(?,?,?,?,?,?,?,?,?,0)', uid('spe'), tenant, id, i + 1, it.name || null, it.player_id || null, res[i].player_id, res[i].resolution, JSON.stringify(res[i].candidates)));
      audit.log(tenant, user.id, 'sealedplayers.seal', 'brief', params.id, { list: id, version, brief_version: lb.version, entries: items.length, unresolved, hash });
      return { id, version, sealed_at: ts, list_hash: hash, entries: items.length, unresolved, resolutions: res.map(r => r.resolution) };
    });
  });
  // A person's record of whether an introduced name prompted a viewing, linked to existing records only.
  router.post('/briefs/:id/sealed-players/viewings', W, ({ tenant, user, params, body }) => {
    body = body || {}; mustBrief(params.id, tenant); const { list } = pickList(tenant, params.id, null); if (!list) throw new HttpError(409, 'No sealed list for this brief');
    const stages = FINAL_STAGES, c = S.compare(entriesOf(tenant, list.id), finalIdsOf(tenant, params.id, stages)), pid = clean(body.player_id);
    if (!c.introduced.includes(pid)) throw new HttpError(422, 'player_id must be an introduced name: on the final shortlist and not on the resolved part of the latest sealed list');
    if (!['yes', 'no'].includes(body.prompted)) throw new HttpError(422, 'prompted must be yes or no (leave it unrecorded if you do not know)');
    const note = clean(body.note) || null; if (note && note.length > CAPS.text) throw new HttpError(422, `note must be at most ${CAPS.text} characters`);
    const refs = Array.isArray(body.refs) ? body.refs : []; if (refs.length > CAPS.refs()) throw new HttpError(422, `At most ${CAPS.refs()} linked records`);
    if (body.prompted === 'yes' && !refs.length) throw new HttpError(422, 'A yes needs at least one linked existing record (a video verdict or a decision-log entry dated after the seal)');
    if (body.prompted === 'no' && refs.length) throw new HttpError(422, 'A no carries no linked records');
    const out = refs.map(r => {
      const kind = r && r.kind, rid = r && clean(r.id), row = kind === 'verdict' ? q.get('SELECT id,ts FROM video_verdicts WHERE id=? AND tenant_id=? AND player_id=?', rid, tenant, pid) : kind === 'decision' ? q.get('SELECT id,ts FROM decisions WHERE id=? AND tenant_id=? AND brief_id=? AND player_id=?', rid, tenant, params.id, pid) : null;
      if (!['verdict', 'decision'].includes(kind)) throw new HttpError(422, 'a linked record kind must be verdict or decision');
      if (!row) throw new HttpError(422, `${kind} ${rid} does not exist for this player in this workspace`);
      if (row.ts < list.sealed_at) throw new HttpError(422, `${kind} ${rid} is dated before the list was sealed, so it cannot be a viewing prompted by the new name`);
      return { kind, id: rid, at: row.ts };
    });
    if (q.get('SELECT COUNT(*) AS n FROM sealed_player_viewings WHERE tenant_id=?', tenant).n >= CAPS.viewings()) throw new HttpError(429, 'This workspace has reached its limit of viewing records');
    const id = uid('spv'), ts = now();
    q.tx(() => { q.run('INSERT INTO sealed_player_viewings(id,tenant_id,brief_id,list_id,player_id,prompted,refs_json,note,recorded_by,recorded_at,is_synthetic) VALUES(?,?,?,?,?,?,?,?,?,?,0)', id, tenant, params.id, list.id, pid, body.prompted, JSON.stringify(out), note, user.id, ts);
      audit.log(tenant, user.id, 'sealedplayers.viewing', 'player', pid, { brief: params.id, list: list.id, version: list.version, prompted: body.prompted, refs: out }); });
    return { id, prompted: body.prompted, refs: out, recorded_at: ts };
  });
  // Export for the pilot: existing, introduced, dropped and unresolved identities of one version. Same pattern as /export/players: a JSON body, audited; the csv field is the same rows as text.
  router.get('/briefs/:id/sealed-players/export', V, ({ tenant, user, params, query }) => {
    auth.require(user, 'export'); mustBrief(params.id, tenant); const { list } = pickList(tenant, params.id, query.version);
    if (!list) throw new HttpError(404, 'No sealed list for this brief');
    const c = build(tenant, user, params.id, list, finalStagesOf(query)), rows = exportRows(c), names = auth.can(user, 'player.view');
    audit.log(tenant, user.id, 'sealedplayers.export', 'brief', params.id, { version: list.version, rows: rows.length, names_included: names });
    return { is_synthetic: !!list.is_synthetic, brief_id: params.id, version: list.version, sealed_at: list.sealed_at, list_hash: list.list_hash, counts: c.counts, introduced_may_include_unresolved: c.introduced_may_include_unresolved, names_included: names,
      note: 'Pre-existing status rests on the club\'s statement. Unresolved entries are listed separately and are not counted as existing or introduced.' + (names ? '' : ' Names and player ids are withheld for your role.'),
      filename: `sealed-players-${params.id}-v${list.version}`, columns: EXPORT_COLS, rows, csv: S.toCsv(EXPORT_COLS, rows) };
  });
}
module.exports = { register, ensure, FINAL_STAGES, NOT_SHOWN };
