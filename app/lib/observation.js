'use strict';
// Observation intervals (F17): how many minutes of a match were actually watched, and what that does and does not let us say.
// Pure functions, no database, no clock. Every rule here is also shown on the page.
//
// RULES
//  * Intervals are [start, end] in MATCH-CLOCK minutes, entered by a person. The tool never converts video time to match time: clock offsets and camera coverage are unknown to it.
//  * Observed minutes are the UNION of the intervals: 0-20 and 15-30 give 30 minutes, not 35. Intervals that only touch (0-20 and 20-30) also join.
//  * Rejected: not a number, negative, reversed (end before start), empty (end equal to start), and anything ending after the match length that the user entered.
//    More than two decimals is rejected, so all arithmetic is exact (integer hundredths of a minute).
//  * Unknown stays null, never 0. With no interval entered, observed minutes are null. A half with no footage has unknown (null) action totals.
//  * Nothing is extrapolated. An action count is only ever a count over the minutes watched. A half or match total exists only when the whole half (or both halves) was watched.
//    There is no rate per observed minute, no scaling up, no score.
const SCALE = 100;
const MAX_MATCH_MIN = 180; // input sanity limit (extra time and stoppage included); not a claim about any match
const HALVES = ['first', 'second'];
class ObservationError extends Error { constructor(code, message) { super(message); this.code = code; this.status = 422; } }
const err = (code, message) => new ObservationError(code, message);

// One number of minutes -> integer hundredths. Accepts numbers and numeric strings; nothing else.
function toUnits(v, what) {
  if (typeof v === 'string' && v.trim() !== '' && /^-?\d+(\.\d+)?$/.test(v.trim())) v = Number(v);
  if (typeof v !== 'number' || !Number.isFinite(v)) throw err('not_a_number', `${what} must be a number of minutes`);
  if (v < 0) throw err('negative', `${what} cannot be negative`);
  const u = Math.round(v * SCALE);
  if (Math.abs(v * SCALE - u) > 1e-6) throw err('too_precise', `${what} can have at most two decimals`);
  return u;
}
const toMin = (u) => (u == null ? null : u / SCALE);

function matchLengthUnits(len) {
  const u = toUnits(len, 'match length');
  if (u <= 0) throw err('bad_match_length', 'match length must be more than 0 minutes');
  if (u > MAX_MATCH_MIN * SCALE) throw err('bad_match_length', `match length must be at most ${MAX_MATCH_MIN} minutes`);
  return u;
}
// half_at is the match-clock minute where the second half begins, entered by a person (null or undefined: unknown, so no per-half figures).
function halfAtUnits(half, lenU) {
  if (half == null || half === '') return null;
  const u = toUnits(half, 'half-time minute');
  if (u <= 0 || u >= lenU) throw err('bad_half', 'half-time minute must be after the start and before the end of the match');
  return u;
}

// intervals: [{start,end}] or [[start,end]] -> sorted-as-given list of [startU,endU]. Throws ObservationError with a code on the first bad interval.
function normalize(intervals, matchLength, opts = {}) {
  const lenU = matchLengthUnits(matchLength), max = opts.max || 50;
  if (!Array.isArray(intervals) || !intervals.length) throw err('no_intervals', 'at least one interval is required');
  if (intervals.length > max) throw err('too_many_intervals', `at most ${max} intervals per record`);
  return intervals.map((iv, i) => {
    const n = `interval ${i + 1}`, s0 = Array.isArray(iv) ? iv[0] : iv && iv.start, e0 = Array.isArray(iv) ? iv[1] : iv && iv.end;
    if (s0 == null || e0 == null) throw err('not_a_number', `${n}: start and end are required`);
    let s, e;
    try { s = toUnits(s0, `${n} start`); e = toUnits(e0, `${n} end`); } catch (x) { throw err(x.code, `${n}: ${x.message.replace(/^interval \d+ /, '')}`); }
    if (e < s) throw err('reversed', `${n}: end is before start`);
    if (e === s) throw err('empty', `${n}: end must be after start`);
    if (e > lenU) throw err('beyond_match_length', `${n}: ends after the match length of ${toMin(lenU)} minutes`);
    return [s, e];
  });
}

// Union of intervals (units). Touching intervals join.
function mergeUnits(list) {
  const a = list.map(x => [x[0], x[1]]).sort((p, q) => p[0] - q[0] || p[1] - q[1]), out = [];
  for (const iv of a) { const last = out[out.length - 1]; if (last && iv[0] <= last[1]) last[1] = Math.max(last[1], iv[1]); else out.push(iv); }
  return out;
}
const sumUnits = (list) => list.reduce((a, iv) => a + (iv[1] - iv[0]), 0);
const clipUnits = (list, lo, hi) => list.map(([s, e]) => [Math.max(s, lo), Math.min(e, hi)]).filter(([s, e]) => e > s);
const gapsUnits = (merged, lenU) => { const out = []; let at = 0; for (const [s, e] of merged) { if (s > at) out.push([at, s]); at = e; } if (at < lenU) out.push([at, lenU]); return out; };
const asObj = (list) => list.map(([s, e]) => ({ start: toMin(s), end: toMin(e), minutes: toMin(e - s) }));

