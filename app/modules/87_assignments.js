'use strict';
// Analyst Assignments and Handover (register row F30): assign a task such as "missing film for player X", hand it to another analyst with owner,
// due date and evidence, and keep an append-only handover history. Restricted uploads stay in a club-only queue and are never copied into task
// evidence unless the rights register says the linked source may be shared. No file is stored or opened: an upload is a reference string.
// Status "overdue" is computed from the due date against a clock the caller passes (as_of) or the latest data time in the workspace. It never
// uses the wall clock, and it never hides the stored status. An unknown due date is shown as unknown, not as zero days.
const { q, migrate } = require('../lib/db'); const { uid, now, HttpError } = require('../lib/util'); const audit = require('../lib/audit'); const auth = require('../lib/auth');
const SYN = 'Synthetic sample';
const CLUB_ROLES = ['sporting_director', 'analyst'];            // roles that may see the restricted-upload queue
const KINDS = ['missing_film', 'other'];
const STORED_STATUSES = ['open', 'in_progress', 'handed_over', 'done'];
const EVIDENCE_KINDS = ['player', 'clip', 'source', 'upload'];
const FILM_EVIDENCE = ['clip', 'source', 'upload'];   // a 'player' reference only names who the task is about; it is not film
// Allowed manual status moves. handed_over is reached only through a handover; overdue is computed and can never be set.
const MOVES = { open: ['in_progress', 'done'], in_progress: ['open', 'done'], handed_over: ['in_progress', 'done'], done: [] };

migrate('assignments_001', `
CREATE TABLE assignment_tasks (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, kind TEXT NOT NULL, title TEXT, player_id TEXT, owner TEXT NOT NULL, due_date TEXT, status TEXT NOT NULL,
  note TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, is_synthetic INTEGER NOT NULL DEFAULT 0, label TEXT);
CREATE INDEX assignment_tasks_t ON assignment_tasks(tenant_id, owner);
CREATE TABLE assignment_evidence (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, task_id TEXT NOT NULL, kind TEXT NOT NULL, ref_id TEXT NOT NULL, note TEXT, added_by TEXT NOT NULL, ts TEXT NOT NULL, UNIQUE(task_id, kind, ref_id));
CREATE TABLE assignment_handovers (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, task_id TEXT NOT NULL, seq INTEGER NOT NULL, from_owner TEXT NOT NULL, to_owner TEXT NOT NULL, due_date TEXT NOT NULL,
  note TEXT, evidence_json TEXT NOT NULL, withheld_json TEXT NOT NULL, by_user TEXT NOT NULL, ts TEXT NOT NULL, UNIQUE(task_id, seq));
CREATE TABLE assignment_uploads (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, reference TEXT NOT NULL, player_id TEXT, restricted INTEGER NOT NULL, source_id TEXT, note TEXT, uploaded_by TEXT NOT NULL, ts TEXT NOT NULL,
  is_synthetic INTEGER NOT NULL DEFAULT 0);
CREATE INDEX assignment_uploads_t ON assignment_uploads(tenant_id);
CREATE TRIGGER assignment_handovers_no_update BEFORE UPDATE ON assignment_handovers BEGIN SELECT RAISE(ABORT, 'assignment_handovers is append-only'); END;
CREATE TRIGGER assignment_handovers_no_delete BEFORE DELETE ON assignment_handovers BEGIN SELECT RAISE(ABORT, 'assignment_handovers is append-only'); END;
CREATE TRIGGER assignment_evidence_no_update BEFORE UPDATE ON assignment_evidence BEGIN SELECT RAISE(ABORT, 'assignment_evidence is append-only'); END;
CREATE TRIGGER assignment_evidence_no_delete BEFORE DELETE ON assignment_evidence BEGIN SELECT RAISE(ABORT, 'assignment_evidence is append-only'); END;
`);

// Caps (small constants overridable by env so tests stay fast). Read at call time.
const cap = (name, def) => { const v = parseInt(process.env['PYTHIA_CAP_' + name], 10); return Number.isInteger(v) && v >= 0 ? v : def; };
const CAPS = { tasks: () => cap('ASSIGNMENTS', 5000), uploads: () => cap('ASSIGNMENT_UPLOADS', 5000), handovers: () => cap('HANDOVERS_PER_TASK', 100), overview: () => cap('ASSIGNMENT_OVERVIEW_ROWS', 500) };
const overCap = (what, n, max) => { if (n >= max) throw new HttpError(429, `This workspace has reached its limit of ${what} (${max}).`); };
const isSyn = (tenant) => !!q.get('SELECT 1 AS x FROM tenants WHERE id=? AND is_synthetic=1', tenant);

