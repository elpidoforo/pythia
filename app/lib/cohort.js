'use strict';
// Cohort coverage (F26), pure code. A cohort is one competition x season x age group x gender. This file never reads a database.
//
// RULES (all stated on the page):
//  * A percentile and a rank are returned ONLY when the cohort has at least min_n peers with a known value on the metric (default 10, configurable 2..200).
//    Below that: percentile null, rank null, reason 'withheld: cohort too small', and a suggested observation task from fixed templates. The sample size is always returned.
//  * A peer with no value on the metric (null, undefined, empty, not a finite number) is EXCLUDED and counted (n_excluded). It is never read as zero. A stored 0 is a value.
//  * Cohorts are never compared or merged: a function that is given peers of more than one cohort throws.
//  * No overall score is made. Percentile is per metric and per cohort. Higher value = higher percentile (all current metrics are volume counts per 90).
const DEFAULT_MIN_N = 10, MIN_N_FLOOR = 2, MIN_N_CEIL = 200;
const REASON_WITHHELD = 'withheld: cohort too small';
const REASON_PLAYER_UNKNOWN = 'unknown: this player has no value on this metric';
const CODES = { withheld: 'withheld_too_small', unknown: 'player_value_unknown' };

// min_n from a caller value; undefined, null and '' give the default. Anything else outside a whole number from 2 to 200 throws RangeError.
function minN(v) {
  if (v == null || v === '') return DEFAULT_MIN_N;
  const n = typeof v === 'number' ? v : /^\d+$/.test(String(v).trim()) ? Number(String(v).trim()) : NaN;
  if (!Number.isInteger(n) || n < MIN_N_FLOOR || n > MIN_N_CEIL) throw new RangeError(`min_n must be a whole number from ${MIN_N_FLOOR} to ${MIN_N_CEIL}`);
  return n;
}
// A value counts only if it is a finite number (or a numeric string of one). null, undefined, '', NaN, Infinity, booleans, arrays: unknown. 0 is a value.
function known(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
}
const FIELDS = ['competition', 'season', 'age_group', 'gender'];
const norm = (s) => String(s == null ? '' : s).normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
function cohortKey(c) {
  if (!c || typeof c !== 'object') throw new TypeError('cohort must be an object');
  const parts = FIELDS.map(f => norm(c[f])); if (parts.some(p => !p)) throw new TypeError('cohort needs competition, season, age_group and gender');
  return parts.join('|');
}
// Peers are { id, cohort: {competition, season, age_group, gender}, values: { metric: number|null } }. Returns the single shared key or throws.
function singleCohort(peers) {
  if (!Array.isArray(peers)) throw new TypeError('peers must be a list');
  const keys = new Set(peers.map(p => cohortKey(p.cohort)));
  if (keys.size > 1) throw new Error('never compare across cohorts: peers come from ' + keys.size + ' different cohorts');
  return keys.size ? [...keys][0] : null;
}
const round1 = (x) => Math.round(x * 10) / 10;

// Sample size of one cohort on one metric.
function sample(peers, metric, opts = {}) {
  const key = singleCohort(peers), min_n = minN(opts.min_n);
  const n_peers = peers.length, n_known = peers.filter(p => known((p.values || {})[metric]) != null).length;
  return { cohort_key: key, metric, n_peers, n_known, n_excluded: n_peers - n_known, min_n, sufficient: n_known >= min_n };
}

