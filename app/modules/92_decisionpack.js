'use strict';
// Decision Pack: a one-page, permission-aware comparison of up to 3 finalists for ONE locked brief, built only from records that already exist.
// Nothing is invented and nothing is ranked: there is no overall score, no order of merit and no "best" player. The finalists are listed by player id, not by preference.
//
// Per finalist the pack shows (every item says where it came from; unknown stays unknown and is never zero):
//   brief fit        filters met / failed / unknown, computed by evaluateFilters of 88_nominated (the same code the Nominated Players tool uses), counts only.
//   deal cost        (1) the deal scenario of lib/deal.js dealScenario (purchase or loan), fed by the locked brief's own deal fields and the player's stored wage: first-year
//                    cash, guaranteed wages and total commitment, each 'unknown' when an input is missing. The brief's fee budget is a CEILING (affordability only); cash flows use the
//                    brief's separate proposed fee (0 = free transfer, blank = unknown) or an explicit at-ceiling scenario, and the fee is assumed paid upfront in year one;
//                    (2) a fee range from disclosed transfers for the same position and age band. 30_forecast.js exports no fee-range function (the /fees route computes
//                    it inline, for CB only), so the same rule is mirrored in feeMarket for the player's own position.
//   one strength     only a metric whose Evidence Profile verdict is "above average" counts (lib/evidenceprofile.js shrinkRate, same pool and prior as 90_evidenceprofile).
//   one concern      a metric verdict "below average", a recorded rejection with its reason in the decision log, or missing film (no clips, or clips without a link).
//                    With no qualifying item the pack says "none established". That is not a finding that there is no strength or no concern.
//   playable film    ONE film status per clip (lib/filmstatus.js, the same as Scouting, Tagged Playback and Clip Tagger): metadata_only, demonstration_placeholder, unverified_link,
//                    playable_authorized, unavailable. Only playable_authorized (a current Tagged Playback grant allows it AND a link is stored) counts as playable. Restricted clips are
//                    omitted. The pack never carries a stored link: a playable clip is opened through POST /api/playback/items/:id/open. Packs saved before 2 Dec 2026 keep their old shape.
//   scouts           the latest opinion of each person in the decision log (recommended / rejected) and in the video verdicts (pass / watch / reject):
//                    agree | disagree | one opinion | none (plus "partial" when someone only says watch while the others lean one way).
//   next action      from the funnel stage and the Assignments tasks (open missing-film task, next due date). An unknown due date stays unknown.
// The pack ends with three fields typed by a person: who to watch, why, and what evidence would change that call. They are stored append-only and audit-logged.
//
// Immutability: a pack is a frozen JSON snapshot with a SHA-256 content hash. Packs and the typed calls are append-only (SQLite triggers); regenerating creates a new version.
// The stored body keeps full names and values; what a viewer sees is masked at read time by their permissions (names, minors, fees, free text).
const { q, migrate } = require('../lib/db'); const { uid, now, sha256, HttpError } = require('../lib/util'); const audit = require('../lib/audit'); const auth = require('../lib/auth');
const N = require('./88_nominated'); const A = require('./87_assignments'); const EP = require('./90_evidenceprofile'); const E = require('../lib/evidenceprofile');
const EL = require('../lib/eligibility'); const X = require('./97_eligibility'); const SV = require('../lib/scoutviews');
const { ageOn } = require('./71_succession'); const collectors = require('../lib/collectors'); const { dealScenario } = require('../lib/deal');

migrate('decisionpack_001', `
CREATE TABLE decisionpack_packs (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, brief_id TEXT NOT NULL, brief_version INTEGER NOT NULL, version INTEGER NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL,
  content_hash TEXT NOT NULL, body TEXT NOT NULL, is_synthetic INTEGER NOT NULL DEFAULT 0, UNIQUE(tenant_id, brief_id, version));
CREATE INDEX decisionpack_packs_t ON decisionpack_packs(tenant_id, created_at);
CREATE TABLE decisionpack_calls (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, pack_id TEXT NOT NULL, seq INTEGER NOT NULL, watch_player_id TEXT NOT NULL, why TEXT NOT NULL, evidence_change TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(pack_id, seq));
CREATE INDEX decisionpack_calls_t ON decisionpack_calls(tenant_id, pack_id);
CREATE TRIGGER decisionpack_packs_no_update BEFORE UPDATE ON decisionpack_packs BEGIN SELECT RAISE(ABORT, 'decisionpack_packs is append-only'); END;
CREATE TRIGGER decisionpack_packs_no_delete BEFORE DELETE ON decisionpack_packs BEGIN SELECT RAISE(ABORT, 'decisionpack_packs is append-only'); END;
CREATE TRIGGER decisionpack_calls_no_update BEFORE UPDATE ON decisionpack_calls BEGIN SELECT RAISE(ABORT, 'decisionpack_calls is append-only'); END;
CREATE TRIGGER decisionpack_calls_no_delete BEFORE DELETE ON decisionpack_calls BEGIN SELECT RAISE(ABORT, 'decisionpack_calls is append-only'); END;
`);

// P2/P8: a meeting outcome typed by a person (append-only). 'return_to_search' = nobody is selected; the brief goes back to search. Never pre-filled by Pythia.
migrate('decisionpack_002', `
CREATE TABLE decisionpack_outcomes (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, pack_id TEXT NOT NULL, brief_id TEXT NOT NULL, seq INTEGER NOT NULL, outcome TEXT NOT NULL CHECK (outcome IN ('return_to_search')), reason TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(pack_id, seq));
CREATE INDEX decisionpack_outcomes_t ON decisionpack_outcomes(tenant_id, pack_id);
CREATE TRIGGER decisionpack_outcomes_no_update BEFORE UPDATE ON decisionpack_outcomes BEGIN SELECT RAISE(ABORT, 'decisionpack_outcomes is append-only'); END;
CREATE TRIGGER decisionpack_outcomes_no_delete BEFORE DELETE ON decisionpack_outcomes BEGIN SELECT RAISE(ABORT, 'decisionpack_outcomes is append-only'); END;
`);

// R3-07: explicit no-selection outcomes. return_to_search and request_evidence, each with an owner and a next action; the candidate is optional. The v1 table is kept as it was (append-only archive) and copied here.
migrate('decisionpack_003', `
CREATE TABLE decisionpack_outcomes2 (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, pack_id TEXT NOT NULL, brief_id TEXT NOT NULL, seq INTEGER NOT NULL, outcome TEXT NOT NULL CHECK (outcome IN ('return_to_search','request_evidence')), reason TEXT NOT NULL,
  owner TEXT, next_action TEXT, candidate_player_id TEXT, evidence_needed TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(pack_id, seq));
CREATE INDEX decisionpack_outcomes2_t ON decisionpack_outcomes2(tenant_id, pack_id);
CREATE TRIGGER decisionpack_outcomes2_no_update BEFORE UPDATE ON decisionpack_outcomes2 BEGIN SELECT RAISE(ABORT, 'decisionpack_outcomes2 is append-only'); END;
CREATE TRIGGER decisionpack_outcomes2_no_delete BEFORE DELETE ON decisionpack_outcomes2 BEGIN SELECT RAISE(ABORT, 'decisionpack_outcomes2 is append-only'); END;
INSERT INTO decisionpack_outcomes2 (id,tenant_id,pack_id,brief_id,seq,outcome,reason,owner,next_action,candidate_player_id,evidence_needed,created_by,created_at) SELECT id,tenant_id,pack_id,brief_id,seq,outcome,reason,NULL,NULL,NULL,NULL,created_by,created_at FROM decisionpack_outcomes;
`);