// ---------------------------------------------------------------- pure, tested computation
const DAY = 86400000;
function validDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z'); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
// Effective view of a task against a clock (YYYY-MM-DD or null). Stored status is always returned as base_status.
function effective(task, asOf) {
  const dueKnown = !!(task.due_date && validDate(task.due_date)), clockKnown = !!(asOf && validDate(asOf)), active = task.status === 'open' || task.status === 'in_progress' || task.status === 'handed_over';
  let overdue = false, daysOverdue = null;
  if (active && dueKnown && clockKnown && task.due_date < asOf) { overdue = true; daysOverdue = Math.round((Date.parse(asOf + 'T00:00:00Z') - Date.parse(task.due_date + 'T00:00:00Z')) / DAY); }
  return { base_status: task.status, status: overdue ? 'overdue' : task.status, overdue, days_overdue: daysOverdue, due_known: dueKnown, due_date: dueKnown ? task.due_date : null,
    clock_known: clockKnown, overdue_unknown: active && !(dueKnown && clockKnown) };
}
// Workload per owner. Counts use the effective status, so an overdue task is counted as overdue and in no other active bucket.
// due_unknown counts active tasks without a due date; they are never counted as overdue and never given a zero.
function workload(tasks, asOf, owners = [], handovers = []) {
  const rows = new Map(); const row = (o) => { if (!rows.has(o)) rows.set(o, { owner: o, open: 0, in_progress: 0, overdue: 0, handed_over: 0, done: 0, due_unknown: 0, active: 0, total: 0, handed_out: 0 }); return rows.get(o); };
  for (const o of owners) row(o);
  for (const t of tasks) {
    const e = effective(t, asOf), r = row(t.owner); r.total++; r[e.status]++;
    if (e.status === 'open' || e.status === 'in_progress' || e.status === 'handed_over' || e.status === 'overdue') r.active++;
    if ((e.base_status === 'open' || e.base_status === 'in_progress' || e.base_status === 'handed_over') && !e.due_known) r.due_unknown++;
  }
  for (const h of handovers) row(h.from_owner).handed_out++;
  const list = [...rows.values()].sort((a, b) => b.active - a.active || (a.owner < b.owner ? -1 : 1));
  const totals = list.reduce((s, r) => { for (const k of ['open', 'in_progress', 'overdue', 'handed_over', 'done', 'due_unknown', 'active', 'total', 'handed_out']) s[k] += r[k]; return s; },
    { owner: 'all', open: 0, in_progress: 0, overdue: 0, handed_over: 0, done: 0, due_unknown: 0, active: 0, total: 0, handed_out: 0 });
  return { as_of: asOf && validDate(asOf) ? asOf : null, by_owner: list, totals };
}
// Rights rule for an upload (pure). Restricted uploads are shareable only when a linked source allows export. Unknown means not allowed.
// A linked source always counts: an upload not flagged restricted but linked to a source that forbids sharing (or is missing) is treated as restricted.
function uploadRights(upload, source) {
  if (!upload.restricted && !upload.source_id) return { restricted: false, allowed: true, code: 'not_restricted', reason: 'Not flagged restricted.' };
  if (!upload.restricted) {
    if (!source) return { restricted: true, allowed: false, code: 'rights_source_missing', reason: 'Not flagged restricted, but the linked rights source was not found, so it is treated as restricted and stays in the club queue.' };
    if (!source.export_allowed) return { restricted: true, allowed: false, code: 'rights_forbid', reason: `Not flagged restricted, but the linked source "${source.name}" does not allow sharing, so it is treated as restricted and stays in the club queue.` };
    return { restricted: false, allowed: true, code: 'not_restricted', reason: 'Not flagged restricted; the linked source allows sharing.' };
  }
  if (!upload.source_id) return { restricted: true, allowed: false, code: 'no_rights_source', reason: 'Flagged restricted and no rights source is linked, so it stays in the club queue.' };
  if (!source) return { restricted: true, allowed: false, code: 'rights_source_missing', reason: 'Flagged restricted and the linked rights source was not found, so it stays in the club queue.' };
  if (!source.export_allowed) return { restricted: true, allowed: false, code: 'rights_forbid', reason: `Flagged restricted and the linked source "${source.name}" does not allow sharing, so it stays in the club queue.` };
  return { restricted: true, allowed: true, code: 'rights_allow', reason: `Flagged restricted, but the linked source "${source.name}" allows sharing (export allowed in the Rights Register).` };
}

