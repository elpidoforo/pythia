'use strict';
// One shared, pure rule for "may this player be treated as an active target for this brief right now?". Used by Funnel & Decisions (10_briefs),
// the Vortex shortlist (40_rights) and the Decision Pack selector and builder (92_decisionpack). Tested in test/eligibility.test.js.
//
// States (never a score, never a ranking):
//   active_target        on the shortlist path with no unreopened rejection.
//   rejected             the latest rejection / reopening decision is a rejection that nobody reopened (or the stage says rejected and the log has no decision).
//   reopened             a rejection was followed by a dated reopening WITH a reason and a named owner: active again; the rejection stays in the log.
//   rejected_comparator  a pack-level label, never stored on the player: a rejected player deliberately added to ONE pack as a reference, not as a live target.
//   unknown              nothing is recorded, or a reopening lacks its reason or owner (legacy row): unknown is never read as active.
// Rule: only the latest decision whose state is 'rejected' or 'reopened' counts. Later 'shown' / 'recommended' entries do not undo a rejection.
const STATES = ['active_target', 'reopened', 'rejected', 'rejected_comparator', 'unknown'];
const ELIGIBLE_STAGES = ['shortlist', 'approached', 'negotiating'];
const text = (v) => (v == null ? '' : String(v).trim());
const byTime = (a, b) => (String(a.ts) < String(b.ts) ? -1 : String(a.ts) > String(b.ts) ? 1 : 0);

// ONE ordered event list. Every question about a player's decisions (current state, "later reopened" on a rejection, the latest decision shown in a pack) is answered from
// the list this function returns, so the answers cannot disagree.
//   cut-off   asOf (an ISO timestamp, inclusive): events after it do not exist yet. A pack passes its creation time, so a pack made on the 28th never sees the 29th.
//   order     by timestamp (ISO strings, compared as text).
//   tie-break events with the SAME timestamp keep the order the caller gives them, and callers give INSERTION order (the log is append-only, so insertion order is the order
//             in which people recorded them): the later insertion wins. Ids are random and never used to break a tie.
const TIE_BREAK = 'Events are ordered by timestamp; events with the same timestamp are ordered by insertion order (the order they were recorded in the append-only log), and the later insertion wins. Ids never break a tie. Events after the cut-off (the pack creation time, inclusive) are ignored.';
function orderEvents(decisions, asOf) {
  const cut = asOf == null || asOf === '' ? null : String(asOf);
  return (decisions || []).map((d, i) => ({ d, i })).filter(x => cut == null || String(x.d.ts) <= cut).sort((a, b) => byTime(a.d, b.d) || a.i - b.i).map(x => x.d);
}
const completeReopening = (d) => d.state === 'reopened' && !!text(d.reason) && !!text(d.owner);
// For every rejection: was it reopened LATER (by position in the ordered list, never by a stored pointer), and by which complete reopening (reason AND owner).
// A reopening that lacks its reason or owner restores nothing, so it does not count.
function rejectionHistory(decisions, { asOf } = {}) {
  const list = orderEvents(decisions, asOf), out = [];
  list.forEach((d, i) => { if (d.state !== 'rejected') return; const o = list.slice(i + 1).find(completeReopening) || null;
    out.push({ decision_id: d.id || null, ts: d.ts || null, by: d.actor || null, reason: text(d.reason) || null, reopened_later: !!o, reopened_by: o ? { decision_id: o.id || null, ts: o.ts || null, by: o.actor || null, owner: text(o.owner) || null, reason: text(o.reason) || null } : null }); });
  return out;
}

