'use strict';
// Decision Room (module 77). Seven RULE-BASED seats review one recruitment decision using real workspace data; a Chair combines them with
// documented rules into a verdict that WAITS for human approval. No language model is involved anywhere: every number is computed here.
// Reads other modules' tables read-only and defensively: a missing table or row is reported as "not available" (a missing item), never as zero.
const { q, migrate } = require('../lib/db'); const { uid, now, sha256, HttpError, quantile } = require('../lib/util');
const audit = require('../lib/audit'); const auth = require('../lib/auth');
const { TARGETS } = require('./10_briefs'); const fc = require('./30_forecast'); const succ = require('./71_succession'); const avail = require('./72_availability');
const S = require('../lib/stats');

migrate('decisionroom_001', `
CREATE TABLE dr_sessions (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, brief_id TEXT, player_id TEXT NOT NULL, club_id TEXT NOT NULL, created_by TEXT NOT NULL, created_by_role TEXT NOT NULL, created_at TEXT NOT NULL, is_synthetic INTEGER NOT NULL DEFAULT 0, input_hash TEXT NOT NULL);
CREATE INDEX dr_sessions_t ON dr_sessions(tenant_id, created_at);
CREATE TABLE dr_seat_reports (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, tenant_id TEXT NOT NULL, seat TEXT NOT NULL, stance TEXT NOT NULL, report TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX dr_seat_s ON dr_seat_reports(session_id);
CREATE TABLE dr_verdicts (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, tenant_id TEXT NOT NULL, seq INTEGER NOT NULL, status TEXT NOT NULL, recommendation TEXT NOT NULL, final_recommendation TEXT, reasons TEXT NOT NULL, conditions TEXT NOT NULL, unresolved TEXT NOT NULL, confidence_note TEXT NOT NULL, rules_fired TEXT NOT NULL, decided_by TEXT, decided_by_role TEXT, decided_at TEXT, decision_reason TEXT, created_at TEXT NOT NULL, UNIQUE(session_id, seq));
`);

const SEATS = ['scouting', 'data', 'forecast', 'finance', 'rights', 'squad', 'medical'];
const SEAT_NAMES = { scouting: 'Scouting', data: 'Data', forecast: 'Forecast', finance: 'Finance', rights: 'Rights', squad: 'Squad', medical: 'Medical-availability' };
const STANCES = ['support', 'concern', 'block', 'abstain'];
const RECS = ['proceed', 'proceed_with_conditions', 'hold', 'do_not_proceed'];
// Thresholds are "proposed for our product", not fitted values. They are shown to the user with each finding.
const TH = { spread_arbitrate: 15, mean_support: 55, min_minutes: 900, thin_minutes: 450, metric_complete_ok: 0.6, fee_rows_min: 10, fee_age_band: 3, contract_soon_months: 12, stale_days: 14, substantive_min: 4 };
const METRICS = ['m_prog_passes', 'm_aerials_won', 'm_def_actions', 'm_final_third_passes', 'm_av90'];
const RULES = [
  { id: 'R1', text: 'Any seat with stance "block" gives do_not_proceed. Only a human with decision.write can override, with a recorded reason.' },
  { id: 'R2', text: `Fewer than ${TH.substantive_min} of the 7 seats gave a substantive stance (support, concern or block) gives hold: not enough evidence to decide.` },
  { id: 'R3', text: 'Two or more seats with stance "concern" gives hold.' },
  { id: 'R4', text: 'Exactly one "concern" gives proceed_with_conditions.' },
  { id: 'R5', text: 'No concern, but at least one unresolved (missing) item gives proceed_with_conditions.' },
  { id: 'R6', text: 'Every substantive seat supports and nothing is unresolved gives proceed.' },
];

const tbl = (name) => !!q.get("SELECT 1 AS x FROM sqlite_master WHERE type='table' AND name=?", name);
const eur = (n) => '€' + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
const ageOf = (dob) => (Date.now() - new Date(dob).getTime()) / 3.15576e10;
const F = (text, evidence_ref, evidence_label, flag) => ({ text, evidence_ref, evidence_label, ...(flag ? { flag } : {}) });
const NA = (what) => `Not available: ${what}`;
function report(seat, stance, findings, missing, data) { return { seat, name: SEAT_NAMES[seat], stance, findings, missing, data: data || {} }; }
const synLabel = (ctx, base) => (ctx.synthetic ? `${base} (synthetic demo data)` : base);

