'use strict';
// Evidence Profile maths. Pure functions, no I/O. Same conventions as lib/uncertainty.js: abstain with a reason instead of a number we cannot support,
// unknown is null and never zero. The normal quantile comes from uncertainty.zOf (reused, not rewritten).
// Method (research method): empirical-Bayes shrinkage of per-90 rates toward a group mean. Idea from Mahmudlu et al. arXiv 2511.23072 and
// Andorra and Goebel arXiv 2412.05911; no code released, reimplemented from the general method, equations not verified against the papers.
//
// Model (normal-normal): a player's observed per-90 rate y over m minutes is y ~ Normal(theta, s2 / e) with exposure e = m / 90 (in 90-minute units),
// and the player's true level theta ~ Normal(mu, tau2) across the pool (one position and league group). Hence Var(y) = tau2 + s2 / e.
// A normal model is used because the stored metrics are rates, not counts (so no Poisson or binomial likelihood is available).
// Fit: mu = unweighted pool mean. s2 (per-90 noise) comes from players with two or more seasons (the first two are used): for two seasons of one player, E[(y1-y2)^2] = s2 (1/e1 + 1/e2) if the
// true level is the same in both, so s2 = sum of squared differences / sum of (1/e1 + 1/e2). If a true level drifts between seasons this overstates s2, so intervals err wide.
// tau2 = mean of n/(n-1) (y - mu)^2 minus s2 times the mean of 1/e. Both are plain method-of-moments estimates, stated and not tuned. If fewer than minPairs players have
// two seasons, or the estimated s2 or tau2 is not positive, the prior is not identifiable and we abstain (no shrinkage, no verdict) rather than invent one.
// Posterior for one player: precision 1/tau2 + e/s2, mean mu + B (y - mu) with B = tau2 / (tau2 + s2/e) the weight on the player's own data.
// The mean and spread of the pool (mu, tau2, s2) are treated as known when the interval is drawn: the interval is therefore a little too narrow.
const U = require('./uncertainty');
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const abstain = (reason, extra) => ({ abstain: true, reason, ...(extra || {}) });
const VERDICTS = { above: 'above average', below: 'below average', indistinguishable: 'cannot be told apart from average', insufficient_minutes: 'insufficient minutes', unknown: 'unknown' };
const DEFAULTS = { minUnits: 8, minPairs: 8, minMinutes: 450, level: 0.9 };

// units: [{ y, minutes, seasons: [{ y, minutes }] }] one per player (y pooled over seasons). Units with unknown y or minutes <= 0 are skipped (never counted as zero).
function fitNormalPrior(units, { minUnits = DEFAULTS.minUnits, minPairs = DEFAULTS.minPairs } = {}) {
  const u = (units || []).filter(x => x && isNum(x.y) && isNum(x.minutes) && x.minutes > 0), n = u.length;
  if (n < minUnits) return abstain(`only ${n} players with this metric in the group; need ${minUnits} to fit a group prior`, { units: n });
  const mu = u.reduce((s, x) => s + x.y, 0) / n; let num = 0, den = 0, pairs = 0;
  for (const x of u) { const ss = (x.seasons || []).filter(t => isNum(t.y) && isNum(t.minutes) && t.minutes > 0); if (ss.length < 2) continue; const [a, b] = ss; num += (a.y - b.y) ** 2; den += 90 / a.minutes + 90 / b.minutes; pairs++; }
  if (pairs < minPairs) return abstain(`only ${pairs} players in the group have two seasons of this metric; need ${minPairs} to estimate per-90 noise`, { units: n, pairs, mean: mu });
  const s2 = num / den, tau2 = u.reduce((s, x) => s + (x.y - mu) ** 2, 0) * n / (n - 1) / n - s2 * u.reduce((s, x) => s + 90 / x.minutes, 0) / n;
  if (!(s2 > 0)) return abstain('estimated per-90 noise is zero; a noise level cannot be fitted and no shrinkage is applied', { units: n, pairs, mean: mu });
  if (!(tau2 > 0)) return abstain('group spread is no larger than season-to-season noise (estimated true spread <= 0); a prior is not identifiable, so no shrinkage is applied', { units: n, pairs, mean: mu });
  return { abstain: false, mean: mu, tau2, noise_var_per90: s2, units: n, pairs, total_minutes: u.reduce((s, x) => s + x.minutes, 0), model: 'normal-normal on per-90 rates' };
}

