'use strict';
// TOOLS A / 2: Opposition Pack. Built ONLY from analyst-entered, evidence-labelled observations plus a few
// set-piece/shape fields. No automated inference. Lineup likelihood is deliberately NOT estimated.
const { q, migrate } = require('../lib/db'); const { uid, now, HttpError } = require('../lib/util'); const audit = require('../lib/audit');
migrate('opposition_001', `
CREATE TABLE opp_opponents (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, fields TEXT NOT NULL DEFAULT '{}', created_by TEXT NOT NULL, created_at TEXT NOT NULL, is_synthetic INTEGER NOT NULL DEFAULT 0);
CREATE TABLE opp_observations (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, opponent_id TEXT NOT NULL, pattern TEXT NOT NULL, phase TEXT NOT NULL, zones TEXT NOT NULL DEFAULT '[]', match_ref TEXT, clip_ref TEXT, evidence_label TEXT NOT NULL, verified INTEGER NOT NULL DEFAULT 0, verified_by TEXT, verified_at TEXT, verify_note TEXT, observer TEXT NOT NULL, created_at TEXT NOT NULL, is_synthetic INTEGER NOT NULL DEFAULT 0);
CREATE INDEX opp_obs_o ON opp_observations(tenant_id, opponent_id);
`);
const LABELS = ['club-confirmed', 'vendor-described', 'research-method', 'proposed for our product', 'unknown'];
const PHASES = ['build-up', 'progression', 'final-third attack', 'transition attack', 'transition defence', 'defensive block', 'pressing', 'attacking set piece', 'defensive set piece'];
const THIRDS = ['def', 'mid', 'att'], LANES = ['left', 'half-left', 'centre', 'half-right', 'right'];
const ZONES = THIRDS.flatMap(t => LANES.map(l => `${t}-${l}`));
const FIELD_KEYS = { shape_in_possession: 'Shape in possession', shape_out_of_possession: 'Shape out of possession', attacking_corner: 'Attacking corner routine', defensive_corner: 'Defensive corner set-up', free_kick: 'Free kicks', goal_kick: 'Goal kicks' };
const LINEUP = { status: 'not estimated', estimate: null, reason: 'No lineup model exists here. Selection depends on injuries, suspensions, fixture load and coach intent that this tool does not hold, and no validated predictor has been built or tested. Enter the confirmed lineup by hand once the club releases it.' };
const must = (id, tenant) => { const o = q.get('SELECT * FROM opp_opponents WHERE id=? AND tenant_id=?', id, tenant); if (!o) throw new HttpError(404, 'Opponent not found'); return o; };
const obsView = (r) => ({ ...r, zones: JSON.parse(r.zones), verified: !!r.verified, is_synthetic: !!r.is_synthetic });
function pack(o, tenant) {
  const obs = q.all('SELECT * FROM opp_observations WHERE opponent_id=? AND tenant_id=? ORDER BY created_at, id', o.id, tenant).map(obsView);
  const verified = obs.filter(x => x.verified), unverified = obs.filter(x => !x.verified).map(x => ({ ...x, flag: 'UNVERIFIED: no analyst has confirmed this against the clip' }));
  const zones = {}; for (const z of ZONES) zones[z] = { verified: 0, unverified: 0 };
  for (const x of obs) for (const z of x.zones) zones[z][x.verified ? 'verified' : 'unverified']++;
  return { opponent: { id: o.id, name: o.name, created_at: o.created_at, is_synthetic: !!o.is_synthetic }, is_synthetic: !!o.is_synthetic, built_only_from: 'analyst-entered observations', fields: JSON.parse(o.fields), field_labels: FIELD_KEYS,
    patterns: { verified, unverified }, counts: { total: obs.length, verified: verified.length, unverified: unverified.length }, zones, lineup_likelihood: LINEUP, completeness_note: 'Counts are of coded observations, not of all matches. Nothing is extrapolated.' };
}
function insertObs(tenant, actor, opponent_id, b, synthetic) {
  if (!b.pattern || !String(b.pattern).trim()) throw new HttpError(400, 'pattern required');
  if (!PHASES.includes(b.phase)) throw new HttpError(422, 'phase must be one of ' + PHASES.join(', '));
  if (!LABELS.includes(b.evidence_label)) throw new HttpError(422, 'evidence_label must be one of ' + LABELS.join(', '));
  const zones = [...new Set(b.zones || [])]; const bad = zones.filter(z => !ZONES.includes(z)); if (bad.length) throw new HttpError(422, 'Unknown zone tags: ' + bad.join(', '), { allowed: ZONES });
  if (!b.match_ref || !String(b.match_ref).trim()) throw new HttpError(422, 'match_ref required: an observation without a match reference cannot be checked');
  const id = uid('oo');
  q.run('INSERT INTO opp_observations VALUES(?,?,?,?,?,?,?,?,?,0,NULL,NULL,NULL,?,?,?)', id, tenant, opponent_id, String(b.pattern).trim(), b.phase, JSON.stringify(zones), String(b.match_ref).trim(), b.clip_ref ? String(b.clip_ref).trim() : null, b.evidence_label, actor, now(), synthetic ? 1 : 0);
  audit.log(tenant, actor, 'opposition.observe', 'opponent', opponent_id, { observation: id, phase: b.phase, label: b.evidence_label, zones }); return id;
}
function seedOnce() {
  if (q.get('SELECT 1 AS x FROM opp_opponents LIMIT 1')) return;
  const T = 't_demo';
  const mk = (id, name, fields) => { q.run('INSERT INTO opp_opponents VALUES(?,?,?,?,?,?,1)', id, T, name, JSON.stringify(fields), 'system', now()); audit.log(T, 'system', 'opposition.create', 'opponent', id, { name, synthetic: true }); };
  mk('opp_x', 'Opponent X (Synthetic sample)', { shape_in_possession: { value: '3-2-5 with both full-backs high', evidence_label: 'proposed for our product' }, shape_out_of_possession: { value: '4-4-2 mid block', evidence_label: 'proposed for our product' }, attacking_corner: { value: 'Near-post flick-on, two runners at far post (2 coded corners)', evidence_label: 'proposed for our product' } });
  mk('opp_y', 'Opponent Y (Synthetic sample)', {});
  const add = (o, pattern, phase, zones, m, c, label, verify) => { const id = insertObs(T, 'system', o, { pattern, phase, zones, match_ref: m, clip_ref: c, evidence_label: label }, true); if (verify) { q.run("UPDATE opp_observations SET verified=1, verified_by='system', verified_at=?, verify_note=? WHERE id=?", now(), 'Synthetic sample verification', id); audit.log(T, 'system', 'opposition.verify', 'observation', id, { verified: true, synthetic: true }); } };
  add('opp_x', 'Left centre-back steps into midfield to receive and switches play to the right', 'build-up', ['def-left', 'mid-half-left'], 'SYN-M1', 'SYN-clip-101', 'proposed for our product', true);
  add('opp_x', 'Right full-back overlaps and delivers early crosses from the byline', 'final-third attack', ['att-right', 'att-half-right'], 'SYN-M1', 'SYN-clip-104', 'proposed for our product', true);
  add('opp_x', 'Goalkeeper plays short to the left centre-back, then long to the striker if pressed', 'build-up', ['def-centre', 'def-left'], 'SYN-M2', 'SYN-clip-110', 'proposed for our product', true);
  add('opp_x', 'Counter-press for about five seconds after losing the ball in the central midfield', 'transition defence', ['mid-centre', 'mid-half-left', 'mid-half-right'], 'SYN-M2', 'SYN-clip-113', 'proposed for our product', false);
  add('opp_x', 'Defensive line drops quickly when the ball goes wide on their left', 'defensive block', ['def-left', 'def-half-left'], 'SYN-M3', null, 'unknown', false);
  add('opp_y', 'Long diagonal to the left winger after winning the ball in their own half', 'transition attack', ['mid-half-left', 'att-left'], 'SYN-M4', 'SYN-clip-201', 'proposed for our product', false);
}
function register(router) {
  seedOnce();
  router.get('/opposition/meta', 'opposition.view', () => ({ labels: LABELS, phases: PHASES, zones: ZONES, thirds: THIRDS, lanes: LANES, field_keys: FIELD_KEYS, lineup_likelihood: LINEUP, orientation: 'Zones are from the opponent’s view: "def" is their own defensive third, they attack towards "att".' }));
  router.get('/opposition', 'opposition.view', ({ tenant }) => q.all('SELECT * FROM opp_opponents WHERE tenant_id=? ORDER BY created_at, id', tenant).map(o => { const c = q.get('SELECT COUNT(*) AS n, COALESCE(SUM(verified),0) AS v FROM opp_observations WHERE opponent_id=?', o.id); return { id: o.id, name: o.name, is_synthetic: !!o.is_synthetic, observations: c.n, verified: c.v }; }));
  router.post('/opposition', 'opposition.write', ({ tenant, user, body }) => {
    if (!body.name || !String(body.name).trim()) throw new HttpError(400, 'name required');
    const id = uid('opp'); q.run('INSERT INTO opp_opponents VALUES(?,?,?,?,?,?,0)', id, tenant, String(body.name).trim(), '{}', user.id, now());
    audit.log(tenant, user.id, 'opposition.create', 'opponent', id, { name: body.name }); return pack(must(id, tenant), tenant);
  });
  router.get('/opposition/:id/pack', 'opposition.view', ({ tenant, params }) => pack(must(params.id, tenant), tenant));
  router.post('/opposition/:id/fields', 'opposition.write', ({ tenant, user, params, body }) => {
    const o = must(params.id, tenant), f = JSON.parse(o.fields), key = body.key;
    if (!FIELD_KEYS[key]) throw new HttpError(422, 'key must be one of ' + Object.keys(FIELD_KEYS).join(', '));
    if (!body.value || !String(body.value).trim()) { delete f[key]; } else {
      if (!LABELS.includes(body.evidence_label)) throw new HttpError(422, 'evidence_label must be one of ' + LABELS.join(', '));
      f[key] = { value: String(body.value).trim(), evidence_label: body.evidence_label };
    }
    q.run('UPDATE opp_opponents SET fields=? WHERE id=?', JSON.stringify(f), o.id);
    audit.log(tenant, user.id, 'opposition.field', 'opponent', o.id, { key, cleared: !f[key], label: f[key]?.evidence_label }); return pack(must(o.id, tenant), tenant);
  });
  router.post('/opposition/:id/observations', 'opposition.write', ({ tenant, user, params, body }) => { must(params.id, tenant); const id = insertObs(tenant, user.id, params.id, body, false); return { id, verified: false }; });
  // Verification is a manual analyst action and needs something to check against.
  router.post('/opposition/observations/:oid/verify', 'opposition.write', ({ tenant, user, params, body }) => {
    const r = q.get('SELECT * FROM opp_observations WHERE id=? AND tenant_id=?', params.oid, tenant); if (!r) throw new HttpError(404, 'Observation not found');
    const v = body.verified === true || body.verified === 'yes';
    if (v && !r.clip_ref) throw new HttpError(422, 'Cannot verify without a clip reference');
    if (v) q.run('UPDATE opp_observations SET verified=1, verified_by=?, verified_at=?, verify_note=? WHERE id=?', user.id, now(), body.note || null, r.id);
    else q.run('UPDATE opp_observations SET verified=0, verified_by=NULL, verified_at=NULL, verify_note=? WHERE id=?', body.note || null, r.id);
    audit.log(tenant, user.id, 'opposition.verify', 'observation', r.id, { verified: v, note: body.note || null }); return { id: r.id, verified: v };
  });
  router.del('/opposition/observations/:oid', 'opposition.write', ({ tenant, user, params }) => {
    const r = q.get('SELECT * FROM opp_observations WHERE id=? AND tenant_id=?', params.oid, tenant); if (!r) throw new HttpError(404, 'Observation not found');
    q.run('DELETE FROM opp_observations WHERE id=?', r.id); audit.log(tenant, user.id, 'opposition.delete_observation', 'observation', r.id, { pattern: r.pattern, was_verified: !!r.verified }); return { ok: true };
  });
}
module.exports = { register, ZONES, PHASES };