// ---------------------------------------------------------------- seats
function scouting(ctx) {
  const missing = [], findings = [];
  if (!tbl('scouts_scores')) return report('scouting', 'abstain', [], [NA('scouting tables')]);
  if (!ctx.brief) return report('scouting', 'abstain', [F('No brief is attached, so independent scores cannot be looked up (scores are stored per brief).', 'briefs', 'unknown')], ['No brief selected']);
  if (ctx.brief.status !== 'locked') missing.push(`Brief is not locked (version ${ctx.brief.version}, status ${ctx.brief.status})`);
  const rows = q.all('SELECT score, scout_id FROM scouts_scores WHERE tenant_id=? AND brief_id=? AND player_id=? ORDER BY scout_id', ctx.tenant, ctx.brief.id, ctx.player.id);
  const ref = `scouts_scores:${ctx.brief.id}:${ctx.player.id}`;
  if (!rows.length) return report('scouting', 'abstain', [F('No independent scout score has been submitted for this player on this brief.', ref, 'unknown')], ['Independent scout scores (none submitted)', ...missing]);
  const sc = rows.map(r => r.score), mean = S.mean(sc), spread = Math.max(...sc) - Math.min(...sc);
  const data = { n_scores: rows.length, mean: +mean.toFixed(1), spread: rows.length > 1 ? +spread.toFixed(1) : null };
  findings.push(F(`${rows.length} independent score${rows.length > 1 ? 's' : ''} submitted: ${sc.join(', ')}. Mean ${mean.toFixed(1)} of 100.`, ref, synLabel(ctx, 'club-confirmed')));
  let stance = mean >= TH.mean_support ? 'support' : 'concern';
  findings[0].flag = stance;
  findings.push(F(`Mean ${mean.toFixed(1)} is ${mean >= TH.mean_support ? 'at or above' : 'below'} the working threshold of ${TH.mean_support} (proposed for our product, not a fitted value).`, ref, 'proposed for our product'));
  if (rows.length < 2) { findings.push(F('Only one scout has scored: the spread between independent scouts cannot be computed.', ref, 'unknown', 'concern')); missing.push('A second independent scout score'); stance = 'concern'; }
  else {
    findings.push(F(`Spread between highest and lowest score: ${spread.toFixed(1)} points (arbitration trigger ${TH.spread_arbitrate}).`, ref, synLabel(ctx, 'club-confirmed')));
    const ar = tbl('arbitration') ? q.get('SELECT * FROM arbitration WHERE tenant_id=? AND brief_id=? AND player_id=? ORDER BY ts DESC, rowid DESC LIMIT 1', ctx.tenant, ctx.brief.id, ctx.player.id) : null;
    if (ar && ar.resolution == null) { findings.push(F(`Arbitration is OPEN (spread ${ar.spread.toFixed(1)}): scouts disagree and no resolution is recorded.`, `arbitration:${ar.id}`, synLabel(ctx, 'club-confirmed'), 'concern')); missing.push('Arbitration resolution'); stance = 'concern'; data.arbitration = 'open'; }
    else if (ar) { findings.push(F(`Arbitration resolved: "${ar.resolution}" (by ${ar.resolver || 'unrecorded'}).`, `arbitration:${ar.id}`, synLabel(ctx, 'club-confirmed'))); data.arbitration = 'resolved'; }
    else if (spread >= TH.spread_arbitrate) { findings.push(F('Spread is above the arbitration trigger but no arbitration record exists.', ref, 'unknown', 'concern')); missing.push('Arbitration record'); stance = 'concern'; }
    else data.arbitration = 'not needed';
  }
  return report('scouting', stance, findings, missing, data);
}

function dataSeat(ctx) {
  const findings = [], missing = [];
  if (!tbl('player_seasons')) return report('data', 'abstain', [], [NA('player_seasons table')]);
  const seasons = q.all('SELECT * FROM player_seasons WHERE tenant_id=? AND player_id=? ORDER BY season DESC', ctx.tenant, ctx.player.id);
  let block = false;
  if (tbl('identity_queue')) {
    const held = q.all("SELECT * FROM identity_queue WHERE tenant_id=? AND status='held'", ctx.tenant).filter(h => h.candidate_player_id === ctx.player.id || (norm(h.raw_name) === norm(ctx.player.name) && (!h.raw_dob || h.raw_dob === ctx.player.dob)));
    if (held.length) { block = true; findings.push(F(`${held.length} incoming record(s) matching this player are HELD in the identity queue (unmatched or ambiguous). Their data cannot be trusted as this player's until resolved.`, `identity_queue:${held.map(h => h.id).join(',')}`, 'club-confirmed', 'block')); missing.push('Identity resolution for held records'); }
    else findings.push(F('No held identity records for this player.', 'identity_queue', 'club-confirmed'));
  } else missing.push(NA('identity queue'));
  if (!seasons.length) { findings.push(F('No season minutes on file for this player.', `player_seasons:${ctx.player.id}`, 'unknown')); missing.push('Season minutes and metrics (none on file)'); return report('data', block ? 'block' : 'abstain', findings, missing); }
  const s = seasons[0], ref = `player_seasons:${ctx.player.id}:${s.season}`, lab = synLabel(ctx, 'unknown');
  const known = METRICS.filter(m => s[m] != null), comp = known.length / METRICS.length;
  const data = { season: s.season, minutes: s.minutes, metrics_known: known.length, metrics_total: METRICS.length, completeness: +comp.toFixed(2), seasons_on_file: seasons.length };
  let concern = false;
  findings.push(F(`Latest season ${s.season}: ${s.minutes} minutes played (adequate-sample line ${TH.min_minutes}, thin below ${TH.thin_minutes}; proposed for our product).`, ref, lab, s.minutes < TH.min_minutes ? 'concern' : 'support'));
  if (s.minutes < TH.min_minutes) concern = true;
  findings.push(F(`Metric completeness: ${known.length} of ${METRICS.length} role metrics present (${Math.round(comp * 100)}%). Absent metrics are unknown, not zero.`, ref, lab, comp < TH.metric_complete_ok ? 'concern' : 'support'));
  if (comp < TH.metric_complete_ok) concern = true;
  const absent = METRICS.filter(m => s[m] == null); if (absent.length) missing.push(`Metrics absent in ${s.season}: ${absent.map(m => m.replace(/^m_/, '')).join(', ')}`);
  if (seasons.length < 2) missing.push('A second season of data for stability'); else findings.push(F(`${seasons.length} seasons on file (${seasons.map(x => x.season).join(', ')}).`, `player_seasons:${ctx.player.id}`, lab));
  return report('data', block ? 'block' : concern ? 'concern' : 'support', findings, missing, data);
}

