'use strict';
// Collection agents (Nemesis principle): agents COLLECT and PROPOSE; humans DECIDE.
// - Scheduler is in-process and starts only when PYTHIA_AGENTS=on (never in tests).
// - Runs are serialised, size/time capped, always logged (failures with the real error), never retried in a loop.
// - Network is only used through lib/feeds.js (https + host allow-list) and an injectable fetch.
const fs = require('node:fs');
const path = require('node:path');
const { q, migrate } = require('./db');
const { now, uid, HttpError } = require('./util');
const audit = require('./audit');
const feeds = require('./feeds');

migrate('agents_001', `
CREATE TABLE agents (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, key TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, interval_min INTEGER NOT NULL, last_run TEXT, status TEXT NOT NULL DEFAULT 'idle', description TEXT, UNIQUE(tenant_id, key));
CREATE TABLE agent_runs (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, agent_key TEXT NOT NULL, started TEXT NOT NULL, finished TEXT, status TEXT NOT NULL, items_new INTEGER NOT NULL DEFAULT 0, items_seen INTEGER NOT NULL DEFAULT 0, error TEXT, note TEXT);
CREATE INDEX agent_runs_idx ON agent_runs(tenant_id, started);
CREATE TABLE agent_proposals (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, agent_key TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, url TEXT, detail TEXT, evidence_label TEXT NOT NULL DEFAULT 'unknown', status TEXT NOT NULL DEFAULT 'pending', decided_by TEXT, decided_at TEXT, created_at TEXT NOT NULL);
CREATE UNIQUE INDEX agent_proposals_dedupe ON agent_proposals(tenant_id, agent_key, kind, title);
CREATE INDEX agent_proposals_status ON agent_proposals(tenant_id, status);
`);

const LABELS = ['club-confirmed', 'vendor-described', 'research-method', 'proposed for our product', 'unknown'];
const OPEN = feeds.OPEN_TENANT;
const REGISTRY_FILE = path.join(__dirname, '..', 'seed', 'sources_registry.json');
const readRegistry = () => JSON.parse(fs.readFileSync(REGISTRY_FILE, 'utf8'));
const today = (d = new Date()) => d.toISOString().slice(0, 10);
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const envInt = (k, d) => { const n = parseInt(process.env[k], 10); return Number.isFinite(n) && n > 0 ? n : d; };
// First http(s) URL in a registry terms_url (some entries carry a trailing note).
const firstUrl = (s) => { const m = /https?:\/\/\S+/.exec(String(s || '')); return m ? m[0] : null; };

// ---------- proposals ----------
function propose(tenant, agentKey, p) {
  const label = LABELS.includes(p.evidence_label) ? p.evidence_label : 'unknown';
  const detail = JSON.stringify(typeof p.detail === 'string' ? { text: p.detail } : (p.detail || {}));
  const r = q.run('INSERT OR IGNORE INTO agent_proposals(id,tenant_id,agent_key,kind,title,url,detail,evidence_label,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
    uid('ap'), tenant, agentKey, p.kind, String(p.title).slice(0, 300), p.url || null, detail, label, 'pending', now());
  return r.changes > 0; // false = already proposed (any status): rejected items are not re-proposed
}
const parseDetail = (d) => { try { const j = JSON.parse(d); return j && typeof j === 'object' ? j : { text: String(d ?? '') }; } catch { return { text: String(d ?? '') }; } };
const shapeProposal = (r) => ({ ...r, detail: parseDetail(r.detail) });