const PB = require('./96_playback');
const PERMS = { sporting_director: ['decisionpack.view', 'decisionpack.write'], analyst: ['decisionpack.view', 'decisionpack.write'], admin: ['decisionpack.view'], head_coach: ['decisionpack.view'] };
const SYN = 'Synthetic sample', SCHEMA = 'pythia.decision_pack.v1', DAY = 86400000;
const ELIGIBLE_STAGES = EL.ELIGIBLE_STAGES;
const cap = (name, def) => { const v = parseInt(process.env['PYTHIA_CAP_' + name], 10); return Number.isInteger(v) && v >= 0 ? v : def; };
const CAPS = { packs: () => cap('DECISIONPACK_PACKS', 2000), versions: () => cap('DECISIONPACK_VERSIONS', 50), calls: () => cap('DECISIONPACK_CALLS', 100), outcomes: () => cap('DECISIONPACK_OUTCOMES', 20), userDay: () => cap('DECISIONPACK_USER_DAY', 50),
  finalists: () => Math.max(1, Math.min(3, cap('DECISIONPACK_FINALISTS', 3))), objections: () => cap('DECISIONPACK_OBJECTIONS', 10), clipRefs: () => cap('DECISIONPACK_CLIPS', 5), opinions: () => cap('DECISIONPACK_OPINIONS', 20), tasks: () => cap('DECISIONPACK_TASKS', 10), text: 1500 };
const isSyn = (tenant) => !!q.get('SELECT 1 AS x FROM tenants WHERE id=? AND is_synthetic=1', tenant);
const clean = (v) => String(v == null ? '' : v).normalize('NFC').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').trim();
const NOT_SHOWN = [
  'There is deliberately no overall score, ranking or "best player" in this pack. The finalists are listed by player id, not by preference.',
  '"None established" for a strength or a concern means no stored record qualifies. It is not a finding that there is none.',
  'A strength counts only when the Evidence Profile verdict for a metric is "above average"; a metric concern only when it is "below average". "Cannot be told apart from average" and "insufficient minutes" count as neither.',
  'Unknown is shown as unknown. An unknown wage, fee, age or date is never treated as zero or as a pass.',
  'Fee range: disclosed transfers for the same position and an age band of plus or minus 3 years, only when at least 10 disclosed fees exist. Undisclosed fees are left out, so the range leans to disclosed deals. No asking fee is stored for a player, so the fee is not checked per player.',
  'Deal cost, proposed terms: the scenario of lib/deal.js from the brief\'s proposed transfer fee (0 means a free transfer, blank means unknown), its contract terms and the player\'s stored wage. The fee is assumed paid in full upfront in year one. The fee budget is a ceiling and only tests affordability; it never enters the cash figures unless the brief explicitly asks for the at-ceiling scenario, which is then labelled. The market fee range is an estimate shown apart. It is arithmetic, not a quote or an asking price. A missing input leaves the total as unknown, never zero. If the brief has no deal type, no scenario is shown.',
  'Playable film: a clip counts as playable only when it has the status playable_authorized: a Tagged Playback grant allows it at the moment of the request AND a link is stored. A reserved or synthetic address (.invalid, example.com, localhost, a synthetic-sample marker) is a demonstration placeholder and never counts. A stored link with no grant is an unverified link and does not count. Clips with a withdrawn grant or a non-exportable source are omitted. Pythia never plays or checks a video, and a link may be out of date. Packs saved before 2 Dec 2026 counted any stored link as playable; they are not rewritten and carry a dated note.',
  'Scout disagreement compares the latest opinion of each person in the decision log (recommended or rejected) and the video verdicts (pass, watch or reject). Other decision states (shown, approached, signed) are actions, not opinions, and are left out. A video verdict counts only when its clip is tied to that player; a verdict on a clip tied to another player or to nobody is listed as not counted and kept in the record.',
  'The three closing fields (who to watch, why, what would change the call) are typed by a person. Pythia does not suggest or fill them. Each entry is kept; a new entry is added beside the earlier ones.',
  'A saved pack never changes. Regenerating makes a new version from the records as they are then; the older version stays as it was, with its content hash.',
  'A player flagged as a minor is shown by initials only, and age, wage and fee figures for that player are withheld, unless your role may view minors (sporting director).',
  'Without the player.view permission (admin) no names, positions, values or free text are shown, only statuses and counts. Fees and wages need fees.view. Task titles need assignments.view.',
];

// ---------------------------------------------------------------- pure, tested computation
const FILTER_KEYS = ['role', 'style', 'age_min', 'age_max', 'wage_ceiling_eur', 'budget_eur'];
// Counts of filter outcomes. withheld (no fees.view) counts as unknown for the viewer. No ratio, percentage or score is produced.
function countFilters(filters) {
  const n = (...s) => filters.filter(f => s.includes(f.status)).map(f => f.key);
  const met = n('pass'), failed = n('fail'), unknown = n('unknown', 'withheld'), not_checked = n('not_checked'), not_set = n('not_set');
  return { met: met.length, failed: failed.length, unknown: unknown.length, not_checked: not_checked.length, not_set: not_set.length, set: met.length + failed.length + unknown.length + not_checked.length, met_keys: met, failed_keys: failed, unknown_keys: unknown, not_checked_keys: not_checked };
}
// metrics: [{ key, label, verdict_code, ... }] from the Evidence Profile. Only "above" is a strength and only "below" a metric concern. Everything else is neither.
function judgeMetrics(metrics) {
  const list = Array.isArray(metrics) ? metrics : [];
  return { strengths: list.filter(m => m.verdict_code === 'above'), concerns: list.filter(m => m.verdict_code === 'below') };
}
const STANCE = { decision: { recommended: 'for', rejected: 'against' }, verdict: { pass: 'for', watch: 'watch', reject: 'against' } };
// Latest opinion per person (by timestamp; on a tie the later one in the list). raw: [{ by, stance, ts, ... }]
function latestPerPerson(raw) {
  const by = new Map(); (raw || []).forEach((o, i) => { const cur = by.get(o.by); if (!cur || String(o.ts) >= String(cur.o.ts)) by.set(o.by, { o, i }); });
  return [...by.values()].sort((a, b) => a.i - b.i).map(x => x.o);
}
// none: nobody has given an opinion. one_opinion: exactly one person. disagree: someone is for and someone against. agree: everyone gives the same stance.
// partial: two or more people lean the same way (or only watch), but not all the same stance (for example "for" and "watch"). Never a ranking.
function scoutAgreement(raw) {
  const ops = latestPerPerson(raw), stances = new Set(ops.map(o => o.stance)), view = SV.classify(ops.map(o => o.stance));
  // watch (keep watching) is deferred, never agreement: everyone watching is 'deferred', not 'agree' (lib/scoutviews.js holds the labels and the open club question).
  const code = !ops.length ? 'none' : ops.length === 1 ? 'one_opinion' : stances.has('for') && stances.has('against') ? 'disagree' : stances.size === 1 ? (stances.has('watch') ? 'deferred' : 'agree') : 'partial';
  return { code, view, people: ops.length, for: ops.filter(o => o.stance === 'for').length, against: ops.filter(o => o.stance === 'against').length, watch: ops.filter(o => o.stance === 'watch').length, opinions: ops };
}
// Next action from the funnel stage, the open Assignments tasks and the film. tasks: [{ id, kind, status, due_date, owner, title }]; clips: { count, with_link }.
const ACTIVE = ['open', 'in_progress', 'handed_over'];
function nextAction({ stage, owner, tasks, clips, asOf, decisionReview, comparator }) {
  const active = (tasks || []).filter(t => ACTIVE.includes(t.status)), film = active.filter(t => t.kind === 'missing_film');
  const dated = [...active.map(t => ({ date: t.due_date, source: 'task' })), ...(decisionReview ? [{ date: decisionReview, source: 'decision_log' }] : [])].filter(x => A.validDate(x.date)).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const review = dated.length ? dated[0].date : null;
  const overdue = !!(review && A.validDate(asOf) && review < asOf);
  let code;
  if (comparator) code = 'reference_only'; // a rejected comparator is a reference, not a candidate: it is not in the action list (the film task, if any, is still shown as a fact below)
  else if (film.length) code = 'film_task_open'; else if (!clips || clips.count === 0) code = 'request_film'; else if (clips.with_link === 0) code = 'get_playable_link';
  else code = ({ shortlist: 'review_for_decision', approached: 'follow_up_approach', negotiating: 'continue_negotiation' })[stage] || 'review_for_decision';
  return { code, stage: stage || null, owner: owner || null, open_film_tasks: film.length, active_tasks: active.length, next_review_date: review, next_review_source: dated.length ? dated[0].source : null, next_review_known: !!review, next_review_overdue: overdue,
    note: review ? null : 'No open task and no decision review date is set for this player, so the next review date is unknown.' };
}
const nearestBand = 3, MIN_DISCLOSED = 10;
// Same rule as the /fees route in 30_forecast.js (market range from disclosed fees, age within 3 years, at least 10 disclosed), but for the player's own position.
function feeFromRows(rows) {
  const disclosed = rows.filter(r => r.fee_eur != null && r.fee_eur > 0).map(r => r.fee_eur).sort((a, b) => a - b), basis = { disclosed: disclosed.length, undisclosed: rows.length - disclosed.length, min_disclosed: MIN_DISCLOSED, age_band_years: nearestBand };
  if (disclosed.length < MIN_DISCLOSED) return { status: 'unknown', reason_code: 'too_few_disclosed', range_eur: null, basis };
  const qn = (p) => { const i = (disclosed.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i); return disclosed[lo] + (disclosed[hi] - disclosed[lo]) * (i - lo); };
  return { status: 'estimated', reason_code: null, range_eur: { low: Math.round(qn(0.25)), mid: Math.round(qn(0.5)), high: Math.round(qn(0.75)) }, basis };
}
function withinBudget(range, budget) { const b = budget == null || budget === '' || Number.isNaN(Number(budget)) ? null : Number(budget); if (!range || b == null) return null; return { low: range.low <= b, mid: range.mid <= b, high: range.high <= b, budget_eur: b }; }