// Ledger release gate, recomputed from frozen_forecasts with the same GATE the Validation Ledger uses.
function ledgerGate(tenant) {
  if (!tbl('frozen_forecasts')) return null;
  const rows = q.all('SELECT * FROM frozen_forecasts WHERE tenant_id=?', tenant), done = rows.filter(r => r.outcome_minutes != null), clubs = new Set(done.map(r => r.dest_club_id)).size, G = fc.GATE;
  const gate_met = done.length >= G.min_matured && clubs >= G.min_dest_clubs; let releasable = false, scores = null;
  if (gate_met) {
    const pl = (r) => JSON.parse(r.payload), hit = (r) => (r.outcome_minutes >= TARGETS[r.target].minutes ? 1 : 0);
    const brier = (k) => S.mean(done.map(r => (pl(r)[k] - hit(r)) ** 2));
    const cov = S.mean(done.map(r => { const p = pl(r); return r.outcome_minutes >= p.interval_90[0] && r.outcome_minutes <= p.interval_90[1] ? 1 : 0; }));
    scores = { brier_model: +brier('p_success').toFixed(4), brier_baseline: +brier('baseline_p_success').toFixed(4), interval_coverage: +cov.toFixed(3) };
    releasable = cov >= G.coverage_lo && cov <= G.coverage_hi && scores.brier_model < scores.brier_baseline;
  }
  return { frozen: rows.length, matured: done.length, destination_clubs: clubs, gate_met, releasable, scores, need: `${G.min_matured} matured outcomes across ${G.min_dest_clubs} destination clubs` };
}

function forecastSeat(ctx) {
  const findings = [], missing = [];
  const tkey = ctx.brief && ctx.brief.spec.success_target;
  const gate = ledgerGate(ctx.tenant);
  if (!ctx.brief) missing.push('Brief with a success target (none selected)'); else if (!TARGETS[tkey]) missing.push('Success target in the brief (A or B) is not set');
  if (!TARGETS[tkey]) return report('forecast', 'abstain', [F('A forecast needs a success target from the brief; none is available.', 'briefs', 'unknown')], missing, { ledger: gate });
  let f; try { f = fc.forecast(ctx.tenant, tkey, ctx.player.id, ctx.club.id); } catch (e) { return report('forecast', 'abstain', [F(`Forecast could not run: ${e.message}`, 'forecast', 'unknown')], [NA('forecast')], { ledger: gate }); }
  const ref = `forecast:${ctx.player.id}:${ctx.club.id}:${tkey}`;
  if (f.abstain) { f.reasons.forEach(r => { findings.push(F(`Model abstains: ${r}.`, ref, 'proposed for our product')); missing.push(`Forecast unavailable: ${r}`); }); return report('forecast', 'abstain', findings, missing, { abstain: true, reasons: f.reasons, ledger: gate }); }
  const [lo, hi] = f.interval_90, width = hi - lo, T = TARGETS[tkey].minutes;
  const data = { target: tkey, predicted_minutes: f.predicted_minutes, interval_90: f.interval_90, interval_width: width, target_minutes: T, p_success: f.p_success, baseline_p_success: f.baseline_p_success, beats_baseline_on_calibration: f.beats_baseline_on_calibration, ledger: gate };
  findings.push(F(`Predicted minutes ${f.predicted_minutes} (90% interval ${lo} to ${hi}, width ${width}) against the target of ${T} (${f.target_label}).`, ref, 'proposed for our product'));
  const wide = width >= T; findings.push(F(`Interval width is ${(width / T).toFixed(2)} times the target minutes${wide ? ': the forecast is too wide to separate success from failure' : ''}.`, ref, 'proposed for our product', wide ? 'concern' : undefined));
  findings.push(F(`P(success) ${f.p_success.toFixed(3)} vs ${f.baseline_p_success.toFixed(3)} for the baseline "${f.baseline}". Model ${f.beats_baseline_on_calibration ? 'beats' : 'does NOT beat'} the baseline on calibration error (MAE ${f.mae_model} vs ${f.mae_baseline} minutes).`, ref, 'proposed for our product', f.beats_baseline_on_calibration ? undefined : 'concern'));
  findings.push(F(f.label, ref, 'proposed for our product'));
  let rel = false;
  if (!gate) { missing.push(NA('validation ledger')); }
  else if (!gate.releasable) { findings.push(F(`Release gate NOT met: ${gate.matured} matured outcome(s) across ${gate.destination_clubs} destination club(s); need ${gate.need}${gate.gate_met ? ' plus coverage and Brier checks' : ''}. The forecast is preliminary and not validated for decisions.`, 'ledger:frozen_forecasts', 'proposed for our product', 'concern')); missing.push('Validation ledger release gate'); }
  else { rel = true; findings.push(F(`Release gate met: ${gate.matured} matured outcomes, coverage ${gate.scores.interval_coverage}, Brier model ${gate.scores.brier_model} vs baseline ${gate.scores.brier_baseline}.`, 'ledger:frozen_forecasts', 'proposed for our product', 'support')); }
  if (ctx.synthetic) findings.push(F(f.note, ref, 'unknown'));
  const concern = findings.some(x => x.flag === 'concern');
  return report('forecast', concern ? 'concern' : rel && f.p_success >= 0.5 ? 'support' : 'concern', findings, missing, data);
}