// ---------- agent definitions ----------
// run(ctx) -> { items_new, items_seen, note }. ctx = { tenant, actor, fetch, today }
const DEFS = {
  fixtures: {
    name: 'Fixtures agent', kind: 'collector', interval_min: 1440, enabled: 0, network: true,
    description: 'Fetches Cyprus First Division and cup fixtures/results (openfootball/europe, CC0) through the feeds layer into t_open: cyprus/2023-24_cy1.txt, 2024-25_cy1.txt, 2024-25_cycup.txt (override with PYTHIA_AGENT_CYPRUS_PATHS, comma separated). Rows are labelled with their licence. A header-count mismatch becomes a pending proposal for a human. Disabled until a human has run it once.',
    async run(ctx) {
      if (process.env.PYTHIA_AGENT_FIXTURES_PATH) { // single openfootball football.json path (kept for tests and other leagues)
        const p = process.env.PYTHIA_AGENT_FIXTURES_PATH;
        const r = await feeds.runFeed('openfootball', { actor: ctx.actor, params: { path: p }, fetch: ctx.fetch });
        if (r.status === 'error') throw new Error(r.error);
        return { items_new: r.rows_new, items_seen: r.rows, note: `${p}: ${r.detail || ''}` };
      }
      const paths = String(process.env.PYTHIA_AGENT_CYPRUS_PATHS || 'cyprus/2023-24_cy1.txt,cyprus/2024-25_cy1.txt,cyprus/2024-25_cycup.txt').split(',').map(x => x.trim()).filter(Boolean);
      let nw = 0, seen = 0; const notes = [], errs = [];
      for (const p of paths) {
        const r = await feeds.runFeed('openfootball_txt', { actor: ctx.actor, params: { path: p }, fetch: ctx.fetch });
        if (r.status === 'error') { errs.push(`${p}: ${r.error}`); continue; }
        nw += r.rows_new; seen += r.rows; notes.push(`${p}: ${r.detail || ''}`);
        if (/WARNING/.test(r.detail || '')) propose(ctx.tenant, 'fixtures', { kind: 'coverage_gap', title: `${p}: parsed rows differ from the file header count`, url: null, evidence_label: 'research-method', detail: { text: r.detail, path: p } });
      }
      if (errs.length && !notes.length) throw new Error(errs.join('; '));
      return { items_new: nw, items_seen: seen, note: [...notes, ...errs.map(e => 'ERROR ' + e)].join(' | ') };
    },
  },
  identity: {
    name: 'Identity agent (Wikidata)', kind: 'collector', interval_min: 10080, enabled: 0, network: true,
    description: 'Reads Cypriot association-football players from the public Wikidata SPARQL endpoint (CC0) into open_people in t_open. Polite: identifying User-Agent, page cap, pauses. Disabled until a human has run it once.',
    async run(ctx) {
      const delay = envInt('PYTHIA_WIKIDATA_DELAY_MS', 1500);
      const r = await feeds.runFeed('wikidata', { actor: ctx.actor, params: { delay_ms: delay }, fetch: ctx.fetch });
      if (r.status === 'error') throw new Error(r.error);
      return { items_new: r.rows_new, items_seen: r.rows, note: r.detail || '' };
    },
  },
  licence: {
    name: 'Licence watcher', kind: 'watcher', interval_min: 1440, enabled: 1, network: false,
    description: 'Reads renewal dates in the workspace sources table (and the research registry) and proposes a review when a licence renewal is within PYTHIA_AGENT_LICENCE_DAYS (default 270). Local only.',
    async run(ctx) {
      const days = envInt('PYTHIA_AGENT_LICENCE_DAYS', 270);
      const limit = today(new Date(Date.parse(ctx.today) + days * 864e5));
      const rows = q.all('SELECT id,name,renewal_date,commercial_use,export_allowed,licence_type FROM sources WHERE tenant_id=? AND renewal_date IS NOT NULL', ctx.tenant).map(s => ({ ...s, origin: 'workspace sources table' }));
      const have = new Set(q.all('SELECT name FROM sources WHERE tenant_id=?', ctx.tenant).map(s => norm(s.name)));
      for (const r of readRegistry()) if (r.renewal_date && !have.has(norm(r.name))) rows.push({ id: 'registry:' + r.id, name: r.name, renewal_date: r.renewal_date, commercial_use: r.commercial_use, export_allowed: r.export_allowed_default ? 1 : 0, licence_type: r.category, origin: 'research registry' });
      let created = 0;
      for (const s of rows) {
        if (s.renewal_date > limit) continue;
        const left = Math.round((Date.parse(s.renewal_date) - Date.parse(ctx.today)) / 864e5);
        if (propose(ctx.tenant, 'licence', { kind: 'licence_renewal', title: `${s.name}: licence renewal date ${s.renewal_date}`, evidence_label: 'unknown',
          detail: { text: `Renewal date ${s.renewal_date} (${left < 0 ? Math.abs(left) + ' days past' : left + ' days away'}) is inside the ${days}-day watch window. A human should read the contract, decide whether to renew, and record the outcome. The date itself comes from the ${s.origin} and has not been checked against the contract.`, source_id: s.id, renewal_date: s.renewal_date, days_to_renewal: left, commercial_use: s.commercial_use, export_allowed: !!s.export_allowed } })) created++;
      }
      return { items_new: created, items_seen: rows.length, note: `${rows.length} source(s) with a renewal date; window ${days} days` };
    },
  },
  coverage: {
    name: 'Coverage auditor', kind: 'auditor', interval_min: 1440, enabled: 1, network: false,
    description: 'Compares open_fixtures in t_open with what a complete double round-robin would hold for the teams seen, and records gaps (missing fixtures, uneven team counts, past fixtures without a result) as proposals. Heuristic, not an official schedule.',
    async run(ctx) {
      const fx = q.all("SELECT source,dataset,competition,home,away,match_date,status,home_goals FROM open_fixtures WHERE tenant_id=? AND source<>'statsbomb'", OPEN);
      if (!fx.length) return { items_new: 0, items_seen: 0, note: 'No open fixtures ingested yet; nothing to audit' };
      const groups = new Map();
      for (const f of fx) { const k = `${f.source}|${f.dataset}`; (groups.get(k) || groups.set(k, []).get(k)).push(f); }
      let created = 0, seen = 0; const grace = today(new Date(Date.parse(ctx.today) - 3 * 864e5));
      for (const [k, list] of groups) {
        const [source, dataset] = k.split('|'); const label = `${source} ${dataset}`; seen += list.length;
        const per = new Map(); for (const f of list) for (const t of [f.home, f.away]) per.set(t, (per.get(t) || 0) + 1);
        const n = per.size, expected = n * (n - 1), perTeam = 2 * (n - 1);
        const mk = (kind, title, text, extra) => propose(ctx.tenant, 'coverage', { kind, title, evidence_label: 'research-method', detail: { text, source, dataset, teams: n, ...extra } }) && created++;
        if (n >= 4 && list.length < expected) mk('coverage_gap', `${label}: ${list.length} fixtures stored, ${expected} expected for ${n} teams`, `A complete double round-robin of the ${n} teams seen would have ${expected} fixtures; ${list.length} are stored. Splits into phases would raise the expected number, so treat this as a prompt to check, not a finding.`, { stored: list.length, expected });
        const uneven = [...per].filter(([, c]) => c !== perTeam).map(([t, c]) => `${t} (${c})`);
        if (n >= 4 && uneven.length) mk('coverage_gap', `${label}: ${uneven.length} team(s) without ${perTeam} fixtures`, `Teams whose fixture count differs from ${perTeam}: ${uneven.slice(0, 12).join(', ')}${uneven.length > 12 ? ', ...' : ''}.`, { teams_off: uneven.length });
        const missing = list.filter(f => f.status === 'scheduled' && f.match_date && f.match_date < grace);
        if (missing.length) mk('coverage_gap', `${label}: ${missing.length} past fixture(s) without a result`, `Fixtures dated before ${grace} that are still scheduled with no score, for example ${missing.slice(0, 3).map(f => `${f.home} v ${f.away} (${f.match_date})`).join('; ')}. The feed may be stale or the match unplayed.`, { missing_results: missing.length });
        const noScore = list.filter(f => f.status === 'played' && f.home_goals == null);
        if (noScore.length) mk('coverage_gap', `${label}: ${noScore.length} played fixture(s) with unknown score`, 'Played fixtures with no stored score; the score is unknown (not zero).', { unknown_scores: noScore.length });
      }
      return { items_new: created, items_seen: seen, note: `${groups.size} dataset(s), ${seen} fixtures checked` };
    },
  },
  scout: {
    name: 'Source scout', kind: 'scout', interval_min: 10080, enabled: 1, network: false,
    description: 'Proposes NEW sources from the static candidate list in seed/sources_registry.json that are not yet in the sources table. No web crawling. Sources whose registry terms say prohibited or restricted are never proposed. Approval only records the source (export off); it does not enable any fetching.',
    async run(ctx) {
      const have = q.all('SELECT id,name FROM sources WHERE tenant_id=?', ctx.tenant);
      const known = (r) => have.some(s => s.id === 'sr_' + r.id || norm(s.name).includes(norm(r.id)));
      const cap = envInt('PYTHIA_AGENT_SCOUT_BATCH', 8); let created = 0, cands = 0;
      for (const r of readRegistry()) {
        if (r.commercial_use === 'prohibited' || r.commercial_use === 'restricted' || known(r)) continue; cands++;
        if (created >= cap) continue;
        const fetchable = feeds.ADAPTERS.some(a => norm(a.id) === norm(r.id) || (r.id === 'football-data-co-uk' && a.id === 'football_data'));
        if (propose(ctx.tenant, 'scout', { kind: 'source', title: `Add source: ${r.name}`, url: firstUrl(r.terms_url), evidence_label: r.label,
          detail: { text: `${r.notes || 'No notes.'} Terms status: commercial use ${r.commercial_use}; Cyprus coverage ${r.cyprus_coverage_status}; category ${r.category}. ${fetchable ? 'A feed adapter exists but stays gated by its own enable flag.' : 'No automated fetching is implemented for it.'} Approving only records it in the sources register with export OFF.`,
            registry_id: r.id, name: r.name, category: r.category, commercial_use: r.commercial_use, cyprus_coverage_status: r.cyprus_coverage_status, data_types: r.data_types, notes: r.notes, terms_url: firstUrl(r.terms_url), registry_label: r.label } })) created++;
      }
      return { items_new: created, items_seen: cands, note: `${cands} candidate(s) not yet in sources; ${created} newly proposed (batch cap ${cap})` };
    },
  },
  alerts: {
    name: 'Alerts agent', kind: 'evaluator', interval_min: 60, enabled: 1, network: false,
    description: 'Calls the existing alerts evaluation (modules/70_alerts) for this workspace on schedule. Rule-based; creates alerts through the same dedupe as the manual button.',
    async run(ctx) {
      let mod; try { mod = require('../modules/70_alerts'); } catch (e) { return { items_new: 0, items_seen: 0, note: `Skipped: alerts module not importable (${e.message})` }; }
      if (typeof mod.evaluate !== 'function') return { items_new: 0, items_seen: 0, note: 'Skipped: alerts module exports no evaluate()' };
      if (typeof mod.ensureSeed === 'function') mod.ensureSeed();
      const r = mod.evaluate(ctx.tenant, { id: 'agent:alerts' }, ctx.today);
      return { items_new: r.created, items_seen: r.created + r.refreshed, note: `${r.created} new, ${r.refreshed} refreshed alert(s)` };
    },
  },
};
// One synthetic collector per dataset in seed/data_catalogue.json. Synthetic mode only ever writes to a synthetic tenant. The real-source plan is
// recorded in the catalogue and shown on the Data Catalogue page: a dataset whose real status is "blocked" cannot be collected yet, whatever this agent does.
const collectors = require('./collectors');
for (const ds of collectors.CATALOGUE.datasets) {
  DEFS['collect_' + ds.key] = {
    name: 'Collector: ' + ds.name, kind: 'synthetic_collector', interval_min: 10080, enabled: 1, network: false,
    description: `Synthetic mode: makes sure the demo version of "${ds.name}" exists and reports row counts. Real mode: ${ds.real.status}${ds.real.blocked_by ? ' (' + ds.real.blocked_by + ')' : ''}. Source plan: ${ds.real.source}.`,
    async run(ctx) {
      const r = collectors.ensure(ds.key, ctx.tenant); if (r.skipped) return { items_new: 0, items_seen: 0, note: r.note };
      const total = Object.values(r.counts).reduce((a, n) => a + (n || 0), 0);
      return { items_new: 0, items_seen: total, note: `Synthetic ${ds.key}: ${Object.entries(r.counts).map(([t, n]) => `${t} ${n}`).join(', ')}. Real source: ${ds.real.status}.` };
    },
  };
}
const KEYS = Object.keys(DEFS);
const intervalFor = (k) => envInt('PYTHIA_AGENT_INTERVAL_' + k.toUpperCase(), 0) || DEFS[k].interval_min;

