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
    out.push({ id: p.id, name: p.name, club: p.club ?? null, league: p.league ?? null, league_group: p.league_group ?? null, minutes: p.minutes, similarity: s, cross_league: (p.league ?? null) !== (target.league ?? null), z: z.get(p.id), raw: Object.fromEntries(keys.map(m => [m, p.metrics[m]])) });
  }
  out.sort((a, b) => b.similarity - a.similarity || String(a.id).localeCompare(String(b.id)));
  const neighbours = out.slice(0, k).map((n, i) => ({ rank: i + 1, ...n }));
  const res = { abstain: false, target: { id: target.id, name: target.name, position: target.position, league: target.league ?? null, minutes: target.minutes, z: tz, raw: Object.fromEntries(keys.map(m => [m, target.metrics[m]])) }, n_candidates: out.length, neighbours, ...base };
  if (!neighbours.length) { res.abstain = true; res.reason = 'No other usable player in the same position to compare against.'; }
  else if (neighbours.length < k) res.notes.push(`Only ${neighbours.length} comparable players were available, fewer than the ${k} requested.`);
  return res;
}

module.exports = { standardise, cosineSimilarity, nearestNeighbours, evidenceProblems, MIN_GROUP, NOTE_LEAGUE };
