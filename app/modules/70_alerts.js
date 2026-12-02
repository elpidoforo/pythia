'use strict';
// Alerts: rule-based, no machine learning. Every trigger is a plain comparison over rows already in the workspace.
// Dedupe: one alert per (rule, entity, trigger value). Re-evaluating refreshes last_seen and evidence; it never creates a duplicate.
const { q, migrate } = require('../lib/db'); const { uid, now, HttpError } = require('../lib/util'); const audit = require('../lib/audit'); const auth = require('../lib/auth');
const succ = require('./71_succession'); const av = require('./72_availability');
migrate('alerts_001', `
CREATE TABLE alert_rules (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, params TEXT NOT NULL, severity TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE alerts (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, rule_id TEXT NOT NULL, rule_name TEXT NOT NULL, kind TEXT NOT NULL, severity TEXT NOT NULL, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, entity_label TEXT, title TEXT NOT NULL, evidence TEXT NOT NULL, dedupe_key TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', event_date TEXT, scope TEXT, first_seen TEXT NOT NULL, last_seen TEXT NOT NULL, snooze_until TEXT, acked_by TEXT, acked_at TEXT, UNIQUE(tenant_id, dedupe_key));
CREATE INDEX alerts_tenant ON alerts(tenant_id, status);
`);
const SEVERITIES = ['info', 'warn', 'high'];
const STAGES_ACTIVE = ['shortlist', 'approached', 'negotiating'];
const KINDS = {
  contract_end: { label: 'Contract ends soon', defaults: { months: 9, scope: 'own_squad' }, check: (p) => { num(p.months, 1, 60, 'months'); if (!['own_squad', 'shortlist'].includes(p.scope)) throw new HttpError(422, 'scope must be own_squad or shortlist'); } },
  availability_change: { label: 'Availability status changed', defaults: { days: 14, to: ['injured', 'suspended', 'doubtful'] }, check: (p) => { num(p.days, 1, 365, 'days'); if (!Array.isArray(p.to) || !p.to.length || p.to.some(s => !av.STATUSES.includes(s))) throw new HttpError(422, 'to must be a list of statuses'); } },
  minutes_drop: { label: 'Shortlisted player minutes dropped', defaults: { pct: 30 }, check: (p) => num(p.pct, 5, 100, 'pct') },
  licence_renewal: { label: 'Source licence renewal approaching', defaults: { days: 270 }, check: (p) => num(p.days, 1, 1500, 'days') },
  forecast_due: { label: 'Frozen forecast outcome due', defaults: { days: 30 }, check: (p) => num(p.days, 0, 400, 'days') },
};
function num(v, lo, hi, name) { if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) throw new HttpError(422, `${name} must be a number between ${lo} and ${hi}`); }
const today = () => new Date().toISOString().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
const addMonths = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCMonth(x.getUTCMonth() + n); return x.toISOString().slice(0, 10); };
// What a viewer needs to see an alert at all (alerts must not leak data the role cannot otherwise open).
function viewPerm(kind, scope) { return kind === 'availability_change' ? 'availability.view' : kind === 'licence_renewal' ? 'rights.view' : kind === 'forecast_due' ? 'ledger.view' : kind === 'contract_end' && scope === 'own_squad' ? 'squad.view' : 'pool.view'; }