// Public: merged intervals in minutes.
function mergeIntervals(intervals, matchLength) { return asObj(mergeUnits(normalize(intervals, matchLength))); }
// Public: observed minutes, the union. null (unknown, not 0) when there is nothing to count.
function observedMinutes(intervals, matchLength) {
  if (!Array.isArray(intervals) || !intervals.length) return null;
  return toMin(sumUnits(mergeUnits(normalize(intervals, matchLength))));
}

// Public: coverage of one player in one match.
// input: { intervals, match_length_min, half_at_min }. Intervals may be the pooled intervals of several clips (units are computed per union, never per clip).
// Returns whole-match figures and, when half_at_min is known, per-half figures. Without half_at_min the halves are null (unknown), not guessed.
function coverage({ intervals, match_length_min, half_at_min }) {
  const lenU = matchLengthUnits(match_length_min), halfU = halfAtUnits(half_at_min, lenU);
  if (!Array.isArray(intervals) || !intervals.length) return { match_length_min: toMin(lenU), half_at_min: toMin(halfU), observed_min: null, unknown_min: null, entered_min: null, overlap_min: null, merged: [], unknown_intervals: [], halves: null, status: 'no_footage' };
  const norm = normalize(intervals, match_length_min, { max: 1e6 }), merged = mergeUnits(norm), obsU = sumUnits(merged), enteredU = sumUnits(norm);
  const status = obsU === lenU ? 'full' : 'partial';
  let halves = null;
  if (halfU != null) {
    halves = [['first', 0, halfU], ['second', halfU, lenU]].map(([name, lo, hi]) => {
      const o = sumUnits(clipUnits(merged, lo, hi)), len = hi - lo;
      return { half: name, start: toMin(lo), end: toMin(hi), length_min: toMin(len), observed_min: toMin(o), unknown_min: toMin(len - o), status: o === len ? 'full' : o === 0 ? 'none' : 'partial' };
    });
  }
  return { match_length_min: toMin(lenU), half_at_min: toMin(halfU), observed_min: toMin(obsU), unknown_min: toMin(lenU - obsU), entered_min: toMin(enteredU), overlap_min: toMin(enteredU - obsU),
    merged: asObj(merged), unknown_intervals: asObj(gapsUnits(merged, lenU)), halves, status };
}

// Public: action totals for one label (for example "passes").
// counts: { first: {count, observed_min} | null, second: {...} | null }  where count is the number of actions a person counted over ALL watched minutes of that half,
// and observed_min is the watched minutes of that half at the time of counting. If the watched minutes have changed since, the count is stale and the total is unknown.
// Result per half: total (a number only when the whole half was watched, the count is entered and it is not stale; otherwise null) and why.
// Match total: the sum, only when both halves have a total; else null. Never 0 for unknown, never a rate, never scaled.
function actionTotals(cov, counts) {
  const none = { total: null, observed_count: null, state: 'no_half_boundary' };
  if (!cov || !cov.halves) return { halves: { first: { ...none }, second: { ...none } }, total: null, total_state: 'no_half_boundary' };
  const halves = {};
  for (const h of cov.halves) {
    const c = counts && counts[h.half];
    if (h.status === 'none') { halves[h.half] = { total: null, observed_count: null, state: 'unobserved' }; continue; }
    if (!c || c.count == null) { halves[h.half] = { total: null, observed_count: null, state: 'not_counted' }; continue; }
    if (toUnits(c.observed_min, 'observed minutes') !== Math.round(h.observed_min * SCALE)) { halves[h.half] = { total: null, observed_count: null, state: 'stale' }; continue; }
    halves[h.half] = h.status === 'full' ? { total: c.count, observed_count: c.count, state: 'complete' } : { total: null, observed_count: c.count, state: 'partial' };
  }
  const f = halves.first, s = halves.second, known = f.total != null && s.total != null;
  return { halves, total: known ? f.total + s.total : null, total_state: known ? 'complete' : 'unknown' };
}

// Public: a count may only be entered for a half that has footage.
function checkCountAllowed(cov, half, count) {
  if (!HALVES.includes(half)) throw err('bad_half', 'half must be first or second');
  if (!Number.isInteger(count) || count < 0 || count > 1000) throw err('bad_count', 'count must be a whole number from 0 to 1000');
  if (!cov || !cov.halves) throw err('no_half_boundary', 'enter the half-time minute on the footage records before counting by half');
  const h = cov.halves.find(x => x.half === half);
  if (h.status === 'none') throw err('no_footage_in_half', 'no footage of that half has been entered, so there is nothing to count; its total stays unknown');
  return h;
}

module.exports = { ObservationError, SCALE, MAX_MATCH_MIN, HALVES, toUnits, toMin, normalize, mergeIntervals, observedMinutes, coverage, actionTotals, checkCountAllowed, matchLengthUnits, halfAtUnits };