// ---------------------------------------------------------------- data access (existing records only)
function lockedBrief(tenant, briefId) {
  const b = q.get('SELECT * FROM briefs WHERE id=? AND tenant_id=?', briefId, tenant); if (!b) throw new HttpError(404, 'Brief not found');
  const v = q.get("SELECT * FROM brief_versions WHERE brief_id=? AND tenant_id=? AND status='locked' ORDER BY version DESC LIMIT 1", briefId, tenant);
  if (!v) throw new HttpError(409, 'Lock the brief first: a decision pack compares players against a locked brief.');
  return { id: b.id, title: b.title, version: v.version, lock_hash: v.lock_hash, locked_at: v.locked_at, spec: JSON.parse(v.spec) };
}
const funnelRow = (tenant, briefId, playerId) => q.get('SELECT * FROM funnel WHERE tenant_id=? AND brief_id=? AND player_id=?', tenant, briefId, playerId);
function feeMarket(tenant, position, age) {
  if (!position || !Number.isFinite(age)) return { status: 'unknown', reason_code: 'no_age_or_position', range_eur: null, basis: null };
  return feeFromRows(q.all('SELECT fee_eur, fee_type FROM transfers WHERE tenant_id=? AND position=? AND ABS(age_at_move-?)<=?', tenant, position, age, nearestBand));
}
function costOf(tenant, p, spec, onDate) {
  const age = p.dob ? ageOn(p.dob, onDate) : NaN, ageOk = Number.isFinite(age), fee = feeMarket(tenant, p.position, age);
  const wage = { eur_per_year: p.wage_eur == null ? null : Number(p.wage_eur), status: p.wage_status || 'unknown', known: p.wage_eur != null };
  let scenario = null, scenario_reason = null;
  if (!spec.deal_type) scenario_reason = 'deal_type_not_set';
  else { try { scenario = dealScenario({ deal_type: spec.deal_type, fee_ceiling_eur: spec.budget_eur, wage_eur: wage.eur_per_year, years: spec.contract_years, wage_ceiling_eur: spec.wage_ceiling_eur, proposed_fee_eur: spec.proposed_fee_eur, at_ceiling: spec.at_ceiling_scenario, loan_fee_eur: spec.loan_fee_eur, loan_months: spec.loan_months, wage_share_pct: spec.wage_share_pct }); }
    catch (e) { scenario_reason = 'brief_deal_fields_invalid'; } }
  return { scenario, scenario_reason, fee, within_budget: withinBudget(fee.range_eur, spec.budget_eur), wage, age_known: ageOk };
}
function evidenceMetrics(tenant, ids) {
  const out = new Map(); if (!isSyn(tenant)) { for (const id of ids) out.set(id, { status: 'unavailable', reason_code: 'real_workspace', metrics: [] }); return out; }
  EP.ensure(tenant); const pool = EP.loadPool(tenant), memo = new Map();
  const prior = (group, k) => { const key = group + '|' + k; if (!memo.has(key)) memo.set(key, E.fitNormalPrior([...pool.values()].filter(p => p.group === group && p.m[k]).map(p => ({ y: p.m[k].y, minutes: p.m[k].minutes, seasons: p.m[k].seasons })))); return memo.get(key); };
  const r3 = (x) => (x == null ? null : Math.round(x * 1000) / 1000);
  for (const id of ids) {
    const p = pool.get(id); if (!p) { out.set(id, { status: 'no_rows', reason_code: 'no_season_rows', metrics: [] }); continue; }
    const metrics = EP.METRICS.map(({ key, label }) => { const m = p.m[key], r = E.shrinkRate({ raw: m ? m.y : null, minutes: m ? m.minutes : null, seasons: m ? m.seasons.length : 0 }, prior(p.group, key), { level: E.DEFAULTS.level, minMinutes: E.DEFAULTS.minMinutes });
      return { key, label, verdict_code: r.verdict_code, verdict: r.verdict, minutes: r.minutes, shrunk: r3(r.shrunk), lower: r3(r.lower), upper: r3(r.upper), pool_mean: r3(r.pool_mean) }; });
    out.set(id, { status: 'ok', reason_code: null, group: p.group, mixed_tiers: !!p.mixed_tiers, pool_truncated: !!pool.truncated, metrics });
  }
  return out;
}
const FS = require('../lib/filmstatus'); const SC = require('./20_scoring');
// One film status per clip, from the same function Scouting uses (20_scoring clipsFor -> 96_playback filmStatus). Restricted clips are omitted from refs and counted apart.
// by_status is a list of { status, n }, so a status name is a value and never an object key.
function clipsOf(tenant, playerId) {
  const all = SC.clipsFor(tenant, playerId), sum = FS.summarise(all.map(c => ({ status: c.film_status, restricted: c.restricted }))), shown = all.filter(c => !c.restricted).sort((a, b) => FS.RANK[b.film_status] - FS.RANK[a.film_status]);
  // Three separate facts: stored_link (a link is stored: any status that has one, whether or not it is usable), playable (a current grant allows it AND a link is stored) and, added by the finalist block, open_film_tasks.
  const stored = sum.by_status.unverified_link + sum.by_status.demonstration_placeholder + sum.by_status.playable_authorized;
  return { status_version: 1, count: sum.count, stored_link: stored, playable: sum.playable, by_status: FS.STATUSES.map(k => ({ status: k, n: sum.by_status[k] })), restricted_omitted: sum.restricted_omitted, player_status: sum.player_status,
    refs: shown.slice(0, CAPS.clipRefs()).map(c => ({ clip_ref: c.clip_ref, tag: c.tag, minute: c.minute, film_status: c.film_status, playback_item_id: c.playback_item_id })), refs_truncated: shown.length > CAPS.clipRefs() };
}
function opinionsOf(tenant, briefId, playerId, at) {
  const cut = at || '9999-12-31T23:59:59.999Z'; // pack cut-off: later records do not exist yet (see lib/eligibility.js TIE_BREAK)
  const d = q.all("SELECT id,state,reason,actor,ts FROM decisions WHERE tenant_id=? AND brief_id=? AND player_id=? AND state IN ('recommended','rejected') AND ts<=? ORDER BY ts, rowid", tenant, briefId, playerId, cut).map(x => ({ source: 'decision_log', by: x.actor, stance: STANCE.decision[x.state], raw: x.state, ts: x.ts, reason: x.reason || null, ref: x.id }));
  const vAll = q.all('SELECT id,clip_ref,verdict,note,scout_id,ts FROM video_verdicts WHERE tenant_id=? AND player_id=? AND ts<=? ORDER BY ts, rowid', tenant, playerId, cut).filter(x => STANCE.verdict[x.verdict]).map(x => ({ source: 'video_verdict', by: x.scout_id, stance: STANCE.verdict[x.verdict], raw: x.verdict, ts: x.ts, reason: x.note || null, ref: x.id, clip_ref: x.clip_ref }));
  // A verdict whose clip is not tied to this player is old evidence that cannot be verified as film of the player: it is excluded from the current summary, labelled, and kept in the record.
  const sp = FS.splitVerdicts(vAll, SC.tiedRefs(tenant, playerId)), v = sp.counted;
  // Objections: every rejection (with its reason) and every decision that carries a typed objection, newest first. A rejection that a later reopening points at is marked superseded, not hidden.
  // "Later reopened" is read from the SAME ordered list as the eligibility state (lib/eligibility.js rejectionHistory): by date and position, as of the cut-off, never from a stored pointer.
  const hist = EL.rejectionHistory(X.decisionsOf(tenant, briefId, playerId), { asOf: cut });
  const objections = q.all("SELECT id,state,reason,objection,actor,ts FROM decisions WHERE tenant_id=? AND brief_id=? AND player_id=? AND ts<=? AND (state='rejected' OR (objection IS NOT NULL AND objection<>'')) ORDER BY ts DESC, rowid DESC LIMIT ?", tenant, briefId, playerId, cut, CAPS.objections())
    .map(x => { const h = hist.find(r => r.decision_id === x.id); return { decision_id: x.id, state: x.state, by: x.actor, ts: x.ts, reason: x.reason || null, objection: x.objection || null, superseded: !!(h && h.reopened_later), reopened_by: h && h.reopened_by ? { decision_id: h.reopened_by.decision_id, ts: h.reopened_by.ts } : null }; });
  const last = q.get('SELECT id,state,reason,actor,ts,review_date FROM decisions WHERE tenant_id=? AND brief_id=? AND player_id=? AND ts<=? ORDER BY ts DESC, rowid DESC LIMIT 1', tenant, briefId, playerId, cut);
  return { agreement: scoutAgreement([...d, ...v].sort((a, b) => String(a.ts).localeCompare(String(b.ts)))), excluded: sp.excluded, objections, latest_decision: last ? { decision_id: last.id, state: last.state, by: last.actor, ts: last.ts, reason: last.reason || null, review_date: A.validDate(last.review_date) ? last.review_date : null } : null };
}
const tasksOf = (tenant, playerId) => q.all('SELECT id,kind,title,owner,due_date,status FROM assignment_tasks WHERE tenant_id=? AND player_id=? ORDER BY due_date IS NULL, due_date, id LIMIT ?', tenant, playerId, CAPS.tasks());