// ---------- registry of agents per tenant ----------
function ensureAgents(tenant) {
  for (const k of KEYS) {
    const d = DEFS[k];
    q.run('INSERT OR IGNORE INTO agents(id,tenant_id,key,name,kind,enabled,interval_min,status,description) VALUES(?,?,?,?,?,?,?,?,?)', uid('ag'), tenant, k, d.name, d.kind, d.enabled, intervalFor(k), 'idle', d.description);
    q.run('UPDATE agents SET name=?,kind=?,description=? WHERE tenant_id=? AND key=?', d.name, d.kind, d.description, tenant, k);
    if (process.env['PYTHIA_AGENT_INTERVAL_' + k.toUpperCase()]) q.run('UPDATE agents SET interval_min=? WHERE tenant_id=? AND key=?', intervalFor(k), tenant, k);
  }
}
const opTenants = () => q.all('SELECT id FROM tenants WHERE id<>?', OPEN).map(t => t.id);
// A crashed process may have left runs 'running'; close them honestly.
function recoverStale() {
  const n = q.run("UPDATE agent_runs SET status='error', finished=?, error='Process stopped before this run finished' WHERE status='running'", now()).changes;
  q.run("UPDATE agents SET status='idle' WHERE status='running'");
  return n;
}

function isDue(row, nowMs = Date.now()) {
  if (!row.enabled || row.status === 'running') return false;
  if (!row.last_run) return true;
  return nowMs - Date.parse(row.last_run) >= row.interval_min * 60000;
}