function financeSeat(ctx) {
  const findings = [], missing = [], spec = ctx.brief ? ctx.brief.spec : null, p = ctx.player;
  const budget = spec ? spec.budget_eur : null, wceil = spec ? spec.wage_ceiling_eur : null;
  const rows = q.all('SELECT fee_eur FROM transfers WHERE tenant_id=? AND position=? AND ABS(age_at_move-?)<=?', ctx.tenant, p.position, ageOf(p.dob), TH.fee_age_band);
  const disclosed = rows.filter(r => r.fee_eur).map(r => r.fee_eur).sort((a, b) => a - b);
  const market = disclosed.length >= TH.fee_rows_min ? { low: quantile(disclosed, 0.25), mid: quantile(disclosed, 0.5), high: quantile(disclosed, 0.75) } : null;
  const data = { market_range_eur: market, disclosed: disclosed.length, undisclosed: rows.length - disclosed.length, club_ceiling_eur: budget, wage_eur: p.wage_eur, wage_ceiling_eur: wceil };
  const ref = `transfers:${p.position}:age${Math.round(ageOf(p.dob))}`; let stance = 'abstain';
  if (!market) { findings.push(F(`Only ${disclosed.length} disclosed comparable fee(s) (need ${TH.fee_rows_min}): no fee range is computed.`, ref, 'unknown')); missing.push('Fee range (too few disclosed comparable transfers)'); }
  else {
    findings.push(F(`Comparable fee range (25th / 50th / 75th percentile of ${disclosed.length} disclosed ${p.position} moves at age ±${TH.fee_age_band}): ${eur(market.low)} / ${eur(market.mid)} / ${eur(market.high)}. ${rows.length - disclosed.length} undisclosed fees are excluded, which biases the range toward disclosed deals.`, ref, synLabel(ctx, 'unknown')));
    if (budget == null) { findings.push(F('The brief has no club ceiling (budget_eur): the range cannot be checked against it.', 'briefs', 'unknown')); missing.push('Club fee ceiling in the brief'); }
    else if (market.low > budget) { stance = 'block'; findings.push(F(`Even the low end of the range (${eur(market.low)}) is above the club ceiling of ${eur(budget)}.`, 'briefs:budget_eur', synLabel(ctx, 'club-confirmed'), 'block')); }
    else if (market.high <= budget) { stance = 'support'; findings.push(F(`The whole range (up to ${eur(market.high)}) sits within the club ceiling of ${eur(budget)}.`, 'briefs:budget_eur', synLabel(ctx, 'club-confirmed'), 'support')); }
    else { stance = 'concern'; findings.push(F(`The range straddles the club ceiling of ${eur(budget)}: low ${eur(market.low)} fits, high ${eur(market.high)} does not.`, 'briefs:budget_eur', synLabel(ctx, 'club-confirmed'), 'concern')); }
  }
  if (p.wage_eur == null) { findings.push(F('Player wage is UNKNOWN. It stays unknown; it is not treated as zero and no total cost is computed.', `players:${p.id}`, 'unknown')); missing.push('Player wage (unknown)'); data.total_cost = 'unknown'; }
  else if (wceil != null) {
    const over = p.wage_eur > wceil; findings.push(F(`Wage ${eur(p.wage_eur)} per year (${p.wage_status}) is ${over ? 'ABOVE' : 'within'} the brief wage ceiling of ${eur(wceil)}.`, `players:${p.id}`, p.wage_status === 'estimate' ? 'research-method' : 'unknown', over ? 'concern' : 'support'));
    if (over && stance !== 'block') stance = 'concern';
  } else { findings.push(F(`Wage ${eur(p.wage_eur)} per year (${p.wage_status}); the brief sets no wage ceiling to compare it with.`, `players:${p.id}`, 'unknown')); missing.push('Wage ceiling in the brief'); }
  if (p.wage_eur != null && wceil == null && stance === 'support') { /* stays support: wage ceiling is an unresolved item */ }
  return report('finance', stance, findings, missing, data);
}