// decisions: [{ id, state, ts, reason, owner, actor, reopens_id }] in insertion order; stage: funnel stage or null; asOf: optional cut-off (see TIE_BREAK).
function currentEligibility({ stage, decisions, asOf } = {}) {
  const list = orderEvents(decisions, asOf);
  const last = [...list].reverse().find(d => d.state === 'rejected' || d.state === 'reopened') || null;
  const stageRejected = stage === 'rejected';
  const base = { stage: stage || null, active: false, state: 'unknown', reason_code: 'no_record', decision_id: null, since: null, by: null, reason: null, owner: null, stage_conflict: false, rejection: null, reopening: null };
  if (!last) {
    if (stageRejected) return { ...base, state: 'rejected', reason_code: 'stage_rejected_no_decision', stage_conflict: true };
    if (!stage) return base;
    return { ...base, state: 'active_target', active: true, reason_code: 'no_rejection', };
  }
  if (last.state === 'rejected') {
    return { ...base, state: 'rejected', reason_code: 'rejected_not_reopened', decision_id: last.id || null, since: last.ts || null, by: last.actor || null, reason: text(last.reason) || null, stage_conflict: !!stage && !stageRejected,
      rejection: { decision_id: last.id || null, ts: last.ts || null, by: last.actor || null, reason: text(last.reason) || null } };
  }
  // reopened: needs a reason and a named owner, else unknown (never silently active)
  const rej = [...list].reverse().find(d => d.state === 'rejected' && String(d.ts) <= String(last.ts)) || null;
  const rejection = rej ? { decision_id: rej.id || null, ts: rej.ts || null, by: rej.actor || null, reason: text(rej.reason) || null } : null;
  const reopening = { decision_id: last.id || null, ts: last.ts || null, by: last.actor || null, reason: text(last.reason) || null, owner: text(last.owner) || null };
  if (!reopening.reason || !reopening.owner) return { ...base, reason_code: 'reopening_incomplete', decision_id: last.id || null, since: last.ts || null, rejection, reopening };
  return { ...base, state: 'reopened', active: true, reason_code: 'reopened_with_reason_and_owner', decision_id: last.id || null, since: last.ts || null, by: last.actor || null, reason: reopening.reason, owner: reopening.owner, stage_conflict: stageRejected, rejection, reopening };
}

// Decide how a player may enter a NEW pack. asComparator is an explicit choice by a person; nothing is inferred.
// ok:false carries an http status and a code. An unknown state never enters as active and cannot be a comparator (nothing says it was rejected).
function packEntry(elig, { asComparator = false } = {}) {
  const s = elig && elig.state;
  if (asComparator) {
    if (s === 'rejected') return { ok: true, pack_role: 'comparator', pack_state: 'rejected_comparator' };
    return { ok: false, status: 422, code: 'comparator_not_rejected', message: 'Only a rejected player can be added as a comparator; this player is not currently rejected, so add them as a finalist instead.' };
  }
  if (s === 'active_target' || s === 'reopened') return { ok: true, pack_role: 'active', pack_state: s };
  if (s === 'rejected') return { ok: false, status: 422, code: 'rejected_not_reopened', message: 'This player\'s latest decision is a rejection that has not been reopened. Record a reopening (reason and owner) in the Decision Log, or add the player explicitly as a comparator.' };
  return { ok: false, status: 422, code: 'eligibility_unknown', message: 'The current eligibility of this player is unknown (' + (elig ? elig.reason_code : 'no record') + '), so the player cannot be an active finalist.' };
}

// Latest granted exception per criterion. rows: [{ criterion, status ('granted'|'withdrawn'), approved_by, reason, created_by, created_at, id }]
function activeExceptions(rows) {
  const by = new Map();
  (rows || []).map((r, i) => ({ r, i })).sort((a, b) => byTime({ ts: a.r.created_at }, { ts: b.r.created_at }) || a.i - b.i).forEach(x => by.set(x.r.criterion, x.r));
  return [...by.values()].filter(r => r.status === 'granted');
}