// Minutes still needed (extra, beyond the current ones) for the interval to be half as wide, same prior and same per-90 level.
// Width is proportional to sqrt(1/(1/tau2 + e/s2)); halving it needs precision x4: e' = 4e + 3 s2/tau2, so extra = 90 (e' - e) = 270 (e + s2/tau2).
function minutesToHalve(minutes, prior) {
  if (!isNum(minutes) || minutes < 0 || !prior || prior.abstain) return null;
  return 270 * (minutes / 90 + prior.noise_var_per90 / prior.tau2);
}

// Display helper: the exact minutes figure above stays the tested number; for people it is converted to seasons (about 2500 minutes in a full season, a stated round figure).
// More than maxSeasons seasons is reported as not realistically reachable instead of an absurd count.
const MINUTES_PER_SEASON = 2500, MAX_SEASONS = 10;
function minutesAsSeasons(minutes, { perSeason = MINUTES_PER_SEASON, maxSeasons = MAX_SEASONS } = {}) {
  if (!isNum(minutes) || minutes < 0) return null;
  const seasons = Math.round(minutes / perSeason);
  return { seasons, reachable: seasons <= maxSeasons, per_season: perSeason, max_seasons: maxSeasons };
}

// One metric of one player. raw = pooled per-90 over `minutes`; seasons = number of season rows behind it.
function shrinkRate({ raw, minutes, seasons }, prior, { minMinutes = DEFAULTS.minMinutes, level = DEFAULTS.level } = {}) {
  const cover = { minutes: isNum(minutes) ? minutes : null, seasons: isNum(seasons) ? seasons : 0 };
  if (!isNum(raw) || !isNum(minutes) || !(minutes > 0)) return { ...cover, raw: null, shrunk: null, lower: null, upper: null, level, weight_on_data: null, minutes_to_halve: null, verdict_code: 'unknown', verdict: VERDICTS.unknown, reason: 'no stored value for this metric (unknown, not zero); nothing is estimated' };
  const base = { ...cover, raw, shrunk: null, lower: null, upper: null, level, weight_on_data: null, minutes_to_halve: null };
  if (minutes < minMinutes) return { ...base, verdict_code: 'insufficient_minutes', verdict: VERDICTS.insufficient_minutes, minutes_to_threshold: minMinutes - minutes, reason: `${minutes} minutes is below the ${minMinutes} minute threshold; the raw value is shown, no estimate or verdict` };
  if (!prior || prior.abstain) return { ...base, verdict_code: 'unknown', verdict: VERDICTS.unknown, reason: 'group prior not fitted: ' + ((prior && prior.reason) || 'no prior supplied') };
  const e = minutes / 90, v = prior.noise_var_per90 / e, B = prior.tau2 / (prior.tau2 + v), mean = prior.mean + B * (raw - prior.mean), sd = Math.sqrt(prior.tau2 * v / (prior.tau2 + v)), z = U.zOf(level);
  const lower = mean - z * sd, upper = mean + z * sd, code = lower > prior.mean ? 'above' : upper < prior.mean ? 'below' : 'indistinguishable';
  return { ...base, shrunk: mean, lower, upper, weight_on_data: B, pool_mean: prior.mean, minutes_to_halve: minutesToHalve(minutes, prior), halve_in_seasons: minutesAsSeasons(minutesToHalve(minutes, prior)), verdict_code: code, verdict: VERDICTS[code], reason: null };
}

// Two intervals {lower, upper}. Overlap means "cannot be separated"; no ranking is made either way beyond stating which interval lies higher when they do not overlap.
function compareIntervals(a, b) {
  const ok = (x) => x && isNum(x.lower) && isNum(x.upper) && x.lower <= x.upper;
  if (!ok(a) || !ok(b)) return abstain('at least one player has no interval for this metric (unknown or too few minutes)');
  if (a.lower <= b.upper && b.lower <= a.upper) return { abstain: false, overlap: true, verdict_code: 'cannot_separate', verdict: 'cannot be separated', overlap_low: Math.max(a.lower, b.lower), overlap_high: Math.min(a.upper, b.upper) };
  return { abstain: false, overlap: false, verdict_code: 'separated', verdict: 'intervals do not overlap', higher: a.lower > b.upper ? 'a' : 'b' };
}
module.exports = { fitNormalPrior, shrinkRate, minutesToHalve, minutesAsSeasons, MINUTES_PER_SEASON, MAX_SEASONS, compareIntervals, VERDICTS, DEFAULTS };