function rightsSeat(ctx) {
  if (!tbl('sources')) return report('rights', 'abstain', [], [NA('sources register')]);
  const ids = q.all('SELECT DISTINCT source_id FROM player_seasons WHERE tenant_id=? AND player_id=? AND source_id IS NOT NULL', ctx.tenant, ctx.player.id).map(r => r.source_id);
  if (!ids.length) return report('rights', 'abstain', [F('No data source is recorded behind this player\'s season rows, so licence and exportability cannot be checked.', `player_seasons:${ctx.player.id}`, 'unknown')], ['Source of the player data (none recorded)']);
  const findings = [], missing = []; let stance = 'support'; const data = { sources: [] };
  for (const id of ids) {
    const s = q.get('SELECT * FROM sources WHERE id=? AND tenant_id=?', id, ctx.tenant), ref = `sources:${id}`;
    if (!s) { findings.push(F(`Source ${id} is not in the rights register.`, ref, 'unknown', 'concern')); missing.push(`Register entry for source ${id}`); stance = stance === 'block' ? 'block' : 'concern'; continue; }
    const synthetic = /^n\/a/i.test(s.commercial_use) || s.kind === 'synthetic', cu = ({ permitted: 'yes', prohibited: 'no', restricted: 'restricted', 'by-contract': 'restricted' })[String(s.commercial_use).toLowerCase()] || String(s.commercial_use).toLowerCase();
    data.sources.push({ id, name: s.name, licence: s.licence_type, commercial_use: s.commercial_use, export_allowed: !!s.export_allowed });
    if (synthetic) { findings.push(F(`${s.name}: synthetic demo data, no real licence applies. Nothing here may be presented as real data.`, ref, 'unknown')); continue; }
    if (cu === 'no') { stance = 'block'; findings.push(F(`${s.name}: commercial use is NOT permitted by the licence (${s.licence_type}). A decision recommendation built on it is a rights breach risk.`, ref, 'vendor-described', 'block')); }
    else if (cu === 'unknown' || !s.export_allowed) {
      if (stance !== 'block') stance = 'concern';
      findings.push(F(`${s.name}: ${cu === 'unknown' ? 'commercial-use terms are unknown' : cu === 'restricted' ? 'commercial use is restricted or only by contract' : 'commercial use allowed'}; export ${s.export_allowed ? 'allowed' : 'NOT allowed (unknown terms default to restricted)'}. ${s.renewal_date ? `Licence renewal ${s.renewal_date}.` : ''}`.trim(), ref, 'unknown', 'concern'));
      missing.push(`Licence terms / export rights for ${s.name}`);
    } else findings.push(F(`${s.name}: licence ${s.licence_type}, commercial use ${s.commercial_use}, export allowed.`, ref, s.kind === 'club-owned' ? 'club-confirmed' : 'vendor-described', 'support'));
  }
  return report('rights', stance, findings, missing, data);
}

function squadSeat(ctx) {
  const findings = [], missing = [], p = ctx.player;
  const set = tbl('succ_settings') ? q.get('SELECT * FROM succ_settings WHERE tenant_id=? AND club_id=?', ctx.tenant, ctx.club.id) : null;
  if (!tbl('succ_settings')) return report('squad', 'abstain', [], [NA('squad succession tables')]);
  const data = { position: p.position, club_id: ctx.club.id }; let stance = 'abstain';
  if (!set) { findings.push(F(`No squad settings exist for ${ctx.club.name}: the succession model only covers a club whose squad has been entered.`, `succ_settings:${ctx.club.id}`, 'unknown')); missing.push(`Squad depth data for ${ctx.club.name} (not available)`); }
  else {
    const min = JSON.parse(set.min_depth)[p.position], squad = q.all('SELECT id,contract_end FROM players WHERE tenant_id=? AND club_id=? AND position=?', ctx.tenant, ctx.club.id, p.position);
    if (min == null) { findings.push(F(`No minimum depth is set for ${p.position}.`, `succ_settings:${ctx.club.id}`, 'unknown')); missing.push(`Minimum depth for ${p.position}`); }
    else if (!squad.length) { findings.push(F(`No ${p.position} players on file for ${ctx.club.name}: depth cannot be computed (not zero).`, `players:${ctx.club.id}`, 'unknown')); missing.push(`${p.position} squad list for ${ctx.club.name}`); }
    else {
      const cy = Number(succ.seasonOfDate(new Date().toISOString().slice(0, 10)).slice(0, 4)), nextEnd = `${cy + 1}-06-30`;
      const unknownC = squad.filter(x => !x.contract_end).length, next = squad.filter(x => x.contract_end && x.contract_end > nextEnd).length;
      Object.assign(data, { depth_now: squad.length, depth_next_season: next, min_required: min, contract_unknown: unknownC });
      findings.push(F(`${ctx.club.name} has ${squad.length} ${p.position} on file; ${next} are under contract beyond 30 Jun ${cy + 1}. Minimum depth is ${min}.${unknownC ? ` ${unknownC} contract end date(s) unknown and not counted.` : ''}`, `succ_settings:${ctx.club.id}`, synLabel(ctx, 'proposed for our product')));
      if (unknownC) missing.push(`${unknownC} ${p.position} contract end date(s) unknown`);
      if (next < min) { stance = 'support'; findings.push(F(`Next-season depth ${next} is below the minimum ${min} (shortfall ${min - next}): a signing fills a flagged gap.`, `succ_settings:${ctx.club.id}`, 'proposed for our product', 'support')); }
      else if (next > min) { stance = 'concern'; findings.push(F(`Next-season depth ${next} already exceeds the minimum ${min}: no depth need is shown for ${p.position}.`, `succ_settings:${ctx.club.id}`, 'proposed for our product', 'concern')); }
      else { stance = 'support'; findings.push(F(`Next-season depth ${next} equals the minimum ${min}: no cover if one leaves.`, `succ_settings:${ctx.club.id}`, 'proposed for our product', 'support')); }
    }
  }
  if (!p.contract_end) { findings.push(F('Target player contract end is unknown.', `players:${p.id}`, 'unknown')); missing.push('Target player contract end date'); }
  else {
    const months = (new Date(p.contract_end).getTime() - Date.now()) / 2.6298e9; data.contract_months_left = +months.toFixed(1);
    findings.push(F(`Target player contract ends ${p.contract_end} (${months < 0 ? 'already lapsed' : months.toFixed(1) + ' months left'}).${months >= 0 && months <= TH.contract_soon_months ? ` Within ${TH.contract_soon_months} months: timing may affect the fee (no effect is quantified here).` : ''}`, `players:${p.id}`, synLabel(ctx, 'unknown')));
  }
  return report('squad', stance, findings, missing, data);
}