// One finalist: every part from existing records. Called with the generation time so the whole pack is as of one moment.
function finalistBlock(tenant, brief, p, ev, at, comparators) {
  const f = funnelRow(tenant, brief.id, p.id), onDate = at, asOf = at.slice(0, 10);
  const filters = N.evaluateFilters(brief.spec, p, onDate, { hideWage: false }), clips = clipsOf(tenant, p.id), ops = opinionsOf(tenant, brief.id, p.id, at), tasks = tasksOf(tenant, p.id), j = judgeMetrics(ev.metrics);
  clips.open_film_tasks = tasks.filter(t => ACTIVE.includes(t.status) && t.kind === 'missing_film').length; // the missing-film task, apart from the stored link and the playable count
  const club = p.club_id ? (q.get('SELECT name FROM clubs WHERE id=? AND tenant_id=?', p.club_id, tenant) || {}).name || null : null;
  // R3-05: missing evidence and weak performance are separate classes (class: objection | missing_evidence | performance). An OPEN missing-film task is the first missing-evidence item, with its owner and due date;
  // the generic film-gap lines follow it. Once the task closes, a new pack shows only what is still missing. Saved packs are never rewritten.
  const openFilm = tasks.filter(t => ACTIVE.includes(t.status) && t.kind === 'missing_film');
  const concerns = [...ops.objections.map(o => ({ kind: 'objection', class: 'objection', ...o })), ...openFilm.map(t => ({ kind: 'open_film_task', class: 'missing_evidence', task_id: t.id, title: t.title, owner: t.owner, due_date: A.validDate(t.due_date) ? t.due_date : null, status: t.status })),
    ...j.concerns.map(m => ({ kind: 'metric', class: 'performance', ...m })), ...(clips.count === 0 ? [{ kind: 'no_clips', class: 'missing_evidence' }] : clips.playable === 0 ? [{ kind: 'no_playable_link', class: 'missing_evidence', player_status: clips.player_status }] : [])];
  const elig = X.eligibilityFor(tenant, brief.id, p.id, at), exc = X.activeExceptionsFor(tenant, brief.id, p.id, at), role = comparators && comparators.has(p.id) ? 'comparator' : 'active';
  const block = { player: { id: p.id, name: p.name, position: p.position || null, minor: Number(p.minor) === 1, club, age_on_pack_date: p.dob ? +ageOn(p.dob, onDate).toFixed(1) : null },
    funnel: { stage: f ? f.stage : null, owner: f ? f.owner : null, updated_at: f ? f.updated_at : null, latest_decision: ops.latest_decision },
    fit: { filters, counts: countFilters(filters) }, cost: costOf(tenant, p, brief.spec, onDate),
    evidence: { status: ev.status, reason_code: ev.reason_code, group: ev.group || null, mixed_tiers: !!ev.mixed_tiers, pool_truncated: !!ev.pool_truncated, metrics: ev.metrics },
    strength: { code: j.strengths.length ? 'established' : 'none_established', headline: j.strengths[0] || null, items: j.strengths, source: 'evidence_profile_verdict_above_average' },
    concern: { code: concerns.length ? 'recorded' : 'none_established', headline: concerns[0] || null, items: concerns },
    clips, scouts: { ...ops.agreement, opinions: ops.agreement.opinions.slice(0, CAPS.opinions()), excluded: ops.excluded.slice(0, CAPS.opinions()), excluded_count: ops.excluded.length, sources: ['decision_log', 'video_verdict'] },
    next_action: { ...nextAction({ stage: f ? f.stage : null, owner: f ? f.owner : null, tasks, clips: { count: clips.count, with_link: clips.playable }, asOf, comparator: comparators && comparators.has(p.id), decisionReview: ops.latest_decision && ops.latest_decision.review_date ? ops.latest_decision.review_date : null }), tasks: tasks.map(t => ({ id: t.id, kind: t.kind, title: t.title, owner: t.owner, due_date: t.due_date, status: t.status })) } };
  block.pack_role = role; block.eligibility = elig; block.exceptions = exc.map(e => ({ criterion: e.criterion, approved_by: e.approved_by, reason: e.reason, recorded_by: e.created_by, ts: e.created_at }));
  block.summary = summaryOf(block, tasks);
  return block;
}
// P8: per-finalist summary row. Cost basis comes from the cost row's own field (lib/deal.js fee_basis); no cost maths here. Film status comes from the film-status owner's field when present, else it is unavailable.
function filmCodeOf(b) { const x = b.clips || {}; return x.player_status || null; } // lib/filmstatus.js owns film status; absent means unavailable here, never playable
function summaryOf(b, tasks) {
  const open = (tasks || []).filter(t => ACTIVE.includes(t.status) && t.kind === 'missing_film');
  return EL.summarise({ pack_role: b.pack_role, eligibility: b.eligibility, counts: b.fit.counts, exceptions: EL.activeExceptions(b.exceptions.map(e => ({ criterion: e.criterion, status: 'granted', approved_by: e.approved_by, reason: e.reason, created_by: e.recorded_by, created_at: e.ts }))), cost: b.cost,
    film_status: filmCodeOf(b), clips: b.clips, funnel_owner: b.funnel.owner, task_owners: { film: open.length ? open[0].owner : null }, tasks_open_film: open.length });
}
function buildBody(tenant, brief, playerIds, at, syn, comparators) {
  const ids = [...playerIds].sort(), players = ids.map(id => q.get('SELECT * FROM players WHERE id=? AND tenant_id=?', id, tenant)), ev = evidenceMetrics(tenant, ids);
  return { schema: SCHEMA, is_synthetic: !!syn, label: syn ? SYN + ': invented players, clubs and records, not real people' : 'Real workspace records as held at generation time', generated_at: at,
    brief: { id: brief.id, title: brief.title, version: brief.version, lock_hash: brief.lock_hash, locked_at: brief.locked_at, spec: brief.spec },
    order_note: 'Listed by player id. The order carries no meaning and there is no ranking.', eligibility_rule: 'pythia.eligibility.v1', eligibility_as_of: at, eligibility_tie_break: EL.TIE_BREAK, comparators: [...(comparators || [])].sort(), finalists: players.map((p, i) => finalistBlock(tenant, brief, p, ev.get(ids[i]), at, comparators)) };
}