// ---------- run engine ----------
let chain = Promise.resolve(); const queued = new Set();
async function execute(tenant, key, o) {
  const def = DEFS[key]; const runId = uid('ar'); const started = now();
  q.run("INSERT INTO agent_runs(id,tenant_id,agent_key,started,status) VALUES(?,?,?,?,'running')", runId, tenant, key, started);
  q.run("UPDATE agents SET status='running', last_run=? WHERE tenant_id=? AND key=?", started, tenant, key); // last_run set at start: a failure waits a full interval, never a retry loop
  const maxMs = o.maxRunMs || envInt('PYTHIA_AGENT_MAX_RUN_SEC', 120) * 1000;
  let timer; const ctx = { tenant, actor: o.actor, fetch: o.fetch || globalThis.fetch, today: o.today || today() };
  try {
    const r = await Promise.race([Promise.resolve().then(() => def.run(ctx)), new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(`Timed out after ${maxMs / 1000} s`)), maxMs); })]);
    const note = (o.fetch && def.network ? '[not live: injected fetch] ' : '') + String(r.note || ''); // fixture/test runs must never read as live
    q.run("UPDATE agent_runs SET finished=?,status='ok',items_new=?,items_seen=?,note=? WHERE id=?", now(), r.items_new | 0, r.items_seen | 0, note.slice(0, 500), runId);
    q.run("UPDATE agents SET status='idle' WHERE tenant_id=? AND key=?", tenant, key);
    audit.log(tenant, o.actor, 'agent.run', 'agent', key, { run: runId, items_new: r.items_new | 0, items_seen: r.items_seen | 0, note: String(r.note || '').slice(0, 200) });
    return { id: runId, agent_key: key, status: 'ok', items_new: r.items_new | 0, items_seen: r.items_seen | 0, note, error: null };
  } catch (e) {
    const msg = String(e && e.message || e).slice(0, 500);
    q.run("UPDATE agent_runs SET finished=?,status='error',error=? WHERE id=?", now(), msg, runId);
    q.run("UPDATE agents SET status='error' WHERE tenant_id=? AND key=?", tenant, key);
    audit.log(tenant, o.actor, 'agent.run_failed', 'agent', key, { run: runId, error: msg.slice(0, 200) });
    return { id: runId, agent_key: key, status: 'error', items_new: 0, items_seen: 0, note: '', error: msg };
  } finally { clearTimeout(timer); }
}
// Serialised: one agent at a time across the process. Never throws for agent failures (they are logged).
function runAgent(tenant, key, o = {}) {
  if (!DEFS[key]) throw new HttpError(404, 'Unknown agent');
  ensureAgents(tenant);
  const k = tenant + ':' + key; if (queued.has(k)) throw new HttpError(409, 'This agent is already running or queued');
  queued.add(k);
  const p = chain.then(() => execute(tenant, key, { actor: 'scheduler', ...o }));
  chain = p.catch(() => {});
  return p.finally(() => queued.delete(k));
}