// ---------------------------------------------------------------- data access
const userRow = (tenant, id) => q.get('SELECT id,name,role FROM users WHERE id=? AND tenant_id=?', id, tenant);
function ownerOrThrow(tenant, id, field) {
  const u = typeof id === 'string' && id ? userRow(tenant, id) : null;
  if (!u) throw new HttpError(422, `${field} must be a user of this workspace`);
  if (!CLUB_ROLES.includes(u.role)) throw new HttpError(422, `${field} must hold a club-side analyst role (sporting_director or analyst)`);
  return u;
}
function cleanText(s, max, name, required) {
  const v = String(s ?? '').trim(); if (!v) { if (required) throw new HttpError(422, `${name} required`); return null; }
  if (v.length > max) throw new HttpError(422, `${name} is longer than ${max} characters`); if (/[\u0000-\u001f]/.test(v)) throw new HttpError(422, `${name} has control characters`); return v;
}
function dueOrThrow(v) { if (v == null || v === '') return null; if (!validDate(v)) throw new HttpError(422, 'due_date must be a real date as YYYY-MM-DD'); return v; }
function latestDataDate(tenant) {
  const qs = ['SELECT MAX(SUBSTR(created_at,1,10)) AS d FROM assignment_tasks WHERE tenant_id=?', 'SELECT MAX(SUBSTR(ts,1,10)) AS d FROM assignment_evidence WHERE tenant_id=?',
    'SELECT MAX(SUBSTR(ts,1,10)) AS d FROM assignment_handovers WHERE tenant_id=?', 'SELECT MAX(SUBSTR(ts,1,10)) AS d FROM assignment_uploads WHERE tenant_id=?'];
  const ds = qs.map(s => (q.get(s, tenant) || {}).d).filter(Boolean).sort(); return ds.length ? ds[ds.length - 1] : null;
}
function clockFor(tenant, query) {
  if (query && query.as_of != null && query.as_of !== '') { if (!validDate(query.as_of)) throw new HttpError(422, 'as_of must be a real date as YYYY-MM-DD'); return { as_of: query.as_of, source: 'caller' }; }
  const d = latestDataDate(tenant); return d ? { as_of: d, source: 'latest_data' } : { as_of: null, source: 'none' };
}
const uploadRights_ = (tenant, u) => uploadRights(u, u.source_id ? q.get('SELECT name,export_allowed FROM sources WHERE id=? AND tenant_id=?', u.source_id, tenant) : null);
function resolveRef(tenant, kind, id) {
  if (kind === 'player') { const r = q.get('SELECT id,name FROM players WHERE id=? AND tenant_id=?', id, tenant); return r && { label: r.name }; }
  if (kind === 'clip') { const r = q.get('SELECT id,clip_ref FROM clips WHERE id=? AND tenant_id=?', id, tenant); return r && { label: r.clip_ref }; }
  if (kind === 'source') { const r = q.get('SELECT id,name FROM sources WHERE id=? AND tenant_id=?', id, tenant); return r && { label: r.name }; }
  if (kind === 'upload') { const r = q.get('SELECT * FROM assignment_uploads WHERE id=? AND tenant_id=?', id, tenant); return r && { label: r.reference, upload: r, rights: uploadRights_(tenant, r) }; }
  return null;
}
function evidenceFor(tenant, taskId, canPlayer = true) {
  return q.all('SELECT * FROM assignment_evidence WHERE tenant_id=? AND task_id=? ORDER BY rowid', tenant, taskId).map(e => {
    const r = resolveRef(tenant, e.kind, e.ref_id), hide = (e.kind === 'player' && !canPlayer) || (r && r.rights && r.rights.restricted && !r.rights.allowed);
    return { id: e.id, kind: e.kind, ref_id: e.ref_id, label: r && !hide ? r.label : null, label_withheld: !!(r && r.rights && r.rights.restricted && !r.rights.allowed), exists: !!r, note: e.note, added_by: e.added_by, ts: e.ts, rights: r && r.rights ? { restricted: r.rights.restricted, allowed: r.rights.allowed, code: r.rights.code } : null };
  });
}
const handoversFor = (tenant, taskId, canPlayer = true) => q.all('SELECT * FROM assignment_handovers WHERE tenant_id=? AND task_id=? ORDER BY seq', tenant, taskId)
  .map(h => ({ id: h.id, seq: h.seq, from_owner: h.from_owner, to_owner: h.to_owner, due_date: h.due_date, note: h.note, evidence: JSON.parse(h.evidence_json).map(e => (!canPlayer && e.kind === 'player' ? { ...e, label: null } : e)), withheld: JSON.parse(h.withheld_json), by: h.by_user, ts: h.ts }));
function taskView(tenant, t, asOf, withDetail, canPlayer = true) {
  const p = canPlayer && t.player_id ? q.get('SELECT name FROM players WHERE id=? AND tenant_id=?', t.player_id, tenant) : null, owner = userRow(tenant, t.owner);
  const base = { id: t.id, kind: t.kind, title: t.title, player_id: t.player_id, player_name: p ? p.name : null, owner: t.owner, owner_name: owner ? owner.name : null, created_by: t.created_by, created_at: t.created_at, updated_at: t.updated_at, note: t.note,
    is_synthetic: !!t.is_synthetic, label: t.label, ...completionOf(tenant, t.id), ...effective(t, asOf), evidence_count: (q.get('SELECT COUNT(*) AS n FROM assignment_evidence WHERE tenant_id=? AND task_id=?', tenant, t.id) || {}).n, handover_count: (q.get('SELECT COUNT(*) AS n FROM assignment_handovers WHERE tenant_id=? AND task_id=?', tenant, t.id) || {}).n };
  return withDetail ? { ...base, evidence: evidenceFor(tenant, t.id, canPlayer), handovers: handoversFor(tenant, t.id, canPlayer) } : base;
}
function getTask(tenant, id) { const t = q.get('SELECT * FROM assignment_tasks WHERE id=? AND tenant_id=?', id, tenant); if (!t) throw new HttpError(404, 'Task not found'); return t; }

// Attach evidence rule, shared by the endpoint and the handover re-check.
function checkEvidence(tenant, kind, refId) {
  if (!EVIDENCE_KINDS.includes(kind)) throw new HttpError(422, `kind must be one of ${EVIDENCE_KINDS.join(', ')}`);
  const ref = typeof refId === 'string' && refId ? resolveRef(tenant, kind, refId) : null;
  if (!ref) throw new HttpError(422, 'Evidence must reference an existing row of this workspace (player, clip, source or upload)');
  return ref;
}

