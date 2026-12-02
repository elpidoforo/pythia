'use strict';
const auth = require('../lib/auth');
// Opponent-adjusted record (league translation), Destination Forecaster (abstains below gate),
// Fee & Wage Scenarios, Validation Ledger (frozen forecasts scored vs baseline).
const { q, migrate } = require('../lib/db'); const { uid, now, sha256, HttpError, quantile } = require('../lib/util');
const { dealScenario } = require('../lib/deal'); const S = require('../lib/stats'); const audit = require('../lib/audit'); const { TARGETS } = require('./10_briefs');
migrate('forecast_001', `
CREATE TABLE frozen_forecasts (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, brief_id TEXT, player_id TEXT NOT NULL, dest_club_id TEXT NOT NULL, target TEXT NOT NULL, frozen_at TEXT NOT NULL, payload TEXT NOT NULL, payload_hash TEXT NOT NULL, outcome_minutes INTEGER, outcome_at TEXT);
`);
// P4: additive provenance tables (frozen rows are never updated). A row with no provenance record is a legacy row: origin unknown.
migrate('forecast_002', `
CREATE TABLE ledger_provenance (forecast_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, origin TEXT NOT NULL CHECK (origin IN ('synthetic_replay','real_pilot')), frozen_by TEXT, recorded_at TEXT NOT NULL);
CREATE TABLE ledger_outcome_sources (forecast_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, source TEXT NOT NULL, recorded_by TEXT NOT NULL, recorded_at TEXT NOT NULL);
CREATE TRIGGER ledger_provenance_no_update BEFORE UPDATE ON ledger_provenance BEGIN SELECT RAISE(ABORT, 'ledger_provenance is append-only'); END;
CREATE TRIGGER ledger_provenance_no_delete BEFORE DELETE ON ledger_provenance BEGIN SELECT RAISE(ABORT, 'ledger_provenance is append-only'); END;
CREATE TRIGGER ledger_outcome_sources_no_update BEFORE UPDATE ON ledger_outcome_sources BEGIN SELECT RAISE(ABORT, 'ledger_outcome_sources is append-only'); END;
CREATE TRIGGER ledger_outcome_sources_no_delete BEFORE DELETE ON ledger_outcome_sources BEGIN SELECT RAISE(ABORT, 'ledger_outcome_sources is append-only'); END;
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
// Training rows known at asOf (ms): the outcome window must have closed (S.outcomeKnownAt). Ordered by move_date then id so the order, the
// split and the manifest hash are deterministic. tenant_id on the query.
function trainingRows(tenant, targetKey, asOfMs) {
  const T = TARGETS[targetKey], col = T.days > 200 ? 'minutes_12m' : 'minutes_180d';
  const rows = q.all(`SELECT * FROM transfers WHERE tenant_id=? AND position='CB' AND ${col} IS NOT NULL ORDER BY move_date, id`, tenant).filter(t => { const k = S.outcomeKnownAt(t.move_date, T.days); return k != null && k <= asOfMs; });
  return { T, col, rows };
}
const manifestFor = (rows, days) => ({ n: rows.length, ids_sha256: S.manifestHash(rows.map(t => t.id)), max_known_at: rows.length ? new Date(Math.max(...rows.map(t => S.outcomeKnownAt(t.move_date, days)))).toISOString() : null });
function buildModel(tenant, targetKey, asOf = now()) {
  const asOfMs = Date.parse(asOf); if (!Number.isFinite(asOfMs)) throw new HttpError(400, 'as_of must be a timestamp');
  const { T, col, rows } = trainingRows(tenant, targetKey, asOfMs), st = strengths(tenant);
  const cut = Math.floor(rows.length * 0.6), train = rows.slice(0, cut), cal = rows.slice(cut); // rolling-origin: calibrate on LATER moves
  const fit = (full) => S.ridge(train.map(t => feat(t, st, full)), train.map(t => t[col]), 1);
  const wF = fit(true), wB = fit(false);
  const resF = cal.map(t => t[col] - S.dot(wF, feat(t, st, true))), resB = cal.map(t => t[col] - S.dot(wB, feat(t, st, false)));
  const hw = S.conformalHalfWidth(resF.map(Math.abs), 1 - GATE.nominal);
  const mae = (a) => S.mean(a.map(Math.abs));
  return { T, col, st, wF, wB, hw, resF, resB, n_train: train.length, n_cal: cal.length, mae_model: mae(resF), mae_baseline: mae(resB), cal, all: rows, as_of: new Date(asOfMs).toISOString(), asOfMs, manifest: manifestFor(rows, T.days) };
}
// The locked brief version a forecast is made against. Player, destination, target and brief version travel together in `context`,
// so the forecast, the return link and any report built from it name the same decision. Target comes from the locked brief, never from a default.
function lockedBrief(tenant, briefId) {
  const b = q.get('SELECT id,title FROM briefs WHERE id=? AND tenant_id=?', briefId, tenant); if (!b) throw new HttpError(404, 'Brief not found');
  const v = q.get("SELECT version,spec,locked_at,lock_hash FROM brief_versions WHERE brief_id=? AND tenant_id=? AND status='locked' ORDER BY version DESC LIMIT 1", b.id, tenant);
  if (!v) throw new HttpError(409, 'Lock the brief in Brief Builder before forecasting against it', { brief_id: b.id });
  return { id: b.id, title: b.title, version: v.version, locked_at: v.locked_at, lock_hash: v.lock_hash, spec: JSON.parse(v.spec) };
}
function forecast(tenant, targetKey, playerId, destClubId, opts = {}) {
  let bf = null;
  if (opts.brief_id) {
    bf = lockedBrief(tenant, opts.brief_id);
    if (!bf.spec.success_target || !TARGETS[bf.spec.success_target]) throw new HttpError(422, 'The locked brief has no success target');
    if (targetKey && targetKey !== bf.spec.success_target) throw new HttpError(422, `target ${targetKey} does not match the locked brief (target ${bf.spec.success_target}, version ${bf.version})`);
    targetKey = bf.spec.success_target;
  }
  const asOf = opts.as_of ? new Date(opts.as_of).toISOString() : now(); // live forecasts use now; a freeze passes its freeze time
  const m = buildModel(tenant, targetKey, asOf);
  const p = q.get('SELECT * FROM players WHERE id=? AND tenant_id=?', playerId, tenant), club = q.get('SELECT * FROM clubs WHERE id=? AND tenant_id=?', destClubId, tenant);
  if (!p || !club) throw new HttpError(404, 'player or club not found');
  // Only seasons that had ended by as_of (S.seasonEnd); the latest of those is the minutes history.
  const s = q.all('SELECT * FROM player_seasons WHERE player_id=? AND tenant_id=? ORDER BY season DESC', playerId, tenant).find(x => { const e = S.seasonEnd(x.season); return e != null && e <= m.asOfMs; }) || null;
  const age = (m.asOfMs - new Date(p.dob).getTime()) / 3.15576e10;
  const t = { pre_minutes: s ? s.minutes : 0, age_at_move: age, squad_depth: club.squad_depth_cb, to_comp_id: club.competition_id, from_comp_id: s ? s.competition_id : club.competition_id };
  const inDest = m.all.filter(r => r.to_comp_id === t.to_comp_id), nDest = { n: inDest.length, k: new Set(inDest.map(r => r.to_club_id)).size }; // known-at-as_of rows only
  const reasons = [];
  if (nDest.n < GATE.min_matured) reasons.push(`only ${nDest.n} matured outcomes into this competition (need ${GATE.min_matured})`);
  if (nDest.k < GATE.min_dest_clubs) reasons.push(`only ${nDest.k} destination clubs seen (need ${GATE.min_dest_clubs})`);
  if (!s) reasons.push('no minutes history for this player');
  const context = { player_id: p.id, player_name: p.name, dest_club_id: club.id, dest_club_name: club.name, target: targetKey, target_label: m.T.label,
    brief: bf ? { id: bf.id, title: bf.title, version: bf.version, locked_at: bf.locked_at, lock_hash: bf.lock_hash } : null };
  const base = { context, target: targetKey, target_label: m.T.label, is_synthetic: true, gate: GATE, evidence_label: 'proposed for our product', training: { n_train: m.n_train, n_calibration: m.n_cal },
    // Input manifest: what the model was allowed to see. Counts and a hash of the ordered training row ids, the as_of used, and the season rows used.
    manifest: { version: 1, as_of: m.as_of, rule: 'Training transfers: outcome window closed (move_date + target days) at or before as_of. Player seasons: ended (30 June of the second year) at or before as_of.',
      target_column: m.col, window_days: m.T.days, training: { ...m.manifest, n_train: m.n_train, n_calibration: m.n_cal },
      seasons: s ? [{ id: s.id, season: s.season, season_end: new Date(S.seasonEnd(s.season)).toISOString().slice(0, 10), competition_id: s.competition_id, minutes: s.minutes }] : [] } };
  if (reasons.length) return { ...base, abstain: true, reasons };
  const x = feat(t, m.st, true), pred = Math.max(0, S.dot(m.wF, x)), predB = Math.max(0, S.dot(m.wB, feat(t, m.st, false)));
  const pOf = (center, res) => res.filter(e => center + e >= m.T.minutes).length / res.length;
  return { ...base, abstain: false, predicted_minutes: Math.round(pred), interval_90: [Math.max(0, Math.round(pred - m.hw)), Math.round(pred + m.hw)],
    p_success: +pOf(pred, m.resF).toFixed(3), baseline_p_success: +pOf(predB, m.resB).toFixed(3), baseline: 'prior minutes only',
    mae_model: Math.round(m.mae_model), mae_baseline: Math.round(m.mae_baseline), beats_baseline_on_calibration: m.mae_model < m.mae_baseline,
    label: m.n_cal < GATE.conformal_ideal_n ? 'PRELIMINARY: calibration set below ~1,000 points; conformal coverage guarantee is approximate and assumes exchangeable data.' : 'calibrated',
    note: 'These numbers come from synthetic data. They are NOT evidence the method works on real football data.' };
}
// Ledger rows with everything the summary, the table and the row detail need. tenant_id on every query.
// Names follow the pack rules: no player.view -> no name; flagged minors -> initials unless minor.view.
const ledgerName = (user, r) => (!auth.can(user, 'player.view') ? null : r.player_minor && !auth.can(user, 'minor.view') ? auth.initials(r.player_name) : r.player_name);
function ledgerRows(tenant) {
  const raw = q.all('SELECT * FROM frozen_forecasts WHERE tenant_id=? ORDER BY frozen_at', tenant), players = new Map(q.all('SELECT id,name,position,minor FROM players WHERE tenant_id=?', tenant).map(p => [p.id, p])), clubs = new Map(q.all('SELECT id,name FROM clubs WHERE tenant_id=?', tenant).map(c => [c.id, c.name]));
  const trans = {}; const tr = (pos, tk) => { const k = pos + '|' + tk; if (!trans[k]) { const col = TARGETS[tk].days > 200 ? 'minutes_12m' : 'minutes_180d'; trans[k] = q.all(`SELECT move_date, ${col} AS m FROM transfers WHERE tenant_id=? AND position=? AND ${col} IS NOT NULL`, tenant, pos); } return trans[k]; };
  const alpha = +(1 - GATE.nominal).toFixed(4);
  const prov = new Map(q.all('SELECT forecast_id,origin,frozen_by FROM ledger_provenance WHERE tenant_id=?', tenant).map(x => [x.forecast_id, x])), osrc = new Map(q.all('SELECT forecast_id,source,recorded_by,recorded_at FROM ledger_outcome_sources WHERE tenant_id=?', tenant).map(x => [x.forecast_id, x]));
  const rows = raw.map(r => {
    const pl = JSON.parse(r.payload), T = TARGETS[r.target], p = players.get(r.player_id), f = Date.parse(r.frozen_at);
        const all = T ? tr(p ? p.position : 'CB', r.target) : [], elig = all.filter(t => { const k = S.outcomeKnownAt(t.move_date, T.days); return k != null && k <= f; });
    const bi = T ? S.baselineInterval(elig.map(t => t.m), alpha) : null, iv = pl.interval_90, y = r.outcome_minutes;
    return { id: r.id, brief_id: r.brief_id, player_id: r.player_id, player_name: p ? p.name : null, player_minor: p ? auth.isMinor(p) : false, dest_club_id: r.dest_club_id, club_name: clubs.get(r.dest_club_id) || null, frozen_at: r.frozen_at, hash: r.payload_hash,
      outcome_minutes: y, outcome_at: r.outcome_at, predicted: pl.predicted_minutes, interval: iv, width: iv[1] - iv[0], target: r.target, target_label: T ? T.label : null, target_minutes: T ? T.minutes : null, horizon_days: T ? T.days : null,
      p_model: pl.p_success, p_baseline: pl.baseline_p_success, baseline_label: pl.baseline || null, baseline_interval: bi, leaves_question_open: T ? S.leavesQuestionOpen(iv[0], iv[1], T.minutes) : null,
      interval_score_model: y == null ? null : S.intervalScore(iv[0], iv[1], y, alpha), interval_score_baseline: y == null || !bi ? null : S.intervalScore(bi[0], bi[1], y, alpha),
      trained_on: pl.training ? pl.training.n_train + pl.training.n_calibration : null, manifest: pl.manifest || null, eligible_at_freeze: T ? elig.length : null,
      origin: prov.has(r.id) ? prov.get(r.id).origin : 'unknown', frozen_by: prov.has(r.id) ? prov.get(r.id).frozen_by : null, brief_ctx: (pl.context && pl.context.brief) || pl.brief || null, // the frozen payload keeps the locked brief version under context.brief
      outcome_source: osrc.has(r.id) ? osrc.get(r.id).source : null, outcome_source_by: osrc.has(r.id) ? osrc.get(r.id).recorded_by : null };
  });
  // Evidence class, cohort and real-release eligibility. The information cutoff check is evaluated only for real pilot rows here (it recomputes the
  // training set); the row detail evaluates it for any row. Synthetic and unknown rows can never be eligible.
  for (const r of rows) {
    const cs = r.origin === 'real_pilot' ? cutoffOf(tenant, r).chk.status : null;
    const e = S.realEligibility({ origin: r.origin, target: r.target_minutes != null ? r.target : null, horizon_days: r.horizon_days, frozen_at: r.frozen_at, brief_ctx: r.brief_ctx, cutoff_status: cs, frozen_by: r.frozen_by, outcome_minutes: r.outcome_minutes, outcome_source: r.outcome_source });
    r.evidence_class = r.origin; r.cohort = e.cohort; r.eligible = e.eligible; r.requirements = e.requirements;
  }
  return rows;
}
// Information cutoff for one ledger row, from the stored manifest and the CURRENT rows filtered by the manifest's own as_of.
function cutoffOf(tenant, r) {
  const T = TARGETS[r.target], f = Date.parse(r.frozen_at);
  const br = r.brief_id ? q.get('SELECT title FROM briefs WHERE id=? AND tenant_id=?', r.brief_id, tenant) : null;
  const vers = r.brief_id ? q.all('SELECT version,status,locked_at FROM brief_versions WHERE brief_id=? AND tenant_id=? ORDER BY version', r.brief_id, tenant) : [];
  const locked = vers.filter(v => v.locked_at), before = locked.filter(v => Date.parse(v.locked_at) <= f), v = before.length ? before[before.length - 1] : (locked[0] || null);
  const s = q.all('SELECT season FROM player_seasons WHERE player_id=? AND tenant_id=? ORDER BY season DESC', r.player_id, tenant).find(x => { const e = S.seasonEnd(x.season); return e != null && e <= f; }) || null; // latest season that had ended by the freeze
  let recomputed = null; if (r.manifest && r.manifest.as_of && T) { const tr = trainingRows(tenant, r.target, Date.parse(r.manifest.as_of)); recomputed = { n: tr.rows.length, ids_sha256: S.manifestHash(tr.rows.map(t => t.id)) }; }
  const chk = S.cutoffCheck({ frozen_at: r.frozen_at, brief_locked_at: v ? v.locked_at : null, trained_on: r.trained_on, eligible_at_freeze: r.eligible_at_freeze, season_label: s ? s.season : null, manifest: r.manifest, recomputed });
  return { chk, v, br };
}

const cohortList = () => Object.entries(TARGETS).map(([k, t]) => ({ target: k, horizon_days: t.days, label: t.label }));
// One view of the ledger for the page, the export and the Decision Room: separate sections per evidence class and the real-world release gate.
function ledgerView(tenant) {
  const rows = ledgerRows(tenant), alpha = +(1 - GATE.nominal).toFixed(4), isSyn = !!q.get('SELECT 1 AS x FROM tenants WHERE id=? AND is_synthetic=1', tenant);
  const release = S.realReleaseGate(rows, cohortList(), GATE, alpha), sections = {};
  const iqOf = (rs) => S.summariseIntervals(rs.map(r => ({ lo: r.interval[0], hi: r.interval[1], y: r.outcome_minutes, target: r.target_minutes, p: r.p_model, base: r.baseline_interval })), { alpha });
  for (const cls of S.EVIDENCE_CLASSES) {
    const rs = rows.filter(r => r.evidence_class === cls), keys = [...new Set(rs.map(r => r.cohort))].sort((x, y) => String(x).localeCompare(String(y)));
    sections[cls] = { evidence_class: cls, frozen: rs.length, matured: rs.filter(r => r.outcome_minutes != null).length, eligible_real_cases: cls === 'real_pilot' ? rs.filter(r => r.eligible).length : 0, counts_toward_release: cls === 'real_pilot',
      cohorts: keys.map(k => { const cr = rs.filter(r => r.cohort === k), t = cr[0]; return { cohort: k, target: k ? t.target : null, horizon_days: k ? t.horizon_days : null, frozen: cr.length, matured: cr.filter(r => r.outcome_minutes != null).length, destination_clubs: new Set(cr.filter(r => r.outcome_minutes != null).map(r => r.dest_club_id)).size,
        scores: S.scoreRows(cr, { alpha, minRows: GATE.min_matured }), interval_quality: iqOf(cr) }; }) };
  }
  return { is_synthetic_demo: isSyn, is_synthetic_tenant: isSyn, gate: GATE, frozen: rows.length, release, releasable: release.releasable, gate_met: release.cohorts.some(c => c.gate_met), sections, rows };
}
const ledgerPid = (user, tenant, id) => (auth.can(user, 'player.view') ? id : auth.aliasId(tenant, id));
const entryView = (user, r, tenant) => ({ id: r.id, evidence_class: r.evidence_class, cohort: r.cohort, eligible: r.eligible, requirements: r.requirements, player_id: ledgerPid(user, tenant || r.tenant_id, r.player_id), player_name: ledgerName(user, r), dest_club_id: r.dest_club_id, club_name: r.club_name, frozen_at: r.frozen_at, hash: r.hash, outcome_minutes: r.outcome_minutes,
  brief_id: r.brief_id || null, brief_version: r.brief_ctx && r.brief_ctx.version != null ? r.brief_ctx.version : null, outcome_source: r.outcome_source ? { source: r.outcome_source, recorded_by: r.outcome_source_by || null } : null, // admission record: brief version at freeze, author (frozen_by), observed-outcome source; null = unknown
  predicted: r.predicted, interval: r.interval, width: r.width, target: r.target, target_label: r.target_label, target_minutes: r.target_minutes, horizon_days: r.horizon_days, frozen_by: r.frozen_by,
  p_model: r.p_model, p_baseline: r.p_baseline, leaves_question_open: r.leaves_question_open, interval_score_model: r.interval_score_model, interval_score_baseline: r.interval_score_baseline });
// Real-world release gate for other modules (Decision Room): synthetic and unknown rows contribute zero.
function ledgerSummary(tenant) { const v = ledgerView(tenant); return { frozen: v.frozen, release: v.release, releasable: v.releasable, gate_met: v.gate_met, sections: v.sections }; }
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
    // With brief_id the target is the locked brief's own target (a different target is refused). Without it the older default A applies.
    return forecast(tenant, query.brief_id ? query.target : (query.target || 'A'), query.player_id, query.club_id, { brief_id: query.brief_id });
  });
  router.get('/clubs', 'pool.view', ({ tenant }) => q.all('SELECT c.*, k.name AS competition FROM clubs c JOIN competitions k ON k.id=c.competition_id WHERE c.tenant_id=? ORDER BY c.id', tenant));
  router.get('/fees', 'fees.view', ({ tenant, query }) => {
    // No silent default age: without an age the market range is not computed (unknown), and the scenario below does not need it.
    const age = query.age === undefined || query.age === '' ? null : Number(query.age); if (age != null && !Number.isFinite(age)) throw new HttpError(400, 'age must be a number');
    const rows = age == null ? [] : q.all("SELECT fee_eur, fee_type FROM transfers WHERE tenant_id=? AND position='CB' AND ABS(age_at_move-?)<=3", tenant, age);
    const disclosed = rows.filter(r => r.fee_eur).map(r => r.fee_eur).sort((a, b) => a - b);
    const wage = query.wage_eur === undefined || query.wage_eur === '' ? null : Number(query.wage_eur), years = query.years === undefined || query.years === '' ? null : Number(query.years), ceiling = query.ceiling_eur ? Number(query.ceiling_eur) : null;
    // Deal scenario (purchase or loan) from the locked brief plus any value typed in; blank stays unknown. No market fee is invented here.
    const bf = query.brief_id ? lockedBrief(tenant, query.brief_id) : null, sp = bf ? bf.spec : {}, pick = (k, alt) => (query[k] !== undefined && query[k] !== '' ? query[k] : (alt === undefined ? null : alt));
    const dealType = pick('deal_type', sp.deal_type);
    const scenario = dealType ? dealScenario({ deal_type: dealType, fee_ceiling_eur: pick('ceiling_eur', sp.budget_eur), wage_eur: pick('wage_eur'), years: pick('years', sp.contract_years), wage_ceiling_eur: pick('wage_ceiling_eur', sp.wage_ceiling_eur),
      proposed_fee_eur: pick('proposed_fee_eur', sp.proposed_fee_eur), at_ceiling: query.at_ceiling !== undefined ? query.at_ceiling : sp.at_ceiling_scenario,
      loan_fee_eur: pick('loan_fee_eur', sp.loan_fee_eur), loan_months: pick('loan_months', sp.loan_months), wage_share_pct: pick('wage_share_pct', sp.wage_share_pct) }) : null;
    const market = disclosed.length >= 10 ? { low: quantile(disclosed, 0.25), mid: quantile(disclosed, 0.5), high: quantile(disclosed, 0.75) } : null;
    return { is_synthetic: true, scenario, scenario_note: scenario ? null : 'Select purchase or loan in the brief (or here) to see the proposed fee, first-year cash and total commitment.', brief: bf ? { id: bf.id, title: bf.title, version: bf.version, lock_hash: bf.lock_hash } : null, market_range_eur: market, market_basis: { disclosed: disclosed.length, undisclosed: rows.length - disclosed.length, note: 'Undisclosed fees are excluded, so this range is biased toward disclosed deals.' },
      club_ceiling_eur: ceiling, within_ceiling: market && ceiling != null ? { low: market.low <= ceiling, mid: market.mid <= ceiling, high: market.high <= ceiling } : null,
      wage_eur_per_year: wage, wage_status: wage == null ? 'unknown (not treated as zero)' : 'user-supplied scenario',
      total_cost_eur: market && wage != null && Number.isFinite(years) && years > 0 ? { low: market.low + wage * years, mid: market.mid + wage * years, high: market.high + wage * years } : (market ? (wage == null ? 'unknown: wage not provided' : 'unknown: contract years not provided') : 'unknown') }; // no silent default contract length
  });
  // Validation Ledger
  router.post('/ledger/freeze', 'ledger.freeze', ({ tenant, user, body }) => {
    const capAll = Number(process.env.PYTHIA_CAP_LEDGER_FREEZES) || 2000, capDay = Number(process.env.PYTHIA_CAP_LEDGER_FREEZES_USER_DAY) || 100;
    if (q.get('SELECT COUNT(*) AS n FROM frozen_forecasts WHERE tenant_id=?', tenant).n >= capAll) throw new HttpError(429, 'Frozen forecast limit reached for this workspace');
    if (q.get('SELECT COUNT(*) AS n FROM audit WHERE tenant_id=? AND actor=? AND action=\'ledger.freeze\' AND ts>=?', tenant, user.id, now().slice(0, 10) + 'T00:00:00.000Z').n >= capDay) throw new HttpError(429, 'Daily freeze limit reached');
    const ts = now(); // the freeze time is also the as_of: the model sees only what was known at ts
    const f = forecast(tenant, body.brief_id ? body.target : (body.target || 'A'), body.player_id, body.club_id, { brief_id: body.brief_id, as_of: ts }); // payload records the locked brief version and the input manifest
    if (f.abstain) throw new HttpError(422, 'Cannot freeze an abstained forecast', { reasons: f.reasons });
    const payload = JSON.stringify(f), id = uid('ff'), synthetic = !!q.get('SELECT 1 AS x FROM tenants WHERE id=? AND is_synthetic=1', tenant);
    // Provenance is written with the row: a synthetic workspace freezes synthetic replay rows, any other workspace freezes real pilot rows. The author is the signed-in user.
    q.tx(() => {
      q.run('INSERT INTO frozen_forecasts VALUES(?,?,?,?,?,?,?,?,?,?,?)', id, tenant, body.brief_id || null, body.player_id, body.club_id, f.target, ts, payload, sha256(payload + ts), null, null);
      q.run('INSERT INTO ledger_provenance VALUES(?,?,?,?,?)', id, tenant, synthetic ? 'synthetic_replay' : 'real_pilot', user.id, ts);
      audit.log(tenant, user.id, 'ledger.freeze', 'player', body.player_id, { id, hash: sha256(payload + ts), origin: synthetic ? 'synthetic_replay' : 'real_pilot' });
    });
    return { id, frozen_at: ts, evidence_class: synthetic ? 'synthetic_replay' : 'real_pilot' };
  });
  router.post('/ledger/:id/outcome', 'ledger.freeze', ({ tenant, user, params, body }) => {
    const r = q.get('SELECT * FROM frozen_forecasts WHERE id=? AND tenant_id=?', params.id, tenant); if (!r) throw new HttpError(404, 'not found');
    if (r.outcome_minutes != null) throw new HttpError(409, 'Outcome already recorded');
    if (typeof body.minutes !== 'number' || !(body.minutes >= 0)) throw new HttpError(400, 'minutes must be a number >= 0');
    const source = body.source == null ? '' : String(body.source).trim(); if (source.length > 500) throw new HttpError(400, 'source is limited to 500 characters'); if (source && source.length < 8) throw new HttpError(400, 'source must describe where the outcome comes from (at least 8 characters)');
    const pv = q.get('SELECT origin FROM ledger_provenance WHERE forecast_id=? AND tenant_id=?', params.id, tenant);
    if (pv && pv.origin === 'real_pilot' && !source) throw new HttpError(400, 'source is required: name where the observed minutes come from (provider, match report or document)');
    const T = TARGETS[r.target], matures = Date.parse(r.frozen_at) + (T ? T.days : 365) * 864e5;
    if (Date.now() < matures && process.env.PYTHIA_ALLOW_EARLY_OUTCOMES !== '1') throw new HttpError(409, 'Outcome window has not elapsed yet', { matures_at: new Date(matures).toISOString() });
    q.tx(() => {
      const at = now(); q.run('UPDATE frozen_forecasts SET outcome_minutes=?, outcome_at=? WHERE id=?', body.minutes, at, params.id);
      if (source) q.run('INSERT INTO ledger_outcome_sources VALUES(?,?,?,?,?)', params.id, tenant, source, user.id, at);
      audit.log(tenant, user.id, 'ledger.outcome', 'ledger', params.id, { minutes: Number(body.minutes), source: source || null });
    });
    return { ok: true };
  });
  router.get('/ledger', 'ledger.view', ({ tenant, user }) => { const v = ledgerView(tenant); return { ...v, entries: v.rows.map(r => entryView(user, r, tenant)), rows: undefined }; });
  // Export keeps the three evidence classes in separate sections; nothing is pooled. Names follow the same pack rules as the page.
  router.get('/ledger/export', 'export', ({ tenant, user }) => {
    const v = ledgerView(tenant), sec = {};
    for (const c of S.EVIDENCE_CLASSES) sec[c] = { ...v.sections[c], entries: v.rows.filter(r => r.evidence_class === c).map(r => entryView(user, r, tenant)) };
    audit.log(tenant, user.id, 'ledger.export', 'tenant', tenant, { synthetic_replay: sec.synthetic_replay.entries.length, real_pilot: sec.real_pilot.entries.length, unknown: sec.unknown.entries.length });
    return { format: 'pythia-validation-ledger/1', tenant_id: tenant, exported_at: now(), headline: v.release.headline, release: v.release, gate: GATE, sections: sec,
      note: 'Three separate sections. Only eligible real_pilot records count toward the real-world release, each in its own target and horizon cohort. synthetic_replay rows are demonstration scores and contribute zero; unknown rows are legacy rows with no provenance record.' };
  });
  router.get('/ledger/:id', 'ledger.view', ({ tenant, user, params }) => {
    const r = ledgerRows(tenant).find(x => x.id === params.id); if (!r) throw new HttpError(404, 'not found');
    const T = TARGETS[r.target], f = Date.parse(r.frozen_at), { chk, v, br } = cutoffOf(tenant, r);
    const frz = q.get("SELECT actor FROM audit WHERE tenant_id=? AND action='ledger.freeze' AND entity_id=? AND payload LIKE ? ORDER BY seq LIMIT 1", tenant, r.player_id, `%"id":"${r.id}"%`);
    const out = q.get("SELECT actor, ts FROM audit WHERE tenant_id=? AND action='ledger.outcome' AND entity_id=? ORDER BY seq LIMIT 1", tenant, r.id);
    // Eligibility for the real release evaluated with the cutoff result of this row (any evidence class); the list evaluates the cutoff only for real pilot rows.
    const elig = S.realEligibility({ origin: r.origin, target: r.target_minutes != null ? r.target : null, horizon_days: r.horizon_days, frozen_at: r.frozen_at, brief_ctx: r.brief_ctx, cutoff_status: chk.status, frozen_by: r.frozen_by || (frz ? frz.actor : null), outcome_minutes: r.outcome_minutes, outcome_source: r.outcome_source });
    return { id: r.id, is_synthetic: r.origin !== 'real_pilot', evidence_class: r.origin, eligible_for_real_release: elig.eligible, requirements: elig.requirements, cohort: elig.cohort, player_id: ledgerPid(user, tenant, r.player_id), player_name: ledgerName(user, r), dest_club_id: r.dest_club_id, club_name: r.club_name,
      brief: r.brief_id ? { id: r.brief_id, title: br ? br.title : null, version: v ? v.version : null, status: v ? v.status : null, locked_at: v ? v.locked_at : null,
        version_note: !v ? 'unknown: no locked version found' : (Date.parse(v.locked_at) > f ? 'This version was locked after the freeze time; the ledger does not record which version was current at freeze.' : null) } : null,
      frozen_at: r.frozen_at, frozen_by: r.frozen_by || (frz ? frz.actor : null), frozen_by_source: r.frozen_by ? 'provenance record' : (frz ? 'audit log (legacy)' : null), hash: r.hash, target: r.target, target_label: r.target_label, target_minutes: r.target_minutes, horizon_days: r.horizon_days,
      predicted: r.predicted, interval: r.interval, width: r.width, interval_level: GATE.nominal, p_model: r.p_model, p_baseline: r.p_baseline, baseline_label: r.baseline_label,
      baseline_interval: r.baseline_interval, leaves_question_open: r.leaves_question_open, interval_score_model: r.interval_score_model, interval_score_baseline: r.interval_score_baseline,
      outcome_minutes: r.outcome_minutes, outcome_at: r.outcome_at, hit: r.outcome_minutes == null ? null : (r.outcome_minutes >= r.target_minutes ? 1 : 0),
      brier_model_term: r.outcome_minutes == null ? null : +((r.p_model - (r.outcome_minutes >= r.target_minutes ? 1 : 0)) ** 2).toFixed(6),
      brier_baseline_term: r.outcome_minutes == null ? null : +((r.p_baseline - (r.outcome_minutes >= r.target_minutes ? 1 : 0)) ** 2).toFixed(6),
      outcome_source: r.outcome_minutes == null ? null : (r.outcome_source ? { kind: 'recorded_source', source: r.outcome_source, actor: r.outcome_source_by, at: out ? out.ts : r.outcome_at } : out ? { kind: 'manual_entry', actor: out.actor, at: out.ts, note: 'Entered by a user without a stated source.' } : { kind: 'unrecorded', note: r.origin === 'synthetic_replay' ? 'No audit entry for this outcome (synthetic seed rows are generated, not observed).' : 'No audit entry and no stated source for this outcome (unknown, not guessed).' }),
      training: { used: r.trained_on, eligible_at_freeze: r.eligible_at_freeze }, information_cutoff: { ...chk, label: chk.status === 'proven' ? 'Proven: inputs verified against the stored manifest' : (chk.status === 'unproven' ? 'Unproven: frozen before input manifests existed' : 'Violated: the stored inputs do not support the freeze date'), label_el: chk.status === 'proven' ? 'Αποδεδειγμένο: οι είσοδοι επαληθεύονται με το αποθηκευμένο μανιφέστο' : (chk.status === 'unproven' ? 'Μη αποδεδειγμένο: δεσμεύτηκε πριν υπάρξουν μανιφέστα εισόδων' : 'Παραβίαση: οι αποθηκευμένες είσοδοι δεν στηρίζουν την ημερομηνία δέσμευσης'), manifest: r.manifest ? { as_of: r.manifest.as_of, training: r.manifest.training, seasons: r.manifest.seasons } : null }, horizon_note: T ? null : 'unknown target' };
  });
}
module.exports = { register, ledgerSummary, forecast, buildModel, trainingRows, lockedBrief, translation, GATE };
