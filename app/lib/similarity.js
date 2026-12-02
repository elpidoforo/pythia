'use strict';
// Similar-player finder: per-90 features, z-scored within position and league group, ranked by cosine similarity.
// Idea only from the MIT-licensed project Paulj1989/player-similarities (standardised per-90 features + nearest neighbours); no code copied.
// Pure functions, no I/O. Honesty rules: a player with too few minutes or any missing metric is excluded and listed apart with the reason
// (never scored as zero); groups too small to standardise are excluded; cross-league comparison ignores league strength.
//
// Player shape: { id, name, position, league, league_group, club?, minutes, metrics: { key: number|null } }

const MIN_GROUP = 6;
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const defaultGroupKey = (p) => `${p.position}|${p.league_group ?? p.league ?? 'all'}`;

// Why is this player not usable? Returns an array of reasons (empty = usable).
function evidenceProblems(p, metrics, minMinutes) {
  const why = [];
  if (!finite(p.minutes)) why.push('minutes unknown');
  else if (p.minutes < minMinutes) why.push(`${p.minutes} min is below the ${minMinutes} min threshold`);
  const miss = metrics.filter(k => !p.metrics || !finite(p.metrics[k]));
  if (miss.length) why.push('missing metric: ' + miss.join(', '));
  return why;
}

// standardise(players, metrics, {minMinutes, groupKey, minGroup})
// z-scores are computed within each group using only usable players (enough minutes, every metric present).
// Returns { z: Map(id -> {key: z}), stats: {group: {key: {mean, sd, n}}}, excluded: [{id, name, minutes, reasons}] }
function standardise(players, metrics, { minMinutes = 900, groupKey = defaultGroupKey, minGroup = MIN_GROUP } = {}) {
  const excluded = [], groups = new Map();
  for (const p of players) {
    const why = evidenceProblems(p, metrics, minMinutes);
    if (why.length) { excluded.push({ id: p.id, name: p.name, minutes: finite(p.minutes) ? p.minutes : null, reasons: why }); continue; }
    const k = groupKey(p); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(p);
  }
  const z = new Map(), stats = {};
  for (const [k, ps] of groups) {
    if (ps.length < minGroup) { for (const p of ps) excluded.push({ id: p.id, name: p.name, minutes: p.minutes, reasons: [`only ${ps.length} usable players in group "${k}"; at least ${minGroup} are needed to standardise`] }); continue; }
    stats[k] = {};
    const flat = [];
    for (const m of metrics) {
      const v = ps.map(p => p.metrics[m]), mean = v.reduce((a, b) => a + b, 0) / v.length, sd = Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / (v.length - 1));
      stats[k][m] = { mean, sd, n: v.length }; if (!(sd > 0)) flat.push(m);
    }
    if (flat.length) { for (const p of ps) excluded.push({ id: p.id, name: p.name, minutes: p.minutes, reasons: [`no spread in ${flat.join(', ')} within group "${k}"; cannot standardise`] }); delete stats[k]; continue; }
    for (const p of ps) z.set(p.id, Object.fromEntries(metrics.map(m => [m, (p.metrics[m] - stats[k][m].mean) / stats[k][m].sd])));
  }
  return { z, stats, excluded };
}

// Cosine similarity of two equal-length numeric vectors. Returns null (not 0) when it is undefined:
// different lengths, a non-finite entry, or a zero-length vector.
function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || !a.length) return null;
  let d = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { if (!finite(a[i]) || !finite(b[i])) return null; d += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  if (!(na > 0) || !(nb > 0)) return null;
  return Math.max(-1, Math.min(1, d / Math.sqrt(na * nb)));
}

// Cosine compares direction only, so a profile close to the group average (all z-scores near 0) can point the same way as a
// strong profile and score high on noise. Two guards, both reported next to the cosine and never hidden:
//  - low contrast: the root-mean-square z of the target (or of a neighbour) is below LOW_RMS, or the two profile sizes differ by more than SIZE_RATIO;
//  - Euclidean distance in z units is shown beside the cosine so size differences are visible.
const LOW_RMS = 0.5, SIZE_RATIO = 2, HIGH_CORR = 0.9;
const norm = (v) => Math.sqrt(v.reduce((a, b) => a + b * b, 0));
const rms = (v) => (v.length ? norm(v) / Math.sqrt(v.length) : 0);
const distance = (a, b) => Math.sqrt(a.reduce((s, x, i) => s + (x - b[i]) ** 2, 0));
function pearson(x, y) {
  const n = x.length; if (n < 3) return null; const mx = x.reduce((a, b) => a + b, 0) / n, my = y.reduce((a, b) => a + b, 0) / n; let sxy = 0, sx = 0, sy = 0;
  for (let i = 0; i < n; i++) { sxy += (x[i] - mx) * (y[i] - my); sx += (x[i] - mx) ** 2; sy += (y[i] - my) ** 2; }
  return sx > 0 && sy > 0 ? sxy / Math.sqrt(sx * sy) : null;
}
// featureCorrelations(rows, keys): pairwise Pearson r over rows (arrays of z or raw values by key). Pairs with |r| above HIGH_CORR are flagged.
function featureCorrelations(rows, keys, high = HIGH_CORR) {
  const pairs = []; for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) { const r = pearson(rows.map(o => o[keys[i]]), rows.map(o => o[keys[j]])); if (r != null) pairs.push({ a: keys[i], b: keys[j], r: +r.toFixed(3), high: Math.abs(r) > high }); }
  return { n: rows.length, threshold: high, pairs, high_pairs: pairs.filter(p => p.high) };
}