// R4-3: a finished film task says whether film was supplied or the search ended without footage, and why. Old rows keep NULL ("completion type not recorded").
migrate('assignments_002', `
CREATE TABLE assignment_completions (task_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('film_supplied','ended_without_footage')), reason TEXT, by_user TEXT NOT NULL, ts TEXT NOT NULL);
CREATE TRIGGER assignment_completions_no_update BEFORE UPDATE ON assignment_completions BEGIN SELECT RAISE(ABORT, 'assignment_completions is append-only'); END;
CREATE TRIGGER assignment_completions_no_delete BEFORE DELETE ON assignment_completions BEGIN SELECT RAISE(ABORT, 'assignment_completions is append-only'); END;
`);
const COMPLETION = ['film_supplied', 'ended_without_footage'];
const completionOf = (tenant, id) => { const c = q.get('SELECT kind, reason FROM assignment_completions WHERE tenant_id=? AND task_id=?', tenant, id); return { completion_kind: c ? c.kind : null, completion_reason: c ? c.reason : null }; };
// Film is "supplied" only when a piece of evidence identifies THIS player, names the recording and carries a permitted use: a clip of the player, or an upload for the player whose rights allow sharing.
// A source reference (for example "Synthetic event data") is a lead, never film; a player reference only names who the task is about.
// A clip counts only when it is this player's and the same decision Scouting uses says it is playable and authorized now (restricted, no-video or unlicensed clips do not).
function clipPlayable(tenant, clipId, playerId) {
  const c = q.get('SELECT clip_ref FROM clips WHERE tenant_id=? AND id=? AND player_id=?', tenant, clipId, playerId); if (!c) return false;
  try { const PB = require('./96_playback'); return PB.filmStatus(tenant, c.clip_ref, { at: now(), grants: PB.grantsOf(tenant) }).status === 'playable_authorized'; } catch { return false; }
}
function qualifyingFilm(tenant, task, ev) {
  return ev.filter(e => e.exists && !(e.rights && !e.rights.allowed) && ((e.kind === 'clip' && clipPlayable(tenant, e.ref_id, task.player_id)) || (e.kind === 'upload' && !!q.get('SELECT 1 AS x FROM assignment_uploads WHERE tenant_id=? AND id=? AND player_id=?', tenant, e.ref_id, task.player_id))));
}

const NOTES = [
  'A task is a work item for a person. It makes no claim about a player. Evidence is a reference to an existing row, never free text that could state a fact.',
  'Handover needs a new owner, a due date and at least one evidence reference that is still shareable. Each handover is appended to the history and cannot be edited or removed.',
  'Overdue is computed: due date earlier than the clock date, on an open, in-progress or handed-over task (a handed-over task still has an owner and a due date, so it counts as active). The clock is the as_of date the caller passes, else the latest data time in this workspace; the wall clock is never used. The stored status is always shown beside it.',
  'A task with no due date is shown as unknown. It is not counted as overdue and not treated as due today.',
  'A restricted upload (or an upload linked to a source that does not allow sharing, even if not flagged restricted) stays in the club queue (visible to the sporting director and analyst only). It is not attached to a task and not copied into handover evidence unless its linked source in the Rights Register allows sharing. Unknown rights mean not allowed.',
  'No video or file is stored or opened here. An upload is a reference string typed by a person.',
  'Player names are shown only to roles that may view players (player.view); other roles see the player id only.',
  'Lists are capped: a flag says when rows were left out. Each workspace also has row limits on tasks, uploads and handovers per task.',
  'Only the current owner or a sporting director may hand a task over (others get 403). Status changes are still open to any user with assignments.write. Every action is in the audit chain with the acting user.',
  'For a missing-film task, a reference to the player alone does not count as evidence: a clip, upload or source reference is needed to hand it over.',
];

