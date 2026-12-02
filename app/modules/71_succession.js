'use strict';
// Squad Succession (Tools B): depth by position, contract-expiry waterfall, age-band risk, wage constraint (unknown stays unknown), what-if.
// Evidence labels: contract dates and wages come from the players table (synthetic here); age bands are "proposed for our product", not a fitted ageing curve.
const { q, migrate } = require('../lib/db'); const { uid, now, rng, HttpError } = require('../lib/util'); const audit = require('../lib/audit'); const auth = require('../lib/auth');
migrate('succession_001', `
CREATE TABLE succ_settings (tenant_id TEXT NOT NULL, club_id TEXT NOT NULL, wage_budget_eur INTEGER, assume_low_eur INTEGER, assume_high_eur INTEGER, min_depth TEXT NOT NULL, updated_by TEXT, updated_at TEXT NOT NULL, PRIMARY KEY (tenant_id, club_id));
`);
const POSITIONS = ['GK', 'CB', 'FB', 'CM', 'ST'];
const DEFAULT_MIN = { GK: 2, CB: 4, FB: 3, CM: 4, ST: 3 };
const DEMO_CLUB = 'c_cy1_k1';
const AGE_BANDS = [['developing', 0, 21], ['prime', 22, 28], ['ageing-watch', 29, 31], ['decline-risk', 32, 99]];
const AGE_NOTE = 'Age bands are a rule of thumb (proposed for our product), not a fitted ageing curve. No performance decline is predicted.';

// Season runs 1 Jul - 30 Jun. A contract ending on or before 30 Jun of year Y ends season (Y-1)/Y.
function seasonOfDate(d) { const dt = new Date(d); const y = dt.getUTCFullYear(), m = dt.getUTCMonth(); const s = m <= 5 ? y - 1 : y; return `${s}/${String(s + 1).slice(2)}`; }
function seasonStartYear(label) { return Number(label.slice(0, 4)); }
const seasonLabel = (y) => `${y}/${String(y + 1).slice(2)}`;
function ageOn(dob, onDate) { return (new Date(onDate).getTime() - new Date(dob).getTime()) / 3.15576e10; }
const bandOf = (age) => (AGE_BANDS.find(b => age >= b[1] && age <= b[2]) || AGE_BANDS[1])[0];
const today = () => new Date().toISOString().slice(0, 10);

function squadClub(tenant) { const r = q.get('SELECT club_id FROM succ_settings WHERE tenant_id=? ORDER BY updated_at LIMIT 1', tenant); return r ? r.club_id : DEMO_CLUB; }
function getSettings(tenant, club) {
  const r = q.get('SELECT * FROM succ_settings WHERE tenant_id=? AND club_id=?', tenant, club);
  if (!r) return { club_id: club, wage_budget_eur: null, assume_low_eur: null, assume_high_eur: null, min_depth: { ...DEFAULT_MIN }, saved: false };
  return { ...r, min_depth: { ...DEFAULT_MIN, ...JSON.parse(r.min_depth) }, saved: true };
}

let seeded = false;
function ensureSeed() {
  if (seeded) return; const t = q.get('SELECT id,is_synthetic FROM tenants WHERE id=?', 't_demo'); if (!t) return;
  seeded = true;
  if (q.get("SELECT 1 AS x FROM succ_settings WHERE tenant_id='t_demo'")) return; // once-only, empty-table guard
  const club = q.get('SELECT id,competition_id FROM clubs WHERE id=? AND tenant_id=?', DEMO_CLUB, 't_demo'); if (!club) return;
  const r = rng(71071); let n = 0;
  const plan = { GK: [2027, 2027, 2029], CB: [2027, 2027, 2028, 2029, 2030], FB: [2027, 2028, 2029, 2030], CM: [2027, 2028, 2028, 2029, 2030, 2030], ST: [2027, 2027, 2027, 2029] };
  q.tx(() => {
    for (const pos of POSITIONS) for (const y of plan[pos]) {
      n++; const id = 'sq_' + String(n).padStart(2, '0'), age = r.int(18, 34), wage = r() < 0.7 ? r.int(3, 30) * 5000 : null;
      q.run('INSERT INTO players VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)', id, 't_demo', `Squad Player ${String(n).padStart(2, '0')}`, `${2026 - age}-0${r.int(1, 9)}-1${r.int(0, 9)}`, pos, pos === 'CB' ? r.pick(['ball-playing', 'stopper', 'cover']) : null, r.pick(['L', 'R', 'R']), DEMO_CLUB, `${y}-06-30`, wage, wage ? 'estimate' : 'unknown', 'unknown', 0);
      for (const [s, mins] of [['2024/25', r.int(200, 2800)], ['2025/26', r.int(200, 2800)]])
        q.run('INSERT INTO player_seasons(tenant_id,player_id,season,competition_id,club_id,minutes,m_prog_passes,m_aerials_won,m_def_actions,m_final_third_passes,m_av90,source_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', 't_demo', id, s, club.competition_id, DEMO_CLUB, mins, null, null, null, null, null, 's_demo_events');
    }
    q.run('INSERT INTO succ_settings VALUES(?,?,?,?,?,?,?,?)', 't_demo', DEMO_CLUB, 900000, null, null, JSON.stringify(DEFAULT_MIN), 'system', now());
    audit.log('t_demo', 'system', 'succession.seed', 'club', DEMO_CLUB, { players: n, note: 'Synthetic sample squad' });
  });
}