function medicalSeat(ctx) {
  const note = 'Club-approved availability status only. No diagnosis, body part or injury prediction is read or shown.';
  if (!tbl('availability_log')) return report('medical', 'abstain', [F(note, 'availability_log', 'unknown')], [NA('availability tables')]);
  const p = ctx.player, own = p.club_id && q.get('SELECT 1 AS x FROM succ_settings WHERE tenant_id=? AND club_id=?', ctx.tenant, p.club_id);
  if (!own) return report('medical', 'abstain', [F(note, 'availability_log', 'unknown'), F('Club-approved statuses exist only for the club\'s own squad. This player is external, so no status is available. Observed participation is not built.', `players:${p.id}`, 'unknown')], ['Club-approved availability status (not available for external players)']);
  const cur = avail.current(ctx.tenant, p.id);
  if (!cur) return report('medical', 'abstain', [F(note, 'availability_log', 'unknown'), F('No club-approved status has been entered for this player yet (shown as Unknown, never assumed available).', `availability_log:${p.id}`, 'unknown')], ['Club-approved availability status (not yet entered)']);
  const days = Math.floor((Date.now() - new Date(cur.entered_at).getTime()) / 864e5), stale = cur.status !== 'unknown' && days > TH.stale_days, ref = `availability_log:${p.id}`;
  const window = cur.window_to ? ` until ${cur.window_to}` : cur.status === 'injured' || cur.status === 'suspended' ? ' (end date unknown)' : '';
  const findings = [F(note, ref, 'club-confirmed (synthetic sample entries)'), F(`Current status: ${cur.status}${window}. Entered ${days} day(s) ago by ${cur.entered_by_role}, source ${cur.source_label}.`, ref, 'club-confirmed (synthetic sample entries)', cur.status === 'available' ? 'support' : ['doubtful', 'injured', 'suspended'].includes(cur.status) ? 'concern' : undefined)];
  const missing = []; if (stale) { findings.push(F(`Status is stale (${days} days, limit ${TH.stale_days}).`, ref, 'unknown')); missing.push('Fresh club-approved availability status'); }
  const stance = cur.status === 'unknown' ? 'abstain' : cur.status === 'available' ? (stale ? 'concern' : 'support') : 'concern';
  if (cur.status === 'unknown') missing.push('Club-approved availability status (recorded as unknown)');
  return report('medical', stance, findings, missing, { status: cur.status, window_to: cur.window_to, age_days: days });
}

const SEAT_FN = { scouting, data: dataSeat, forecast: forecastSeat, finance: financeSeat, rights: rightsSeat, squad: squadSeat, medical: medicalSeat };

// ---------------------------------------------------------------- chair (pure: no DB access, so it is unit-testable)
function chair(reports, ctx) {
  const by = Object.fromEntries(reports.map(r => [r.seat, r]));
  const blocks = reports.filter(r => r.stance === 'block'), concerns = reports.filter(r => r.stance === 'concern');
  const substantive = reports.filter(r => r.stance !== 'abstain').length;
  const flagged = (r, flag) => r.findings.filter(f => f.flag === flag).map(f => f.text);
  const unresolved = reports.flatMap(r => r.missing.map(m => `${r.name}: ${m}`));
  let recommendation, fired;
  if (blocks.length) { recommendation = 'do_not_proceed'; fired = 'R1'; }
  else if (substantive < TH.substantive_min) { recommendation = 'hold'; fired = 'R2'; }
  else if (concerns.length >= 2) { recommendation = 'hold'; fired = 'R3'; }
  else if (concerns.length === 1) { recommendation = 'proceed_with_conditions'; fired = 'R4'; }
  else if (unresolved.length) { recommendation = 'proceed_with_conditions'; fired = 'R5'; }
  else { recommendation = 'proceed'; fired = 'R6'; }
  const reasons = [`Rule ${fired}: ${RULES.find(r => r.id === fired).text}`];
  blocks.forEach(r => (flagged(r, 'block').length ? flagged(r, 'block') : [`${r.name} blocks.`]).forEach(t => reasons.push(`${r.name} (block): ${t}`)));
  concerns.forEach(r => (flagged(r, 'concern').length ? flagged(r, 'concern') : [`${r.name} raises a concern.`]).forEach(t => reasons.push(`${r.name} (concern): ${t}`)));
  if (fired === 'R2') reasons.push(`Only ${substantive} of ${reports.length} seats had enough data to take a stance: ${reports.filter(r => r.stance === 'abstain').map(r => r.name).join(', ')} abstained.`);
  reports.filter(r => r.stance === 'support').forEach(r => reasons.push(`${r.name} supports.`));
  const conditions = [];
  blocks.forEach(r => flagged(r, 'block').forEach(t => conditions.push(`Clear before any approach: ${t}`)));
  concerns.forEach(r => flagged(r, 'concern').forEach(t => conditions.push(`Address (${r.name}): ${t}`)));
  if (recommendation !== 'proceed') unresolved.forEach(u => conditions.push(`Supply or resolve: ${u}`));
  const g = by.forecast && by.forecast.data && by.forecast.data.ledger;
  const confidence_note = [`${substantive} of ${reports.length} seats gave a substantive stance; ${unresolved.length} item(s) unresolved.`,
    g ? `Validation ledger: ${g.matured} matured outcome(s) across ${g.destination_clubs} destination club(s); release gate ${g.releasable ? 'met' : 'NOT met'}.` : 'Validation ledger: not available.',
    ctx && ctx.synthetic ? 'All inputs are synthetic demo data: this verdict says nothing about real players.' : 'Inputs are workspace data; their evidence labels are shown per finding.',
    'Rule-based seats, not an AI model. Thresholds are proposed for our product, not fitted or validated.'].join(' ');
  return { recommendation, reasons, conditions, unresolved, confidence_note, rules_fired: [fired], substantive, counts: { support: reports.filter(r => r.stance === 'support').length, concern: concerns.length, block: blocks.length, abstain: reports.length - substantive } };
}

