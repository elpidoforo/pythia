'use strict';
const { quantile, sha256 } = require('./util');
// Ridge regression via normal equations (tiny feature counts). X rows include intercept column.
function ridge(X, y, lambda = 1) {
  const p = X[0].length, A = Array.from({ length: p }, () => new Array(p + 1).fill(0));
  for (let i = 0; i < X.length; i++) for (let a = 0; a < p; a++) { for (let b = 0; b < p; b++) A[a][b] += X[i][a] * X[i][b]; A[a][p] += X[i][a] * y[i]; }
  for (let a = 1; a < p; a++) A[a][a] += lambda;
  for (let c = 0; c < p; c++) { let m = c; for (let r = c + 1; r < p; r++) if (Math.abs(A[r][c]) > Math.abs(A[m][c])) m = r; [A[c], A[m]] = [A[m], A[c]]; for (let r = 0; r < p; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let k = c; k <= p; k++) A[r][k] -= f * A[c][k]; } }
  return A.map((row, i) => row[p] / row[i]);
}
const dot = (w, x) => w.reduce((s, v, i) => s + v * x[i], 0);
// Split-conformal half-width: finite-sample corrected quantile of |residuals| on a calibration set.
function conformalHalfWidth(absRes, alpha = 0.1) {
  if (!absRes.length) return null; const s = [...absRes].sort((a, b) => a - b);
  const k = Math.min(s.length - 1, Math.ceil((s.length + 1) * (1 - alpha)) - 1); return s[k];
}
const mean = (a) => a.reduce((s, v) => s + v, 0) / (a.length || 1);