// ---------- scheduler ----------
let timer = null, ticking = false, schedFetch;
async function tick({ nowMs = Date.now(), fetch: f } = {}) {
  if (ticking) return []; ticking = true; const ran = [];
  try {
    for (const t of opTenants()) {
      ensureAgents(t);
      for (const row of q.all('SELECT * FROM agents WHERE tenant_id=? ORDER BY key', t)) {
        if (!isDue(row, nowMs)) continue;
        try { ran.push(await runAgent(t, row.key, { actor: 'scheduler', fetch: f || schedFetch })); } catch (e) { /* already queued */ }
      }
    }
  } finally { ticking = false; }
  return ran;
}
const schedulerEnabled = () => String(process.env.PYTHIA_AGENTS || '').toLowerCase() === 'on';
function start({ tickMs = 60000, fetch: f } = {}) {
  if (!schedulerEnabled() || timer) return false;
  schedFetch = f; recoverStale();
  timer = setInterval(() => { tick().catch(e => console.error('agent tick failed:', e.message)); }, tickMs); timer.unref();
  return true;
}
function stop() { if (timer) clearInterval(timer); timer = null; }
const schedulerRunning = () => !!timer;

// ---------- queries ----------
function listAgents(tenant) {
  ensureAgents(tenant); const day = today() + 'T00:00:00.000Z';
  return q.all('SELECT * FROM agents WHERE tenant_id=? ORDER BY rowid', tenant).map(a => {
    const last = q.get('SELECT id,started,finished,status,items_new,items_seen,error,note FROM agent_runs WHERE tenant_id=? AND agent_key=? ORDER BY started DESC, rowid DESC LIMIT 1', tenant, a.key);
    const tot = q.get('SELECT COALESCE(SUM(items_new),0) AS n, COUNT(*) AS runs FROM agent_runs WHERE tenant_id=? AND agent_key=?', tenant, a.key);
    const today_ = q.get("SELECT COALESCE(SUM(items_new),0) AS n FROM agent_runs WHERE tenant_id=? AND agent_key=? AND started>=?", tenant, a.key, day);
    const pend = q.get("SELECT COUNT(*) AS n FROM agent_proposals WHERE tenant_id=? AND agent_key=? AND status='pending'", tenant, a.key).n;
    const next = a.enabled && a.last_run ? new Date(Date.parse(a.last_run) + a.interval_min * 60000).toISOString() : null;
    return { ...a, enabled: !!a.enabled, network: DEFS[a.key].network, state: !a.enabled ? 'disabled' : a.status === 'running' ? 'running' : a.status === 'error' ? 'error' : 'idle', last: last || null, items_total: tot.n, runs_total: tot.runs, items_today: today_.n, pending: pend, next_due: next, scheduler_on: schedulerRunning() };
  });
}
function summary(tenant) {
  ensureAgents(tenant); const day = today() + 'T00:00:00.000Z';
  return { pending: q.get("SELECT COUNT(*) AS n FROM agent_proposals WHERE tenant_id=? AND status='pending'", tenant).n,
    items_today: q.get('SELECT COALESCE(SUM(items_new),0) AS n FROM agent_runs WHERE tenant_id=? AND started>=?', tenant, day).n,
    agents_enabled: q.get('SELECT COUNT(*) AS n FROM agents WHERE tenant_id=? AND enabled=1', tenant).n,
    last_run: q.get('SELECT MAX(started) AS s FROM agent_runs WHERE tenant_id=?', tenant).s || null };
}
const listRuns = (tenant, { limit = 50, agent } = {}) => q.all(`SELECT id,agent_key,started,finished,status,items_new,items_seen,error,note FROM agent_runs WHERE tenant_id=?${agent ? ' AND agent_key=?' : ''} ORDER BY started DESC, rowid DESC LIMIT ?`, tenant, ...(agent ? [agent] : []), Math.min(500, Math.max(1, limit)));
function listProposals(tenant, { status, limit = 200 } = {}) {
  const w = ['tenant_id=?'], a = [tenant]; if (status) { w.push('status=?'); a.push(status); }
  return q.all(`SELECT * FROM agent_proposals WHERE ${w.join(' AND ')} ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, created_at DESC, rowid DESC LIMIT ?`, ...a, Math.min(500, Math.max(1, limit))).map(shapeProposal);
}
// Live evidence: has a network agent ever finished OK with data? Only agent_runs can say so.
function liveStatus(tenant) {
  const nets = KEYS.filter(k => DEFS[k].network);
  const r = q.get(`SELECT MAX(finished) AS at, COUNT(*) AS n FROM agent_runs WHERE tenant_id=? AND status='ok' AND items_seen>0 AND COALESCE(note,'') NOT LIKE '[not live%' AND agent_key IN (${nets.map(() => '?').join(',')})`, tenant, ...nets);
  return { ran_on_live_data: r.n > 0, last_ok_at: r.at || null, network_agents: nets };
}