// ---------------------------------------------------------------- synthetic sample (deterministic, idempotent)
function ensure(tenant) {
  if (!isSyn(tenant)) return false;
  if (q.get('SELECT 1 AS x FROM assignment_tasks WHERE tenant_id=? AND is_synthetic=1 LIMIT 1', tenant)) return false;
  const users = q.all("SELECT id FROM users WHERE tenant_id=? AND role='analyst' ORDER BY id", tenant), sds = q.all("SELECT id FROM users WHERE tenant_id=? AND role='sporting_director' ORDER BY id", tenant);
  if (!users.length || !sds.length) return false;
  try { require('../lib/collectors').ensure('clips', tenant); } catch { /* clips are optional evidence */ }
  const an = users[0].id, sd = sds[0].id, players = q.all("SELECT id,name FROM players WHERE tenant_id=? AND id LIKE 'p\\_%' ESCAPE '\\' ORDER BY id LIMIT 8", tenant);
  if (players.length < 8) return false;
  const clipOf = (pid) => (q.get('SELECT id FROM clips WHERE tenant_id=? AND player_id=? ORDER BY id LIMIT 1', tenant, pid) || {}).id || null;
  const srcOk = q.get("SELECT id FROM sources WHERE tenant_id=? AND export_allowed=1 AND id='s_club_video'", tenant), srcNo = q.get("SELECT id FROM sources WHERE tenant_id=? AND export_allowed=0 ORDER BY id LIMIT 1", tenant);
  const L = SYN + ': invented task on invented players, not real work or people';
  const UP = [['asu_syn_01', 'syn-upload-restricted-vendor', 1, srcNo && srcNo.id, 'Invented upload; its linked source does not allow sharing.', players[0].id, '2026-11-24T10:00:00.000Z'],
    ['asu_syn_02', 'syn-upload-restricted-unlinked', 1, null, 'Invented upload with no rights source linked.', players[1].id, '2026-11-26T11:00:00.000Z'],
    ['asu_syn_03', 'syn-upload-restricted-club-video', 1, srcOk && srcOk.id, 'Invented upload; linked to the club video archive placeholder, which allows sharing.', players[5].id, '2026-11-27T09:30:00.000Z'],
    ['asu_syn_04', 'syn-upload-open', 0, null, 'Invented upload not flagged restricted.', players[3].id, '2026-12-01T09:00:00.000Z']];
  const T = [ // id, kind, title, player index, owner, due, status, created
    ['asg_syn_01', 'missing_film', null, 0, an, '2026-11-25', 'open', '2026-11-20T08:00:00.000Z'], ['asg_syn_02', 'missing_film', null, 1, an, '2026-12-10', 'in_progress', '2026-11-21T08:00:00.000Z'],
    ['asg_syn_03', 'missing_film', null, 2, sd, null, 'open', '2026-11-22T08:00:00.000Z'], ['asg_syn_04', 'missing_film', null, 3, an, '2026-12-05', 'open', '2026-11-23T08:00:00.000Z'],
    ['asg_syn_05', 'other', 'Confirm sharing terms of the club video archive placeholder', null, sd, '2026-11-28', 'in_progress', '2026-11-24T08:00:00.000Z'],
    ['asg_syn_06', 'missing_film', null, 5, sd, '2026-12-12', 'handed_over', '2026-11-25T08:00:00.000Z'], ['asg_syn_07', 'missing_film', null, 6, an, '2026-11-22', 'done', '2026-11-19T08:00:00.000Z'],
    ['asg_syn_08', 'missing_film', null, 7, an, '2026-12-18', 'open', '2026-11-30T08:00:00.000Z']];
  const EV = [['asg_syn_01', 'player', players[0].id], ['asg_syn_02', 'player', players[1].id], ['asg_syn_02', 'clip', clipOf(players[1].id)], ['asg_syn_04', 'player', players[3].id],
    ['asg_syn_05', 'source', srcOk && srcOk.id], ['asg_syn_06', 'player', players[5].id], ['asg_syn_06', 'upload', 'asu_syn_03'], ['asg_syn_07', 'player', players[6].id]];
  q.tx(() => {
    for (const u of UP) q.run('INSERT INTO assignment_uploads VALUES(?,?,?,?,?,?,?,?,?,1)', u[0], tenant, u[1], u[5], u[2], u[3] || null, u[4], an, u[6]);
    for (const t of T) q.run('INSERT INTO assignment_tasks VALUES(?,?,?,?,?,?,?,?,NULL,?,?,?,1,?)', t[0], tenant, t[1], t[2], t[3] == null ? null : players[t[3]].id, t[4], t[5], t[6], an, t[7], t[7], L);
    for (const [tid, kind, ref] of EV) if (ref) q.run('INSERT INTO assignment_evidence VALUES(?,?,?,?,?,NULL,?,?)', uid('ase'), tenant, tid, kind, ref, an, '2026-11-26T12:00:00.000Z');
    const ev6 = evidenceFor(tenant, 'asg_syn_06').map(e => ({ kind: e.kind, ref_id: e.ref_id, label: e.label }));
    q.run('INSERT INTO assignment_handovers VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', 'ash_syn_06_1', tenant, 'asg_syn_06', 1, an, sd, '2026-12-12', 'Invented handover note: please chase the missing film.', JSON.stringify(ev6), '[]', an, '2026-11-29T15:00:00.000Z');
    audit.log(tenant, 'system', 'assignments.seed', 'tenant', tenant, { tasks: T.length, uploads: UP.length, synthetic: true });
  });
  return true;
}

