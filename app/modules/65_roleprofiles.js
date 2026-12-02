'use strict';
// TOOLS A / 1: Role Profile Studio. Weighted-metric role profiles (versioned, lockable like a brief)
// that rank the CB pool by weighted z-score. Players below the minutes threshold or missing a weighted
// metric are listed as "insufficient evidence", never scored as zero. Evidence label: proposed for our product.
const { q, migrate } = require('../lib/db'); const { uid, now, sha256, HttpError, quantile } = require('../lib/util'); const audit = require('../lib/audit');
migrate('roleprofiles_001', `
CREATE TABLE rp_profiles (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL, is_synthetic INTEGER NOT NULL DEFAULT 0);
CREATE TABLE rp_versions (id TEXT PRIMARY KEY, profile_id TEXT NOT NULL, tenant_id TEXT NOT NULL, version INTEGER NOT NULL, metrics TEXT NOT NULL, min_minutes INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'draft', locked_at TEXT, lock_hash TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(profile_id, version));
CREATE INDEX rp_versions_p ON rp_versions(tenant_id, profile_id);
`);
const EVIDENCE = 'proposed for our product';
const CATALOG = [
  { key: 'm_prog_passes', label: 'Progressive passes /90', default_direction: 'higher' },
  { key: 'm_aerials_won', label: 'Aerials won /90', default_direction: 'higher' },
  { key: 'm_def_actions', label: 'Defensive actions /90', default_direction: 'higher' },
  { key: 'm_final_third_passes', label: 'Final-third passes /90', default_direction: 'higher' },
  { key: 'm_av90', label: 'Action value /90 (AV90)', default_direction: 'higher' },
];
const KEYS = CATALOG.map(c => c.key);
const MIN_POOL = 5;
function cleanSpec(body) {
  if (!Array.isArray(body.metrics) || !body.metrics.length) throw new HttpError(400, 'metrics[] required');
  const seen = new Set();
  const metrics = body.metrics.map(m => {
    if (!KEYS.includes(m.key)) throw new HttpError(422, 'Unknown metric ' + m.key, { allowed: KEYS });
    if (seen.has(m.key)) throw new HttpError(422, 'Duplicate metric ' + m.key); seen.add(m.key);
    const direction = m.direction || 'higher'; if (!['higher', 'lower'].includes(direction)) throw new HttpError(422, 'direction must be higher or lower');
    const weight = Number(m.weight); if (!Number.isFinite(weight) || weight < 0 || weight > 100) throw new HttpError(422, 'weight must be 0-100 for ' + m.key);
    return { key: m.key, direction, weight };
  });
  if (!(metrics.reduce((s, m) => s + m.weight, 0) > 0)) throw new HttpError(422, 'At least one metric needs a weight above zero');
  const mm = body.min_minutes == null ? 900 : Number(body.min_minutes);
  if (!Number.isInteger(mm) || mm < 0 || mm > 5000) throw new HttpError(422, 'min_minutes must be an integer 0-5000');
  return { metrics, min_minutes: mm };
}
// Ranking. z-scores are computed over the eligible pool only (enough minutes and every weighted metric present).
function rank(tenant, spec, season) {
  season = season || (q.get('SELECT MAX(season) AS s FROM player_seasons WHERE tenant_id=?', tenant) || {}).s;
  const used = spec.metrics.filter(m => m.weight > 0), wsum = used.reduce((s, m) => s + m.weight, 0);
  const rows = q.all(`SELECT p.id, p.name, p.role, c.name AS club, s.minutes, s.m_prog_passes, s.m_aerials_won, s.m_def_actions, s.m_final_third_passes, s.m_av90
    FROM players p LEFT JOIN clubs c ON c.id=p.club_id LEFT JOIN player_seasons s ON s.player_id=p.id AND s.tenant_id=p.tenant_id AND s.season=?
    WHERE p.tenant_id=? AND p.position='CB' ORDER BY p.id`, season ?? '', tenant);
  const eligible = [], insufficient = [];
  for (const r of rows) {
    const reasons = [];
    if (r.minutes == null) reasons.push('no season row for ' + season);
    else if (r.minutes < spec.min_minutes) reasons.push(`${r.minutes} min is below the ${spec.min_minutes} min threshold`);
    if (r.minutes != null) { const miss = used.filter(m => r[m.key] == null).map(m => m.key); if (miss.length) reasons.push('missing metric: ' + miss.join(', ')); }
    (reasons.length ? insufficient : eligible).push({ r, reasons });
  }
  const out = { season, evidence_label: EVIDENCE, is_synthetic: true, min_minutes: spec.min_minutes, metrics: spec.metrics, n_pool: rows.length, n_eligible: eligible.length, ranked: [], insufficient: [], pool: null, abstain: false, note: 'Weighted z-score over the eligible pool. A ranking aid for analysts, not a forecast and not validated on real data.' };
  const insuff = insufficient.map(({ r, reasons }) => ({ player_id: r.id, name: r.name, club: r.club, minutes: r.minutes, reasons })).sort((a, b) => (b.minutes ?? -1) - (a.minutes ?? -1));
  if (eligible.length < MIN_POOL) {
    out.abstain = true; out.abstain_reason = `Only ${eligible.length} players meet the evidence rules; at least ${MIN_POOL} are needed to standardise. Nobody is scored.`;
    out.insufficient = [...eligible.map(({ r }) => ({ player_id: r.id, name: r.name, club: r.club, minutes: r.minutes, reasons: ['pool too small to standardise'] })), ...insuff]; return out;
  }
  const stats = {};
  for (const m of used) { const v = eligible.map(e => e.r[m.key]); const mean = v.reduce((a, b) => a + b, 0) / v.length; const sd = Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / (v.length - 1)); stats[m.key] = { mean, sd }; }
  const scored = eligible.map(({ r }) => {
    const z = {}, raw = {}; let sc = 0;
    for (const m of used) { const { mean, sd } = stats[m.key]; const zz = sd > 0 ? (r[m.key] - mean) / sd : 0; z[m.key] = +(m.direction === 'lower' ? -zz : zz).toFixed(3); raw[m.key] = r[m.key]; sc += (m.weight / wsum) * z[m.key]; }
    return { player_id: r.id, name: r.name, club: r.club, role: r.role, minutes: r.minutes, score: +sc.toFixed(3), z, raw };
  }).sort((a, b) => b.score - a.score || a.player_id.localeCompare(b.player_id));
  scored.forEach((s, i) => s.rank = i + 1);
  out.ranked = scored; out.insufficient = insuff;
  out.pool = { medians_z: Object.fromEntries(used.map(m => [m.key, +quantile(scored.map(s => s.z[m.key]).sort((a, b) => a - b), 0.5).toFixed(3)])), median_score: +quantile(scored.map(s => s.score).sort((a, b) => a - b), 0.5).toFixed(3), stats };
  return out;
}
const mustProfile = (id, tenant) => { const p = q.get('SELECT * FROM rp_profiles WHERE id=? AND tenant_id=?', id, tenant); if (!p) throw new HttpError(404, 'Role profile not found'); return p; };
const versions = (id) => q.all('SELECT * FROM rp_versions WHERE profile_id=? ORDER BY version', id).map(v => ({ ...v, metrics: JSON.parse(v.metrics) }));
const view = (p) => { const v = versions(p.id); return { ...p, is_synthetic: !!p.is_synthetic, evidence_label: EVIDENCE, versions: v, current: v[v.length - 1] }; };
function createProfile(tenant, actor, name, role, spec, synthetic) {
  const id = uid('rp');
  q.tx(() => {
    q.run('INSERT INTO rp_profiles VALUES(?,?,?,?,?,?,?)', id, tenant, name, role, actor, now(), synthetic ? 1 : 0);
    q.run("INSERT INTO rp_versions VALUES(?,?,?,?,?,?,'draft',NULL,NULL,?,?)", uid('rpv'), id, tenant, 1, JSON.stringify(spec.metrics), spec.min_minutes, actor, now());
    audit.log(tenant, actor, 'roleprofile.create', 'roleprofile', id, { name, role, min_minutes: spec.min_minutes });
  });
  return id;
}
function lockCurrent(tenant, actor, p) {
  const cur = versions(p.id).pop(); if (cur.status === 'locked') throw new HttpError(409, 'Already locked');
  const ts = now(), hash = sha256([p.id, cur.version, JSON.stringify(cur.metrics), cur.min_minutes, ts]);
  q.run("UPDATE rp_versions SET status='locked', locked_at=?, lock_hash=? WHERE id=?", ts, hash, cur.id);
  audit.log(tenant, actor, 'roleprofile.lock', 'roleprofile', p.id, { version: cur.version, hash }); return hash;
}
function seedOnce() {
  if (q.get('SELECT 1 AS x FROM rp_profiles LIMIT 1')) return;
  const T = 't_demo', spec = { metrics: [{ key: 'm_prog_passes', direction: 'higher', weight: 35 }, { key: 'm_final_third_passes', direction: 'higher', weight: 20 }, { key: 'm_av90', direction: 'higher', weight: 25 }, { key: 'm_def_actions', direction: 'higher', weight: 10 }, { key: 'm_aerials_won', direction: 'higher', weight: 10 }], min_minutes: 900 };
  const id = createProfile(T, 'system', 'Ball-playing CB (Synthetic sample)', 'CB', spec, true);
  lockCurrent(T, 'system', mustProfile(id, T));
}
function register(router) {
  seedOnce();
  router.get('/roleprofiles/metrics', 'roleprofile.view', () => ({ metrics: CATALOG, evidence_label: EVIDENCE, default_min_minutes: 900 }));
  router.get('/roleprofiles', 'roleprofile.view', ({ tenant }) => q.all('SELECT * FROM rp_profiles WHERE tenant_id=? ORDER BY created_at DESC, id', tenant).map(view));
  router.post('/roleprofiles/preview', 'roleprofile.view', ({ tenant, body }) => rank(tenant, cleanSpec(body), body.season));
  router.post('/roleprofiles', 'roleprofile.write', ({ tenant, user, body }) => {
    if (!body.name || !String(body.name).trim()) throw new HttpError(400, 'name required');
    const id = createProfile(tenant, user.id, String(body.name).trim(), body.role || 'CB', cleanSpec(body), false); return view(mustProfile(id, tenant));
  });
  // Editing a locked profile creates the next draft version; locked versions are never mutated.
  router.post('/roleprofiles/:id/edit', 'roleprofile.write', ({ tenant, user, params, body }) => {
    const p = mustProfile(params.id, tenant), spec = cleanSpec(body), cur = versions(p.id).pop();
    if (cur.status === 'draft') q.run('UPDATE rp_versions SET metrics=?, min_minutes=? WHERE id=?', JSON.stringify(spec.metrics), spec.min_minutes, cur.id);
    else q.run("INSERT INTO rp_versions VALUES(?,?,?,?,?,?,'draft',NULL,NULL,?,?)", uid('rpv'), p.id, tenant, cur.version + 1, JSON.stringify(spec.metrics), spec.min_minutes, user.id, now());
    audit.log(tenant, user.id, 'roleprofile.edit', 'roleprofile', p.id, { new_version: cur.status === 'locked', min_minutes: spec.min_minutes, weights: Object.fromEntries(spec.metrics.map(m => [m.key, m.weight])) });
    return view(p);
  });
  router.post('/roleprofiles/:id/lock', 'roleprofile.lock', ({ tenant, user, params }) => { const p = mustProfile(params.id, tenant); lockCurrent(tenant, user.id, p); return view(p); });
  router.get('/roleprofiles/:id/rank', 'roleprofile.view', ({ tenant, params, query }) => {
    const p = mustProfile(params.id, tenant), vs = versions(p.id), v = query.version ? vs.find(x => x.version === Number(query.version)) : vs[vs.length - 1];
    if (!v) throw new HttpError(404, 'Version not found');
    return { profile: { id: p.id, name: p.name, version: v.version, status: v.status, lock_hash: v.lock_hash }, ...rank(tenant, { metrics: v.metrics, min_minutes: v.min_minutes }, query.season) };
  });
}
module.exports = { register, rank, CATALOG };
