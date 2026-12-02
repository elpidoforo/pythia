'use strict';
// Synthetic collectors: idempotent generators for datasets that tools need but the base seed does not create.
// Everything generated here is SYNTHETIC, lives in the demo tenant only, and is labelled as such.
const fs = require('node:fs'); const path = require('node:path');
const { q, migrate } = require('./db'); const { rng, now } = require('./util');
const CATALOGUE = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'seed', 'data_catalogue.json'), 'utf8'));
migrate('collectors_001', `
CREATE TABLE match_events (id INTEGER PRIMARY KEY AUTOINCREMENT, tenant_id TEXT NOT NULL, match_id TEXT NOT NULL, player_id TEXT NOT NULL, kind TEXT NOT NULL, x REAL NOT NULL, y REAL NOT NULL, x1 REAL, y1 REAL, ok INTEGER, goal INTEGER, is_synthetic INTEGER NOT NULL DEFAULT 1);
CREATE INDEX match_events_idx ON match_events(tenant_id, match_id);
CREATE TABLE clips (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, player_id TEXT NOT NULL, clip_ref TEXT NOT NULL, match_id TEXT, minute INTEGER, tag TEXT NOT NULL, length_s INTEGER, has_video INTEGER NOT NULL DEFAULT 0, is_synthetic INTEGER NOT NULL DEFAULT 1, UNIQUE(tenant_id, clip_ref));
`);
const SYN = 'Synthetic sample';
const has = (t, tenant) => (q.get(`SELECT 1 AS x FROM ${t} WHERE tenant_id=? LIMIT 1`, tenant) ? true : false);
const isSyn = (tenant) => !!q.get('SELECT 1 AS x FROM tenants WHERE id=? AND is_synthetic=1', tenant);

const GEN = {
  fixtures(tenant) {
    if (q.get("SELECT 1 AS x FROM open_fixtures WHERE tenant_id=? AND source='synthetic'", tenant)) return;
    const clubs = q.all("SELECT id,name FROM clubs WHERE tenant_id=? AND id LIKE 'c\\_cy1\\_k%' ESCAPE '\\' ORDER BY id", tenant); if (clubs.length < 2) return;
    const r = rng(20261205); let day = 0;
    q.tx(() => { for (let round = 0; round < 2; round++) for (const a of clubs) for (const b of clubs) { if (a === b) continue; if ((a.id < b.id) !== (round === 0)) continue;
      const d = new Date(Date.UTC(2025, 7, 16 + day * 3)); day++; const date = d.toISOString().slice(0, 10), hg = Math.max(0, Math.round(1.5 + r.normal() * 1.1)), ag = Math.max(0, Math.round(1.1 + r.normal() * 1.0));
      q.run('INSERT INTO open_fixtures(tenant_id,source,source_id,dataset,competition,season,round,match_date,kickoff,home,away,home_goals,away_goals,status,has_events,licence,attribution,ingested_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        tenant, 'synthetic', `syn|${a.id}|${b.id}`, 'synthetic:league-a', `League A (${SYN})`, '2025-26', `Round ${Math.floor(day / 4) + 1}`, date, '19:00', a.name, b.name, hg, ag, 'played', 0, SYN + ': invented results, not real matches', SYN, now()); } });
  },
  events(tenant) {
    if (has('match_events', tenant)) return;
    const players = q.all("SELECT id FROM players WHERE tenant_id=? AND id LIKE 'p\\_%' ESCAPE '\\' ORDER BY id LIMIT 40", tenant).map(p => p.id); if (players.length < 40) return;
    const ev = require('./synth_events').generate({ matches: 40, players: 40, seed: 20261206 });
    q.tx(() => { for (const e of ev) q.run('INSERT INTO match_events(tenant_id,match_id,player_id,kind,x,y,x1,y1,ok,goal,is_synthetic) VALUES(?,?,?,?,?,?,?,?,?,?,1)', tenant, 'sm_' + String(e.match + 1).padStart(2, '0'), players[e.player], e.kind, e.x, e.y, e.x1 ?? null, e.y1 ?? null, e.ok === undefined ? null : (e.ok ? 1 : 0), e.goal === undefined ? null : (e.goal ? 1 : 0)); });
  },
  identity_sources(tenant) { require('../modules/81_linkage').ensureSeed(tenant); },
  signedreports_synth(tenant) { require('../modules/86_signedreports').ensure(tenant); },
  assignments_synth(tenant) { require('../modules/87_assignments').ensure(tenant); },
  nominated_synth(tenant) { require('../modules/88_nominated').ensure(tenant); },
  claimrec_synth(tenant) { require('../modules/89_claimrec').ensure(tenant); },
  evidenceprofile_synth(tenant) { require('../modules/90_evidenceprofile').ensure(tenant); },
  leaguebridge_synth(tenant) { require('../modules/91_leaguebridge').ensure(tenant); },
  decisionpack_synth(tenant) { require('../modules/92_decisionpack').ensure(tenant); },
  youthformat_synth(tenant) { require('../modules/94_youthformat').ensure(tenant); },
  cohortcoverage_synth(tenant) { require('../modules/95_cohortcoverage').ensure(tenant); },
  playback_synth(tenant) { require('../modules/96_playback').ensure(tenant); },
  sealedplayers_synth(tenant) { require('../modules/98_sealedplayers').ensure(tenant); },
  observation_synth(tenant) { require('../modules/93_observation').ensure(tenant); },
  uncertainty_synth(tenant) { require('../modules/80_uncertainty').ensure(tenant); },
  clips(tenant) {
    if (has('clips', tenant)) return;
    const players = q.all("SELECT id FROM players WHERE tenant_id=? AND id LIKE 'p\\_%' ESCAPE '\\' ORDER BY id LIMIT 40", tenant).map(p => p.id); if (!players.length) return;
    const r = rng(20261207), tags = ['progressive pass', 'aerial duel won', 'recovery', 'line-breaking carry', 'defensive error', 'set-piece header'];
    let n = 0; q.tx(() => { players.forEach(pid => { for (let k = 0; k < 2 + r.int(0, 1); k++) { n++; q.run('INSERT OR IGNORE INTO clips VALUES(?,?,?,?,?,?,?,?,0,1)', 'cl_' + n, tenant, pid, `demo-clip-${n}`, 'sm_' + String(r.int(1, 40)).padStart(2, '0'), r.int(3, 89), r.pick(tags), r.int(8, 25)); } }); });
  },
};
// Ensure the synthetic version of a dataset exists (only ever for a synthetic tenant). Returns counts per table.
function ensure(key, tenant) {
  const ds = CATALOGUE.datasets.find(d => d.key === key); if (!ds) throw new Error('Unknown dataset ' + key);
  if (!isSyn(tenant)) return { skipped: true, note: 'Synthetic collectors never write to a real-data tenant.' };
  if (GEN[key]) GEN[key](tenant);
  return { counts: counts(ds, tenant) };
}
function counts(ds, tenant) {
  const out = {}; for (const t of ds.tables) { if (!/^[a-z_]+$/.test(t)) continue; try { out[t] = q.get(`SELECT COUNT(*) AS n FROM ${t} WHERE tenant_id=?`, tenant).n; } catch { out[t] = null; } } return out;
}
module.exports = { CATALOGUE, GEN, ensure, counts };