// ---------------------------------------------------------------- routes
// Shared by POST /assignments and the scouting "request film" action. opts.anyOwnerRole lets the requester own the task even without a club-side
// analyst role (a scout asking for film owns that request; nothing restricted is attached by creating a task).
function createTask(tenant, user, b, opts = {}) {
  const kind = b.kind == null ? 'missing_film' : b.kind; if (!KINDS.includes(kind)) throw new HttpError(422, `kind must be one of ${KINDS.join(', ')}`);
  const player = b.player_id ? q.get('SELECT id,name FROM players WHERE id=? AND tenant_id=?', String(b.player_id), tenant) : null; if (b.player_id && !player) throw new HttpError(422, 'player_id is not a player of this workspace');
  if (kind === 'missing_film' && !player) throw new HttpError(422, 'A missing-film task needs the player it is about');
  const title = cleanText(b.title, 160, 'title', kind === 'other'), owner = opts.anyOwnerRole ? (userRow(tenant, b.owner) || ownerOrThrow(tenant, b.owner, 'owner')) : ownerOrThrow(tenant, b.owner, 'owner'), due = dueOrThrow(b.due_date), note = cleanText(b.note, 500, 'note', false);
  const id = uid('asg'), ts = now();
  q.tx(() => { overCap('assignments', q.get('SELECT COUNT(*) AS n FROM assignment_tasks WHERE tenant_id=?', tenant).n, CAPS.tasks()); q.run('INSERT INTO assignment_tasks VALUES(?,?,?,?,?,?,?,?,?,?,?,?,0,NULL)', id, tenant, kind, title, player ? player.id : null, owner.id, due, 'open', note, user.id, ts, ts);
    audit.log(tenant, user.id, 'assignments.create', 'assignment', id, { kind, player_id: player ? player.id : null, owner: owner.id, due_date: due }); });
  return { ok: true, id, status: 'open', due_known: due != null, note: due == null ? 'Due date is unknown. It is shown as unknown and never counted as overdue.' : null };
}
function register(router) {
  router.get('/assignments/overview', 'assignments.view', ({ tenant, user, query }) => {
    ensure(tenant);
    const clock = clockFor(tenant, query), synthetic = isSyn(tenant), club = CLUB_ROLES.includes(user.role), canPlayer = auth.can(user, 'player.view'), max = CAPS.overview();
    const rows = q.all('SELECT * FROM assignment_tasks WHERE tenant_id=? ORDER BY created_at, id', tenant), owners = q.all(`SELECT id,name,role FROM users WHERE tenant_id=? AND role IN ('sporting_director','analyst') ORDER BY id`, tenant);
    const hv = q.all('SELECT from_owner FROM assignment_handovers WHERE tenant_id=?', tenant), tasks = rows.slice(0, max).map(t => taskView(tenant, t, clock.as_of, false, canPlayer)); let truncated = rows.length > max;
    const out = { is_synthetic: rows.some(t => t.is_synthetic), label: rows.some(t => t.is_synthetic) ? SYN + ': invented tasks and uploads on invented players, not real work' : null, clock, can: { write: user.perms.includes('assignments.write'), see_queue: club },
      total_tasks: rows.length, truncated: false, empty: rows.length === 0, empty_reason: rows.length ? null : (synthetic ? 'No tasks yet in this workspace.' : 'No tasks in this workspace yet. Nothing is shown because nothing has been entered; no sample data is added to a real-data workspace.'),
      tasks, owners, workload: workload(rows, clock.as_of, owners.map(o => o.id), hv), statuses: [...STORED_STATUSES.slice(0, 2), 'overdue', ...STORED_STATUSES.slice(2)], notes: NOTES };
    out.players = canPlayer ? q.all('SELECT id,name FROM players WHERE tenant_id=? ORDER BY id LIMIT 300', tenant) : []; out.players_hidden = !canPlayer;
    if (club) {
      const upRows = q.all('SELECT * FROM assignment_uploads WHERE tenant_id=? ORDER BY ts, id LIMIT ?', tenant, max + 1); if (upRows.length > max) truncated = true;
      const ups = upRows.slice(0, max).map(u => ({ id: u.id, reference: u.reference, player_id: u.player_id, uploaded_by: u.uploaded_by, ts: u.ts, note: u.note, is_synthetic: !!u.is_synthetic, rights: uploadRights_(tenant, u), source_id: u.source_id }));
      out.club_queue = ups.filter(u => u.rights.restricted); out.shared_uploads = ups.filter(u => !u.rights.restricted);
      out.sources = q.all('SELECT id,name,export_allowed FROM sources WHERE tenant_id=? ORDER BY id', tenant).map(s => ({ id: s.id, name: s.name, export_allowed: !!s.export_allowed }));
    } else { out.club_queue = null; out.queue_hidden_reason = 'The restricted-upload queue is visible to club-side roles only (sporting director, analyst).'; }
    out.truncated = truncated;
    if (truncated) out.truncated_note = `Lists are capped at ${max} rows. Workload counts cover every task; the task and upload lists do not.`;
    return out;
  });
  router.get('/assignments/queue', 'assignments.view', ({ tenant, user }) => {
    if (!CLUB_ROLES.includes(user.role)) throw new HttpError(403, 'The restricted-upload queue is visible to club-side roles only (sporting director, analyst)');
    ensure(tenant);
    const max = CAPS.overview(), all = q.all('SELECT * FROM assignment_uploads WHERE tenant_id=? ORDER BY ts, id', tenant).map(u => ({ id: u.id, reference: u.reference, player_id: u.player_id, uploaded_by: u.uploaded_by, ts: u.ts, is_synthetic: !!u.is_synthetic, rights: uploadRights_(tenant, u) })).filter(u => u.rights.restricted), ups = all.slice(0, max);
    return { is_synthetic: ups.some(u => u.is_synthetic), label: ups.some(u => u.is_synthetic) ? SYN + ': invented uploads' : null, count: all.length, truncated: all.length > max, uploads: ups, empty: ups.length === 0 };
  });
  router.post('/assignments/uploads', 'assignments.write', ({ tenant, user, body }) => {
    const b = body || {}, reference = cleanText(b.reference, 200, 'reference', true);
    if (typeof b.restricted !== 'boolean') throw new HttpError(422, 'restricted must be true or false; it is not guessed');
    const player = b.player_id ? q.get('SELECT id FROM players WHERE id=? AND tenant_id=?', String(b.player_id), tenant) : null; if (b.player_id && !player) throw new HttpError(422, 'player_id is not a player of this workspace');
    const src = b.source_id ? q.get('SELECT id FROM sources WHERE id=? AND tenant_id=?', String(b.source_id), tenant) : null; if (b.source_id && !src) throw new HttpError(422, 'source_id is not a source of this workspace');
    const srcRow = src ? q.get('SELECT name,export_allowed FROM sources WHERE id=? AND tenant_id=?', src.id, tenant) : null;
    if (b.restricted === false && src && uploadRights({ restricted: 0, source_id: src.id }, srcRow).restricted) throw new HttpError(422, `restricted=false conflicts with the linked source "${srcRow.name}", which does not allow sharing. Register it as restricted.`, { code: 'rights_forbid' });
    const id = uid('asu'), ts = now(), note = cleanText(b.note, 300, 'note', false);
    q.tx(() => { overCap('uploads', q.get('SELECT COUNT(*) AS n FROM assignment_uploads WHERE tenant_id=?', tenant).n, CAPS.uploads()); q.run('INSERT INTO assignment_uploads VALUES(?,?,?,?,?,?,?,?,?,0)', id, tenant, reference, player ? player.id : null, b.restricted ? 1 : 0, src ? src.id : null, note, user.id, ts);
      audit.log(tenant, user.id, 'assignments.upload', 'assignment_upload', id, { restricted: b.restricted, source_id: src ? src.id : null, player_id: player ? player.id : null }); });
    const u = q.get('SELECT * FROM assignment_uploads WHERE id=? AND tenant_id=?', id, tenant), rights = uploadRights_(tenant, u);
    return { ok: true, id, restricted: !!u.restricted, rights, location: rights.restricted ? 'club_queue' : 'shared_uploads' };
  });
  router.post('/assignments', 'assignments.write', ({ tenant, user, body }) => createTask(tenant, user, body || {}));
  router.get('/assignments/:id', 'assignments.view', ({ tenant, user, params, query }) => { ensure(tenant); const t = getTask(tenant, params.id), clock = clockFor(tenant, query); return { clock, task: taskView(tenant, t, clock.as_of, true, auth.can(user, 'player.view')), notes: NOTES }; });
  router.post('/assignments/:id/evidence', 'assignments.write', ({ tenant, user, params, body }) => {
    const t = getTask(tenant, params.id), b = body || {}; if (t.status === 'done') throw new HttpError(422, 'A done task takes no new evidence');
    const ref = checkEvidence(tenant, b.kind, b.ref_id);
    if (ref.rights && !ref.rights.allowed) {
      audit.log(tenant, user.id, 'assignments.evidence_blocked', 'assignment', t.id, { kind: b.kind, ref_id: b.ref_id, code: ref.rights.code });
      throw new HttpError(422, 'This upload is restricted and stays in the club queue: ' + ref.rights.reason, { code: ref.rights.code, queue: 'club' });
    }
    if (q.get('SELECT 1 AS x FROM assignment_evidence WHERE tenant_id=? AND task_id=? AND kind=? AND ref_id=?', tenant, t.id, b.kind, b.ref_id)) throw new HttpError(422, 'This reference is already attached to the task');
    const id = uid('ase'), ts = now(), note = cleanText(b.note, 300, 'note', false);
    q.tx(() => { q.run('INSERT INTO assignment_evidence VALUES(?,?,?,?,?,?,?,?)', id, tenant, t.id, b.kind, b.ref_id, note, user.id, ts); q.run('UPDATE assignment_tasks SET updated_at=? WHERE id=? AND tenant_id=?', ts, t.id, tenant);
      audit.log(tenant, user.id, 'assignments.evidence', 'assignment', t.id, { kind: b.kind, ref_id: b.ref_id }); });
    return { ok: true, id, label: ref.label };
  });
  router.post('/assignments/:id/status', 'assignments.write', ({ tenant, user, params, body }) => {
    const t = getTask(tenant, params.id), to = (body || {}).status;
    if (to === 'overdue') throw new HttpError(422, 'overdue is computed from the due date and cannot be set');
    if (to === 'handed_over') throw new HttpError(422, 'handed_over is reached only through a handover with owner, due date and evidence');
    if (!STORED_STATUSES.includes(to)) throw new HttpError(422, `status must be one of ${STORED_STATUSES.filter(s => s !== 'handed_over').join(', ')}`);
    if (to === t.status) return { ok: true, id: t.id, status: to, unchanged: true };
    if (!MOVES[t.status].includes(to)) throw new HttpError(422, `A ${t.status} task cannot move to ${to}`);
    let ckind = null, creason = null;
    if (to === 'done' && t.kind === 'missing_film') {
      const b = body || {}; ckind = b.completion == null || b.completion === '' ? 'film_supplied' : b.completion; if (!COMPLETION.includes(ckind)) throw new HttpError(422, `completion must be one of ${COMPLETION.join(', ')}`, { code: 'completion_invalid' });
      if (ckind === 'film_supplied') { if (!qualifyingFilm(tenant, t, evidenceFor(tenant, t.id)).length) throw new HttpError(422, 'Film supplied needs a clip of this player or an upload for this player that the club may share. A source such as event data, or a reference to the player alone, is a lead and does not show any film. If no footage was found, end the search without footage and give the reason.', { code: 'film_evidence_missing' }); }
      else { creason = cleanText(b.completion_reason, 500, 'completion_reason', true); }
    }
    const ts = now(); q.tx(() => { q.run('UPDATE assignment_tasks SET status=?, updated_at=? WHERE id=? AND tenant_id=?', to, ts, t.id, tenant); if (ckind) q.run('INSERT INTO assignment_completions VALUES(?,?,?,?,?,?)', t.id, tenant, ckind, creason, user.id, ts); audit.log(tenant, user.id, 'assignments.status', 'assignment', t.id, { from: t.status, to, completion: ckind }); });
    return { ok: true, id: t.id, status: to };
  });
  router.post('/assignments/:id/handover', 'assignments.write', ({ tenant, user, params, body }) => {
    const t = getTask(tenant, params.id), b = body || {};
    const refuse = (msg, extra) => { audit.log(tenant, user.id, 'assignments.handover_refused', 'assignment', t.id, { reason: msg }); throw new HttpError(422, msg, extra); };
    if (user.id !== t.owner && user.role !== 'sporting_director') { audit.log(tenant, user.id, 'assignments.handover_refused', 'assignment', t.id, { reason: 'not owner or sporting director' }); throw new HttpError(403, 'Only the current owner or a sporting director may hand over this task', { owner: t.owner }); }
    if (t.status === 'done') refuse('A done task cannot be handed over');
    let to; try { to = ownerOrThrow(tenant, b.to_owner, 'to_owner'); } catch (e) { refuse('Handover needs an owner: ' + e.message); }
    if (to.id === t.owner) refuse('Handover needs a different owner from the current one');
    let due; try { due = dueOrThrow(b.due_date != null && b.due_date !== '' ? b.due_date : t.due_date); } catch (e) { refuse('Handover needs a valid due date: ' + e.message); }
    if (!due) refuse('Handover needs a due date: the task has none and none was given');
    const note = cleanText(b.note, 500, 'note', false), ok = [], withheld = [];
    for (const e of evidenceFor(tenant, t.id)) {
      if (!e.exists) { withheld.push({ kind: e.kind, ref_id: e.ref_id, code: 'row_missing', reason: 'The referenced row no longer exists.' }); continue; }
      if (e.rights && !e.rights.allowed) { const r = resolveRef(tenant, e.kind, e.ref_id).rights; withheld.push({ kind: e.kind, ref_id: e.ref_id, code: r.code, reason: r.reason }); continue; }
      ok.push({ kind: e.kind, ref_id: e.ref_id, label: e.label });
    }
    if (!ok.length) refuse('Handover needs at least one evidence reference that is still shareable' + (withheld.length ? ` (${withheld.length} withheld)` : ''), { withheld: withheld.map(w => ({ code: w.code, reason: w.reason })) });
    if (t.kind === 'missing_film' && !ok.some(e => FILM_EVIDENCE.includes(e.kind))) refuse('A missing-film task needs a clip, upload or source reference as evidence; a reference to the player alone does not show any film', { code: 'film_evidence_missing' });
    const id = uid('ash'), ts = now(), seq = ((q.get('SELECT MAX(seq) AS s FROM assignment_handovers WHERE tenant_id=? AND task_id=?', tenant, t.id) || {}).s || 0) + 1;
    q.tx(() => { overCap('handovers for this task', q.get('SELECT COUNT(*) AS n FROM assignment_handovers WHERE tenant_id=? AND task_id=?', tenant, t.id).n, CAPS.handovers()); q.run('INSERT INTO assignment_handovers VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', id, tenant, t.id, seq, t.owner, to.id, due, note, JSON.stringify(ok), JSON.stringify(withheld), user.id, ts);
      q.run("UPDATE assignment_tasks SET owner=?, due_date=?, status='handed_over', updated_at=? WHERE id=? AND tenant_id=?", to.id, due, ts, t.id, tenant);
      audit.log(tenant, user.id, 'assignments.handover', 'assignment', t.id, { seq, from_owner: t.owner, to_owner: to.id, due_date: due, evidence: ok.map(e => e.kind + ':' + e.ref_id), withheld: withheld.map(w => w.kind + ':' + w.ref_id + ':' + w.code) }); });
    return { ok: true, id, seq, from_owner: t.owner, to_owner: to.id, due_date: due, evidence: ok, withheld, status: 'handed_over' };
  });
}
module.exports = { register, ensure, createTask, resolveRef, effective, workload, uploadRights, validDate, latestDataDate, CLUB_ROLES };