// Fixed observation-task templates. No free text from the caller is placed in them except the labels it passes in.
const TEMPLATES = {
  no_values: 'No usable {metric} values are recorded for {cohort}. Observe at least {min_n} players of this cohort before any percentile is read.',
  one_peer: 'One observed player so far for {cohort} on {metric}. Observe at least {need} more (target {min_n} in total) before any percentile is read.',
  few_peers: '{n_known} observed players so far for {cohort} on {metric}. Observe at least {need} more (target {min_n} in total) before any percentile is read.',
};
const EXCLUDED_NOTE = '{n_excluded} player(s) with no value on this metric are not counted.';
const fill = (t, p) => t.replace(/\{(\w+)\}/g, (_, k) => String(p[k]));
// s = result of sample(); cohortLabel and metricLabel are display strings. Returns null when the cohort is large enough.
function observationTask(s, cohortLabel, metricLabel) {
  if (s.sufficient) return null;
  const need = s.min_n - s.n_known, code = s.n_known === 0 ? 'no_values' : s.n_known === 1 ? 'one_peer' : 'few_peers';
  const params = { cohort: cohortLabel, metric: metricLabel, n_known: s.n_known, need, min_n: s.min_n, n_excluded: s.n_excluded };
  let text = fill(TEMPLATES[code], params); if (s.n_excluded > 0) text += ' ' + fill(EXCLUDED_NOTE, params);
  return { code, params, text };
}
const cohortLabel = (c) => `${String(c.competition).trim()}, ${String(c.season).trim()}, ${String(c.age_group).trim()}, ${String(c.gender).trim()}`;

// Percentile and rank of one peer within its own cohort on one metric.
// Percentile = 100 * (peers below + half of the peers equal, the peer itself included) / n_known, one decimal. Rank = 1 + peers strictly above (ties share a rank).
function lookup(peers, peerId, metric, opts = {}) {
  const s = sample(peers, metric, opts), me = peers.find(p => p.id === peerId);
  if (!me) throw new Error('peer is not in this cohort');
  const v = known((me.values || {})[metric]), base = { ...s, value: v, percentile: null, rank: null, reason: null, reason_code: null, task: null, withheld: false };
  if (v == null) return { ...base, reason: REASON_PLAYER_UNKNOWN, reason_code: CODES.unknown }; // unknown: not zero, not ranked last
  if (!s.sufficient) return { ...base, withheld: true, reason: REASON_WITHHELD, reason_code: CODES.withheld, task: observationTask(s, cohortLabel(me.cohort), opts.metric_label || metric) };
  const vals = peers.map(p => known((p.values || {})[metric])).filter(x => x != null);
  const below = vals.filter(x => x < v).length, equal = vals.filter(x => x === v).length, above = vals.filter(x => x > v).length;
  return { ...base, percentile: round1(100 * (below + equal / 2) / vals.length), rank: 1 + above, rank_of: vals.length };
}

// Coverage table: one row per cohort, per metric the sample size and whether a percentile would be shown. Peers of all cohorts may be passed; they are grouped, never mixed.
function coverage(peers, metrics, opts = {}) {
  const min_n = minN(opts.min_n), by = new Map();
  for (const p of peers) { const k = cohortKey(p.cohort); if (!by.has(k)) by.set(k, { key: k, cohort: p.cohort, peers: [] }); by.get(k).peers.push(p); }
  const rows = [...by.values()].map(g => ({ cohort_key: g.key, cohort: g.cohort, n_peers: g.peers.length,
    metrics: metrics.map(m => { const s = sample(g.peers, m.key, { min_n }); return { key: m.key, n_known: s.n_known, n_excluded: s.n_excluded, sufficient: s.sufficient, status: s.sufficient ? 'shown' : 'withheld', reason: s.sufficient ? null : REASON_WITHHELD }; }) }));
  rows.sort((a, b) => (a.cohort_key < b.cohort_key ? -1 : a.cohort_key > b.cohort_key ? 1 : 0));
  return { min_n, rows, totals: { cohorts: rows.length, peers: peers.length, cohorts_withheld_any: rows.filter(r => r.metrics.some(m => !m.sufficient)).length } };
}
module.exports = { DEFAULT_MIN_N, MIN_N_FLOOR, MIN_N_CEIL, REASON_WITHHELD, REASON_PLAYER_UNKNOWN, CODES, TEMPLATES, EXCLUDED_NOTE, minN, known, cohortKey, singleCohort, sample, observationTask, cohortLabel, lookup, coverage, FIELDS };