let seeded = false;
function ensureSeed() {
  succ.ensureSeed(); av.ensureSeed(); if (seeded) return; if (!q.get("SELECT 1 AS x FROM tenants WHERE id='t_demo'")) return; seeded = true;
  seedPitchShortlist();
  if (q.get("SELECT 1 AS x FROM alert_rules WHERE tenant_id='t_demo'")) return;
  const t = now(), mk = (kind, name, params, sev) => q.run('INSERT INTO alert_rules VALUES(?,?,?,?,?,?,?,?,?,?)', uid('ar'), 't_demo', kind, name, JSON.stringify(params), sev, 1, 'system', t, t);
  q.tx(() => {
    mk('contract_end', 'Own squad: contract ends within 9 months', { months: 9, scope: 'own_squad' }, 'warn'); mk('contract_end', 'Shortlist: contract ends within 6 months', { months: 6, scope: 'shortlist' }, 'info');
    mk('availability_change', 'Availability changed to doubtful/injured/suspended (14 days)', { days: 14, to: ['injured', 'suspended', 'doubtful'] }, 'high'); mk('minutes_drop', 'Shortlisted player minutes down 30%+ season on season', { pct: 30 }, 'warn');
    mk('licence_renewal', 'Source licence renewal within 270 days', { days: 270 }, 'warn'); mk('forecast_due', 'Frozen forecast outcome due within 30 days', { days: 30 }, 'info');
    audit.log('t_demo', 'system', 'alerts.seed', 'rules', null, { note: 'Starter rule set (synthetic workspace)' });
  });
}
// A synthetic shortlist so alerts and the pitch have real funnel rows to read. Created once, only when the funnel is empty.
function seedPitchShortlist() {
  if (q.get("SELECT 1 AS x FROM funnel WHERE tenant_id='t_demo'")) return;
  let b = q.get("SELECT id FROM briefs WHERE tenant_id='t_demo' ORDER BY created_at LIMIT 1");
  q.tx(() => {
    if (!b) { const id = uid('b'); q.run('INSERT INTO briefs VALUES(?,?,?,?,?,?)', id, 't_demo', 'Synthetic sample: depth cover brief', 'CB', 'system', now()); q.run('INSERT INTO brief_versions VALUES(?,?,?,?,?,?,?,?,?)', uid('bv'), id, 't_demo', 1, JSON.stringify({ role: 'CB', notes: 'Synthetic sample brief created for the Tools B demo' }), 'draft', null, null, now()); b = { id }; }
    const squadIds = new Set(q.all("SELECT id FROM players WHERE tenant_id='t_demo' AND club_id=?", succ.DEMO_CLUB).map(p => p.id));
    const cands = q.all("SELECT p.id,p.position FROM players p WHERE p.tenant_id='t_demo' AND p.id LIKE 'p\\_%' ESCAPE '\\' ORDER BY p.id").filter(p => !squadIds.has(p.id));
    const stages = ['shortlist', 'shortlist', 'approached', 'negotiating', 'shortlist', 'long_list', 'approached', 'shortlist', 'rejected', 'long_list'];
    const picks = [...cands.filter(p => p.position === 'CB').slice(0, 5), ...cands.filter(p => p.position === 'ST').slice(0, 2), ...cands.filter(p => p.position === 'GK').slice(0, 2), ...cands.filter(p => p.position === 'FB').slice(0, 1)];
    picks.forEach((p, i) => q.run('INSERT OR IGNORE INTO funnel VALUES(?,?,?,?,?,?,?)', uid('f'), b.id, 't_demo', p.id, stages[i % stages.length], 'u_an', now()));
    audit.log('t_demo', 'system', 'funnel.seed', 'brief', b.id, { n: picks.length, note: 'Synthetic sample shortlist' });
  });
}

