'use strict';
// Similar Player Finder: nearest neighbours on per-90 metrics, z-scored within position and league group.
// Works on the synthetic players of the demo tenant. Players without enough minutes or with a missing metric are listed apart, never scored as zero.
const { q } = require('../lib/db'); const { HttpError } = require('../lib/util'); const S = require('../lib/similarity');
const EVIDENCE = 'proposed for our product (idea from the MIT-licensed Paulj1989/player-similarities; no code copied)';
const METRICS = [
  { key: 'm_prog_passes', label: 'Progressive passes /90' }, { key: 'm_aerials_won', label: 'Aerials won /90' }, { key: 'm_def_actions', label: 'Defensive actions /90' },
  { key: 'm_final_third_passes', label: 'Final-third passes /90' }, { key: 'm_av90', label: 'Action value /90 (AV90)' },
];
const KEYS = METRICS.map(m => m.key);
const NOT_SHOWN = [
  'Similarity says two players have alike per-90 profiles. It does not say they play alike, or that one can replace the other.',
  'The metrics are the five stored per-90 numbers only: no tactical role, physical data, age, or video.',
  'Cross-league matches ignore league strength: z-scores are taken within position and league group, then compared as if on one scale.',
  'The five metrics are outfield per-90 numbers; for goalkeepers they say little, so read those groups with care.',
  'Players below the minutes threshold or missing any metric are not scored; they are listed apart with the reason.',
  'Action value (AV90) is highly correlated with progressive passes: correlated, not independent, so progressive passing counts about twice. The correlation for the shown group is computed in code and listed with each result.',
  'Cosine compares the shape of a profile, not its size. A target close to the group average, or a neighbour of very different size, is flagged "low-contrast profile" and its distance is shown next to the cosine.',
  'Not validated on real football data. The sample here is synthetic.',
];
function latestSeason(tenant) { return (q.get('SELECT MAX(season) AS s FROM player_seasons WHERE tenant_id=?', tenant) || {}).s || null; }
// Pool for one season. A player with no season row is simply absent from the pool (unknown, not zero).
function loadPool(tenant, season) {
  return q.all(`SELECT p.id,p.name,p.position,s.minutes,s.competition_id,s.club_id,c.name AS club,k.name AS league,k.tier,s.m_prog_passes,s.m_aerials_won,s.m_def_actions,s.m_final_third_passes,s.m_av90
    FROM players p JOIN player_seasons s ON s.player_id=p.id AND s.tenant_id=p.tenant_id AND s.season=?
    LEFT JOIN clubs c ON c.id=s.club_id AND c.tenant_id=p.tenant_id LEFT JOIN competitions k ON k.id=s.competition_id AND k.tenant_id=p.tenant_id
    WHERE p.tenant_id=? ORDER BY p.id`, season, tenant).map(r => ({ id: r.id, name: r.name, position: r.position, club: r.club, league: r.league, league_group: r.tier == null ? null : 'tier ' + r.tier, minutes: r.minutes, metrics: Object.fromEntries(KEYS.map(k => [k, r[k]])) }));
}
const intParam = (v, name, lo, hi, def) => { if (v == null || v === '') return def; const n = Number(v); if (!Number.isInteger(n) || n < lo || n > hi) throw new HttpError(422, `${name} must be an integer ${lo}-${hi}`); return n; };
const LABEL = { is_synthetic: true, label: 'Synthetic sample: invented players and numbers, not real people', evidence_label: EVIDENCE, metrics: METRICS, not_shown: NOT_SHOWN };

function register(router) {
  router.get('/similar', 'player.view', ({ tenant, query }) => {
    if (!query.player_id) throw new HttpError(400, 'player_id required');
    const k = intParam(query.k, 'k', 1, 20, 5), minMinutes = intParam(query.min_minutes, 'min_minutes', 0, 5000, 900), season = query.season || latestSeason(tenant);
    const pool = loadPool(tenant, season), target = pool.find(p => p.id === query.player_id);
    if (!target) {
      const p = q.get('SELECT name FROM players WHERE id=? AND tenant_id=?', query.player_id, tenant);
      if (!p) throw new HttpError(404, 'Player not found');
      return { ...LABEL, season, abstain: true, reason: `${p.name} has no season row for ${season}, so no similarity is shown.`, neighbours: [], excluded: [], notes: [S.NOTE_LEAGUE] };
    }
    const r = S.nearestNeighbours(target, pool, { k, minMinutes, metrics: KEYS });
    return { ...LABEL, season, ...r };
  });
  router.get('/similar/overview', 'player.view', ({ tenant, query }) => {
    const minMinutes = intParam(query.min_minutes, 'min_minutes', 0, 5000, 900), season = query.season || latestSeason(tenant), pool = loadPool(tenant, season);
    const std = S.standardise(pool, KEYS, { minMinutes });
    const players = pool.map(p => ({ id: p.id, name: p.name, position: p.position, club: p.club, league: p.league, league_group: p.league_group, minutes: p.minutes, usable: std.z.has(p.id) })).sort((a, b) => (b.usable - a.usable) || a.position.localeCompare(b.position) || a.id.localeCompare(b.id));
    const groups = {}; for (const p of players) { const g = `${p.position}|${p.league_group}`; (groups[g] = groups[g] || { position: p.position, league_group: p.league_group, players: 0, usable: 0 }); groups[g].players++; if (p.usable) groups[g].usable++; }
    const first = players.find(p => p.usable && p.position === 'CB') || players.find(p => p.usable);
    return { ...LABEL, season, min_minutes: minMinutes, default_k: 5, min_group_size: S.MIN_GROUP, n_players: pool.length, n_usable: std.z.size, n_excluded: std.excluded.length, groups: Object.values(groups), players,
      excluded: std.excluded.sort((a, b) => (b.minutes ?? -1) - (a.minutes ?? -1)).slice(0, 40), example: first ? S.nearestNeighbours(first.id, pool, { k: 5, minMinutes, metrics: KEYS }) : null };
  });
}
module.exports = { register, KEYS };
