'use strict';
// Data-feed framework: adapters for open football data, ingested into tenant t_open only.
// Never touches t_demo (synthetic). Every row carries source, licence and attribution.
// Network access is injectable (opts.fetch) so tests never hit the internet.
const { q, migrate } = require('./db');
const { now, uid, HttpError } = require('./util');
const audit = require('./audit');

const OPEN_TENANT = 't_open';

migrate('feeds_001', `
CREATE TABLE feed_runs (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, feed_id TEXT NOT NULL, started TEXT NOT NULL, finished TEXT, status TEXT NOT NULL, rows INTEGER NOT NULL DEFAULT 0, rows_new INTEGER NOT NULL DEFAULT 0, rows_updated INTEGER NOT NULL DEFAULT 0, error TEXT, params TEXT, actor TEXT);
CREATE INDEX feed_runs_idx ON feed_runs(tenant_id, feed_id, started);
CREATE TABLE open_fixtures (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id TEXT NOT NULL, source TEXT NOT NULL, source_id TEXT NOT NULL, dataset TEXT, competition TEXT, season TEXT, round TEXT, match_date TEXT, kickoff TEXT, home TEXT NOT NULL, away TEXT NOT NULL, home_goals INTEGER, away_goals INTEGER, status TEXT NOT NULL, has_events INTEGER NOT NULL DEFAULT 0, licence TEXT NOT NULL, attribution TEXT NOT NULL, ingested_at TEXT NOT NULL, UNIQUE(tenant_id, source, source_id));
CREATE INDEX open_fixtures_idx ON open_fixtures(tenant_id, match_date);
CREATE TABLE open_player_matches (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id TEXT NOT NULL, source TEXT NOT NULL, source_id TEXT NOT NULL, match_source_id TEXT NOT NULL, player_ref TEXT NOT NULL, player_name TEXT NOT NULL, team TEXT, minutes REAL NOT NULL, goals INTEGER NOT NULL DEFAULT 0, shots INTEGER NOT NULL DEFAULT 0, passes INTEGER NOT NULL DEFAULT 0, passes_completed INTEGER NOT NULL DEFAULT 0, tackles INTEGER NOT NULL DEFAULT 0, interceptions INTEGER NOT NULL DEFAULT 0, pressures INTEGER NOT NULL DEFAULT 0, licence TEXT NOT NULL, attribution TEXT NOT NULL, ingested_at TEXT NOT NULL, UNIQUE(tenant_id, source, source_id));
CREATE INDEX open_pm_idx ON open_player_matches(tenant_id, source, player_ref);
`);
// Identity spine rows (Wikidata, CC0). Stored only in t_open, stamped with source + licence.
migrate('feeds_002_people', `
CREATE TABLE open_people (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id TEXT NOT NULL, source TEXT NOT NULL, qid TEXT NOT NULL, label TEXT, birth_date TEXT, birth_precision INTEGER, positions TEXT NOT NULL DEFAULT '[]', citizenship TEXT, source_url TEXT, licence TEXT NOT NULL, attribution TEXT NOT NULL, ingested_at TEXT NOT NULL, UNIQUE(tenant_id, source, qid));
CREATE INDEX open_people_idx ON open_people(tenant_id, source);
`);

// Per-fixture coverage support: free-text status note from the source (for example "[awarded]") and per-dataset header reconciliation.
migrate('feeds_003_coverage', `
ALTER TABLE open_fixtures ADD COLUMN status_note TEXT;
CREATE TABLE open_datasets (tenant_id TEXT NOT NULL, source TEXT NOT NULL, dataset TEXT NOT NULL, declared_matches INTEGER, parsed_matches INTEGER NOT NULL, last_ok_at TEXT NOT NULL, PRIMARY KEY (tenant_id, source, dataset));
`);

// ---------- small helpers ----------
function parseCSV(text) {
  const rows = []; let row = [], f = '', inQ = false;
  text = String(text).replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else inQ = false; } else f += c; }
    else if (c === '"') inQ = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); f = ''; if (row.some(x => x !== '')) rows.push(row); row = []; }
    else f += c;
  }
  row.push(f); if (row.some(x => x !== '')) rows.push(row);
  if (!rows.length) return [];
  const head = rows[0].map(h => h.trim());
  return rows.slice(1).map(r => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
}
function isoDate(s) {
  s = String(s || '').trim(); if (!s) return null;
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s); if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2}|\d{4})$/.exec(s);
  if (m) { let y = +m[3]; if (m[3].length === 2) y += y < 70 ? 2000 : 1900; return `${y}-${String(m[2]).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`; }
  return null;
}
const intOrNull = (v) => { if (v === '' || v == null) return null; const n = Number(v); return Number.isInteger(n) && n >= 0 ? n : null; };
const clock = (s) => { if (s == null) return null; const m = /^(\d+):(\d+)/.exec(String(s)); return m ? +m[1] + (+m[2]) / 60 : null; };
const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