// ---- rule evaluators: each returns candidates {entity_type, entity_id, entity_label, key, title, event_date, evidence} ----
function activeFunnel(tenant) { return q.all(`SELECT f.player_id, f.stage, f.brief_id, p.name, p.contract_end, p.position FROM funnel f JOIN players p ON p.id=f.player_id WHERE f.tenant_id=? AND f.stage IN (${STAGES_ACTIVE.map(() => '?').join(',')})`, tenant, ...STAGES_ACTIVE); }
const EV = {
  contract_end(tenant, p, asof) {
    const lim = addMonths(asof, p.months), rows = p.scope === 'own_squad'
      ? q.all('SELECT id,name,position,contract_end FROM players WHERE tenant_id=? AND club_id=? AND contract_end IS NOT NULL', tenant, succ.squadClub(tenant)).map(r => ({ ...r, stage: null }))
      : activeFunnel(tenant).map(r => ({ id: r.player_id, name: r.name, position: r.position, contract_end: r.contract_end, stage: r.stage }));
    const seen = new Set();
    return rows.filter(r => r.contract_end && r.contract_end <= lim && r.contract_end >= asof && !seen.has(r.id) && seen.add(r.id)).map(r => ({ entity_type: 'player', entity_id: r.id, entity_label: r.name, key: `${r.id}|${r.contract_end}`, event_date: r.contract_end,
      title: `${r.name} (${r.position}): contract ends ${r.contract_end}`, evidence: { contract_end: r.contract_end, months_rule: p.months, scope: p.scope, funnel_stage: r.stage, days_remaining: Math.round((Date.parse(r.contract_end) - Date.parse(asof)) / 864e5), source: 'players.contract_end' } }));
  },
  availability_change(tenant, p, asof) {
    const since = new Date(Date.parse(asof) - p.days * 864e5).toISOString(), out = [];
    for (const r of q.all('SELECT * FROM availability_log WHERE tenant_id=? AND entered_at>=? ORDER BY entered_at', tenant, since)) {
      const prev = q.get('SELECT * FROM availability_log WHERE tenant_id=? AND player_id=? AND (entered_at<? OR (entered_at=? AND rowid<?)) ORDER BY entered_at DESC, rowid DESC LIMIT 1', tenant, r.player_id, r.entered_at, r.entered_at, q.get('SELECT rowid AS rid FROM availability_log WHERE id=?', r.id).rid);
      const first = !prev, from = prev ? prev.status : 'unknown'; if (from === r.status || !p.to.includes(r.status)) continue;
      const pl = q.get('SELECT name,position FROM players WHERE id=?', r.player_id);
      out.push({ entity_type: 'player', entity_id: r.player_id, entity_label: pl.name, key: `${r.player_id}|${r.id}`, event_date: r.entered_at.slice(0, 10), severity: first ? 'info' : undefined, title: first ? `${pl.name} (${pl.position}): first entry, status ${r.status} (no earlier known status)` : `${pl.name} (${pl.position}): ${from} to ${r.status}`,
        evidence: { first_entry: first, from_status: from, to_status: r.status, window_from: r.window_from, window_to: r.window_to, source: av.SOURCES[r.source_label] || r.source_label, entered_by_role: r.entered_by_role, entered_at: r.entered_at, evidence_label: r.evidence_label, log_row: r.id } });
    }
    return out;
  },
  minutes_drop(tenant, p) {
    const out = [], seen = new Set();
    for (const f of activeFunnel(tenant)) {
      if (seen.has(f.player_id)) continue; seen.add(f.player_id);
      const s = q.all('SELECT season,minutes FROM player_seasons WHERE tenant_id=? AND player_id=? ORDER BY season DESC LIMIT 2', tenant, f.player_id); if (s.length < 2 || s[1].minutes <= 0) continue;
      const drop = (s[1].minutes - s[0].minutes) / s[1].minutes * 100; if (drop < p.pct) continue;
      out.push({ entity_type: 'player', entity_id: f.player_id, entity_label: f.name, key: `${f.player_id}|${s[1].season}>${s[0].season}`, event_date: today(), title: `${f.name} (${f.position}, ${f.stage}): minutes ${s[1].minutes} to ${s[0].minutes} (-${Math.round(drop)}%)`,
        evidence: { previous_season: s[1].season, previous_minutes: s[1].minutes, latest_season: s[0].season, latest_minutes: s[0].minutes, drop_pct: Math.round(drop * 10) / 10, threshold_pct: p.pct, funnel_stage: f.stage, caveat: 'Season totals only; a partial season, injury or role change is not distinguished.', source: 'player_seasons' } });
    }
    return out;
  },
  licence_renewal(tenant, p, asof) {
    const lim = addDays(asof, p.days);
    return q.all('SELECT * FROM sources WHERE tenant_id=? AND renewal_date IS NOT NULL AND renewal_date<=?', tenant, lim).map(s => ({ entity_type: 'source', entity_id: s.id, entity_label: s.name, key: `${s.id}|${s.renewal_date}`, event_date: s.renewal_date,
      title: `${s.name}: licence renewal ${s.renewal_date < asof ? 'PAST DUE' : 'due'} ${s.renewal_date}`, evidence: { renewal_date: s.renewal_date, past_due: s.renewal_date < asof, days_to_renewal: Math.round((Date.parse(s.renewal_date) - Date.parse(asof)) / 864e5), licence_type: s.licence_type, commercial_use: s.commercial_use, export_allowed: !!s.export_allowed, source: 'sources.renewal_date' } }));
  },
  forecast_due(tenant, p, asof) {
    const { TARGETS } = require('./10_briefs'), lim = Date.parse(asof) + p.days * 864e5;
    return q.all('SELECT * FROM frozen_forecasts WHERE tenant_id=? AND outcome_minutes IS NULL', tenant).map(f => {
      const win = TARGETS[f.target] ? TARGETS[f.target].days : null; if (!win) return null; const due = addDays(f.frozen_at.slice(0, 10), win); if (Date.parse(due) > lim) return null;
      return { entity_type: 'forecast', entity_id: f.id, entity_label: `${f.player_id} to ${f.dest_club_id}`, key: `${f.id}|${due}`, event_date: due, title: `Frozen forecast ${f.id}: outcome ${due < asof ? 'overdue since' : 'due'} ${due}`,
        evidence: { frozen_at: f.frozen_at, target: f.target, window_days: win, due_date: due, overdue: due < asof, player_id: f.player_id, dest_club_id: f.dest_club_id, source: 'frozen_forecasts (no outcome recorded)' } };
    }).filter(Boolean);
  },
};
function evaluate(tenant, user, asof) {
  const rules = q.all('SELECT * FROM alert_rules WHERE tenant_id=? ORDER BY created_at, id', tenant), ts = now(), by_rule = [], createdIds = []; let created = 0, refreshed = 0;
  q.tx(() => {
    for (const r of rules) {
      if (!r.enabled) { by_rule.push({ rule_id: r.id, name: r.name, kind: r.kind, enabled: false, matched: 0, created: 0 }); continue; }
      const hits = EV[r.kind](tenant, JSON.parse(r.params), asof); let c = 0;
      for (const h of hits) {
        const dk = `${r.id}|${h.key}`, ex = q.get('SELECT id,status,snooze_until FROM alerts WHERE tenant_id=? AND dedupe_key=?', tenant, dk);
        if (ex) { const reopen = ex.status === 'snoozed' && ex.snooze_until && ex.snooze_until <= ts; q.run(`UPDATE alerts SET last_seen=?, evidence=?, title=?, severity=?, rule_name=?${reopen ? ", status='open', snooze_until=NULL" : ''} WHERE id=?`, ts, JSON.stringify(h.evidence), h.title, h.severity || r.severity, r.name, ex.id); refreshed++; }
        else { const id = uid('al'); q.run('INSERT INTO alerts(id,tenant_id,rule_id,rule_name,kind,severity,entity_type,entity_id,entity_label,title,evidence,dedupe_key,status,event_date,scope,first_seen,last_seen) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
          id, tenant, r.id, r.name, r.kind, h.severity || r.severity, h.entity_type, h.entity_id, h.entity_label, h.title, JSON.stringify(h.evidence), dk, 'open', h.event_date, JSON.parse(r.params).scope || null, ts, ts); created++; c++; createdIds.push(id); }
      }
      by_rule.push({ rule_id: r.id, name: r.name, kind: r.kind, enabled: true, matched: hits.length, created: c });
    }
    audit.log(tenant, user.id, 'alerts.evaluate', 'alerts', null, { asof, created, refreshed, created_ids: createdIds, rules: by_rule.map(b => [b.rule_id, b.matched, b.created]) });
  });
  return { asof, created, refreshed, by_rule };
}
const effStatus = (a, ts) => (a.status === 'snoozed' && a.snooze_until && a.snooze_until <= ts ? 'open' : a.status);
function feed(tenant, user, query) {
  const ts = now(); let rows = q.all('SELECT * FROM alerts WHERE tenant_id=? ORDER BY event_date, first_seen', tenant).filter(a => auth.can(user, viewPerm(a.kind, a.scope))).map(a => ({ ...a, evidence: JSON.parse(a.evidence), status: effStatus(a, ts) }));
  const sevRank = { high: 0, warn: 1, info: 2 }; rows.sort((a, b) => sevRank[a.severity] - sevRank[b.severity] || String(a.event_date).localeCompare(String(b.event_date)));
  const all = rows;
  if (query.status) rows = rows.filter(a => a.status === query.status); if (query.kind) rows = rows.filter(a => a.kind === query.kind); if (query.severity) rows = rows.filter(a => a.severity === query.severity);
  const cnt = (list, f) => { const o = {}; list.forEach(a => { const k = f(a); o[k] = (o[k] || 0) + 1; }); return o; };
  const live = all.filter(a => a.status === 'open');
  const by_rule = q.all('SELECT id,name,kind,severity,enabled FROM alert_rules WHERE tenant_id=? ORDER BY created_at,id', tenant).filter(r => auth.can(user, viewPerm(r.kind, r.kind === 'contract_end' ? JSON.parse(q.get('SELECT params FROM alert_rules WHERE id=?', r.id).params).scope : null))).map(r => ({ rule_id: r.id, name: r.name, kind: r.kind, severity: r.severity, enabled: !!r.enabled, open: live.filter(a => a.rule_id === r.id).length, total: all.filter(a => a.rule_id === r.id).length }));
  const timeline = {}; live.forEach(a => { const m = a.event_date ? a.event_date.slice(0, 7) : 'undated'; (timeline[m] = timeline[m] || { month: m, high: 0, warn: 0, info: 0 })[a.severity]++; });
  return { is_synthetic: !!q.get('SELECT is_synthetic AS s FROM tenants WHERE id=?', tenant).s, can: { manage: auth.can(user, 'alerts.manage'), ack: auth.can(user, 'alerts.ack') }, now: ts,
    counts: { open: live.length, high_open: live.filter(a => a.severity === 'high').length, acknowledged: all.filter(a => a.status === 'acknowledged').length, snoozed: all.filter(a => a.status === 'snoozed').length, by_severity: cnt(live, a => a.severity), by_kind: cnt(live, a => a.kind) },
    by_rule, timeline: Object.values(timeline).sort((a, b) => a.month.localeCompare(b.month)), kinds: Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, { label: v.label, defaults: v.defaults }])),
    alerts: rows.map(a => ({ id: a.id, rule_id: a.rule_id, rule_name: a.rule_name, kind: a.kind, severity: a.severity, status: a.status, title: a.title, entity_type: a.entity_type, entity_id: a.entity_id, entity_label: a.entity_label, event_date: a.event_date, evidence: a.evidence, first_seen: a.first_seen, last_seen: a.last_seen, snooze_until: a.snooze_until, acked_by: a.acked_by, acked_at: a.acked_at })) };
}
function mustAlert(tenant, user, id) { const a = q.get('SELECT * FROM alerts WHERE id=? AND tenant_id=?', id, tenant); if (!a || !auth.can(user, viewPerm(a.kind, a.scope))) throw new HttpError(404, 'Alert not found'); return a; }
function ruleBody(body, cur) {
  const kind = cur ? cur.kind : body.kind; if (!KINDS[kind]) throw new HttpError(422, 'kind must be one of ' + Object.keys(KINDS).join(', '));
  const params = { ...(cur ? JSON.parse(cur.params) : KINDS[kind].defaults), ...(body.params || {}) }; KINDS[kind].check(params);
  const severity = body.severity || (cur && cur.severity) || 'warn'; if (!SEVERITIES.includes(severity)) throw new HttpError(422, 'severity must be info, warn or high');
  const name = (body.name ?? (cur && cur.name) ?? KINDS[kind].label); if (!String(name).trim()) throw new HttpError(422, 'name required');
  return { kind, params, severity, name: String(name).slice(0, 120) };
}
function register(router) {
  router.get('/alerts', 'alerts.view', ({ tenant, user, query }) => { ensureSeed(); return feed(tenant, user, query); });
  router.get('/alerts/rules', 'alerts.view', ({ tenant }) => { ensureSeed(); return q.all('SELECT * FROM alert_rules WHERE tenant_id=? ORDER BY created_at,id', tenant).map(r => ({ ...r, enabled: !!r.enabled, params: JSON.parse(r.params), label: KINDS[r.kind].label })); });
  router.post('/alerts/rules', 'alerts.manage', ({ tenant, user, body }) => {
    ensureSeed(); const r = ruleBody(body, null), id = uid('ar'), t = now();
    q.run('INSERT INTO alert_rules VALUES(?,?,?,?,?,?,?,?,?,?)', id, tenant, r.kind, r.name, JSON.stringify(r.params), r.severity, body.enabled === false ? 0 : 1, user.id, t, t);
    audit.log(tenant, user.id, 'alerts.rule.add', 'alert_rule', id, r); return { id, ...r, enabled: body.enabled !== false };
  });
  router.post('/alerts/rules/:id', 'alerts.manage', ({ tenant, user, params, body }) => {
    const cur = q.get('SELECT * FROM alert_rules WHERE id=? AND tenant_id=?', params.id, tenant); if (!cur) throw new HttpError(404, 'Rule not found');
    const r = ruleBody(body, cur), enabled = 'enabled' in body ? (body.enabled ? 1 : 0) : cur.enabled;
    q.run('UPDATE alert_rules SET name=?, params=?, severity=?, enabled=?, updated_at=? WHERE id=?', r.name, JSON.stringify(r.params), r.severity, enabled, now(), cur.id);
    audit.log(tenant, user.id, 'alerts.rule.update', 'alert_rule', cur.id, { ...r, enabled: !!enabled }); return { id: cur.id, ...r, enabled: !!enabled };
  });
  router.del('/alerts/rules/:id', 'alerts.manage', ({ tenant, user, params }) => {
    const cur = q.get('SELECT * FROM alert_rules WHERE id=? AND tenant_id=?', params.id, tenant); if (!cur) throw new HttpError(404, 'Rule not found');
    q.run('DELETE FROM alert_rules WHERE id=?', cur.id); audit.log(tenant, user.id, 'alerts.rule.delete', 'alert_rule', cur.id, { name: cur.name }); return { ok: true };
  });
  router.post('/alerts/evaluate', 'alerts.manage', ({ tenant, user, body }) => { ensureSeed(); const asof = body.asof || today(); if (!/^\d{4}-\d{2}-\d{2}$/.test(asof)) throw new HttpError(400, 'asof must be YYYY-MM-DD'); return evaluate(tenant, user, asof); });
  router.get('/alerts/:id', 'alerts.view', ({ tenant, user, params }) => {
    const a = mustAlert(tenant, user, params.id);
    return { ...a, evidence: JSON.parse(a.evidence), status: effStatus(a, now()), audit: q.all("SELECT seq,ts,actor,action,payload FROM audit WHERE tenant_id=? AND entity='alert' AND entity_id=? ORDER BY seq", tenant, a.id).map(e => ({ ...e, payload: JSON.parse(e.payload) })) };
  });
  router.post('/alerts/:id/ack', 'alerts.ack', ({ tenant, user, params }) => {
    const a = mustAlert(tenant, user, params.id); q.run("UPDATE alerts SET status='acknowledged', acked_by=?, acked_at=?, snooze_until=NULL WHERE id=?", user.id, now(), a.id);
    audit.log(tenant, user.id, 'alerts.ack', 'alert', a.id, { kind: a.kind, previous: a.status }); return { id: a.id, status: 'acknowledged' };
  });
  router.post('/alerts/:id/snooze', 'alerts.ack', ({ tenant, user, params, body }) => {
    const a = mustAlert(tenant, user, params.id), days = body.days === undefined ? 7 : body.days; if (!Number.isInteger(days) || days < 1 || days > 90) throw new HttpError(422, 'days must be an integer 1-90');
    const until = new Date(Date.now() + days * 864e5).toISOString(); q.run("UPDATE alerts SET status='snoozed', snooze_until=? WHERE id=?", until, a.id);
    audit.log(tenant, user.id, 'alerts.snooze', 'alert', a.id, { days, until }); return { id: a.id, status: 'snoozed', snooze_until: until };
  });
  router.post('/alerts/:id/reopen', 'alerts.ack', ({ tenant, user, params }) => {
    const a = mustAlert(tenant, user, params.id); q.run("UPDATE alerts SET status='open', snooze_until=NULL, acked_by=NULL, acked_at=NULL WHERE id=?", a.id);
    audit.log(tenant, user.id, 'alerts.reopen', 'alert', a.id, { previous: a.status }); return { id: a.id, status: 'open' };
  });
}
module.exports = { register, ensureSeed, evaluate, seedPitchShortlist, KINDS, STAGES_ACTIVE };