// ---------------------------------------------------------------- persistence
function loadBrief(tenant, id) {
  const b = q.get('SELECT * FROM briefs WHERE id=? AND tenant_id=?', id, tenant); if (!b) throw new HttpError(404, 'Brief not found');
  const v = q.get('SELECT * FROM brief_versions WHERE brief_id=? AND tenant_id=? ORDER BY version DESC LIMIT 1', id, tenant);
  return { id: b.id, title: b.title, version: v.version, status: v.status, spec: JSON.parse(v.spec) };
}
function runSession(tenant, user, { brief_id, player_id, club_id }) {
  const player = q.get('SELECT * FROM players WHERE id=? AND tenant_id=?', player_id, tenant); if (!player) throw new HttpError(404, 'Player not found');
  const brief = brief_id ? loadBrief(tenant, brief_id) : null;
  succ.ensureSeed(); avail.ensureSeed();
  const clubId = club_id || succ.squadClub(tenant), club = q.get('SELECT * FROM clubs WHERE id=? AND tenant_id=?', clubId, tenant); if (!club) throw new HttpError(404, 'Club not found');
  const t = q.get('SELECT is_synthetic FROM tenants WHERE id=?', tenant), ctx = { tenant, player, club, brief, synthetic: !!(t && t.is_synthetic) };
  const reports = SEATS.map(s => SEAT_FN[s](ctx)); const verdict = chair(reports, ctx);
  const id = uid('drs'), ts = now(), vid = uid('drv'), input_hash = sha256({ player: player.id, club: club.id, brief, reports });
  q.tx(() => {
    q.run('INSERT INTO dr_sessions VALUES(?,?,?,?,?,?,?,?,?,?)', id, tenant, brief ? brief.id : null, player.id, club.id, user.id, user.role, ts, ctx.synthetic ? 1 : 0, input_hash);
    reports.forEach(r => q.run('INSERT INTO dr_seat_reports VALUES(?,?,?,?,?,?,?)', uid('drr'), id, tenant, r.seat, r.stance, JSON.stringify(r), ts));
    q.run('INSERT INTO dr_verdicts VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', vid, id, tenant, 1, 'awaiting_approval', verdict.recommendation, null, JSON.stringify(verdict.reasons), JSON.stringify(verdict.conditions), JSON.stringify(verdict.unresolved), verdict.confidence_note, JSON.stringify(verdict.rules_fired), null, null, null, null, ts);
    audit.log(tenant, user.id, 'decisionroom.run', 'player', player.id, { session: id, brief: brief ? brief.id : null, club: club.id, recommendation: verdict.recommendation, rule: verdict.rules_fired[0], status: 'awaiting_approval', input_hash });
  });
  return id;
}
const vrow = (r) => ({ id: r.id, seq: r.seq, status: r.status, recommendation: r.recommendation, final_recommendation: r.final_recommendation, reasons: JSON.parse(r.reasons), conditions: JSON.parse(r.conditions), unresolved: JSON.parse(r.unresolved), confidence_note: r.confidence_note, rules_fired: JSON.parse(r.rules_fired), decided_by: r.decided_by, decided_by_role: r.decided_by_role, decided_at: r.decided_at, decision_reason: r.decision_reason, created_at: r.created_at });
function must(tenant, id) { const s = q.get('SELECT * FROM dr_sessions WHERE id=? AND tenant_id=?', id, tenant); if (!s) throw new HttpError(404, 'Session not found'); return s; }
function summary(s) {
  const cur = q.get('SELECT * FROM dr_verdicts WHERE session_id=? ORDER BY seq DESC LIMIT 1', s.id), p = q.get('SELECT name,position FROM players WHERE id=? AND tenant_id=?', s.player_id, s.tenant_id), c = q.get('SELECT name FROM clubs WHERE id=? AND tenant_id=?', s.club_id, s.tenant_id), b = s.brief_id && q.get('SELECT title FROM briefs WHERE id=?', s.brief_id);
  return { id: s.id, brief_id: s.brief_id, brief_title: b ? b.title : null, player_id: s.player_id, player_name: p ? p.name : s.player_id, position: p ? p.position : null, club_id: s.club_id, club_name: c ? c.name : s.club_id, created_by: s.created_by, created_by_role: s.created_by_role, created_at: s.created_at, is_synthetic: !!s.is_synthetic, status: cur.status, recommendation: cur.recommendation, final_recommendation: cur.final_recommendation };
}
function detail(tenant, id, user) {
  const s = must(tenant, id), seats = q.all('SELECT report FROM dr_seat_reports WHERE session_id=?', id).map(r => JSON.parse(r.report)).sort((a, b) => SEATS.indexOf(a.seat) - SEATS.indexOf(b.seat));
  const hist = q.all('SELECT * FROM dr_verdicts WHERE session_id=? ORDER BY seq', id).map(vrow), cur = hist[hist.length - 1];
  return { session: summary(s), is_synthetic: !!s.is_synthetic, seats, verdict: cur, history: hist, rules: RULES, thresholds: TH, can_decide: auth.can(user, 'decision.write') && cur.status === 'awaiting_approval',
    notice: 'Rule-based seats, not an AI model. Demo data is synthetic.' };
}
function decide(tenant, user, id, kind, body) {
  const s = must(tenant, id), reason = String(body.reason || '').trim();
  if (!reason) throw new HttpError(422, 'A reason is required');
  const cur = q.get('SELECT * FROM dr_verdicts WHERE session_id=? ORDER BY seq DESC LIMIT 1', id);
  if (cur.status !== 'awaiting_approval') throw new HttpError(409, `Verdict already ${cur.status}`);
  let final = null, status = kind === 'approve' ? 'approved' : kind === 'reject' ? 'rejected' : 'overridden';
  if (kind === 'approve') final = cur.recommendation;
  if (kind === 'override') {
    if (!RECS.includes(body.recommendation)) throw new HttpError(422, 'override needs recommendation: ' + RECS.join(' | '));
    if (body.recommendation === cur.recommendation) throw new HttpError(422, 'Override must differ from the Chair recommendation; use approve instead');
    final = body.recommendation;
  }
  const ts = now();
  q.tx(() => {
    q.run('INSERT INTO dr_verdicts VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', uid('drv'), id, tenant, cur.seq + 1, status, cur.recommendation, final, cur.reasons, cur.conditions, cur.unresolved, cur.confidence_note, cur.rules_fired, user.id, user.role, ts, reason, ts);
    audit.log(tenant, user.id, 'decisionroom.' + kind, 'player', s.player_id, { session: id, chair_recommendation: cur.recommendation, final_recommendation: final, reason, ...(kind === 'override' ? { overrode: cur.recommendation, to: final } : {}) });
  });
  return detail(tenant, id, user);
}