// ---------------------------------------------------------------- presentation: what THIS viewer may see (the stored body is never changed)
// Film cell as the viewer sees it. A pack saved after the film status existed has clips.status_version 1: restricted clips are omitted again at read time (a grant may have
// been withdrawn since), and the refs never carry a link. A pack saved before has the old shape (any stored link counted as playable): it is shown as it was, with a dated
// read-time clarification, and is never rewritten.
const FILM_STATUS_DATE = '2026-12-02', VIEW_DATE = '2026-12-02'; // VIEW_DATE: the neutral scout-view labels (R3-10) replaced the old "same direction" wording
function presentClips(tenant, c, seePlayers, savedAt) {
  if (c.status_version !== 1) return { ...c, legacy: true, refs: seePlayers ? c.refs : [], refs_withheld: !seePlayers, clarification: { code: 'legacy_link_not_verified', dated: FILM_STATUS_DATE, saved_at: savedAt, note: 'This pack was saved before film statuses existed. Its "with a link" count meant any stored link, including reserved or synthetic placeholder addresses, and does not mean playable footage. The saved record is unchanged.' } };
  const ctx = { at: now(), grants: PB.grantsOf(tenant) }; let omitted = 0;
  const refs = (c.refs || []).filter(r => { const f = PB.filmStatus(tenant, r.clip_ref, ctx); if (f.restricted) { omitted++; return false; } return true; });
  return { ...c, refs: seePlayers ? refs : [], refs_withheld: !seePlayers, restricted_omitted_now: omitted };
}
// A legacy pack counted video verdicts without checking the clip: mark, at read time, those whose clip is not tied to the player.
function legacyVerdictNote(tenant, f, o) {
  if (f.clips && f.clips.status_version === 1) return {}; if (o.source !== 'video_verdict') return {};
  const v = q.get('SELECT clip_ref FROM video_verdicts WHERE id=? AND tenant_id=?', o.ref, tenant); if (!v) return {};
  return SC.tiedRefs(tenant, f.player.id).includes(v.clip_ref) ? {} : { legacy_not_tied: true, legacy_note: 'The clip of this verdict is not tied to this player. It was counted when the pack was saved; a new pack does not count it.', legacy_note_dated: FILM_STATUS_DATE };
}
function present(row, user, full) {
  const body = JSON.parse(row.body), tenant = row.tenant_id, seePlayers = auth.can(user, 'player.view'), fees = auth.can(user, 'fees.view'), seeTasks = auth.can(user, 'assignments.view') && seePlayers, seeMinors = auth.can(user, 'minor.view');
  const verified = sha256(row.body) === row.content_hash, calls = q.all('SELECT * FROM decisionpack_calls WHERE tenant_id=? AND pack_id=? ORDER BY seq', tenant, row.id), outs = q.all('SELECT * FROM decisionpack_outcomes2 WHERE tenant_id=? AND pack_id=? ORDER BY seq', tenant, row.id);
  const mask = {};
  const finalists = body.finalists.map(f => {
    const live = q.get('SELECT name,minor FROM players WHERE id=? AND tenant_id=?', f.player.id, tenant), minor = !!(f.player.minor || (live && auth.isMinor(live))), minorMasked = minor && !seeMinors, name = f.player.name;
    const shownName = !seePlayers ? null : minorMasked ? auth.initials(name) : name, pid = seePlayers ? f.player.id : auth.aliasId(tenant, f.player.id); mask[f.player.id] = { pid, name: shownName, hidden: !seePlayers, initials: seePlayers && minorMasked };
    const filters = f.fit.filters.map(x => { let o = { ...x };
      if (x.key === 'wage_ceiling_eur' && !fees && x.status !== 'not_set') o = { key: x.key, status: 'withheld', value: null, rule: null, why: 'no_fees_view' };
      if (!fees && x.key === 'budget_eur') o = { ...o, rule: null };
      if (minorMasked && ['age_min', 'age_max', 'wage_ceiling_eur'].includes(x.key)) o = { key: x.key, status: 'withheld', value: null, rule: null, why: 'minor' };
      if (!seePlayers) o = { key: o.key, status: o.status, value: null, rule: null, why: o.why };
      return o; });
    const seeText = seePlayers && !minorMasked; // free text can contain a minor's full name
    const costWithheld = !fees ? 'no_fees_view' : minorMasked ? 'minor' : !seePlayers ? 'no_player_view' : null;
    const cost = costWithheld ? { withheld: true, reason_code: costWithheld } : f.cost;
    const hideNum = (m) => (seePlayers ? m : { ...m, shrunk: null, lower: null, upper: null, pool_mean: null, minutes: null });
    const evMetrics = f.evidence.metrics.map(hideNum);
    const strengthItems = f.strength.items.map(hideNum);
    const concernItems = f.concern.items.map(c => (c.kind === 'objection' ? { ...c, reason: seeText ? c.reason : null, objection: seeText ? c.objection : null, reason_withheld: !seeText && (c.reason != null || c.objection != null) } : c.kind === 'metric' ? hideNum(c) : c.kind === 'open_film_task' ? { ...c, title: seeTasks && !minorMasked ? c.title : null, title_withheld: !(seeTasks && !minorMasked) } : c));
    const opinions = f.scouts.opinions.map(o => ({ ...o, reason: seeText ? o.reason : null, reason_withheld: !seeText && o.reason != null, ...legacyVerdictNote(tenant, f, o) }));
    // The table label of lib/scoutviews.js. A pack saved with one keeps it. A pack saved before has the old "same direction" wording in its saved code: it is not rewritten; the read adds the
    // table label with a dated note, computed from the saved opinions after removing verdicts whose clip is not tied to the player (those must not be classified).
    const view = f.scouts.view || { ...SV.classify(opinions.filter(o => !o.legacy_not_tied).map(o => o.stance)), reclassified: true, dated: VIEW_DATE, saved_code: f.scouts.code };
    const scouts = { ...f.scouts, view: { ...view, pending_question_text: view.pending_question ? SV.PENDING_QUESTION : null }, opinions,
      excluded: (f.scouts.excluded || []).map(o => ({ ...o, reason: seeText ? o.reason : null, reason_withheld: !seeText && o.reason != null })) };
    const clips = presentClips(tenant, f.clips, seePlayers, row.created_at);
    const next = { ...f.next_action, tasks: seeTasks && !minorMasked ? f.next_action.tasks : f.next_action.tasks.map(t => ({ ...t, title: null, title_withheld: true })) };
    const liveEl = X.eligibilityFor(tenant, row.brief_id, f.player.id), mEl = (e) => (e ? { ...e, reason: seeText ? e.reason : null, reason_withheld: !seeText && !!e.reason, rejection: e.rejection ? { ...e.rejection, reason: seeText ? e.rejection.reason : null } : null, reopening: e.reopening ? { ...e.reopening, reason: seeText ? e.reopening.reason : null, owner: seeText ? e.reopening.owner : null } : null } : null);
    const excs = (f.exceptions || []).map(e => ({ ...e, approved_by: seeText ? e.approved_by : null, reason: seeText ? e.reason : null, text_withheld: !seeText }));
    const summary = f.summary ? { ...f.summary, excepted: f.summary.excepted.map(e => ({ ...e, approved_by: seeText ? e.approved_by : null, reason: seeText ? e.reason : null, text_withheld: !seeText })) } : null;
    return { pack_role: f.pack_role || null, eligibility: mEl(f.eligibility), live_eligibility: mEl(liveEl), exceptions: excs, summary, player: { id: pid, name: shownName, name_hidden: !seePlayers, name_initials_only: seePlayers && minorMasked, position: seePlayers ? f.player.position : null, club: seePlayers && !minorMasked ? f.player.club : null, age_on_pack_date: seePlayers && !minorMasked ? f.player.age_on_pack_date : null },
      funnel: { ...f.funnel, latest_decision: f.funnel.latest_decision ? { ...f.funnel.latest_decision, reason: seeText ? f.funnel.latest_decision.reason : null } : null }, fit: { filters, counts: countFilters(filters) }, cost, evidence: { ...f.evidence, metrics: evMetrics }, strength: { ...f.strength, headline: f.strength.headline ? hideNum(f.strength.headline) : null, items: strengthItems },
      concern: { ...f.concern, headline: f.concern.headline ? concernItems[0] : null, items: concernItems }, clips, scouts, next_action: next };
  });
  const spec = body.brief.spec, briefOut = { ...body.brief, spec: { ...spec, budget_eur: fees ? spec.budget_eur : null, wage_ceiling_eur: fees ? spec.wage_ceiling_eur : null, notes: seePlayers ? spec.notes : null } };
  const callRows = calls.map(c => { const callText = seePlayers && !(mask[c.watch_player_id] || {}).initials; return ({ id: c.id, seq: c.seq, watch_player_id: (mask[c.watch_player_id] || { pid: auth.aliasId(tenant, c.watch_player_id) }).pid, watch_player_name: (mask[c.watch_player_id] || {}).name || null, why: callText ? c.why : null, evidence_change: callText ? c.evidence_change : null, text_withheld: !callText, created_by: c.created_by, created_at: c.created_at }); });
  const out = { id: row.id, is_synthetic: !!row.is_synthetic, label: row.is_synthetic ? SYN : null, version: row.version, can_request_film: seePlayers && auth.can(user, 'video.clip'), can_open_film: seePlayers && auth.can(user, 'video.view'), brief: { id: briefOut.id, title: briefOut.title, version: briefOut.version }, created_by: row.created_by, created_at: row.created_at, content_hash: row.content_hash, hash_verified: verified,
    finalists: full ? finalists : finalists.map(f => ({ player: f.player, pack_role: f.pack_role })), calls_total: calls.length, outcome_total: outs.length, latest_outcome: outs.length ? outs[outs.length - 1].outcome : null, latest_call: callRows.length ? callRows[callRows.length - 1] : null };
  if (!full) return out;
  const sib = q.all('SELECT id,version,created_at FROM decisionpack_packs WHERE tenant_id=? AND brief_id=? ORDER BY version', tenant, row.brief_id);
  return { ...out, schema: body.schema, generated_at: body.generated_at, brief: briefOut, order_note: body.order_note, eligibility_rule: body.eligibility_rule || null, eligibility_as_of: body.eligibility_as_of || null, eligibility_tie_break: body.eligibility_tie_break || null, scout_pending_question: SV.PENDING_QUESTION, recorded_before_shared_rule: !body.eligibility_rule, outcomes: outs.map(o => { const cm = o.candidate_player_id ? (mask[o.candidate_player_id] || { pid: auth.aliasId(tenant, o.candidate_player_id) }) : null; const t = seePlayers && !(cm && cm.initials);
      return { id: o.id, seq: o.seq, outcome: o.outcome, reason: t ? o.reason : null, owner: t ? o.owner : null, next_action: t ? o.next_action : null, evidence_needed: t ? o.evidence_needed : null, candidate_player_id: cm ? cm.pid : null, candidate_name: cm ? cm.name || null : null, text_withheld: !seePlayers, created_by: o.created_by, created_at: o.created_at }; }),
    closing_state: outs.length || calls.length ? 'explicit' : 'blank_draft', current_closing: (() => { const all = [...outs.map(o => ({ kind: 'outcome', seq: o.seq, ts: o.created_at })), ...calls.map(c => ({ kind: 'call', seq: c.seq, ts: c.created_at }))].sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.kind === b.kind ? a.seq - b.seq : a.kind === 'call' ? -1 : 1)); return all.length ? all[all.length - 1] : null; })(), addendum_note: 'Meeting entries (closing call and outcomes) are dated addenda. They never change the saved pack: the pack content hash covers the pack only. Each entry has its own number and time.', reopen_brief: { brief_id: row.brief_id, route: '#/brief', how: 'Editing a locked brief makes a new draft version; the locked version this pack used is never changed.' }, calls: callRows, versions: sib.map(s => ({ id: s.id, version: s.version, created_at: s.created_at, current: s.id === row.id })), latest_version: sib.length ? sib[sib.length - 1].version : row.version, not_shown: NOT_SHOWN };
}
const getPack = (tenant, id) => { const r = q.get('SELECT * FROM decisionpack_packs WHERE id=? AND tenant_id=?', id, tenant); if (!r) throw new HttpError(404, 'Pack not found'); return r; };
const pageParams = (query) => {
  const num = (v, def, max, name) => { if (v == null || v === '') return def; if (!/^\d+$/.test(String(v))) throw new HttpError(422, `${name} must be a whole number`); return Math.min(max, Number(v)); };
  return { limit: Math.max(1, num(query.limit, 50, 200, 'limit')), offset: num(query.offset, 0, 1e9, 'offset') };
};

