'use strict';
// Big-picture reactor model (module 75). Read-only. Assembled ONLY from real rows.
// Rule: a missing table, or an empty one, gives null (with a reason), never an invented 0.
const { q } = require('../lib/db');
const audit = require('../lib/audit');
const feeds = require('../lib/feeds');

const tableExists = (t) => { try { return !!q.get("SELECT 1 AS x FROM sqlite_master WHERE type='table' AND name=?", t); } catch { return false; } };
const colsOf = (t) => { try { return new Set(q.all(`PRAGMA table_info(${t})`).map(c => c.name)); } catch { return new Set(); } };
const safe = (fn, dflt = null) => { try { return fn(); } catch { return dflt; } };
const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
// count rows; null when the table is absent or has no matching rows
function count(table, where = '1=1', ...args) {
  if (!tableExists(table)) return null;
  const r = safe(() => q.get(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`, ...args));
  return r && r.n > 0 ? r.n : null;
}
const clip = (s, n = 84) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : s; };
const iso = (s) => (s ? String(s) : null);
const KINDS = new Set(['open', 'official', 'paid', 'club', 'synthetic']);
const DAY = 864e5;

function build(tenant) {
  const T = feeds.OPEN_TENANT;
  const since = new Date(Date.now() - 7 * DAY).toISOString();
  const tn = safe(() => q.get('SELECT is_synthetic FROM tenants WHERE id=?', tenant));
  const tenantSynthetic = !!(tn && tn.is_synthetic);
  const ports = []; const items = [];
  const addItems = (port, rows) => { for (const r of rows) if (r.title) items.push({ title: clip(r.title), port: port.id, kind: port.kind, at: iso(r.at), is_synthetic: !!port.is_synthetic }); };

  // 1. open feeds, one port per adapter
  let adapters = [];
  safe(() => { adapters = feeds.listFeeds(T); }, []);
  const hasFx = tableExists('open_fixtures');
  for (const f of adapters) {
    const port = { id: 'feed:' + f.id, label: f.name, kind: /official/i.test(f.id) ? 'official' : 'open', enabled: !!f.enabled, items_total: null, items_recent: [], recent_7d: null, last_run: null, last_status: null, is_synthetic: false, note: f.note || null };
    if (f.last_run) { port.last_run = iso(f.last_run.finished || f.last_run.started); port.last_status = f.last_run.status || null; }
    if (hasFx) {
      const n = count('open_fixtures', 'tenant_id=? AND source=?', T, f.id) || 0;
      const pm = count('open_player_matches', 'tenant_id=? AND source=?', T, f.id) || 0;
      port.items_total = n + pm > 0 ? n + pm : null;
      port.items_recent = safe(() => q.all('SELECT home,away,ingested_at FROM open_fixtures WHERE tenant_id=? AND source=? ORDER BY ingested_at DESC, id DESC LIMIT 8', T, f.id), []).map(r => ({ title: `${r.home} v ${r.away}`, at: iso(r.ingested_at) }));
      const r7 = safe(() => q.get('SELECT COUNT(*) AS n FROM open_fixtures WHERE tenant_id=? AND source=? AND ingested_at>=?', T, f.id, since));
      port.recent_7d = r7 && r7.n > 0 ? r7.n : null;
    }
    addItems(port, port.items_recent.slice(0, 6));
    ports.push(port);
  }

  // 2. agent collectors (tables may not exist yet)
  if (tableExists('agents')) {
    const ac = colsOf('agents'), rc = colsOf('agent_runs'), pc = colsOf('agent_proposals');
    const scope = (c) => (c.has('tenant_id') ? ` AND tenant_id IN ('${T}', ?)` : '');
    const sarg = (c) => (c.has('tenant_id') ? [tenant] : []);
    const agents = safe(() => q.all(`SELECT * FROM agents WHERE 1=1${scope(ac)} ORDER BY ${ac.has('name') ? 'name' : 'rowid'}`, ...sarg(ac)), []);
    for (const a of agents) {
      const key = a.key ?? a.id; if (key == null) continue;
      const syn = a.kind === 'synthetic_collector', kind = syn ? 'synthetic' : (KINDS.has(a.kind) && a.kind !== 'synthetic' ? a.kind : 'open');
      const port = { id: 'agent:' + key, label: a.name || String(key), kind, enabled: a.enabled === undefined ? false : !!a.enabled, items_total: null, items_recent: [], recent_7d: null, last_run: iso(a.last_run), last_status: a.status || null, is_synthetic: syn };
      if (tableExists('agent_proposals') && pc.has('agent_key')) {
        port.items_total = count('agent_proposals', `agent_key=?${scope(pc)}`, key, ...sarg(pc));
        const tcol = pc.has('title') ? 'title' : null, acol = pc.has('created_at') ? 'created_at' : null;
        if (tcol) {
          port.items_recent = safe(() => q.all(`SELECT title${acol ? ',created_at' : ''} FROM agent_proposals WHERE agent_key=?${scope(pc)} ORDER BY ${acol || 'rowid'} DESC LIMIT 8`, key, ...sarg(pc)), []).map(r => ({ title: r.title, at: iso(r.created_at) }));
          if (acol) { const r7 = safe(() => q.get(`SELECT COUNT(*) AS n FROM agent_proposals WHERE agent_key=? AND created_at>=?${scope(pc)}`, key, since, ...sarg(pc))); port.recent_7d = r7 && r7.n > 0 ? r7.n : null; }
        }
      }
      if (!port.last_run && tableExists('agent_runs') && rc.has('agent_key') && rc.has('started')) {
        const lr = safe(() => q.get(`SELECT started,finished,status FROM agent_runs WHERE agent_key=?${scope(rc)} ORDER BY started DESC LIMIT 1`, key, ...sarg(rc)));
        if (lr) { port.last_run = iso(lr.finished || lr.started); port.last_status = port.last_status || lr.status || null; }
      }
      addItems(port, port.items_recent.slice(0, 6));
      ports.push(port);
    }
  }

  // 3. sources register (tenant rows; synthetic if the tenant is)
  if (tableExists('sources')) {
    const rows = safe(() => q.all('SELECT name,renewal_date FROM sources WHERE tenant_id=? ORDER BY rowid DESC', tenant), []);
    const port = { id: 'sources', label: 'Sources register', kind: 'official', enabled: rows.length > 0, items_total: rows.length || null, items_recent: rows.slice(0, 8).map(r => ({ title: r.name, at: null })), recent_7d: null, last_run: null, last_status: null, is_synthetic: tenantSynthetic, note: 'Licence and rights register, not a data collector.' };
    if (!tenantSynthetic) addItems(port, port.items_recent.slice(0, 4)); // seeded demo register rows are not travelled as items
    ports.push(port);
  }

  // 4. synthetic demo workspace: its own port, never counted as real
  if (tenantSynthetic) {
    const parts = [['players', count('players', 'tenant_id=?', tenant)], ['player_seasons', count('player_seasons', 'tenant_id=?', tenant)], ['transfers', count('transfers', 'tenant_id=?', tenant)]];
    const tot = parts.reduce((s, p) => s + (p[1] || 0), 0);
    ports.push({ id: 'synthetic', label: 'Demo workspace', kind: 'synthetic', enabled: tot > 0, items_total: tot > 0 ? tot : null, items_recent: [], recent_7d: null, last_run: null, last_status: null, is_synthetic: true, note: 'Synthetic sample: generated rows, no real players or clubs.', parts: Object.fromEntries(parts) });
  }

  // loop stages with real counts
  const stage = (id, label, href, table, where, args, what) => {
    if (!tableExists(table)) return { id, label, href, count: null, reason: `${table} table not present`, what };
    const n = count(table, where, ...args);
    return { id, label, href, count: n, reason: n === null ? 'no rows yet' : null, what };
  };
  const stages = [
    stage('brief', 'Brief', '#/brief', 'briefs', 'tenant_id=?', [tenant], 'briefs'),
    stage('score', 'Score', '#/scouting', 'scouts_scores', 'tenant_id=?', [tenant], 'scout scores'),
    stage('forecast', 'Forecast', '#/forecast', 'frozen_forecasts', 'tenant_id=?', [tenant], 'frozen forecasts'),
    stage('decide', 'Decide', '#/decisions', 'decisions', 'tenant_id=?', [tenant], 'decisions'),
    stage('prove', 'Prove', '#/ledger', 'frozen_forecasts', 'tenant_id=? AND outcome_minutes IS NOT NULL', [tenant], 'matured outcomes'),
  ];

  { const b = stages[0]; b.locked = count('brief_versions', "tenant_id=? AND status='locked'", tenant); }
  // core
  const sum = (arr) => arr.reduce((s, p) => s + (num(p.items_total) || 0), 0);
  const realN = sum(ports.filter(p => !p.is_synthetic && !String(p.id).startsWith('agent:') && p.id !== 'sources')), synN = sum(ports.filter(p => p.is_synthetic));
  const v = safe(() => audit.verifyCached(tenant));
  const ev = count('audit', 'tenant_id=?', tenant);
  const act7 = ports.reduce((s, p) => s + (num(p.recent_7d) || 0), 0);
  const core = { records_real: realN || null, records_synthetic: synN || null, records_total: realN + synN || null, audit: { ok: v ? !!v.ok : null, broken_at: v && !v.ok ? v.brokenAt : null, events: ev } };

  items.sort((a, b) => (b.at || '').localeCompare(a.at || ''));
  return {
    generated_at: new Date().toISOString(), tenant, tenant_is_synthetic: tenantSynthetic,
    ports, stages, core, items: items.slice(0, 36),
    activity: { items_7d: act7 || null, note: act7 ? 'Items ingested or proposed in the last 7 days.' : 'No recorded ingestion in the last 7 days.' },
    notice: 'Counts and titles are real rows; the order they travel in is illustrative. Synthetic rows are flagged and never added to the real total.',
  };
}

function register(router) {
  router.get('/reactor', 'pool.view', ({ tenant }) => build(tenant));
}
module.exports = { register, build };