const FILM_OK = ['playable_authorized', 'playable'];
// Per-finalist summary for the meeting. Pure; every input is already a stored fact. Unknown stays unknown (owner null, film 'unavailable').
// in: { pack_role, eligibility, counts { failed_keys, unknown_keys, not_checked_keys }, exceptions (activeExceptions), cost { scenario } | { withheld } | null,
//       film_status (code from the film-status owner, or null), clips { count, with_link }, funnel_owner, task_owners { film } , tasks_open_film }
function summarise(i) {
  const c = i.counts || {}, failed = c.failed_keys || [], unknown = c.unknown_keys || [], exc = i.exceptions || [], excKeys = new Set(exc.map(e => e.criterion));
  const unexcused = failed.filter(k => !excKeys.has(k)), excepted = exc.filter(e => failed.includes(e.criterion));
  const comparator = i.pack_role === 'comparator', elig = i.eligibility || { state: 'unknown' }, owner = i.funnel_owner || null;
  const own = (o, src) => ({ owner: o || null, owner_source: o ? src : null });
  const missing = [];
  if (elig.state === 'rejected') missing.push({ code: 'rejected_not_reopened', ...(comparator ? own(null, null) : own(owner, 'funnel')), action: comparator ? 'reference_only' : 'reopen_or_return_to_search' });
  if (!comparator && elig.state === 'unknown') missing.push({ code: 'eligibility_unknown', ...own(owner, 'funnel'), action: 'record_decision' });
  // A rejected comparator is a reference, not a candidate: it is excluded from the action list (no film, input, exception or deal actions, no owner to chase). Its facts stay in the pack.
  if (!comparator) for (const k of unexcused) missing.push({ code: 'failed_criterion', key: k, ...own(owner, 'funnel'), action: 'record_exception_or_return_to_search' });
  if (!comparator) for (const k of unknown) missing.push({ code: 'unknown_input', key: k, ...own(owner, 'funnel'), action: 'confirm_input' });
  const film = i.film_status || null, filmOk = FILM_OK.includes(film), clips = i.clips || { count: 0, with_link: 0 };
  if (!filmOk && !comparator) {
    const fo = (i.task_owners && i.task_owners.film) || null;
    missing.push({ code: film ? 'film_not_verified' : 'film_status_unavailable', film_status: film, ...(fo ? own(fo, 'task') : own(owner, 'funnel')), action: i.tasks_open_film ? 'wait_for_film' : clips.count === 0 ? 'request_film' : 'get_verified_film' });
  }
  const cost = i.cost || null, sc = cost && cost.scenario ? cost.scenario : null;
  const cost_basis = !cost ? 'unknown' : cost.withheld ? 'withheld' : !sc ? 'no_scenario' : sc.fee_basis === 'proposed' ? 'proposed_deal' : sc.fee_basis === 'at_ceiling_scenario' ? 'ceiling_scenario' : 'unknown';
  if (!comparator && sc && Array.isArray(sc.unknown_inputs) && sc.unknown_inputs.length) missing.push({ code: 'cost_input_missing', inputs: sc.unknown_inputs, ...own(owner, 'funnel'), action: 'complete_deal_terms' });
  let actionable;
  if (comparator || elig.state === 'rejected' || unexcused.length) actionable = 'no';
  else if (missing.length || excepted.length) actionable = 'conditional';
  else actionable = 'yes';
  const first = missing.find(m => m.owner);
  return { actionable, comparator, hard_failures: failed, unexcused_failures: unexcused, excepted: excepted.map(e => ({ criterion: e.criterion, approved_by: e.approved_by, reason: e.reason, recorded_by: e.created_by, ts: e.created_at })),
    unknown_inputs: unknown, missing, cost_basis, film_status: film || 'unavailable', next_owner: comparator ? { owner: null, source: null } : first ? { owner: first.owner, source: first.owner_source } : { owner, source: owner ? 'funnel' : null } };
}

module.exports = { TIE_BREAK, orderEvents, rejectionHistory, STATES, ELIGIBLE_STAGES, FILM_OK, currentEligibility, packEntry, activeExceptions, summarise };