// ---------------------------------------------------------------- generate (shared by the API and the synthetic seed)
function insertPack(tenant, brief, playerIds, by, at, syn, comparators) {
  const body = buildBody(tenant, brief, playerIds, at, syn, comparators), text = JSON.stringify(body), hash = sha256(text), id = uid('dp');
  const version = q.get('SELECT COALESCE(MAX(version),0)+1 AS n FROM decisionpack_packs WHERE tenant_id=? AND brief_id=?', tenant, brief.id).n;
  q.run('INSERT INTO decisionpack_packs VALUES(?,?,?,?,?,?,?,?,?,?)', id, tenant, brief.id, brief.version, version, by, at, hash, text, syn ? 1 : 0);
  return { id, version, hash, body };
}

// ---------------------------------------------------------------- synthetic sample (deterministic, idempotent, synthetic tenants only)
function ensure(tenant) {
  if (!isSyn(tenant)) return { skipped: true, note: 'A synthetic pack is only created for a synthetic tenant.' };
  if (q.get('SELECT 1 AS x FROM decisionpack_packs WHERE tenant_id=? AND is_synthetic=1 LIMIT 1', tenant)) return { skipped: false, seeded: false };
  collectors.ensure('players_stats', tenant); collectors.ensure('clips', tenant); A.ensure(tenant); EP.ensure(tenant);
  const cands = q.all("SELECT f.player_id, f.owner FROM funnel f JOIN players p ON p.id=f.player_id AND p.tenant_id=f.tenant_id WHERE f.tenant_id=? AND f.stage='shortlist' AND p.id LIKE 'p\\_%' ESCAPE '\\' AND p.minor=0 AND EXISTS (SELECT 1 FROM player_seasons s WHERE s.player_id=p.id AND s.tenant_id=p.tenant_id) ORDER BY f.player_id", tenant);
  const seen = new Set(), chosen = cands.filter(c => (seen.has(c.player_id) ? false : (seen.add(c.player_id), true))).slice(0, 3);
  if (chosen.length < 3) return { skipped: true, note: 'Not enough synthetic shortlisted players to build the sample.' };
  const bid = 'b_dpsyn_' + tenant, at = '2026-12-01T09:00:00.000Z', spec = { role: 'CB', style: null, age_min: 20, age_max: 28, budget_eur: 1500000, wage_ceiling_eur: 100000, success_target: 'A', deal_type: 'purchase', contract_years: 3, notes: SYN + ': brief used by the Decision Pack sample.' };
  const ids = chosen.map(c => c.player_id), clipOf = (pid) => q.get('SELECT clip_ref FROM clips WHERE tenant_id=? AND player_id=? ORDER BY id LIMIT 1', tenant, pid);
  q.tx(() => {
    if (!q.get('SELECT 1 AS x FROM briefs WHERE id=? AND tenant_id=?', bid, tenant)) {
      q.run('INSERT INTO briefs VALUES(?,?,?,?,?,?)', bid, tenant, SYN + ': decision pack brief', 'CB', 'system', '2026-11-20T09:00:00.000Z');
      q.run('INSERT INTO brief_versions VALUES(?,?,?,?,?,?,?,?,?)', 'bv_dpsyn_' + tenant, bid, tenant, 1, JSON.stringify(spec), 'locked', '2026-11-20T09:00:00.000Z', sha256([bid, 1, JSON.stringify(spec), '2026-11-20T09:00:00.000Z']), '2026-11-20T09:00:00.000Z');
    }
    chosen.forEach((c, i) => { if (!funnelRow(tenant, bid, c.player_id)) q.run('INSERT INTO funnel VALUES(?,?,?,?,?,?,?)', 'f_dpsyn_' + (i + 1) + '_' + tenant, bid, tenant, c.player_id, 'shortlist', c.owner || 'u_an', '2026-11-25T09:00:00.000Z'); });
    const dec = (i, pid, state, reason, objection, review, actor, ts) => q.run('INSERT INTO decisions(id,brief_id,tenant_id,player_id,state,reason,actor,ts,owner,objection,review_date,evidence_kind,evidence_ref,reopens_id,is_synthetic) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,1)', 'd_dpsyn_' + i + '_' + tenant, bid, tenant, pid, state, reason, actor, ts, actor, objection, review, state === 'recommended' ? 'player' : null, state === 'recommended' ? pid : null);
    dec(1, ids[0], 'recommended', SYN + ': recommended to the shortlist; a worked example, not a real scouting judgement.', null, null, 'u_sd', '2026-11-27T10:00:00.000Z'); dec(2, ids[0], 'recommended', SYN + ': agrees with the director; worked example.', null, null, 'u_an', '2026-11-27T11:00:00.000Z');
    dec(3, ids[1], 'recommended', SYN + ': recommended on the numbers; worked example.', null, null, 'u_an', '2026-11-27T12:00:00.000Z'); dec(4, ids[1], 'rejected', SYN + ': wage expectation is above the brief ceiling in the director\'s view.', SYN + ': would need a lower wage to reopen.', '2026-12-15', 'u_sd', '2026-11-28T09:00:00.000Z');
    const c3 = clipOf(ids[2]); if (c3) q.run('INSERT INTO video_verdicts VALUES(?,?,?,?,?,?,?,?)', 'vv_dpsyn_1_' + tenant, tenant, ids[2], c3.clip_ref, 'watch', SYN + ': needs a second viewing.', 'u_s1', '2026-11-28T10:00:00.000Z');
    const c1 = clipOf(ids[0]); if (c1) q.run("INSERT INTO cliptag_tags(id,tenant_id,clip_ref,clip_url,minute,tag,player_id,label,tagged_by,created_at,is_synthetic) VALUES(?,?,?,?,?,?,?,'club-tagged',?,?,1)", 'ct_dpsyn_1_' + tenant, tenant, c1.clip_ref, 'https://example.invalid/synthetic-sample-clip', 12, 'pass', ids[0], 'u_an', '2026-11-26T09:00:00.000Z');
    q.run('INSERT OR IGNORE INTO assignment_tasks VALUES(?,?,?,?,?,?,?,?,NULL,?,?,?,1,?)', 'asg_dpsyn_1_' + tenant, tenant, 'missing_film', SYN + ': find full-match film for this player', ids[1], 'u_an', '2026-12-10', 'open', 'u_an', '2026-11-28T09:00:00.000Z', '2026-11-28T09:00:00.000Z', SYN);
    const brief = { id: bid, title: SYN + ': decision pack brief', version: 1, lock_hash: q.get('SELECT lock_hash h FROM brief_versions WHERE brief_id=? AND tenant_id=? AND version=1', bid, tenant).h, locked_at: '2026-11-20T09:00:00.000Z', spec };
    const made = insertPack(tenant, brief, ids, 'system', at, true, new Set([ids[1]])); // ids[1] carries the sample rejection: it enters as a labelled comparator, not as a live target
    audit.log(tenant, 'system', 'decisionpack.sample_seeded', 'brief', bid, { pack: made.id, version: made.version, players: ids, content_hash: made.hash, label: SYN });
  });
  return { skipped: false, seeded: true };
}