// ---------- governance ----------
function setEnabled(tenant, user, key, enabled) {
  if (!DEFS[key]) throw new HttpError(404, 'Unknown agent'); ensureAgents(tenant);
  const cur = q.get('SELECT enabled FROM agents WHERE tenant_id=? AND key=?', tenant, key).enabled;
  const next = enabled === undefined ? (cur ? 0 : 1) : (enabled ? 1 : 0);
  q.run('UPDATE agents SET enabled=? WHERE tenant_id=? AND key=?', next, tenant, key);
  audit.log(tenant, user.id, next ? 'agent.enable' : 'agent.disable', 'agent', key, {});
  return { key, enabled: !!next };
}
function decide(tenant, user, id, action, reason) {
  const p = q.get('SELECT * FROM agent_proposals WHERE id=? AND tenant_id=?', id, tenant);
  if (!p) throw new HttpError(404, 'Unknown proposal');
  if (p.status !== 'pending') throw new HttpError(409, `Proposal already ${p.status}`);
  reason = String(reason || '').trim();
  if (action === 'reject' && reason.length < 3) throw new HttpError(422, 'A reason is required to reject a proposal');
  const d = parseDetail(p.detail); let sourceId = null;
  q.tx(() => {
    if (action === 'approve' && p.kind === 'source') {
      sourceId = 'sr_' + (d.registry_id || uid('x'));
      if (!q.get('SELECT 1 AS x FROM sources WHERE id=? AND tenant_id=?', sourceId, tenant)) {
        // Approval records the source only. export_allowed is ALWAYS 0: a human must change it after reading the terms.
        q.run('INSERT INTO sources(id,tenant_id,name,kind,licence_type,commercial_use,export_allowed,renewal_date,notes) VALUES(?,?,?,?,?,?,0,NULL,?)', sourceId, tenant, d.name || p.title.replace(/^Add source:\s*/, ''), d.category || 'unknown', `unverified (registry label: ${d.registry_label || 'unknown'})`, d.commercial_use || 'unknown', `${d.notes || ''} Terms: ${d.terms_url || p.url || 'n/a'}. Added from an agent proposal approved by ${user.id}; not exportable until a human confirms the licence.`.trim());
        audit.log(tenant, user.id, 'source.add', 'source', sourceId, { name: d.name, via: 'agent_proposal', proposal: id, export_allowed: 0 });
      } else sourceId = null;
    }
    if (reason) d.decision_reason = reason;
    q.run('UPDATE agent_proposals SET status=?, decided_by=?, decided_at=?, detail=? WHERE id=?', action === 'approve' ? 'approved' : 'rejected', user.id, now(), JSON.stringify(d), id);
    audit.log(tenant, user.id, action === 'approve' ? 'agent.proposal_approved' : 'agent.proposal_rejected', 'proposal', id, { agent: p.agent_key, kind: p.kind, title: p.title, reason: reason || null, source_added: sourceId });
  });
  return shapeProposal(q.get('SELECT * FROM agent_proposals WHERE id=?', id));
}

module.exports = { DEFS, KEYS, ensureAgents, isDue, runAgent, tick, start, stop, schedulerRunning, schedulerEnabled, listAgents, summary, listRuns, listProposals, liveStatus, setEnabled, decide, propose, recoverStale };