function loadSquad(tenant, club, user) {
  const showWage = !user || auth.can(user, 'fees.view');
  return q.all('SELECT * FROM players WHERE tenant_id=? AND club_id=? ORDER BY position, contract_end DESC, id', tenant, club).map(p => ({ ...p, _wage_hidden: !showWage }));
}
// Core analysis, reused by what-if. `players` = rows (may include hypothetical adds flagged _assumed).
function analyse(players, settings, asof, minDepth) {
  const curSeason = seasonOfDate(asof), cy = seasonStartYear(curSeason), nextSeason = seasonLabel(cy + 1), nextStart = `${cy + 1}-07-01`, curEnd = `${cy + 1}-06-30`;
  const seasons = [0, 1, 2, 3, 4].map(i => seasonLabel(cy + i));
  const rows = players.map(p => {
    const age = +ageOn(p.dob, nextStart).toFixed(1);
    const status = p._assumed ? 'assumed-signing' : !p.contract_end ? 'unknown' : p.contract_end < asof ? 'lapsed' : 'under-contract';
    const nextUnder = p._assumed ? true : !!p.contract_end && p.contract_end > curEnd;
    return { id: p.id, name: p.name, position: p.position, role: p.role, age_next_season: age, age_band: bandOf(age), contract_end: p.contract_end || null, contract_status: status,
      contract_season: p.contract_end ? seasonOfDate(p.contract_end) : null, under_contract_next_season: nextUnder,
      wage_eur: p._wage_hidden ? undefined : (p.wage_eur ?? null), wage_status: p._wage_hidden ? 'hidden' : (p.wage_eur == null ? 'unknown' : p.wage_status), assumed: !!p._assumed };
  });
  const positions = POSITIONS.map(pos => {
    const list = rows.filter(x => x.position === pos), min = minDepth[pos] ?? DEFAULT_MIN[pos];
    const now_ = list.filter(x => x.contract_status === 'under-contract' || x.assumed).length, next = list.filter(x => x.under_contract_next_season).length;
    return { position: pos, count_now: now_, count_next_season: next, unknown_contract: list.filter(x => x.contract_status === 'unknown').length, min_required: min, flagged: next < min, shortfall: Math.max(0, min - next),
      bands: Object.fromEntries(AGE_BANDS.map(b => [b[0], list.filter(x => x.age_band === b[0]).length])), players: list.map(x => x.id) };
  });
  const waterfall = { seasons, by_position: Object.fromEntries(POSITIONS.map(pos => [pos, seasons.map(s => rows.filter(x => x.position === pos && x.contract_season === s && !x.assumed).length)])),
    later: rows.filter(x => x.contract_season && seasonStartYear(x.contract_season) > cy + 4).length, lapsed: rows.filter(x => x.contract_status === 'lapsed').length, unknown_contract: rows.filter(x => x.contract_status === 'unknown').length };
  const wages = wageSummary(rows, settings);
  return { current_season: curSeason, next_season: nextSeason, players: rows, positions, waterfall, wages };
}
// Unknown wage is never zero. Total is exact only if all known; a range only if an explicit assumption range is set; otherwise 'unknown' with a known lower component.
function wageSummary(rows, s) {
  if (rows.some(r => r.wage_status === 'hidden')) return { hidden: true, note: 'Wages need the fees.view permission.' };
  const one = (set, label) => {
    const known = set.filter(r => r.wage_eur != null), nUnk = set.length - known.length, sum = known.reduce((a, r) => a + r.wage_eur, 0);
    let total;
    if (nUnk === 0) total = { kind: 'known', low: sum, high: sum };
    else if (s.assume_low_eur != null && s.assume_high_eur != null) total = { kind: 'range', low: sum + nUnk * s.assume_low_eur, high: sum + nUnk * s.assume_high_eur, basis: `assumption: ${nUnk} unknown wage(s) at ${s.assume_low_eur}-${s.assume_high_eur} EUR (user input, not data)` };
    else total = { kind: 'unknown', low: null, high: null, at_least: sum, basis: `${nUnk} wage(s) unknown and no assumption range set` };
    return { label, players: set.length, known_count: known.length, unknown_count: nUnk, known_sum_eur: sum, total };
  };
  const cur = one(rows.filter(r => r.contract_status === 'under-contract' || r.assumed), 'under contract now'), next = one(rows.filter(r => r.under_contract_next_season), 'under contract next season');
  const b = s.wage_budget_eur; let verdict;
  if (b == null) verdict = { state: 'no-budget', text: 'No wage budget entered.' };
  else if (next.total.kind === 'unknown') verdict = next.known_sum_eur > b ? { state: 'over', text: 'Known wages alone already exceed the budget.' } : { state: 'cannot-tell', text: `Cannot tell: ${next.unknown_count} wage(s) unknown. Known wages use ${Math.round(next.known_sum_eur / b * 100)}% of budget.` };
  else if (next.total.high <= b) verdict = { state: 'within', text: 'Within budget across the whole range.' };
  else if (next.total.low > b) verdict = { state: 'over', text: 'Over budget across the whole range.' };
  else verdict = { state: 'cannot-tell', text: 'Range straddles the budget.' };
  return { currency: 'EUR per year', budget_eur: b, current: cur, next_season: next, budget_check_next_season: verdict, note: 'Wages are estimates in the synthetic table; unknown is never counted as zero.' };
}
function payload(tenant, club, user, query) {
  const settings = getSettings(tenant, club), asof = (query && query.asof) || today();
  const minDepth = { ...settings.min_depth };
  if (query && query.min_depth !== undefined && query.min_depth !== '') { const n = Number(query.min_depth); if (!Number.isInteger(n) || n < 0 || n > 15) throw new HttpError(400, 'min_depth must be an integer 0-15'); POSITIONS.forEach(p => minDepth[p] = n); }
  const c = q.get('SELECT c.id,c.name,k.name AS competition FROM clubs c JOIN competitions k ON k.id=c.competition_id WHERE c.id=? AND c.tenant_id=?', club, tenant);
  if (!c) throw new HttpError(404, 'club not found');
  const a = analyse(loadSquad(tenant, club, user), settings, asof, minDepth);
  return { is_synthetic: true, evidence_label: 'proposed for our product', age_note: AGE_NOTE, asof, club: c, settings: { ...settings, min_depth: minDepth }, age_bands: AGE_BANDS.map(b => ({ band: b[0], from: b[1], to: b[2] })), can_edit: auth.can(user, 'squad.edit'), ...a };
}
function register(router) {
  router.get('/succession', 'squad.view', ({ tenant, user, query }) => { ensureSeed(); return payload(tenant, query.club_id || squadClub(tenant), user, query); });
  router.get('/succession/candidates', 'squad.view', ({ tenant, user, query }) => {
    ensureSeed(); const club = query.club_id || squadClub(tenant), pos = query.position;
    return q.all(`SELECT id,name,position,dob,club_id,contract_end,wage_eur,wage_status FROM players WHERE tenant_id=? AND (club_id IS NULL OR club_id<>?) ${pos ? 'AND position=?' : ''} ORDER BY id LIMIT 80`, ...[tenant, club, ...(pos ? [pos] : [])])
      .map(p => ({ id: p.id, name: p.name, position: p.position, age: +ageOn(p.dob, today()).toFixed(1), contract_end: p.contract_end, wage_eur: auth.can(user, 'fees.view') ? p.wage_eur : undefined, wage_status: auth.can(user, 'fees.view') ? (p.wage_eur == null ? 'unknown' : p.wage_status) : 'hidden' }));
  });
  router.post('/succession/settings', 'squad.edit', ({ tenant, user, body }) => {
    ensureSeed(); const club = body.club_id || squadClub(tenant); if (!q.get('SELECT 1 AS x FROM clubs WHERE id=? AND tenant_id=?', club, tenant)) throw new HttpError(404, 'club not found');
    const cur = getSettings(tenant, club), val = (k) => { if (!(k in body)) return cur[k]; if (body[k] === null || body[k] === '') return null; const n = Number(body[k]); if (!Number.isFinite(n) || n < 0) throw new HttpError(400, `${k} must be a number >= 0 or null (unknown)`); return Math.round(n); };
    const budget = val('wage_budget_eur'), lo = val('assume_low_eur'), hi = val('assume_high_eur');
    if ((lo == null) !== (hi == null)) throw new HttpError(422, 'Set both assumption bounds or neither');
    if (lo != null && lo > hi) throw new HttpError(422, 'assume_low_eur must be <= assume_high_eur');
    const md = { ...cur.min_depth }; for (const [k, v] of Object.entries(body.min_depth || {})) { if (!POSITIONS.includes(k) || !Number.isInteger(v) || v < 0 || v > 15) throw new HttpError(400, 'min_depth: position GK|CB|FB|CM|ST with integer 0-15'); md[k] = v; }
    q.run('INSERT INTO succ_settings VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(tenant_id,club_id) DO UPDATE SET wage_budget_eur=excluded.wage_budget_eur, assume_low_eur=excluded.assume_low_eur, assume_high_eur=excluded.assume_high_eur, min_depth=excluded.min_depth, updated_by=excluded.updated_by, updated_at=excluded.updated_at', tenant, club, budget, lo, hi, JSON.stringify(md), user.id, now());
    audit.log(tenant, user.id, 'succession.settings', 'club', club, { wage_budget_eur: budget, assume_low_eur: lo, assume_high_eur: hi, min_depth: md });
    return payload(tenant, club, user, {});
  });
  router.post('/succession/whatif', 'squad.view', ({ tenant, user, body }) => {
    ensureSeed(); const club = body.club_id || squadClub(tenant), settings = getSettings(tenant, club), asof = body.asof || today(), minDepth = { ...settings.min_depth };
    const rm = new Set(body.remove || []), add = body.add || []; if (!Array.isArray(body.remove || []) || !Array.isArray(add)) throw new HttpError(400, 'remove and add must be arrays of player ids');
    const squad = loadSquad(tenant, club, user), ids = new Set(squad.map(p => p.id));
    for (const id of rm) if (!ids.has(id)) throw new HttpError(422, `Cannot remove ${id}: not in this squad`);
    const targets = add.map(id => { const p = q.get('SELECT * FROM players WHERE id=? AND tenant_id=?', id, tenant); if (!p) throw new HttpError(404, `target ${id} not found`); if (ids.has(id)) throw new HttpError(422, `${id} is already in the squad`); return { ...p, _assumed: true, _wage_hidden: !auth.can(user, 'fees.view') }; });
    const ov = body.wage_overrides || {}; targets.forEach(t => { if (ov[t.id] !== undefined && ov[t.id] !== null) { const w = Number(ov[t.id]); if (!(w >= 0)) throw new HttpError(400, 'wage override must be >= 0'); t.wage_eur = w; t.wage_status = 'scenario'; } });
    const before = analyse(squad, settings, asof, minDepth), after = analyse([...squad.filter(p => !rm.has(p.id)), ...targets], settings, asof, minDepth);
    const delta = POSITIONS.map((pos, i) => ({ position: pos, before: before.positions[i].count_next_season, after: after.positions[i].count_next_season, min_required: minDepth[pos], flagged_before: before.positions[i].flagged, flagged_after: after.positions[i].flagged }));
    return { is_synthetic: true, asof, removed: [...rm], added: targets.map(t => ({ id: t.id, name: t.name, position: t.position, assumption: 'Counted as under contract next season (assumed signing). Terms unknown unless a wage scenario is entered.' })),
      before: { positions: before.positions.map(p => ({ position: p.position, next: p.count_next_season, flagged: p.flagged })), wages: before.wages }, after: { positions: after.positions.map(p => ({ position: p.position, next: p.count_next_season, flagged: p.flagged })), wages: after.wages }, delta,
      newly_flagged: delta.filter(d => !d.flagged_before && d.flagged_after).map(d => d.position), resolved: delta.filter(d => d.flagged_before && !d.flagged_after).map(d => d.position), read_only: true };
  });
}
module.exports = { register, ensureSeed, squadClub, seasonOfDate, bandOf, ageOn, POSITIONS, analyse, DEMO_CLUB };