function demoTarget(tenant) {
  const t = q.get('SELECT is_synthetic FROM tenants WHERE id=?', tenant); if (!t || !t.is_synthetic) throw new HttpError(422, 'Demo run is only available in a synthetic tenant');
  const withScores = tbl('scouts_scores') && q.get('SELECT brief_id, player_id FROM scouts_scores WHERE tenant_id=? GROUP BY brief_id, player_id ORDER BY COUNT(*) DESC, brief_id, player_id LIMIT 1', tenant);
  if (withScores) return { brief_id: withScores.brief_id, player_id: withScores.player_id };
  const p = q.get("SELECT p.id FROM players p WHERE p.tenant_id=? AND p.position='CB' AND p.id LIKE 'p_%' AND EXISTS (SELECT 1 FROM player_seasons s WHERE s.player_id=p.id AND s.tenant_id=p.tenant_id) ORDER BY p.id LIMIT 1", tenant);
  if (!p) throw new HttpError(404, 'No demo player available');
  const b = q.get('SELECT id FROM briefs WHERE tenant_id=? ORDER BY created_at DESC LIMIT 1', tenant);
  return { brief_id: b ? b.id : null, player_id: p.id };
}

function register(router) {
  router.post('/decisionroom/sessions', 'decisionroom.run', ({ tenant, user, body }) => {
    if (!body.player_id) throw new HttpError(400, 'player_id required'); if (!body.brief_id) throw new HttpError(400, 'brief_id required');
    return detail(tenant, runSession(tenant, user, body), user);
  });
  router.post('/decisionroom/demo', 'decisionroom.run', ({ tenant, user, body }) => detail(tenant, runSession(tenant, user, { ...demoTarget(tenant), club_id: body && body.club_id }), user));
  router.get('/decisionroom/sessions', 'decisionroom.view', ({ tenant }) => ({ sessions: q.all('SELECT * FROM dr_sessions WHERE tenant_id=? ORDER BY created_at DESC, rowid DESC', tenant).map(summary), rules: RULES, seats: SEATS.map(s => ({ id: s, name: SEAT_NAMES[s] })), notice: 'Rule-based seats, not an AI model. Demo data is synthetic.' }));
  router.get('/decisionroom/sessions/:id', 'decisionroom.view', ({ tenant, user, params }) => detail(tenant, params.id, user));
  for (const k of ['approve', 'reject', 'override']) router.post(`/decisionroom/sessions/:id/${k}`, 'decision.write', ({ tenant, user, params, body }) => decide(tenant, user, params.id, k, body || {}));
}
module.exports = { register, chair, RULES, SEATS, STANCES, RECS, TH };
