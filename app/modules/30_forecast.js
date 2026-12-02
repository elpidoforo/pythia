'use strict';
// Opponent-adjusted record (league translation), Destination Forecaster (abstains below gate),
// Fee & Wage Scenarios, Validation Ledger (frozen forecasts scored vs baseline).
const { q, migrate } = require('../lib/db'); const { uid, now, sha256, HttpError, quantile } = require('../lib/util');
const S = require('../lib/stats'); const audit = require('../lib/audit'); const { TARGETS } = require('./10_briefs');
migrate('forecast_001', `
CREATE TABLE frozen_forecasts (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, brief_id TEXT, player_id TEXT NOT NULL, dest_club_id TEXT NOT NULL, target TEXT NOT NULL, frozen_at TEXT NOT NULL, payload TEXT NOT NULL, payload_hash TEXT NOT NULL, outcome_minutes INTEGER, outcome_at TEXT);
`);
const GATE = { min_matured: 30, min_dest_clubs: 3, coverage_lo: 0.80, coverage_hi: 0.98, nominal: 0.90, conformal_ideal_n: 1000 };
const PRIOR_WEIGHT = 10;
function translation(tenant, from, to) {
  const rows = q.all('SELECT pre_av90, post_av90 FROM transfers WHERE tenant_id=? AND from_comp_id=? AND to_comp_id=? AND post_av90>0 AND pre_av90>0', tenant, from, to);
  const logs = rows.map(r => Math.log(r.post_av90 / r.pre_av90)), n = logs.length, m = S.mean(logs);
  // Shrunk log-change: n/(n+prior_weight) * mean (shrinks toward 0 = no league effect).
  const shrunk = n / (n + PRIOR_WEIGHT) * m;
  return { from, to, n, raw_mean_log_change: +m.toFixed(4), shrunk_log_change: +shrunk.toFixed(4), factor: +Math.exp(shrunk).toFixed(4), prior_weight: PRIOR_WEIGHT, low_sample: n < 30 };
}
function strengths(tenant) { return Object.fromEntries(q.all('SELECT id,strength FROM competitions WHERE tenant_id=?', tenant).map(c => [c.id, c.strength])); }
const feat = (t, st, full) => full ? [1, t.pre_minutes / 1000, Math.max(0, t.age_at_move - 27), t.squad_depth - 4, st[t.to_comp_id] - st[t.from_comp_id]] : [1, t.pre_minutes / 1000];
function buildModel(tenant, targetKey) {
  const T = TARGETS[targetKey]; const col = T.days > 200 ? 'minutes_12m' : 'minutes_180d'; const st = strengths(tenant);
  const rows = q.all(`SELECT * FROM transfers WHERE tenant_id=? AND position='CB' AND ${col} IS NOT NULL ORDER BY move_date`, tenant);
  const cut = Math.floor(rows.length * 0.6), train = rows.slice(0, cut), cal = rows.slice(cut); // rolling-origin: calibrate on LATER moves
  const fit = (full) => S.ridge(train.map(t => feat(t, st, full)), train.map(t => t[col]), 1);
  const wF = fit(true), wB = fit(false);
  const resF = cal.map(t => t[col] - S.dot(wF, feat(t, st, true))), resB = cal.map(t => t[col] - S.dot(wB, feat(t, st, false)));
  const hw = S.conformalHalfWidth(resF.map(Math.abs), 1 - GATE.nominal);
  const mae = (a) => S.mean(a.map(Math.abs));
  return { T, col, st, wF, wB, hw, resF, resB, n_train: train.length, n_cal: cal.length, mae_model: mae(resF), mae_baseline: mae(resB), cal, all: rows };
}
function forecast(tenant, targetKey, playerId, destClubId) {
  const m = buildModel(tenant, targetKey);
  const p = q.get('SELECT * FROM players WHERE id=? AND tenant_id=?', playerId, tenant), club = q.get('SELECT * FROM clubs WHERE id=? AND tenant_id=?', destClubId, tenant);
  if (!p || !club) throw new HttpError(404, 'player or club not found');
  const s = q.get('SELECT * FROM player_seasons WHERE player_id=? AND tenant_id=? ORDER BY season DESC LIMIT 1', playerId, tenant);
  const age = (Date.now() - new Date(p.dob).getTime()) / 3.15576e10;
  const t = { pre_minutes: s ? s.minutes : 0, age_at_move: age, squad_depth: club.squad_depth_cb, to_comp_id: club.competition_id, from_comp_id: s ? s.competition_id : club.competition_id };
  const nDest = q.get("SELECT COUNT(*) AS n, COUNT(DISTINCT to_club_id) AS k FROM transfers WHERE tenant_id=? AND position='CB' AND to_comp_id=? AND " + m.col + ' IS NOT NULL', tenant, t.to_comp_id);
  const reasons = [];
  if (nDest.n < GATE.min_matured) reasons.push(`only ${nDest.n} matured outcomes into this competition (need ${GATE.min_matured})`);
  if (nDest.k < GATE.min_dest_clubs) reasons.push(`only ${nDest.k} destination clubs seen (need ${GATE.min_dest_clubs})`);
  if (!s) reasons.push('no minutes history for this player');
  const base = { target: targetKey, target_label: m.T.label, is_synthetic: true, gate: GATE, evidence_label: 'proposed for our product', training: { n_train: m.n_train, n_calibration: m.n_cal } };
  if (reasons.length) return { ...base, abstain: true, reasons };
  const x = feat(t, m.st, true), pred = Math.max(0, S.dot(m.wF, x)), predB = Math.max(0, S.dot(m.wB, feat(t, m.st, false)));
  const pOf = (center, res) => res.filter(e => center + e >= m.T.minutes).length / res.length;
  return { ...base, abstain: false, predicted_minutes: Math.round(pred), interval_90: [Math.max(0, Math.round(pred - m.hw)), Math.round(pred + m.hw)],
    p_success: +pOf(pred, m.resF).toFixed(3), baseline_p_success: +pOf(predB, m.resB).toFixed(3), baseline: 'prior minutes only',
    mae_model: Math.round(m.mae_model), mae_baseline: Math.round(m.mae_baseline), beats_baseline_on_calibration: m.mae_model < m.mae_baseline,
    label: m.n_cal < GATE.conformal_ideal_n ? 'PRELIMINARY: calibration set below ~1,000 points; conformal coverage guarantee is approximate and assumes exchangeable data.' : 'calibrated',
    note: 'These numbers come from synthetic data. They are NOT evidence the method works on real football data.' };
}
function register(router) {
  router.get('/translation', 'forecast.view', ({ tenant, query }) => {
    if (!query.from || !query.to) throw new HttpError(400, 'from and to (competition ids) are required');
    return translation(tenant, query.from, query.to);
  });
  router.get('/translations', 'forecast.view', ({ tenant }) => {
    const c = q.all('SELECT id,name FROM competitions WHERE tenant_id=?', tenant), out = [];
    for (const a of c) for (const b of c) if (a.id !== b.id) { const t = translation(tenant, a.id, b.id); if (t.n) out.push({ ...t, from_name: a.name, to_name: b.name }); }
    return out;
  });
  router.get('/forecast', 'forecast.view', ({ tenant, query }) => {
    if (!query.player_id || !query.club_id) throw new HttpError(400, 'player_id and club_id are required');
    if (query.target && !TARGETS[query.target]) throw new HttpError(400, 'target must be A or B');
    return forecast(tenant, query.target || 'A', query.player_id, query.club_id);
  });
  router.get('/clubs', 'pool.view', ({ tenant }) => q.all('SELECT c.*, k.name AS competition FROM clubs c JOIN competitions k ON k.id=c.competition_id WHERE c.tenant_id=? ORDER BY c.id', tenant));
  router.get('/fees', 'fees.view', ({ tenant, query }) => {
    const age = Number(query.age || 25), rows = q.all("SELECT fee_eur, fee_type FROM transfers WHERE tenant_id=? AND position='CB' AND ABS(age_at_move-?)<=3", tenant, age);
    const disclosed = rows.filter(r => r.fee_eur).map(r => r.fee_eur).sort((a, b) => a - b);
    const wage = query.wage_eur === undefined || query.wage_eur === '' ? null : Number(query.wage_eur), years = Number(query.years || 3), ceiling = query.ceiling_eur ? Number(query.ceiling_eur) : null;
    const market = disclosed.length >= 10 ? { low: quantile(disclosed, 0.25), mid: quantile(disclosed, 0.5), high: quantile(disclosed, 0.75) } : null;
    return { is_synthetic: true, market_range_eur: market, market_basis: { disclosed: disclosed.length, undisclosed: rows.length - disclosed.length, note: 'Undisclosed fees are excluded, so this range is biased toward disclosed deals.' },
      club_ceiling_eur: ceiling, within_ceiling: market && ceiling != null ? { low: market.low <= ceiling, mid: market.mid <= ceiling, high: market.high <= ceiling } : null,
      wage_eur_per_year: wage, wage_status: wage == null ? 'unknown (not treated as zero)' : 'user-supplied scenario',
      total_cost_eur: market && wage != null ? { low: market.low + wage * years, mid: market.mid + wage * years, high: market.high + wage * years } : (market ? 'unknown: wage not provided' : 'unknown') };
  });
  // Validation Ledger
  router.post('/ledger/freeze', 'ledger.freeze', ({ tenant, user, body }) => {
    const f = forecast(tenant, body.target || 'A', body.player_id, body.club_id);
    if (f.abstain) throw new HttpError(422, 'Cannot freeze an abstained forecast', { reasons: f.reasons });
    const ts = now(), payload = JSON.stringify(f), id = uid('ff');
    q.run('INSERT INTO frozen_forecasts VALUES(?,?,?,?,?,?,?,?,?,?,?)', id, tenant, body.brief_id || null, body.player_id, body.club_id, body.target || 'A', ts, payload, sha256(payload + ts), null, null);
    audit.log(tenant, user.id, 'ledger.freeze', 'player', body.player_id, { id, hash: sha256(payload + ts) }); return { id, frozen_at: ts };
  });
  router.post('/ledger/:id/outcome', 'ledger.freeze', ({ tenant, user, params, body }) => {
    const r = q.get('SELECT * FROM frozen_forecasts WHERE id=? AND tenant_id=?', params.id, tenant); if (!r) throw new HttpError(404, 'not found');
    if (r.outcome_minutes != null) throw new HttpError(409, 'Outcome already recorded');
    if (typeof body.minutes !== 'number' || !(body.minutes >= 0)) throw new HttpError(400, 'minutes must be a number >= 0');
    const T = TARGETS[r.target], matures = Date.parse(r.frozen_at) + (T ? T.days : 365) * 864e5;
    if (Date.now() < matures && process.env.PYTHIA_ALLOW_EARLY_OUTCOMES !== '1') throw new HttpError(409, 'Outcome window has not elapsed yet', { matures_at: new Date(matures).toISOString() });
    q.run('UPDATE frozen_forecasts SET outcome_minutes=?, outcome_at=? WHERE id=?', body.minutes, now(), params.id);
    audit.log(tenant, user.id, 'ledger.outcome', 'ledger', params.id, { minutes: Number(body.minutes) }); return { ok: true };
  });
  router.get('/ledger', 'ledger.view', ({ tenant }) => {
    const rows = q.all('SELECT * FROM frozen_forecasts WHERE tenant_id=? ORDER BY frozen_at', tenant).map(r => ({ ...r, payload: JSON.parse(r.payload) }));
    const done = rows.filter(r => r.outcome_minutes != null), clubs = new Set(done.map(r => r.dest_club_id)).size;
    const gateOk = done.length >= GATE.min_matured && clubs >= GATE.min_dest_clubs;
    let scores = null;
    if (done.length) {
      const thr = (r) => TARGETS[r.target].minutes, hit = (r) => (r.outcome_minutes >= thr(r) ? 1 : 0);
      const brier = (k) => S.mean(done.map(r => (r.payload[k] - hit(r)) ** 2));
      const cov = S.mean(done.map(r => (r.outcome_minutes >= r.payload.interval_90[0] && r.outcome_minutes <= r.payload.interval_90[1] ? 1 : 0)));
      scores = { brier_model: +brier('p_success').toFixed(4), brier_baseline: +brier('baseline_p_success').toFixed(4), interval_coverage: +cov.toFixed(3) };
    }
    const releasable = gateOk && scores && scores.interval_coverage >= GATE.coverage_lo && scores.interval_coverage <= GATE.coverage_hi && scores.brier_model < scores.brier_baseline;
    return { is_synthetic_demo: true, gate: GATE, frozen: rows.length, matured: done.length, destination_clubs: clubs, gate_met: gateOk,
      // Below the gate, scores are withheld on purpose: no fake 0.00.
      scores: gateOk ? scores : null, scores_note: gateOk ? null : `Withheld: need ≥${GATE.min_matured} matured outcomes across ≥${GATE.min_dest_clubs} destination clubs (have ${done.length} / ${clubs}).`,
      releasable: !!releasable, entries: rows.map(r => ({ id: r.id, player_id: r.player_id, dest_club_id: r.dest_club_id, frozen_at: r.frozen_at, hash: r.payload_hash, outcome_minutes: r.outcome_minutes, predicted: r.payload.predicted_minutes, interval: r.payload.interval_90 })) };
  });
}
module.exports = { register, forecast, translation, GATE };
