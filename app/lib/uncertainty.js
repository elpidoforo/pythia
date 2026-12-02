'use strict';
// Small-sample uncertainty tools. Pure functions, no I/O. Every function abstains ({abstain:true, reason}) instead of returning a
// number it cannot support. Unknown is null, never zero. Reimplemented from published methods, not copied from any package:
//  - empirical-Bayes beta-binomial shrinkage (method-of-moments prior; Casella 1985 style overview)
//  - split conformal prediction intervals (Vovk et al.; Lei et al. 2018), finite-sample corrected quantile
//  - Kaplan-Meier product-limit estimator with Greenwood variance (Kaplan & Meier 1958; Greenwood 1926)
//  - reliability bins and the Murphy (1973) decomposition of the Brier score
//  - population stability index (PSI), with the usual rule-of-thumb bands (a convention, not a test)
const abstain = (reason, extra) => ({ abstain: true, reason, ...(extra || {}) });
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

// ---------- Beta distribution helpers (regularised incomplete beta by continued fraction, modified Lentz) ----------
function lgamma(x) { // Lanczos approximation, g=7
  const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - lgamma(1 - x);
  x -= 1; let a = c[0]; const t = x + 7.5; for (let i = 1; i < 9; i++) a += c[i] / (x + i);
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}
function betacf(x, a, b) {
  const TINY = 1e-300; let c = 1, d = 1 - (a + b) * x / (a + 1); if (Math.abs(d) < TINY) d = TINY; d = 1 / d; let h = d;
  for (let m = 1; m <= 500; m++) {
    const m2 = 2 * m; let aa = m * (b - m) * x / ((a + m2 - 1) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < TINY) d = TINY; c = 1 + aa / c; if (Math.abs(c) < TINY) c = TINY; d = 1 / d; h *= d * c;
    aa = -(a + m) * (a + b + m) * x / ((a + m2) * (a + m2 + 1));
    d = 1 + aa * d; if (Math.abs(d) < TINY) d = TINY; c = 1 + aa / c; if (Math.abs(c) < TINY) c = TINY; d = 1 / d; const del = d * c; h *= del;
    if (Math.abs(del - 1) < 1e-14) break;
  }
  return h;
}
function betaCdf(x, a, b) {
  if (!(a > 0 && b > 0)) throw new RangeError('beta shape parameters must be positive');
  if (x <= 0) return 0; if (x >= 1) return 1;
  const bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? bt * betacf(x, a, b) / a : 1 - bt * betacf(1 - x, b, a) / b;
}
function betaQuantile(p, a, b) { // bisection on the CDF (monotone), 200 halvings
  if (!(p >= 0 && p <= 1)) throw new RangeError('p must be in [0,1]');
  let lo = 0, hi = 1; for (let i = 0; i < 200; i++) { const mid = (lo + hi) / 2; if (betaCdf(mid, a, b) < p) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}

// ---------- 1. Empirical-Bayes beta-binomial shrinkage ----------
// Prior fit by method of moments on league counts. Under Beta(a,b) with rho = 1/(a+b+1), the variance of an observed rate p_i=s_i/n_i is
// mu(1-mu)[rho + (1-rho)/n_i]. We use the pooled rate for mu, the unweighted sample variance of p_i, and the mean of 1/n_i, then solve for rho.
// This is an approximation (unweighted); it is stated, not hidden. If the league shows no spread beyond binomial noise the prior is not identifiable and we abstain.
function fitBetaPrior(successes, trials, { minPlayers = 8 } = {}) {
  if (!Array.isArray(successes) || successes.length !== trials.length) throw new TypeError('successes and trials must be arrays of equal length');
  const idx = []; for (let i = 0; i < trials.length; i++) { if (!isNum(trials[i]) || !isNum(successes[i]) || trials[i] < 1) continue; if (successes[i] < 0 || successes[i] > trials[i]) throw new RangeError('successes must be between 0 and trials'); idx.push(i); }
  if (idx.length < minPlayers) return abstain(`only ${idx.length} units with at least one trial; need ${minPlayers} to fit a league prior`, { units: idx.length });
  const S = idx.reduce((s, i) => s + successes[i], 0), N = idx.reduce((s, i) => s + trials[i], 0), mu = S / N;
  if (mu <= 0 || mu >= 1) return abstain('pooled league rate is 0 or 1; a beta prior cannot be fitted', { units: idx.length, pooled_rate: mu });
  const p = idx.map(i => successes[i] / trials[i]), pm = p.reduce((s, v) => s + v, 0) / p.length;
  const varP = p.reduce((s, v) => s + (v - pm) ** 2, 0) / (p.length - 1), h = idx.reduce((s, i) => s + 1 / trials[i], 0) / idx.length;
  const rho = (varP / (mu * (1 - mu)) - h) / (1 - h);
  if (!(h < 1)) return abstain('every unit has exactly one trial; between-unit spread cannot be separated from noise', { units: idx.length });
  if (!(rho > 0)) return abstain('league spread is no larger than binomial noise (estimated rho <= 0); a prior is not identifiable, so no shrinkage is applied', { units: idx.length, pooled_rate: mu, rho });
  if (rho >= 1) return abstain('estimated rho >= 1 (prior strength would be zero); prior unfit', { units: idx.length, rho });
  const strength = 1 / rho - 1; // a + b
  return { abstain: false, a: mu * strength, b: (1 - mu) * strength, prior_mean: mu, prior_strength: strength, rho, units: idx.length, total_trials: N };
}
// Posterior for one unit: Beta(a+s, b+n-s). Credible interval is equal-tailed at `level`.
function betaBinomialShrink({ successes, trials }, prior, { minTrials = 10, level = 0.9 } = {}) {
  if (!isNum(trials) || !isNum(successes)) return abstain('trials or successes missing (unknown is not zero)');
  if (successes < 0 || successes > trials) throw new RangeError('successes must be between 0 and trials');
  if (trials < 1) return abstain('no trials: nothing to estimate (unknown is not zero)', { raw: null, trials });
  if (!prior || prior.abstain || !(prior.a > 0 && prior.b > 0)) return abstain('league prior unfit: ' + ((prior && prior.reason) || 'no prior supplied'), { raw: trials > 0 ? successes / trials : null });
  if (trials < minTrials) return abstain(`only ${trials} trials; need ${minTrials} before a shrunk rate is shown`, { raw: trials > 0 ? successes / trials : null, trials });
  const a = prior.a + successes, b = prior.b + trials - successes, tail = (1 - level) / 2;
  return { abstain: false, raw: successes / trials, posterior_mean: a / (a + b), lower: betaQuantile(tail, a, b), upper: betaQuantile(1 - tail, a, b), level, trials, successes,
    weight_on_data: trials / (trials + prior.a + prior.b), post_a: a, post_b: b };
}

// ---------- 2. Split conformal interval ----------
// absResiduals: |y - yhat| on a calibration set held out from fitting. k = ceil((n+1)(1-alpha)); half-width is the k-th smallest residual.
function conformalInterval(absResiduals, prediction, alpha = 0.1) {
  if (!(alpha > 0 && alpha < 1)) throw new RangeError('alpha must be in (0,1)');
  const r = (absResiduals || []).filter(isNum).map(Math.abs).sort((x, y) => x - y), n = r.length, need = Math.ceil(1 / alpha - 1e-9);
  if (!isNum(prediction)) return abstain('no prediction supplied');
  if (n < need) return abstain(`calibration set has ${n} residuals; need at least ceil(1/alpha) = ${need} for alpha = ${alpha}`, { n, need });
  const k = Math.min(n, Math.ceil((n + 1) * (1 - alpha) - 1e-9)), hw = r[k - 1];
  return { abstain: false, lower: prediction - hw, upper: prediction + hw, half_width: hw, n, k, alpha, nominal: 1 - alpha };
}
function empiricalCoverage(intervals, actuals) {
  const ok = []; for (let i = 0; i < intervals.length; i++) { const it = intervals[i]; if (!it || it.abstain || !isNum(actuals[i])) continue; ok.push(actuals[i] >= it.lower && actuals[i] <= it.upper ? 1 : 0); }
  return ok.length ? { n: ok.length, covered: ok.reduce((s, v) => s + v, 0), coverage: ok.reduce((s, v) => s + v, 0) / ok.length } : { n: 0, covered: 0, coverage: null };
}

// ---------- 3. Kaplan-Meier with Greenwood intervals ----------
// durations >= 0; events[i] = 1 if the event (return) was observed, 0 if censored. At tied times events are counted before censorings.
// Interval: S +/- z * S * sqrt(sum d/(n(n-d))), clipped to [0,1]. When S reaches 0 the variance is undefined: se and bounds stay null (unknown, not zero).
const zOf = (level) => { // inverse normal CDF via bisection on erf-based CDF
  const cdf = (x) => 0.5 * (1 + erf(x / Math.SQRT2)); let lo = 0, hi = 10; const target = 1 - (1 - level) / 2; for (let i = 0; i < 100; i++) { const m = (lo + hi) / 2; if (cdf(m) < target) lo = m; else hi = m; } return (lo + hi) / 2;
};
function erf(x) { // Abramowitz-Stegun 7.1.26 is too coarse; use series/continued fraction via incomplete gamma relation erf(x)=sign*P(1/2,x^2)
  const s = x < 0 ? -1 : 1; x = Math.abs(x); if (x === 0) return 0; const a = 0.5, xx = x * x;
  if (xx < a + 1) { let sum = 1 / a, term = sum; for (let n = 1; n < 500; n++) { term *= xx / (a + n); sum += term; if (Math.abs(term) < Math.abs(sum) * 1e-16) break; } return s * sum * Math.exp(-xx + a * Math.log(xx) - lgamma(a)); }
  let b = xx + 1 - a, c = 1 / 1e-300, d = 1 / b, h = d; for (let i = 1; i < 500; i++) { const an = -i * (i - a); b += 2; d = an * d + b; if (Math.abs(d) < 1e-300) d = 1e-300; c = b + an / c; if (Math.abs(c) < 1e-300) c = 1e-300; d = 1 / d; const del = d * c; h *= del; if (Math.abs(del - 1) < 1e-16) break; }
  return s * (1 - Math.exp(-xx + a * Math.log(xx) - lgamma(a)) * h);
}
function kaplanMeier(durations, events, { minEvents = 10, level = 0.95 } = {}) {
  if (!Array.isArray(durations) || durations.length !== events.length) throw new TypeError('durations and events must be arrays of equal length');
  const rows = []; for (let i = 0; i < durations.length; i++) { if (!isNum(durations[i]) || durations[i] < 0) continue; rows.push([durations[i], events[i] ? 1 : 0]); }
  const nEvents = rows.reduce((s, r) => s + r[1], 0);
  if (nEvents < minEvents) return abstain(`only ${nEvents} observed events (${rows.length} spells, ${rows.length - nEvents} censored); need ${minEvents} before a curve is shown`, { n: rows.length, events: nEvents, censored: rows.length - nEvents });
  const z = zOf(level), times = [...new Set(rows.map(r => r[0]))].sort((a, b) => a - b); let atRisk = rows.length, S = 1, gw = 0, median = null; const steps = [];
  for (const t of times) {
    const d = rows.filter(r => r[0] === t && r[1] === 1).length, c = rows.filter(r => r[0] === t && r[1] === 0).length;
    if (d > 0) { S *= 1 - d / atRisk; gw += atRisk > d ? d / (atRisk * (atRisk - d)) : NaN; }
    const se = Number.isFinite(gw) ? S * Math.sqrt(gw) : null;
    steps.push({ time: t, at_risk: atRisk, events: d, censored: c, survival: S, se, lower: se == null ? null : Math.max(0, S - z * se), upper: se == null ? null : Math.min(1, S + z * se) });
    if (median == null && S <= 0.5) median = t; atRisk -= d + c;
  }
  const last = steps[steps.length - 1];
  return { abstain: false, n: rows.length, events: nEvents, censored: rows.length - nEvents, level, steps, median_time: median, median_note: median == null ? 'curve never falls to 0.5 within follow-up: median unknown, not zero' : null, last_survival: last.survival, max_time: last.time };
}

// ---------- 4. Reliability bins and Brier decomposition ----------
function checkPO(probs, outcomes) {
  if (!Array.isArray(probs) || probs.length !== outcomes.length) throw new TypeError('probs and outcomes must be arrays of equal length');
  for (let i = 0; i < probs.length; i++) { if (!isNum(probs[i]) || probs[i] < 0 || probs[i] > 1) throw new RangeError('probabilities must be in [0,1]'); if (outcomes[i] !== 0 && outcomes[i] !== 1) throw new RangeError('outcomes must be 0 or 1'); }
}
function reliabilityBins(probs, outcomes, nBins = 10) {
  checkPO(probs, outcomes); const bins = Array.from({ length: nBins }, (_, k) => ({ lo: k / nBins, hi: (k + 1) / nBins, n: 0, sum_p: 0, sum_o: 0 }));
  for (let i = 0; i < probs.length; i++) { const k = Math.min(nBins - 1, Math.floor(probs[i] * nBins)); bins[k].n++; bins[k].sum_p += probs[i]; bins[k].sum_o += outcomes[i]; }
  return bins.map(b => ({ lo: b.lo, hi: b.hi, n: b.n, mean_pred: b.n ? b.sum_p / b.n : null, obs_freq: b.n ? b.sum_o / b.n : null }));
}
// Murphy (1973): BS = REL - RES + UNC when forecasts are constant within each bin. Binned forecasts are not, so the exact Brier score is reported
// too, and `binning_residual` = BS - (REL - RES + UNC) shows what the binning leaves out (zero when forecasts are constant within bins).
function brierDecomposition(probs, outcomes, { bins = 10, minN = 50 } = {}) {
  checkPO(probs, outcomes); const n = probs.length;
  if (n < minN) return abstain(`only ${n} forecast/outcome pairs; need ${minN} before a Brier decomposition is shown`, { n });
  const ob = outcomes.reduce((s, v) => s + v, 0) / n, bs = probs.reduce((s, p, i) => s + (p - outcomes[i]) ** 2, 0) / n, B = reliabilityBins(probs, outcomes, bins);
  let rel = 0, res = 0; for (const b of B) if (b.n) { rel += b.n * (b.mean_pred - b.obs_freq) ** 2; res += b.n * (b.obs_freq - ob) ** 2; }
  rel /= n; res /= n; const unc = ob * (1 - ob), baseline = unc; // always-forecast-the-base-rate Brier score equals UNC
  return { abstain: false, n, brier: bs, reliability: rel, resolution: res, uncertainty: unc, binning_residual: bs - (rel - res + unc), base_rate: ob, brier_skill_vs_base_rate: unc > 0 ? 1 - bs / baseline : null, bins: B };
}

// ---------- 5. Population stability index ----------
// Bins come from quantile edges of the reference sample (duplicates merged) unless explicit inner `edges` are given. Empty bins are floored at `floor`
// so the logarithm is defined; the number of floored bins is reported. PSI bands 0.1 / 0.25 are a convention, not a significance test.
function psi(reference, current, { bins = 10, minN = 30, edges = null, floor = 1e-4 } = {}) {
  const ref = (reference || []).filter(isNum), cur = (current || []).filter(isNum);
  if (ref.length < minN || cur.length < minN) return abstain(`need at least ${minN} values in each sample (have ${ref.length} and ${cur.length})`, { n_reference: ref.length, n_current: cur.length });
  let inner = edges;
  if (!inner) { const s = [...ref].sort((a, b) => a - b), q = (p) => { const i = (s.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i); return s[lo] + (s[hi] - s[lo]) * (i - lo); }; inner = []; for (let k = 1; k < bins; k++) inner.push(q(k / bins)); inner = [...new Set(inner)].filter(e => e > s[0] && e <= s[s.length - 1]); }
  inner = [...inner].sort((a, b) => a - b); if (!inner.length) return abstain('reference values are (nearly) constant: no usable bin edges', { n_reference: ref.length, n_current: cur.length });
  const place = (v) => { let k = 0; while (k < inner.length && v >= inner[k]) k++; return k; }; // bin k covers [edge_{k-1}, edge_k)
  const cnt = (arr) => { const c = new Array(inner.length + 1).fill(0); for (const v of arr) c[place(v)]++; return c; }, ce = cnt(ref), ca = cnt(cur);
  let total = 0, floored = 0; const rows = ce.map((e, k) => { let pe = e / ref.length, pa = ca[k] / cur.length; if (pe < floor) { pe = floor; floored++; } if (pa < floor) { pa = floor; floored++; } const c = (pa - pe) * Math.log(pa / pe); total += c; return { bin: k, lo: k ? inner[k - 1] : null, hi: k < inner.length ? inner[k] : null, reference: e / ref.length, current: ca[k] / cur.length, contribution: c }; });
  return { abstain: false, psi: total, band: total < 0.1 ? 'stable' : total < 0.25 ? 'moderate shift' : 'large shift', band_note: 'Bands 0.1 and 0.25 are a rule of thumb, not a significance test.', bins: rows, floored_bins: floored, n_reference: ref.length, n_current: cur.length };
}

module.exports = { fitBetaPrior, betaBinomialShrink, conformalInterval, empiricalCoverage, kaplanMeier, reliabilityBins, brierDecomposition, psi, betaCdf, betaQuantile, lgamma, erf, zOf };