// ---- Validation Ledger interval-quality maths (exported and tested; the UI never calculates) ----
// Interval score of a central (1-alpha) interval [lo,hi] for outcome y (Gneiting & Raftery 2007, eq. 43; see Hyndman & Athanasopoulos,
// Forecasting: Principles and Practice, section 5.9): (hi-lo) + (2/alpha)(lo-y)+ + (2/alpha)(y-hi)+. Lower is better. Width is
// penalised, and a miss is penalised in proportion to how far outside the outcome fell.
function intervalScore(lo, hi, y, alpha = 0.1) {
  if (![lo, hi, y, alpha].every(Number.isFinite) || hi < lo || !(alpha > 0 && alpha < 1)) return null; // unknown, never zero
  return (hi - lo) + (2 / alpha) * Math.max(0, lo - y) + (2 / alpha) * Math.max(0, y - hi);
}
const INTERVAL_MIN_ROWS = 30; // below this many usable rows each interval-quality figure abstains (stated in the output)
// Baseline interval: the plain empirical (alpha/2, 1-alpha/2) quantile interval of earlier observed outcomes of the same position group
// and target. No player or club features. Null (unknown) when there are too few earlier outcomes.
function baselineInterval(values, alpha = 0.1, minN = INTERVAL_MIN_ROWS) {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b); if (v.length < minN) return null;
  return [Math.round(quantile(v, alpha / 2)), Math.round(quantile(v, 1 - alpha / 2))];
}
const median = (a) => { const v = a.filter(Number.isFinite).sort((x, y) => x - y); return v.length ? quantile(v, 0.5) : null; };
// A range "leaves the question open" when the locked target lies inside it: lo < target <= hi (success means minutes >= target).
const leavesQuestionOpen = (lo, hi, target) => Number.isFinite(lo) && Number.isFinite(hi) && Number.isFinite(target) ? lo < target && target <= hi : null;
// rows: [{ lo, hi, y (null if pending), target, p (null if none), base: [lo,hi] | null }]
function summariseIntervals(rows, { alpha = 0.1, minRows = INTERVAL_MIN_ROWS } = {}) {
  const ab = (n, what) => ({ abstain: true, n, reason: `only ${n} ${what} (need ${minRows})` });
  const widths = rows.map(r => r.hi - r.lo).filter(Number.isFinite);
  const cross = rows.map(r => leavesQuestionOpen(r.lo, r.hi, r.target)).filter(v => v !== null);
  const ps = rows.map(r => r.p).filter(v => Number.isFinite(v));
  const scored = rows.filter(r => Number.isFinite(r.y) && r.base && intervalScore(r.base[0], r.base[1], r.y, alpha) !== null && intervalScore(r.lo, r.hi, r.y, alpha) !== null);
  const covered = rows.filter(r => Number.isFinite(r.y));
  const ms = scored.map(r => intervalScore(r.lo, r.hi, r.y, alpha)), bs = scored.map(r => intervalScore(r.base[0], r.base[1], r.y, alpha));
  return {
    level: +(1 - alpha).toFixed(4), alpha, min_rows: minRows,
    width: widths.length < minRows ? ab(widths.length, 'ranges') : { n: widths.length, median: median(widths), mean: +mean(widths).toFixed(1) },
    crossing: cross.length < minRows ? ab(cross.length, 'ranges') : { n: cross.length, crossing: cross.filter(Boolean).length, share: +(cross.filter(Boolean).length / cross.length).toFixed(3) },
    p_target: ps.length < minRows ? ab(ps.length, 'forecasts with a probability') : { n: ps.length, mean: +mean(ps).toFixed(3), median: +median(ps).toFixed(3) },
    coverage: covered.length < minRows ? ab(covered.length, 'matured outcomes') : { n: covered.length, value: +mean(covered.map(r => (r.y >= r.lo && r.y <= r.hi ? 1 : 0))).toFixed(3) },
    interval_score: scored.length < minRows ? ab(scored.length, 'matured rows with a baseline interval')
      : { n: scored.length, model_mean: +mean(ms).toFixed(1), baseline_mean: +mean(bs).toFixed(1), better_than_baseline: mean(ms) < mean(bs), lower_is_better: true },
    baseline: 'Empirical 5th to 95th percentile of earlier CB transfer outcomes for the same target whose outcome window had closed by the freeze date. No player or club features.',
  };
}
// ---- Information cutoff rules: ONE place for what "known at freeze time" means (used by the forecaster, the freeze and the check) ----
// A transfer's outcome (minutes in the target window) is known only once the window has closed: move_date + target days. A transfer is
// eligible as training data at as_of only when that moment is at or before as_of. Moves dated before as_of whose window is still open
// are NOT eligible. A player-season is known only once it has ended; season labels carry no timestamp, so the season ends 30 June of its
// second year ("2024/25" ends 2025-06-30). Both return epoch ms, or null when the input cannot be read (unknown, never a default).
function outcomeKnownAt(moveDate, days) {
  const t = Date.parse(String(moveDate || '') + 'T00:00:00Z'); return Number.isFinite(t) && Number.isFinite(days) ? t + days * 864e5 : null;
}
function seasonEnd(label) {
  const m = /^(\d{4})\/(\d{2})$/.exec(label || ''); return m ? Date.parse(`${+m[1] + 1}-06-30T00:00:00Z`) : null;
}
const manifestHash = (ids) => sha256(ids.join('\n')); // ids in their training order
// Honest check that a frozen row used only information dated at or before its freeze time.
// manifest: the input manifest stored in the frozen payload (null for legacy rows frozen before manifests existed).
// recomputed: { n, ids_sha256 } recomputed by the caller from CURRENT rows filtered by manifest.as_of, so data that arrives later cannot change it.
// 'proven' needs a manifest, as_of <= frozen_at, every training row and season known by as_of, and a matching recomputed hash. A legacy row with
// no refuting evidence is 'unproven'; any refutation (or a hash that no longer reproduces) is 'violated'.
function cutoffCheck({ frozen_at, brief_locked_at, trained_on, eligible_at_freeze, season_label, manifest = null, recomputed = null }) {
  const f = Date.parse(frozen_at), findings = [];
  if (brief_locked_at && Date.parse(brief_locked_at) > f) findings.push({ code: 'brief_locked_after_freeze', detail: brief_locked_at });
  if (Number.isFinite(trained_on) && Number.isFinite(eligible_at_freeze) && trained_on > eligible_at_freeze) findings.push({ code: 'training_rows_after_freeze', detail: trained_on - eligible_at_freeze });
  if (!manifest) {
    const e = seasonEnd(season_label); if (e != null && e > f) findings.push({ code: 'player_season_ends_after_freeze', detail: season_label });
    return { status: findings.length ? 'violated' : 'unproven', findings, has_manifest: false,
      note: 'Unproven: frozen before input manifests existed. The ledger stored the forecast output but not the identifiers or a hash of the input rows, so use of only information at or before the freeze time cannot be proven for this row. It can only be refuted.' };
  }
  const asOf = Date.parse(manifest.as_of);
  if (!Number.isFinite(asOf)) findings.push({ code: 'manifest_as_of_unreadable', detail: manifest.as_of });
  else if (asOf > f) findings.push({ code: 'as_of_after_freeze', detail: manifest.as_of });
  const known = manifest.training && manifest.training.max_known_at; if (known && Date.parse(known) > f) findings.push({ code: 'training_rows_after_freeze', detail: known });
  for (const s of manifest.seasons || []) { const e = seasonEnd(s.season); if (e == null || e > f) findings.push({ code: 'player_season_ends_after_freeze', detail: s.season }); }
  if (!recomputed || !manifest.training) findings.push({ code: 'manifest_not_verifiable', detail: 'recomputation unavailable' });
  else if (recomputed.ids_sha256 !== manifest.training.ids_sha256 || recomputed.n !== manifest.training.n) findings.push({ code: 'manifest_hash_mismatch', detail: `stored ${manifest.training.n} rows, recomputed ${recomputed.n}` });
  const ok = !findings.length;
  return { status: ok ? 'proven' : 'violated', findings, has_manifest: true,
    note: ok ? 'Proven: every training row and player-season was known at or before the freeze time, and the stored hash of the ordered training row ids matches a recomputation from the current rows filtered by the same as_of.'
      : 'Violated: the stored input manifest does not support the claim that only information known at the freeze time was used.' };
}
const brierOf = (rows, key) => rows.length ? mean(rows.map(r => (r[key] - (r.outcome_minutes >= r.target_minutes ? 1 : 0)) ** 2)) : null;
// ---- Validation Ledger evidence classes, real-pilot eligibility and the real-world release gate (P4) ----
// Three classes, never pooled: synthetic_replay (generated demo rows), real_pilot (rows frozen in a non-synthetic workspace) and
// unknown (legacy rows with no provenance record; shown as unknown, never guessed). Only real_pilot rows that meet every requirement
// below count, and only inside their own cohort (target, horizon). Synthetic and unknown rows contribute zero to the release gate.
const EVIDENCE_CLASSES = ['synthetic_replay', 'real_pilot', 'unknown'];
const cohortKey = (target, horizonDays) => (target && Number.isFinite(horizonDays) ? `${target}|${horizonDays}` : null);
const REQ = ['provenance', 'cohort', 'brief_version', 'cutoff', 'attribution', 'outcome', 'outcome_source'];
// rec: { origin, target, horizon_days, frozen_at, brief_ctx: {version, locked_at}|null, cutoff_status: 'proven'|'unproven'|'violated'|null (null = not evaluated),
//        frozen_by, outcome_minutes, outcome_source }. Returns every requirement with met true/false and a reason code plus an English reason.
function realEligibility(rec) {
  const f = Date.parse(rec.frozen_at), bc = rec.brief_ctx, R = (key, met, code, reason) => ({ key, met, code: met ? null : code, reason: met ? null : reason });
  const bv = bc && Number.isFinite(bc.version) && bc.locked_at && Date.parse(bc.locked_at) <= f;
  const reqs = [
    R('provenance', rec.origin === 'real_pilot', rec.origin === 'synthetic_replay' ? 'synthetic' : 'origin_unknown', rec.origin === 'synthetic_replay' ? 'Synthetic replay row: it never counts toward the real-world release.' : 'Unknown provenance (legacy row with no provenance record): it is not counted.'),
    R('cohort', cohortKey(rec.target, rec.horizon_days) !== null, 'cohort_unknown', 'Target or horizon is unknown, so no matching cohort exists.'),
    R('brief_version', !!bv, !bc ? 'brief_version_missing' : 'brief_version_after_freeze', !bc ? 'No locked brief version is linked to this forecast.' : 'The linked brief version was not locked at or before the freeze time.'),
    R('cutoff', rec.cutoff_status === 'proven', rec.cutoff_status == null ? 'cutoff_not_evaluated' : 'cutoff_' + rec.cutoff_status, rec.cutoff_status == null ? 'The information cutoff check has not been evaluated.' : rec.cutoff_status === 'unproven' ? 'Information cutoff is unproven (no input manifest).' : 'Information cutoff check failed: stored inputs do not support the freeze date.'),
    R('attribution', !!rec.frozen_by, 'author_unknown', 'The author who froze the forecast is not recorded (unknown, not guessed).'),
    R('outcome', Number.isFinite(rec.outcome_minutes), 'outcome_pending', 'No observed outcome has been recorded yet.'),
    R('outcome_source', typeof rec.outcome_source === 'string' && rec.outcome_source.trim().length > 0, 'outcome_source_missing', 'No observed-outcome source is recorded.'),
  ];
  return { eligible: reqs.every(r => r.met), requirements: reqs, cohort: cohortKey(rec.target, rec.horizon_days) };
}
// rows use the ledger row shape: { interval:[lo,hi], outcome_minutes, target_minutes, p_model, p_baseline, baseline_interval, dest_club_id }.
// Scores are relative to the applicable baseline (same rows, same cohort); below minRows every figure abstains with a reason, never a fake 0.
function scoreRows(rows, { alpha = 0.1, minRows = INTERVAL_MIN_ROWS } = {}) {
  const done = rows.filter(r => Number.isFinite(r.outcome_minutes)), n = done.length;
  if (n < minRows) return { n, abstain: true, reason: `only ${n} matured outcomes (need ${minRows})` };
  const iq = summariseIntervals(done.map(r => ({ lo: r.interval[0], hi: r.interval[1], y: r.outcome_minutes, target: r.target_minutes, p: r.p_model, base: r.baseline_interval })), { alpha, minRows });
  const bm = brierOf(done, 'p_model'), bb = brierOf(done, 'p_baseline'), covered = done.filter(r => r.outcome_minutes >= r.interval[0] && r.outcome_minutes <= r.interval[1]).length;
  const is = iq.interval_score && !iq.interval_score.abstain ? iq.interval_score : null;
  return { n, abstain: false, reached_target: done.filter(r => r.outcome_minutes >= r.target_minutes).length, coverage_count: covered, coverage: +(covered / n).toFixed(3),
    crossing_count: iq.crossing.abstain ? null : iq.crossing.crossing, median_width: iq.width.abstain ? null : iq.width.median,
    brier_model: +bm.toFixed(4), brier_baseline: +bb.toFixed(4), brier_vs_baseline: +(bm - bb).toFixed(4), brier_beats_baseline: bm < bb,
    interval_score_model: is ? is.model_mean : null, interval_score_baseline: is ? is.baseline_mean : null, interval_score_vs_baseline: is ? +(is.model_mean - is.baseline_mean).toFixed(1) : null, interval_beats_baseline: is ? is.better_than_baseline : null,
    lower_is_better: true, baseline: iq.baseline };
}
// What each release cohort shows: coverage, interval width and the comparison with the baseline. Withheld (value null, reason given) until the cohort's own gate is met; never 0.
function cohortDisplay(sc, reason) {
  const U = (v, why) => ({ value: v == null ? null : v, reason: v == null ? why : null });
  const why = sc ? (sc.abstain ? sc.reason : null) : reason, ok = sc && !sc.abstain;
  return { coverage: U(ok ? sc.coverage : null, why || 'unknown'), interval_width: U(ok ? sc.median_width : null, why || 'unknown'),
    baseline_comparison: U(ok ? { brier_vs_baseline: sc.brier_vs_baseline, brier_beats_baseline: sc.brier_beats_baseline, interval_score_vs_baseline: sc.interval_score_vs_baseline, interval_beats_baseline: sc.interval_beats_baseline, lower_is_better: true } : null, why || 'unknown') };
}
// The one-line release statement, computed here so the page, the export and the Decision Room cannot disagree. Synthetic and unknown rows are counted only to say they count zero.
function releaseHeadline(released, eligible, syn, unk, G) {
  const base = { eligible_real_cases: eligible, synthetic_cases: syn, unknown_provenance_cases: unk, released_cohorts: released };
  if (released.length) return { ...base, code: 'supported_by_real_evidence', text: `Release gate met on real pilot evidence in cohort(s) ${released.join(', ')}. This says nothing about other cohorts or future accuracy.`, text_el: `Η πύλη έγκρισης ικανοποιείται με πραγματικά πιλοτικά τεκμήρια στο/στα cohort ${released.join(', ')}. Δεν αφορά άλλα cohort ούτε μελλοντική ακρίβεια.` };
  const tail = `${syn} synthetic replay case(s) and ${unk} unknown-provenance case(s) count zero.`, tailEl = `${syn} συνθετικές περιπτώσεις και ${unk} περιπτώσεις άγνωστης προέλευσης μετρούν μηδέν.`;
  return { ...base, code: 'not_supported_by_real_evidence',
    text: `NOT supported by real evidence: ${eligible} eligible real pilot case(s); the release gate needs ${G.min_matured} in one target and horizon cohort. ${tail}`,
    text_el: `ΔΕΝ υποστηρίζεται από πραγματικά τεκμήρια: ${eligible} επιλέξιμες πραγματικές πιλοτικές περιπτώσεις· η πύλη απαιτεί ${G.min_matured} σε ένα cohort (στόχος, ορίζοντας). ${tailEl}` };
}
// rows: ledger rows with { evidence_class, eligible, cohort, ... }; cohorts: [{ target, horizon_days, label }] always listed, even with zero cases.
// Only eligible real_pilot rows are used. A cohort's gate is its own: nothing is pooled across cohorts and synthetic rows add nothing.
function realReleaseGate(rows, cohorts, G, alpha = 0.1) {
  const out = cohorts.map(c => {
    const key = cohortKey(c.target, c.horizon_days), real = rows.filter(r => r.evidence_class === 'real_pilot' && r.cohort === key), el = real.filter(r => r.eligible);
    const clubs = new Set(el.map(r => r.dest_club_id)).size, gateOk = el.length >= G.min_matured && clubs >= G.min_dest_clubs, sc = scoreRows(el, { alpha, minRows: G.min_matured });
    const covOk = !sc.abstain && sc.coverage >= G.coverage_lo && sc.coverage <= G.coverage_hi, releasable = !!(gateOk && !sc.abstain && covOk && sc.brier_model < sc.brier_baseline);
    return { target: c.target, horizon_days: c.horizon_days, label: c.label || null, cohort: key, real_records: real.length, eligible_real_cases: el.length, ineligible_real_records: real.length - el.length, destination_clubs: clubs,
      gate_met: gateOk, releasable, scores: gateOk ? sc : null, scores_note: gateOk ? null : `Withheld: need ${G.min_matured} eligible real matured outcomes across ${G.min_dest_clubs} destination clubs in this cohort (have ${el.length} / ${clubs}).`,
      display: cohortDisplay(gateOk ? sc : null, gateOk ? null : `Withheld: need ${G.min_matured} eligible real matured outcomes across ${G.min_dest_clubs} destination clubs in this cohort (have ${el.length} / ${clubs}).`) };
  });
  const rel = out.filter(c => c.releasable), eligible = out.reduce((a, c) => a + c.eligible_real_cases, 0);
  const syn = rows.filter(r => r.evidence_class === 'synthetic_replay').length, unk = rows.filter(r => r.evidence_class === 'unknown').length;
  return { cohorts: out, releasable: rel.length > 0, released_cohorts: rel.map(c => c.cohort), eligible_real_cases: eligible, headline: releaseHeadline(rel.map(c => c.cohort), eligible, syn, unk, G),
    synthetic_contribution: 0, note: 'Only eligible real pilot records count, each in its own target and horizon cohort. Synthetic replay and unknown-provenance rows contribute zero.' };
}
module.exports = { EVIDENCE_CLASSES, cohortKey, realEligibility, scoreRows, realReleaseGate, ridge, dot, conformalHalfWidth, mean, quantile, intervalScore, baselineInterval, median, leavesQuestionOpen, summariseIntervals, cutoffCheck, outcomeKnownAt, seasonEnd, manifestHash, brierOf, INTERVAL_MIN_ROWS };