const NOTE_LEAGUE = 'Cross-league comparison ignores league strength: each player is standardised against his own position and league group, so a high z-score in a weaker league counts the same as in a stronger one.';

// nearestNeighbours(player, pool, {k, minMinutes, metrics, groupKey, minGroup, samePosition})
// player: a player object (or an id found in pool). pool: array of players (may include the player).
function nearestNeighbours(player, pool, { k = 5, minMinutes = 900, metrics, groupKey = defaultGroupKey, minGroup = MIN_GROUP, samePosition = true } = {}) {
  const all = Array.isArray(pool) ? pool : [];
  const target = typeof player === 'string' ? all.find(p => p.id === player) : player;
  if (!target) return { abstain: true, reason: 'Player not found in the pool.', notes: [NOTE_LEAGUE] };
  const keys = metrics || Object.keys(target.metrics || {});
  if (!keys.length) return { abstain: true, reason: 'No metrics to compare.', notes: [NOTE_LEAGUE] };
  const withTarget = all.some(p => p.id === target.id) ? all : [...all, target];
  const { z, stats, excluded } = standardise(withTarget, keys, { minMinutes, groupKey, minGroup });
  const base = { player_id: target.id, metrics: keys, min_minutes: minMinutes, k, notes: [NOTE_LEAGUE, 'Cosine similarity compares the shape of the z-score profile, not its size.'], excluded: excluded.filter(e => e.id !== target.id), group_stats: stats };
  const tz = z.get(target.id);
  if (!tz) {
    const own = excluded.find(e => e.id === target.id);
    return { abstain: true, reason: `${target.name || target.id} cannot be compared: ${own ? own.reasons.join('; ') : 'not usable'}. No similarity is shown.`, ...base };
  }
  const tv = keys.map(m => tz[m]), out = [];
  for (const p of all) {
    if (p.id === target.id || !z.has(p.id)) continue;
    if (samePosition && p.position !== target.position) continue;
    const pv = keys.map(m => z.get(p.id)[m]), s = cosineSimilarity(tv, pv); if (s == null) continue;
    const nrm = norm(pv), flags = []; if (rms(pv) < LOW_RMS) flags.push('low-contrast profile'); if (Math.max(norm(tv), nrm) > SIZE_RATIO * Math.min(norm(tv), nrm) && !flags.includes('low-contrast profile')) flags.push('low-contrast profile');
    out.push({ id: p.id, name: p.name, club: p.club ?? null, league: p.league ?? null, league_group: p.league_group ?? null, minutes: p.minutes, similarity: s, distance: distance(tv, pv), norm: nrm, flags, size_ratio: Math.max(norm(tv), nrm) / Math.min(norm(tv), nrm), cross_league: (p.league ?? null) !== (target.league ?? null), z: z.get(p.id), raw: Object.fromEntries(keys.map(m => [m, p.metrics[m]])) });
  }
  out.sort((a, b) => b.similarity - a.similarity || String(a.id).localeCompare(String(b.id)));
  const neighbours = out.slice(0, k).map((n, i) => ({ rank: i + 1, ...n }));
  const tg = groupKey(target), groupRows = withTarget.filter(p => z.has(p.id) && groupKey(p) === tg).map(p => z.get(p.id)), fc = featureCorrelations(groupRows, keys), tNorm = norm(tv), tLow = rms(tv) < LOW_RMS;
  const res = { abstain: false, feature_correlations: { group: tg, ...fc }, target: { id: target.id, name: target.name, position: target.position, league: target.league ?? null, minutes: target.minutes, z: tz, norm: tNorm, rms_z: rms(tv), low_contrast: tLow, raw: Object.fromEntries(keys.map(m => [m, target.metrics[m]])) }, n_candidates: out.length, neighbours, ...base };
  if (tLow) res.notes.push(`Low-contrast profile: the target is close to the group average (root-mean-square z ${rms(tv).toFixed(2)}, below ${LOW_RMS}), so the direction of the profile is mostly noise and cosine similarity can look high by chance. Read the distance column, not the cosine alone.`);
  else if (neighbours.some(n => n.flags.length)) res.notes.push(`Some neighbours are flagged low-contrast: their profile size differs from the target's by more than ${SIZE_RATIO} times, or is near average. Cosine ignores size; distance is shown beside it.`);
  for (const hp of fc.high_pairs) res.notes.push(`${hp.a} and ${hp.b} are strongly correlated in this group (r = ${hp.r.toFixed(2)}, ${fc.n} players, computed in code): correlated, not independent, so the same information counts twice in the similarity.`);
  if (!neighbours.length) { res.abstain = true; res.reason = 'No other usable player in the same position to compare against.'; }
  else if (neighbours.length < k) res.notes.push(`Only ${neighbours.length} comparable players were available, fewer than the ${k} requested.`);
  return res;
}

module.exports = { featureCorrelations, pearson, LOW_RMS, SIZE_RATIO, HIGH_CORR, standardise, cosineSimilarity, nearestNeighbours, evidenceProblems, MIN_GROUP, NOTE_LEAGUE };