// ---------------------------------------------------------------- API
const text = (v, name) => { const s = clean(v); if (!s) throw new HttpError(422, `${name} required`); if (s.length > CAPS.text) throw new HttpError(422, `${name} must be at most ${CAPS.text} characters`); return s; };
function register(router) {
  const V = 'decisionpack.view', W = 'decisionpack.write';
  router.get('/decisionpack', V, ({ tenant, user, query }) => {
    ensure(tenant);
    const { limit, offset } = pageParams(query), syn = isSyn(tenant), canWrite = auth.can(user, W), seePlayers = auth.can(user, 'player.view');
    const where = query.brief_id ? 'tenant_id=? AND brief_id=?' : 'tenant_id=?', args = query.brief_id ? [tenant, String(query.brief_id)] : [tenant];
    const total = q.get(`SELECT COUNT(*) AS n FROM decisionpack_packs WHERE ${where}`, ...args).n, rows = q.all(`SELECT * FROM decisionpack_packs WHERE ${where} ORDER BY created_at DESC, id LIMIT ? OFFSET ?`, ...args, limit, offset);
    const briefs = q.all("SELECT b.id,b.title,MAX(v.version) AS version FROM briefs b JOIN brief_versions v ON v.brief_id=b.id AND v.tenant_id=b.tenant_id AND v.status='locked' WHERE b.tenant_id=? GROUP BY b.id ORDER BY b.created_at DESC LIMIT 200", tenant);
    const candidates = canWrite ? briefs.flatMap(b => q.all(`SELECT f.brief_id,f.player_id,f.stage,p.name,p.minor,p.position FROM funnel f JOIN players p ON p.id=f.player_id AND p.tenant_id=f.tenant_id WHERE f.tenant_id=? AND f.brief_id=? AND f.stage IN (${[...ELIGIBLE_STAGES, 'rejected'].map(() => '?').join(',')}) ORDER BY f.player_id LIMIT 200`, tenant, b.id, ...ELIGIBLE_STAGES, 'rejected')
      .map(r => { const el = X.eligibilityFor(tenant, r.brief_id, r.player_id), entry = EL.packEntry(el), cmp = EL.packEntry(el, { asComparator: true });
        return { brief_id: r.brief_id, player_id: r.player_id, name: auth.playerName(user, r), position: r.position, stage: r.stage, eligibility: { state: el.state, active: el.active, reason_code: el.reason_code, since: el.since, reason: seePlayers ? el.reason : null, stage_conflict: el.stage_conflict }, can_be_active: entry.ok, can_be_comparator: cmp.ok }; })
      .filter(c => c.can_be_active || c.can_be_comparator)) : [];
    return { is_synthetic: syn, label: syn ? SYN + ': invented players, clubs and records, not real people' : null, can_write: canWrite, can_record_exception: auth.can(user, 'decision.write'), can_see_players: seePlayers, max_finalists: CAPS.finalists(), eligible_stages: ELIGIBLE_STAGES, not_shown: NOT_SHOWN,
      empty: total === 0, empty_note: total ? null : 'No decision pack has been made in this workspace. A pack needs a locked brief and up to three finalists from its shortlist. Nothing is invented to fill the gap.',
      packs: rows.map(r => present(r, user, false)), total, limit, offset, truncated: offset + rows.length < total, briefs: canWrite ? briefs : [], candidates };
  });
  router.get('/decisionpack/:id', V, ({ tenant, user, params }) => present(getPack(tenant, params.id), user, true));
  router.post('/decisionpack', W, ({ tenant, user, body }) => {
    body = body || {};
    if (typeof body.brief_id !== 'string' || !body.brief_id) throw new HttpError(422, 'brief_id must be a non-empty string');
    const brief = lockedBrief(tenant, body.brief_id), max = CAPS.finalists();
    if (!Array.isArray(body.player_ids) || !body.player_ids.length) throw new HttpError(422, 'player_ids must be a non-empty list');
    if (body.player_ids.length > max) throw new HttpError(422, `player_ids must have at most ${max} entries`);
    if (body.player_ids.some(x => typeof x !== 'string' || !x)) throw new HttpError(422, 'player_ids must be strings');
    if (new Set(body.player_ids).size !== body.player_ids.length) throw new HttpError(422, 'player_ids must be different players');
    const cmpIds = body.comparator_ids == null ? [] : body.comparator_ids;
    if (!Array.isArray(cmpIds) || cmpIds.some(x => typeof x !== 'string' || !x)) throw new HttpError(422, 'comparator_ids must be a list of player ids');
    if (cmpIds.some(x => !body.player_ids.includes(x))) throw new HttpError(422, 'every comparator must also be listed in player_ids');
    const comparators = new Set(cmpIds), roles = [];
    for (const id of body.player_ids) {
      if (!q.get('SELECT 1 AS x FROM players WHERE id=? AND tenant_id=?', id, tenant)) throw new HttpError(404, 'Player not found');
      const f = funnelRow(tenant, brief.id, id), asCmp = comparators.has(id);
      if (!f || !(ELIGIBLE_STAGES.includes(f.stage) || f.stage === 'rejected')) throw new HttpError(422, `Every finalist must be on this brief's funnel shortlist (stage ${ELIGIBLE_STAGES.join(', ')}); ${id} is not`, { player_id: id, stage: f ? f.stage : null });
      // The shared rule decides next, so a rejected player never enters as an active finalist (and the reason given is the rejection, not the stage).
      const el = X.eligibilityFor(tenant, brief.id, id), entry = EL.packEntry(el, { asComparator: asCmp });
      if (!entry.ok) throw new HttpError(entry.status, entry.message, { code: entry.code, player_id: id, eligibility: el.state, reason_code: el.reason_code, rejection: el.rejection });
      roles.push(entry.pack_role);
    }
    if (!roles.includes('active')) throw new HttpError(422, 'A pack needs at least one active finalist. A comparator is a reference, not a candidate. If nobody is a candidate, return to search instead of making a pack.', { code: 'no_active_finalist' });
    const ts = now(); let made;
    q.tx(() => {
      if (q.get('SELECT COUNT(*) AS n FROM decisionpack_packs WHERE tenant_id=? AND created_by=? AND created_at>=?', tenant, user.id, ts.slice(0, 10) + 'T00:00:00.000Z').n >= CAPS.userDay()) throw new HttpError(429, `You have reached your daily limit of new packs (${CAPS.userDay()}). Try again tomorrow (UTC).`);
      if (q.get('SELECT COUNT(*) AS n FROM decisionpack_packs WHERE tenant_id=? AND is_synthetic=0', tenant).n >= CAPS.packs()) throw new HttpError(429, `This workspace has reached its limit of packs (${CAPS.packs()}).`);
      if (q.get('SELECT COUNT(*) AS n FROM decisionpack_packs WHERE tenant_id=? AND brief_id=?', tenant, brief.id).n >= CAPS.versions()) throw new HttpError(429, `This brief has reached its limit of pack versions (${CAPS.versions()}).`);
      made = insertPack(tenant, brief, body.player_ids, user.id, ts, false, comparators);
      audit.log(tenant, user.id, 'decisionpack.create', 'brief', brief.id, { pack: made.id, version: made.version, brief_version: brief.version, players: [...body.player_ids].sort(), comparators: [...comparators].sort(), content_hash: made.hash });
    });
    return present(getPack(tenant, made.id), user, true);
  });
  // P2/P8 + R3-07: record an explicit no-selection outcome (return_to_search or request_evidence). A person types the reason, the owner and the next action; Pythia never fills them. The candidate is optional.
  // Append-only, audited in the same transaction, capped. A pack with no entry is a blank draft, not a decision.
  router.post('/decisionpack/:id/outcome', W, ({ tenant, user, params, body }) => {
    body = body || {}; const row = getPack(tenant, params.id), pb = JSON.parse(row.body);
    if (!['return_to_search', 'request_evidence'].includes(body.outcome)) throw new HttpError(422, 'outcome must be return_to_search or request_evidence');
    const reason = text(body.reason, 'reason'), owner = text(body.owner, 'owner'), nextAction = text(body.next_action, 'next_action'), ts = now();
    const evidence = body.outcome === 'request_evidence' ? text(body.evidence_needed, 'evidence_needed') : (body.evidence_needed == null || body.evidence_needed === '' ? null : text(body.evidence_needed, 'evidence_needed'));
    let cand = null; if (body.candidate_player_id != null && body.candidate_player_id !== '') { if (typeof body.candidate_player_id !== 'string' || !pb.finalists.some(f => f.player.id === body.candidate_player_id)) throw new HttpError(422, 'candidate_player_id must be one of the finalists of this pack'); cand = body.candidate_player_id; }
    if (cand && pb.finalists.some(f => f.player.id === cand && f.pack_role === 'comparator')) throw new HttpError(422, 'A comparator is reference only and cannot be named as the candidate.', { code: 'comparator_not_selectable' });
    q.tx(() => {
      const n = q.get('SELECT COUNT(*) AS n, COALESCE(MAX(seq),0) AS m FROM decisionpack_outcomes2 WHERE tenant_id=? AND pack_id=?', tenant, row.id);
      if (n.n >= CAPS.outcomes()) throw new HttpError(429, `This pack has reached its limit of recorded outcomes (${CAPS.outcomes()}).`);
      q.run('INSERT INTO decisionpack_outcomes2 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)', uid('dpo'), tenant, row.id, row.brief_id, n.m + 1, body.outcome, reason, owner, nextAction, cand, evidence, user.id, ts);
      audit.log(tenant, user.id, 'decisionpack.outcome', 'brief', row.brief_id, { pack: row.id, version: row.version, seq: n.m + 1, outcome: body.outcome, candidate: cand, reason_sha256: sha256(reason), owner_sha256: sha256(owner), next_action_sha256: sha256(nextAction) });
    });
    return present(row, user, true);
  });
  // R3-06: a durable address for a saved pack version: brief id + version number. The same pack, whatever the session.
  router.get('/decisionpack/brief/:briefId/v/:n', V, ({ tenant, user, params }) => {
    if (!/^\d+$/.test(params.n)) throw new HttpError(422, 'version must be a whole number');
    const r = q.get('SELECT * FROM decisionpack_packs WHERE tenant_id=? AND brief_id=? AND version=?', tenant, params.briefId, Number(params.n)); if (!r) throw new HttpError(404, 'Pack not found');
    return present(r, user, true);
  });
  router.post('/decisionpack/:id/call', W, ({ tenant, user, params, body }) => {
    body = body || {}; const row = getPack(tenant, params.id), pb = JSON.parse(row.body);
    if (typeof body.watch_player_id !== 'string' || !pb.finalists.some(f => f.player.id === body.watch_player_id)) throw new HttpError(422, 'watch_player_id must be one of the finalists of this pack');
    // R4-2: a rejected comparator is a reference, never the closing choice. Packs saved before roles existed have no pack_role and count as active.
    if (pb.finalists.some(f => f.player.id === body.watch_player_id && f.pack_role === 'comparator')) throw new HttpError(422, 'A comparator is reference only and cannot be the closing choice. Pick an active finalist, or record a no-selection outcome.', { code: 'comparator_not_selectable' });
    const why = text(body.why, 'why'), change = text(body.evidence_change, 'evidence_change'), ts = now();
    q.tx(() => {
      const n = q.get('SELECT COUNT(*) AS n, COALESCE(MAX(seq),0) AS m FROM decisionpack_calls WHERE tenant_id=? AND pack_id=?', tenant, row.id);
      if (n.n >= CAPS.calls()) throw new HttpError(429, `This pack has reached its limit of typed entries (${CAPS.calls()}).`);
      q.run('INSERT INTO decisionpack_calls VALUES(?,?,?,?,?,?,?,?,?)', uid('dpc'), tenant, row.id, n.m + 1, body.watch_player_id, why, change, user.id, ts);
      audit.log(tenant, user.id, 'decisionpack.call', 'player', body.watch_player_id, { pack: row.id, version: row.version, seq: n.m + 1, why_sha256: sha256(why), evidence_change_sha256: sha256(change) });
    });
    return present(row, user, true);
  });
}
module.exports = { register, ensure, buildBody, evidenceMetrics, PERMS, countFilters, judgeMetrics, scoutAgreement, latestPerPerson, nextAction, feeFromRows, withinBudget, ELIGIBLE_STAGES, NOT_SHOWN, STANCE };
