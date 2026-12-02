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
module.exports = { ridge, dot, conformalHalfWidth, mean, quantile, intervalScore, baselineInterval, median, leavesQuestionOpen, summariseIntervals, cutoffCheck, outcomeKnownAt, seasonEnd, manifestHash, brierOf, INTERVAL_MIN_ROWS };