// Size-capped, time-limited text fetch using global fetch (or an injected one).
async function fetchText(url, { fetch: f = globalThis.fetch, timeoutMs = 20000, maxBytes = 5e6, allowHosts, headers } = {}) {
  let u; try { u = new URL(url); } catch { throw new Error('Bad URL'); }
  if (u.protocol !== 'https:') throw new Error('Only https URLs are allowed');
  if (allowHosts && !allowHosts.includes(u.hostname)) throw new Error(`Host ${u.hostname} is not allowed for this feed`);
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await f(url, { signal: ac.signal, redirect: 'error', headers: { 'user-agent': 'pythia-feeds/0.1 (open-data client)', accept: 'text/plain,application/json,text/csv,*/*', ...(headers || {}) } });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${u.pathname}`);
    const len = Number(res.headers?.get?.('content-length') || 0);
    if (len && len > maxBytes) throw new Error(`Response too large (${len} bytes > cap ${maxBytes})`);
    if (res.body?.getReader) {
      const rd = res.body.getReader(); const chunks = []; let n = 0;
      for (;;) { const { done, value } = await rd.read(); if (done) break; n += value.length; if (n > maxBytes) { try { await rd.cancel(); } catch { /* ignore */ } throw new Error(`Response exceeded size cap ${maxBytes}`); } chunks.push(value); }
      return Buffer.concat(chunks.map(c => Buffer.from(c))).toString('utf8');
    }
    const txt = await res.text(); if (Buffer.byteLength(txt) > maxBytes) throw new Error(`Response exceeded size cap ${maxBytes}`); return txt;
  } catch (e) { if (e.name === 'AbortError') throw new Error(`Timed out after ${timeoutMs} ms`); throw e; }
  finally { clearTimeout(t); }
}

// ---------- idempotent upserts keyed by (tenant, source, source_id) ----------
function upsertFixture(tenant, a, r) {
  const ex = q.get('SELECT id FROM open_fixtures WHERE tenant_id=? AND source=? AND source_id=?', tenant, a.id, r.source_id);
  q.run(`INSERT INTO open_fixtures(tenant_id,source,source_id,dataset,competition,season,round,match_date,kickoff,home,away,home_goals,away_goals,status,has_events,licence,attribution,ingested_at,status_note)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(tenant_id,source,source_id) DO UPDATE SET status_note=excluded.status_note,dataset=excluded.dataset,competition=excluded.competition,season=excluded.season,round=excluded.round,match_date=excluded.match_date,kickoff=excluded.kickoff,home=excluded.home,away=excluded.away,home_goals=excluded.home_goals,away_goals=excluded.away_goals,status=excluded.status,has_events=MAX(has_events,excluded.has_events),licence=excluded.licence,attribution=excluded.attribution,ingested_at=excluded.ingested_at`,
    tenant, a.id, r.source_id, r.dataset ?? null, r.competition ?? null, r.season ?? null, r.round ?? null, r.match_date ?? null, r.kickoff ?? null, r.home, r.away, r.home_goals ?? null, r.away_goals ?? null, r.status, r.has_events ? 1 : 0, a.licence, a.attribution, now(), r.status_note ?? null);
  return ex ? 'updated' : 'new';
}
// Player minutes may only exist for a match that was played. An awarded (decided off the pitch) or postponed fixture has a scoreline
// or none, but no minutes: they must never be derived from it.
const MINUTES_ALLOWED = (status) => status !== 'awarded' && status !== 'postponed';
function upsertPlayerMatch(tenant, a, r) {
  const fx = q.get('SELECT status FROM open_fixtures WHERE tenant_id=? AND source=? AND source_id=?', tenant, a.id, r.match_source_id);
  if (fx && !MINUTES_ALLOWED(fx.status)) throw new Error(`Refusing player minutes for a ${fx.status} fixture (${r.match_source_id})`);
  const ex = q.get('SELECT id FROM open_player_matches WHERE tenant_id=? AND source=? AND source_id=?', tenant, a.id, r.source_id);
  q.run(`INSERT INTO open_player_matches(tenant_id,source,source_id,match_source_id,player_ref,player_name,team,minutes,goals,shots,passes,passes_completed,tackles,interceptions,pressures,licence,attribution,ingested_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(tenant_id,source,source_id) DO UPDATE SET match_source_id=excluded.match_source_id,player_ref=excluded.player_ref,player_name=excluded.player_name,team=excluded.team,minutes=excluded.minutes,goals=excluded.goals,shots=excluded.shots,passes=excluded.passes,passes_completed=excluded.passes_completed,tackles=excluded.tackles,interceptions=excluded.interceptions,pressures=excluded.pressures,licence=excluded.licence,attribution=excluded.attribution,ingested_at=excluded.ingested_at`,
    tenant, a.id, r.source_id, r.match_source_id, r.player_ref, r.player_name, r.team ?? null, r.minutes, r.goals, r.shots, r.passes, r.passes_completed, r.tackles, r.interceptions, r.pressures, a.licence, a.attribution, now());
  return ex ? 'updated' : 'new';
}
function counter() { const c = { rows: 0, rows_new: 0, rows_updated: 0, add(k) { c.rows++; c['rows_' + k]++; } }; return c; }

// ---------- adapters ----------
const SB_BASE = 'https://raw.githubusercontent.com/statsbomb/open-data/master/data/';
const statsbomb = {
  id: 'statsbomb', name: 'StatsBomb Open Data',
  licence: 'StatsBomb open-data user agreement (github.com/statsbomb/open-data). NOT VERIFIED THIS BUILD: the terms page could not be fetched from the build sandbox (network blocked). Known from the repository README: free use requires crediting StatsBomb and displaying their logo when publishing analysis; commercial-use scope is unclear. Disabled by default until an admin has read the terms.',
  termsUrl: 'https://github.com/statsbomb/open-data', attribution: 'Data: StatsBomb Open Data (github.com/statsbomb/open-data), used under the StatsBomb user agreement. Please credit StatsBomb.',
  commercialUse: 'unknown', enabledByDefault: false, allowHosts: ['raw.githubusercontent.com'],
  note: 'Imports a small chosen set of matches (default 3, max 10): fixtures, lineups, events; derives minutes and descriptive per-90 counts. Enable with PYTHIA_FEEDS_ENABLE=statsbomb after reading the terms.',
  params: { competition_id: 'number (optional)', season_id: 'number (optional)', match_limit: '1-10, default 3' },
  fetchText(url, o = {}) { return fetchText(url, { maxBytes: 40e6, ...o, allowHosts: this.allowHosts }); },
  parse(kind, text) { const j = JSON.parse(text); if (!Array.isArray(j)) throw new Error(`StatsBomb ${kind}: expected a JSON array`); return j; },
  // Pure derivation of per-player minutes and counts from lineups + events.
  derive(lineups, events) {
    let end = 0;
    for (const e of events) if (e.period && e.period <= 4 && typeof e.minute === 'number') end = Math.max(end, e.minute + (e.second || 0) / 60);
    const stats = new Map();
    const get = (id, name, team) => { if (!stats.has(id)) stats.set(id, { player_ref: String(id), player_name: name, team, minutes: 0, goals: 0, shots: 0, passes: 0, passes_completed: 0, tackles: 0, interceptions: 0, pressures: 0 }); return stats.get(id); };
    for (const t of lineups) for (const p of t.lineup || []) {
      const s = get(p.player_id, p.player_name, t.team_name);
      for (const pos of p.positions || []) { const from = clock(pos.from), to = pos.to == null ? end : clock(pos.to); if (from != null && to != null && to > from) s.minutes += to - from; }
    }
    for (const e of events) {
      if (!e.player || e.period === 5) continue; // period 5 = penalty shootout
      const s = stats.get(e.player.id); if (!s) continue;
      const t = e.type?.name;
      if (t === 'Shot') { s.shots++; if (e.shot?.outcome?.name === 'Goal') s.goals++; }
      else if (t === 'Pass') { s.passes++; if (!e.pass?.outcome) s.passes_completed++; }
      else if (t === 'Duel' && e.duel?.type?.name === 'Tackle') s.tackles++;
      else if (t === 'Interception') s.interceptions++;
      else if (t === 'Pressure') s.pressures++;
    }
    return { match_minutes: Math.round(end * 100) / 100, players: [...stats.values()].map(s => ({ ...s, minutes: Math.round(s.minutes * 100) / 100 })).filter(s => s.minutes > 0) };
  },
  async ingest(tenant, { fetch: f, params = {} } = {}) {
    const get = (p, max) => this.fetchText(SB_BASE + p, { fetch: f, ...(max ? { maxBytes: max } : {}) });
    const comps = this.parse('competitions', await get('competitions.json'));
    let comp = comps.find(c => params.competition_id != null && c.competition_id === +params.competition_id && (params.season_id == null || c.season_id === +params.season_id));
    if (!comp && params.competition_id != null) throw new Error('Requested competition/season not in competitions.json');
    if (!comp) comp = comps.find(c => /world cup/i.test(c.competition_name) && /2018/.test(c.season_name)) || comps[0];
    if (!comp) throw new Error('competitions.json is empty');
    const limit = Math.max(1, Math.min(10, +params.match_limit || 3));
    const matches = this.parse('matches', await get(`matches/${comp.competition_id}/${comp.season_id}.json`));
    const c = counter(); const chosen = matches.slice().sort((a, b) => String(a.match_date).localeCompare(String(b.match_date)) || a.match_id - b.match_id).slice(0, limit); const chosenIds = new Set(chosen.map(m => m.match_id));
    const fx = (m, ev) => ({ source_id: String(m.match_id), dataset: `${comp.competition_name} ${comp.season_name}`, competition: comp.competition_name, season: comp.season_name, round: m.competition_stage?.name ?? null, match_date: isoDate(m.match_date), kickoff: m.kick_off ?? null, home: m.home_team?.home_team_name ?? 'unknown', away: m.away_team?.away_team_name ?? 'unknown', home_goals: intOrNull(m.home_score), away_goals: intOrNull(m.away_score), status: m.match_status === 'available' || m.home_score != null ? 'played' : 'scheduled', has_events: ev });
    q.tx(() => { for (const m of matches) if (!chosenIds.has(m.match_id)) c.add(upsertFixture(tenant, this, fx(m, false))); });
    let derivedPlayers = 0;
    for (const m of chosen) {
      const lineups = this.parse('lineups', await get(`lineups/${m.match_id}.json`)); const events = this.parse('events', await get(`events/${m.match_id}.json`));
      const d = this.derive(lineups, events);
      q.tx(() => {
        c.add(upsertFixture(tenant, this, fx(m, true)));
        for (const p of d.players) { c.add(upsertPlayerMatch(tenant, this, { ...p, source_id: `${m.match_id}:${p.player_ref}`, match_source_id: String(m.match_id) })); derivedPlayers++; }
      });
    }
    return { ...pick(c), detail: `${comp.competition_name} ${comp.season_name}: ${matches.length} fixtures, ${chosen.length} matches with events, ${derivedPlayers} player-match rows` };
  },
};
const pick = (c) => ({ rows: c.rows, rows_new: c.rows_new, rows_updated: c.rows_updated });

const OF_BASE = 'https://raw.githubusercontent.com/openfootball/football.json/master/';
const openfootball = {
  id: 'openfootball', name: 'openfootball (football.json)',
  licence: 'Public domain (CC0) as stated in the openfootball repository descriptions ("free open public domain football database"). The openfootball/europe repository page (read 2 Dec 2026) shows CC0-1.0; coverage of Cyprus is in the separate openfootball_txt adapter. This football.json adapter covers the top leagues only and is not confirmed to include Cyprus.',
  termsUrl: 'https://github.com/openfootball/football.json', attribution: 'Fixtures/results: openfootball (github.com/openfootball), public domain.',
  commercialUse: 'yes (public domain, per repository description)', enabledByDefault: true, allowHosts: ['raw.githubusercontent.com'],
  note: 'Fetches one season file, e.g. 2023-24/en.1.json. Param path must look like YYYY-YY/xx.N.json.',
  params: { path: 'e.g. 2023-24/en.1.json (default)' },
  fetchText(url, o = {}) { return fetchText(url, { maxBytes: 5e6, ...o, allowHosts: this.allowHosts }); },
  parse(text) { const j = JSON.parse(text); if (!j || !Array.isArray(j.matches)) throw new Error('openfootball: expected {name, matches:[...]}'); return j; },
  async ingest(tenant, { fetch: f, params = {} } = {}) {
    const p = String(params.path || '2023-24/en.1.json');
    if (!/^\d{4}(-\d{2})?\/[a-z0-9_.-]+\.json$/i.test(p)) throw new Error('Invalid path');
    const j = this.parse(await this.fetchText(OF_BASE + p, { fetch: f })); const c = counter();
    const season = p.split('/')[0];
    q.tx(() => { for (const m of j.matches) {
      const date = isoDate(m.date); const ft = m.score?.ft; const t1 = m.team1?.name ?? m.team1, t2 = m.team2?.name ?? m.team2;
      if (!t1 || !t2) continue;
      c.add(upsertFixture(tenant, this, { source_id: `${p}|${date}|${t1}|${t2}`, dataset: p, competition: j.name ?? p, season, round: m.round ?? null, match_date: date, kickoff: m.time ?? null, home: String(t1), away: String(t2), home_goals: Array.isArray(ft) ? intOrNull(ft[0]) : null, away_goals: Array.isArray(ft) ? intOrNull(ft[1]) : null, status: Array.isArray(ft) ? 'played' : 'scheduled' }));
    } });
    return { ...pick(c), detail: `${j.name || p}: ${c.rows} fixtures` };
  },
};


// openfootball/europe: Football.TXT files. The repository README states the data are dedicated to the public domain (CC0-1.0);
// its cyprus/ folder was seen listing 2023-24_cy1.txt, 2024-25_cy1.txt and 2024-25_cycup.txt (2 Dec 2026).
const OFT_BASE = 'https://raw.githubusercontent.com/openfootball/europe/master/';
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
// Pure parser: text -> { competition, season, matches:[{date,time,round,home,away,hg,ag,ht_h,ht_a,note}] }. Unplayed games keep null goals (unknown, not 0-0).
function parseFootballTxt(text, seasonStartYear) {
  const out = { competition: null, declared: null, matches: [] }; let round = null, date = null, lastMonth = null, year = seasonStartYear;
  for (const raw of String(text).split(/\r?\n/)) {
    let line = raw.replace(/\s+$/, ''); const dm = /^#\s*Matches\s+(\d+)/.exec(line); if (dm) out.declared = +dm[1];
    if (!line.trim() || line.trim().startsWith('#')) continue;
    let m;
    if ((m = /^=\s+(.+)$/.exec(line))) { out.competition = m[1].trim(); continue; }
    if ((m = /^[▪•*]\s*(.+)$/.exec(line.trim()))) { round = m[1].trim(); continue; }
    if ((m = /^\s+(?:[A-Za-z]{3}\s+)?([A-Za-z]{3})\s+(\d{1,2})(?:\s+(\d{4}))?\s*$/.exec(line)) && MONTHS[m[1].toLowerCase()]) {
      const mo = MONTHS[m[1].toLowerCase()];
      if (m[3]) year = +m[3]; else if (lastMonth != null && mo < lastMonth) year += 1;
      lastMonth = mo; date = `${year}-${String(mo).padStart(2, '0')}-${String(+m[2]).padStart(2, '0')}`; continue;
    }
    let tail = null; const bm = /\s*(\[[^\]]*\])\s*$/.exec(line); if (bm) { tail = bm[1]; line = line.slice(0, bm.index); }
    if ((m = /^\s+(?:(\d{1,2}[:.]\d{2})\s+)?(.+?)\s+v\s+(.+?)(?:\s+(\d+)-(\d+)(?:\s*\((\d+)-(\d+)\))?(.*))?$/.exec(line)) && date) {
      const home = m[2].trim(), away = m[3].trim(); if (!home || !away) continue;
      let hg = m[4] != null ? +m[4] : null, ag = m[5] != null ? +m[5] : null, note = (m[8] || '').trim() || null, pens = null;
      // Shoot-out lines read "4-3 pen. 0-0 a.e.t. (0-0)": the first score is the penalties, the match score is the one after "pen.".
      const pm = /^pen\.\s*(\d+)-(\d+)/i.exec(note || '');
      if (pm) { pens = [hg, ag]; hg = +pm[1]; ag = +pm[2]; note = `penalties ${pens[0]}-${pens[1]}`; }
      if (tail) note = note ? `${note} ${tail}` : tail;
      out.matches.push({ date, time: m[1] ? m[1].replace('.', ':') : null, round, home, away, hg, ag, pens, note });
    }
  }
  return out;
}
// Source note -> fixture status. A score with no note means played; no score and no note means a fixture with no result yet ("scheduled").
// "[awarded]" (also walkover / forfeit / w/o) means the result was decided off the pitch: the scoreline is real, minutes are not.
function fixtureStatus(note, hasScore) {
  const n = String(note || '').toLowerCase();
  if (/awarded|walkover|forfeit|\bw\/o\b|\bawd\b/.test(n)) return 'awarded';
  if (/postponed|\bppd\b/.test(n)) return 'postponed';
  if (/abandoned|cancel+ed|suspended/.test(n)) return 'unknown';
  return hasScore ? 'played' : 'scheduled';
}
const openfootballTxt = {
  id: 'openfootball_txt', name: 'openfootball/europe (Football.TXT, includes Cyprus)',
  licence: 'CC0-1.0 (public domain). The openfootball/europe repository page, read on 2 Dec 2026, shows the CC0-1.0 licence and states the schema, data and scripts are dedicated to the public domain.',
  termsUrl: 'https://github.com/openfootball/europe', attribution: 'Fixtures/results: openfootball/europe (github.com/openfootball), public domain.',
  commercialUse: 'yes (CC0-1.0, per repository page)', enabledByDefault: true, allowHosts: ['raw.githubusercontent.com'],
  note: 'Fetches one season file, e.g. cyprus/2024-25_cy1.txt (Cyprus First Division). Param path must look like folder/YYYY-YY_name.txt. Results only; no player or event data.',
  params: { path: 'e.g. cyprus/2024-25_cy1.txt (default); cyprus/2023-24_cy1.txt; cyprus/2024-25_cycup.txt' },
  fetchText(url, o = {}) { return fetchText(url, { maxBytes: 2e6, ...o, allowHosts: this.allowHosts }); },
  parse(text, startYear) { return parseFootballTxt(text, startYear); },
  async ingest(tenant, { fetch: f, params = {} } = {}) {
    const p = String(params.path || 'cyprus/2024-25_cy1.txt');
    const pm = /^([a-z0-9_-]+)\/(\d{4})-(\d{2})_([a-z0-9_]+)\.txt$/i.exec(p); if (!pm) throw new Error('Invalid path');
    const j = this.parse(await this.fetchText(OFT_BASE + p, { fetch: f }), +pm[2]); const c = counter(); const season = `${pm[2]}-${pm[3]}`;
    if (!j.matches.length) throw new Error('openfootball_txt: no matches parsed; the file format may have changed');
    const parseDup = {}, seenKeys = new Set(); for (const m of j.matches) { const k = `${m.date}|${m.home}|${m.away}`; if (seenKeys.has(k)) { const st = require('./reconcile').stageOf(m.round); parseDup[st] = (parseDup[st] || 0) + 1; } else seenKeys.add(k); }
    q.tx(() => {
      // Reconcile: a fixture re-dated in the source (same dataset, round, home, away) keeps its row instead of becoming a second one.
      const keep = new Set(j.matches.map(m => `${p}|${m.date}|${m.home}|${m.away}`));
      for (const m of j.matches) {
        const sid = `${p}|${m.date}|${m.home}|${m.away}`;
        if (!q.get('SELECT 1 AS x FROM open_fixtures WHERE tenant_id=? AND source=? AND source_id=?', tenant, this.id, sid)) {
          const old = q.all('SELECT id,source_id FROM open_fixtures WHERE tenant_id=? AND source=? AND dataset=? AND home=? AND away=? AND round IS ?', tenant, this.id, p, m.home, m.away, m.round).filter(o => !keep.has(o.source_id));
          if (old.length === 1) q.run('UPDATE open_fixtures SET source_id=? WHERE id=? AND tenant_id=?', sid, old[0].id, tenant);
        }
        c.add(upsertFixture(tenant, this, { source_id: sid, dataset: p, competition: j.competition || p, season, round: m.round, match_date: m.date, kickoff: m.time, home: m.home, away: m.away, home_goals: m.hg, away_goals: m.ag, status: fixtureStatus(m.note, m.hg != null), status_note: m.note, has_events: false }));
      }
      q.run('INSERT INTO open_datasets(tenant_id,source,dataset,declared_matches,parsed_matches,last_ok_at) VALUES(?,?,?,?,?,?) ON CONFLICT(tenant_id,source,dataset) DO UPDATE SET declared_matches=excluded.declared_matches,parsed_matches=excluded.parsed_matches,last_ok_at=excluded.last_ok_at', tenant, this.id, p, j.declared ?? null, j.matches.length, now());
    });
    return { ...pick(c), parse_duplicates: parseDup, detail: `${j.competition || p}: ${c.rows} fixtures${j.declared != null && j.declared !== j.matches.length ? `. WARNING: file header declares ${j.declared} matches but ${j.matches.length} were read; check the parser` : j.declared != null ? ' (matches the file header count)' : ''}` };
  },
};

const FD_BASE = 'https://www.football-data.co.uk/';
const footballData = {
  id: 'football_data', name: 'football-data.co.uk results CSV',
  licence: 'NOT PERMITTED for a commercial product. The site data page (read 2 Dec 2026) says the data is free for private individuals only and is not for commercial products or for data training, including use by bots, scrapers or AI. Cyprus is not covered. Implemented but DISABLED; do not enable.',
  termsUrl: 'https://www.football-data.co.uk/data.php', attribution: 'Results: football-data.co.uk (terms unverified).',
  commercialUse: 'no (private use only, per the site data page)', enabledByDefault: false, allowHosts: ['www.football-data.co.uk'],
  note: 'Disabled until the terms are confirmed in writing. Enable with PYTHIA_FEEDS_ENABLE=football_data. Param path e.g. mmz4281/2324/E0.csv.',
  params: { path: 'e.g. mmz4281/2324/E0.csv (default)' },
  fetchText(url, o = {}) { return fetchText(url, { maxBytes: 3e6, ...o, allowHosts: this.allowHosts }); },
  parse(text) { const rows = parseCSV(text); if (rows.length && !('HomeTeam' in rows[0] && 'AwayTeam' in rows[0])) throw new Error('football-data CSV: HomeTeam/AwayTeam columns missing'); return rows; },
  async ingest(tenant, { fetch: f, params = {} } = {}) {
    const p = String(params.path || 'mmz4281/2324/E0.csv');
    if (!/^mmz4281\/\d{4}\/[A-Za-z0-9]+\.csv$/.test(p)) throw new Error('Invalid path');
    const rows = this.parse(await this.fetchText(FD_BASE + p, { fetch: f })); const c = counter();
    q.tx(() => { for (const r of rows) {
      const date = isoDate(r.Date); if (!r.HomeTeam || !r.AwayTeam || !date) continue;
      const hg = intOrNull(r.FTHG), ag = intOrNull(r.FTAG);
      c.add(upsertFixture(tenant, this, { source_id: `${r.Div || p}|${date}|${r.HomeTeam}|${r.AwayTeam}`, dataset: p, competition: r.Div || p, season: p.split('/')[1], match_date: date, kickoff: r.Time || null, home: r.HomeTeam, away: r.AwayTeam, home_goals: hg, away_goals: ag, status: hg != null && ag != null ? 'played' : 'scheduled' }));
    } });
    return { ...pick(c), detail: `${p}: ${c.rows} fixtures` };
  },
};

// Generic upload adapter: user pastes official fixture data (CSV or JSON). No scraping.
const upload = {
  id: 'official_upload', name: 'Official fixtures upload (CSV/JSON paste)',
  licence: 'User-supplied. The uploader confirms they hold the right to use this data in Pythia; Pythia does not verify it. Stored with the label the user gives.',
  termsUrl: null, attribution: 'Fixture list supplied by the club/user (label shown per upload).',
  commercialUse: 'depends on the uploader\'s rights', enabledByDefault: true, allowHosts: [],
  note: 'Paste a fixtures list. CSV columns: date,home,away,home_goals,away_goals[,round,time,competition,season]. JSON: array or {matches:[...]} with the same keys. Requires params.format, params.text, params.source_label and params.rights_confirmed=true.',
  params: { format: 'csv|json', text: 'pasted data (<= 500 KB)', source_label: 'e.g. "CFA fixtures export, 2026-12-01"', rights_confirmed: 'true', competition: 'optional default', season: 'optional default' },
  fetchText() { throw new Error('official_upload does not fetch; it only accepts pasted data'); },
  parse(text, format) {
    if (Buffer.byteLength(text || '') > 500e3) throw new Error('Pasted data exceeds 500 KB');
    if (format === 'json') { const j = JSON.parse(text); const arr = Array.isArray(j) ? j : j.matches; if (!Array.isArray(arr)) throw new Error('JSON must be an array or {matches:[...]}'); return arr; }
    if (format === 'csv') return parseCSV(text).map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k.toLowerCase().replace(/\s+/g, '_'), v])));
    throw new Error('format must be csv or json');
  },
  async ingest(tenant, { params = {} } = {}) {
    if (params.rights_confirmed !== true) throw new Error('rights_confirmed must be true: confirm you may use this data');
    const label = String(params.source_label || '').trim().slice(0, 120); if (!label) throw new Error('source_label is required');
    const rows = this.parse(String(params.text || ''), String(params.format || '')).slice(0, 5000).map(r => (r && typeof r === 'object' ? Object.fromEntries(Object.entries(r).map(([k, v]) => [String(k).slice(0, 40), typeof v === 'string' ? v.slice(0, 120) : v])) : {})); const c = counter();
    const ds = 'upload:' + slug(label); const self = { id: this.id, licence: this.licence, attribution: `Supplied by user: ${label.slice(0, 120)}` };
    let skipped = 0;
    q.tx(() => { for (const r of rows) {
      const date = isoDate(r.date), home = String(r.home ?? r.home_team ?? '').trim(), away = String(r.away ?? r.away_team ?? '').trim();
      if (!home || !away || !date) { skipped++; continue; }
      const hg = intOrNull(r.home_goals ?? r.hg), ag = intOrNull(r.away_goals ?? r.ag);
      c.add(upsertFixture(tenant, self, { source_id: `${ds}|${date}|${home}|${away}`, dataset: ds, competition: r.competition || params.competition || null, season: r.season || params.season || null, round: r.round || null, match_date: date, kickoff: r.time || null, home, away, home_goals: hg, away_goals: ag, status: hg != null && ag != null ? 'played' : 'scheduled' }));
    } });
    return { ...pick(c), detail: `${label}: ${c.rows} fixtures${skipped ? `, ${skipped} rows skipped (missing date/home/away)` : ''}` };
  },
};


// Wikidata identity spine: people with Cyprus citizenship who are association-football players. CC0.
// Polite: identifying User-Agent, small pages, pause between pages, hard page cap. Never run live in this build.
const WD_ENDPOINT = 'https://query.wikidata.org/sparql';
const wdUserAgent = () => `pythia-feeds/0.1 (football recruitment research; contact: ${process.env.PYTHIA_CONTACT || 'set PYTHIA_CONTACT to a contact URL or email'})`;
const wdQuery = (limit, offset) => `SELECT ?p ?pLabel ?dob ?prec ?posLabel WHERE {
  ?p wdt:P27 wd:Q229 ; wdt:P106 wd:Q937857 .
  OPTIONAL { ?p wdt:P569 ?dob . }
  OPTIONAL { ?p p:P569/psv:P569/wikibase:timePrecision ?prec . }
  OPTIONAL { ?p wdt:P413 ?pos . }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en,el,mul". }
} ORDER BY ?p LIMIT ${limit} OFFSET ${offset}`;
function upsertPerson(tenant, a, r) {
  const ex = q.get('SELECT id,positions FROM open_people WHERE tenant_id=? AND source=? AND qid=?', tenant, a.id, r.qid);
  const positions = [...new Set([...(ex ? JSON.parse(ex.positions) : []), ...r.positions])].sort(); // union: a person can span pages
  q.run(`INSERT INTO open_people(tenant_id,source,qid,label,birth_date,birth_precision,positions,citizenship,source_url,licence,attribution,ingested_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(tenant_id,source,qid) DO UPDATE SET label=excluded.label,birth_date=COALESCE(excluded.birth_date,birth_date),birth_precision=COALESCE(excluded.birth_precision,birth_precision),positions=excluded.positions,citizenship=excluded.citizenship,source_url=excluded.source_url,licence=excluded.licence,attribution=excluded.attribution,ingested_at=excluded.ingested_at`,
    tenant, a.id, r.qid, r.label ?? null, r.birth_date ?? null, r.birth_precision ?? null, JSON.stringify(positions), 'Cyprus', `https://www.wikidata.org/entity/${r.qid}`, a.licence, a.attribution, now());
  return ex ? 'updated' : 'new';
}
const wikidata = {
  id: 'wikidata', name: 'Wikidata: Cypriot footballers (identity)',
  licence: 'CC0 1.0 for Wikidata structured data, as recorded in the Pythia source registry (seed/sources_registry.json, "vendor-described"). The licensing page was not re-fetched in this build (network blocked). Identity only: IDs and birth dates can be wrong or missing, especially for youth and lower-division players.',
  termsUrl: 'https://www.wikidata.org/wiki/Wikidata:Licensing', attribution: 'Identity data: Wikidata (CC0).',
  commercialUse: 'yes (CC0, per registry)', enabledByDefault: true, allowHosts: ['query.wikidata.org'],
  note: 'Public SPARQL endpoint, read-only, 500 rows per page, at most PYTHIA_WIKIDATA_MAX_PAGES pages (default 3) per run, with a pause between pages. Set PYTHIA_CONTACT so the User-Agent carries a contact. Never run live in this build.',
  params: { max_pages: '1-10, default 3', page_size: '50-500, default 500', delay_ms: 'pause between pages, default 1500' },
  fetchText(url, o = {}) { return fetchText(url, { maxBytes: 5e6, timeoutMs: 45000, ...o, allowHosts: this.allowHosts, headers: { 'user-agent': wdUserAgent(), accept: 'application/sparql-results+json' } }); },
  parse(text) { const j = JSON.parse(text); if (!j?.results || !Array.isArray(j.results.bindings)) throw new Error('Wikidata: expected SPARQL JSON results.bindings'); return j.results.bindings; },
  // Pure: SPARQL bindings -> one record per QID (positions merged).
  collapse(bindings) {
    const by = new Map();
    for (const b of bindings) {
      const m = /\/(Q\d+)$/.exec(b.p?.value || ''); if (!m) continue;
      const r = by.get(m[1]) || { qid: m[1], label: null, birth_date: null, birth_precision: null, positions: new Set() };
      const lab = b.pLabel?.value; if (lab && lab !== m[1] && !r.label) r.label = lab;
      const d = isoDate(b.dob?.value); if (d && !r.birth_date) { r.birth_date = d; r.birth_precision = b.prec ? +b.prec.value : null; }
      const pos = b.posLabel?.value; if (pos && !/^Q\d+$/.test(pos)) r.positions.add(pos);
      by.set(m[1], r);
    }
    return [...by.values()].map(r => ({ ...r, positions: [...r.positions] }));
  },
  async ingest(tenant, { fetch: f, params = {} } = {}) {
    const maxPages = Math.max(1, Math.min(10, +params.max_pages || +process.env.PYTHIA_WIKIDATA_MAX_PAGES || 3));
    const size = Math.max(50, Math.min(500, +params.page_size || 500));
    const delay = params.delay_ms != null && Number.isFinite(+params.delay_ms) ? Math.min(5000, Math.max(500, +params.delay_ms)) : 1500;
    const c = counter(); let pages = 0, lastFull = false;
    for (let i = 0; i < maxPages; i++) {
      const url = `${WD_ENDPOINT}?format=json&query=${encodeURIComponent(wdQuery(size, i * size))}`;
      const rows = this.parse(await this.fetchText(url, { fetch: f })); pages++;
      const people = this.collapse(rows);
      q.tx(() => { for (const p of people) c.add(upsertPerson(tenant, this, p)); });
      lastFull = rows.length >= size; if (!lastFull) break;
      if (i < maxPages - 1 && delay) await new Promise(r => setTimeout(r, delay));
    }
    return { ...pick(c), detail: `${pages} page(s) of SPARQL results, ${c.rows} people${lastFull ? ' (page cap reached; more may exist)' : ''}` };
  },
};

const ADAPTERS = [statsbomb, openfootball, openfootballTxt, footballData, upload, wikidata];
const byId = (id) => ADAPTERS.find(a => a.id === id);
function isEnabled(a) {
  const on = String(process.env.PYTHIA_FEEDS_ENABLE || '').split(',').map(s => s.trim()).filter(Boolean);
  const off = String(process.env.PYTHIA_FEEDS_DISABLE || '').split(',').map(s => s.trim()).filter(Boolean);
  if (off.includes(a.id)) return false;
  return a.enabledByDefault || on.includes(a.id);
}

// Injected fetch (tests / alternative transports). Default: global fetch.
let fetchImpl = null; const setFetch = (f) => { fetchImpl = f; };
const running = new Set();

async function runFeed(feedId, { actor = 'system', params = {}, fetch: f, tenant = OPEN_TENANT, force = false } = {}) {
  const a = byId(feedId); if (!a) throw new HttpError(404, 'Unknown feed');
  if (!force && !isEnabled(a)) throw new HttpError(409, `Feed ${a.id} is disabled: ${a.note}`);
  if (running.has(a.id)) throw new HttpError(409, 'This feed is already running');
  if (!q.get('SELECT 1 AS x FROM tenants WHERE id=?', tenant)) q.run('INSERT INTO tenants(id,name,is_synthetic) VALUES(?,?,0)', tenant, 'Open real data (t_open)');
  const id = uid('run'); const started = now();
  const safeParams = { ...params }; if (safeParams.text) safeParams.text = `[${String(safeParams.text).length} chars]`;
  q.run('INSERT INTO feed_runs(id,tenant_id,feed_id,started,status,params,actor) VALUES(?,?,?,?,?,?,?)', id, tenant, a.id, started, 'running', JSON.stringify(safeParams), actor);
  running.add(a.id);
  try {
    const r = await a.ingest(tenant, { fetch: f || fetchImpl || globalThis.fetch, params });
    const fin = now();
    q.run('UPDATE feed_runs SET finished=?,status=?,rows=?,rows_new=?,rows_updated=? WHERE id=?', fin, 'ok', r.rows, r.rows_new, r.rows_updated, id);
    try { q.tx(() => require('./reconcile').recordSnapshots(tenant, a.id, id, started, fin, r.parse_duplicates)); } catch (e) { audit.log(tenant, actor, 'feed.reconcile_failed', 'feed', a.id, { run: id, error: String(e.message).slice(0, 200) }); }
    audit.log(tenant, actor, 'feed.run', 'feed', a.id, { run: id, rows: r.rows, new: r.rows_new, updated: r.rows_updated, detail: r.detail });
    return { id, feed_id: a.id, status: 'ok', ...r };
  } catch (e) {
    q.run('UPDATE feed_runs SET finished=?,status=?,error=? WHERE id=?', now(), 'error', String(e.message).slice(0, 500), id);
    audit.log(tenant, actor, 'feed.run_failed', 'feed', a.id, { run: id, error: String(e.message).slice(0, 200) });
    return { id, feed_id: a.id, status: 'error', rows: 0, error: String(e.message).slice(0, 500) };
  } finally { running.delete(a.id); }
}

function describe(a, tenant = OPEN_TENANT) {
  const last = q.get('SELECT * FROM feed_runs WHERE tenant_id=? AND feed_id=? ORDER BY started DESC, rowid DESC LIMIT 1', tenant, a.id);
  const lastOk = q.get("SELECT finished FROM feed_runs WHERE tenant_id=? AND feed_id=? AND status='ok' ORDER BY started DESC LIMIT 1", tenant, a.id);
  const fx = q.get('SELECT COUNT(*) AS n, MIN(match_date) AS d0, MAX(match_date) AS d1, COUNT(DISTINCT dataset) AS ds, SUM(has_events) AS ev FROM open_fixtures WHERE tenant_id=? AND source=?', tenant, a.id);
  const pm = q.get('SELECT COUNT(*) AS n, COUNT(DISTINCT player_ref) AS players FROM open_player_matches WHERE tenant_id=? AND source=?', tenant, a.id);
  const pe = q.get('SELECT COUNT(*) AS n FROM open_people WHERE tenant_id=? AND source=?', tenant, a.id);
  return { id: a.id, name: a.name, licence: a.licence, terms_url: a.termsUrl, attribution: a.attribution, commercial_use: a.commercialUse, enabled: isEnabled(a), note: a.note, params: a.params, is_synthetic: false, last_run: last || null, last_ok_at: lastOk?.finished || null,
    coverage: { fixtures: fx.n, datasets: fx.ds, matches_with_events: fx.ev || 0, player_match_rows: pm.n, players: pm.players, people: pe.n, date_from: fx.d0, date_to: fx.d1 } };
}
const listFeeds = (tenant) => ADAPTERS.map(a => describe(a, tenant));
const listRuns = (tenant = OPEN_TENANT, limit = 50) => q.all('SELECT id,feed_id,started,finished,status,rows,rows_new,rows_updated,error,actor FROM feed_runs WHERE tenant_id=? ORDER BY started DESC, rowid DESC LIMIT ?', tenant, Math.min(200, Math.max(1, limit)));

// ---------- per-fixture coverage ----------
// Every field is marked on its own: known (we hold it), unknown (the source could provide it but we do not hold it yet) or
// not_available (this source or this kind of fixture does not provide it). Never a zero stand-in.
const CAPS = { statsbomb: { lineups: true, minutes: true, events: true } };
const fld = (state, value, why) => ({ state, ...(value !== undefined ? { value } : {}), ...(why ? { why } : {}) });
function coverageFor(row, ctx = {}) {
  const cap = CAPS[row.source] || {}, played = row.status === 'played', offPitch = row.status === 'awarded' || row.status === 'postponed';
  const nPlayers = ctx.player_rows || 0;
  const field = (name, have) => offPitch ? fld('not_available', undefined, `no match was played (${row.status})`)
    : !cap[name] ? fld('not_available', undefined, 'this source does not provide it')
    : have ? fld('known') : fld('unknown', undefined, played ? 'not imported yet' : 'match not known to be played');
  const status = ['played', 'awarded', 'postponed'].includes(row.status) ? fld('known', row.status) : fld('unknown', 'unknown', row.status === 'scheduled' ? 'no result in the source yet' : 'status not stated by the source');
  return { fixture_id: `${row.source}:${row.source_id}`, source: row.source, dataset: row.dataset, season: row.season, round: row.round, match_date: row.match_date, home: row.home, away: row.away,
    score: row.home_goals != null && row.away_goals != null ? { home: row.home_goals, away: row.away_goals, basis: row.status === 'awarded' ? 'awarded result, not played' : 'played' } : fld('unknown'),
    status_note: row.status_note ?? null, status, lineups: field('lineups', nPlayers > 0), minutes: field('minutes', nPlayers > 0), events: field('events', !!row.has_events),
    video_rights: fld('unknown', undefined, 'no rights record for this fixture'), last_import: row.ingested_at || null, licence: row.licence, attribution: row.attribution };
}
function summarize(rows) {
  const out = {}; for (const k of ['status', 'lineups', 'minutes', 'events', 'video_rights']) { out[k] = { known: 0, unknown: 0, not_available: 0 }; for (const r of rows) out[k][r[k].state]++; }
  out.by_status = {}; for (const r of rows) out.by_status[r.status.value] = (out.by_status[r.status.value] || 0) + 1;
  return out;
}
function fixtureCoverage(tenant, { source, dataset, season, limit = 300 } = {}) {
  const w = ['tenant_id=?'], a = [tenant]; for (const [k, v] of Object.entries({ source, dataset, season })) if (v) { w.push(`${k}=?`); a.push(v); }
  const fx = q.all(`SELECT * FROM open_fixtures WHERE ${w.join(' AND ')} ORDER BY match_date, id`, ...a);
  const cnt = Object.fromEntries(q.all('SELECT source, match_source_id, COUNT(*) AS n FROM open_player_matches WHERE tenant_id=? GROUP BY source, match_source_id', tenant).map(r => [r.source + '\u0000' + r.match_source_id, r.n]));
  const rows = fx.map(r => coverageFor(r, { player_rows: cnt[r.source + '\u0000' + r.source_id] || 0 }));
  const ds = q.all('SELECT d.source,d.dataset,d.declared_matches,d.parsed_matches,d.last_ok_at,(SELECT COUNT(*) FROM open_fixtures f WHERE f.tenant_id=d.tenant_id AND f.source=d.source AND f.dataset=d.dataset) AS stored FROM open_datasets d WHERE d.tenant_id=? ORDER BY d.source, d.dataset', tenant).filter(d => (!source || d.source === source) && (!dataset || d.dataset === dataset));
  return { total: rows.length, summary: summarize(rows), datasets: ds, rows: rows.slice(0, Math.min(1000, Math.max(1, +limit || 300))) };
}

module.exports = { upsertPlayerMatch, fixtureStatus, coverageFor, fixtureCoverage, MINUTES_ALLOWED, parseFootballTxt, OPEN_TENANT, ADAPTERS, byId, isEnabled, runFeed, listFeeds, listRuns, setFetch, fetchText, parseCSV, isoDate };
