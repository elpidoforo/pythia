'use strict';
// Fixture reconciliation (P5): per source, per season, per stage: expected, imported, duplicate, missing and awarded fixtures,
// plus the availability of result, lineup, player minutes, event and film as five separate fields, each with its permitted use.
//
// Honesty rules enforced here:
//  - an expected count is an INPUT (an external reference or a typed value). Without one, "missing" is unknown (null), never zero;
//  - an enabled connector or a listed supplier never counts as verified coverage and never as footage permission;
//  - an awarded result keeps its scoreline and is counted as awarded; it implies nobody played any minutes;
//  - a count that differs from the reference, a duplicate, an unclassified stage or a header mismatch is flagged for human review.
// The pure functions (stageOf, reconcile, availability) never touch the database or the network. The persistence functions at the bottom do.
const crypto = require('node:crypto');
const { q, migrate } = require('./db');
const { now, uid, HttpError } = require('./util');
const audit = require('./audit');

const STAGES = ['regular', 'championship', 'relegation'];
// Stage from the round label of the source. Only explicit words are trusted: "Championship ..." and "Relegation ..." name their stage,
// "Matchday N", "Round N" and "Regular ..." are the regular phase. Anything else is "unclassified" and is flagged, never guessed.
// Unverified against the real file (it was not read in this build): if the real file labels post-split rounds as plain "Matchday N",
// those fixtures will count as regular, the regular count will exceed the reference and the mismatch will be flagged for review.
function stageOf(round) {
  const r = String(round == null ? '' : round).trim().toLowerCase();
  if (/champion/.test(r)) return 'championship';
  if (/relegat/.test(r)) return 'relegation';
  if (/^(matchday|round|regular|md)\b/.test(r)) return 'regular';
  return 'unclassified';
}
const normTeam = (s) => String(s || '').normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
const dupKey = (r) => [r.match_date || '', normTeam(r.home), normTeam(r.away)].join('|');

// External reference for the one season the research note states. NOT verified against the imported file: compare when the real file is imported.
const KNOWN_REFERENCES = [{
  source: 'openfootball_txt', dataset: 'cyprus/2024-25_cy1.txt', season: '2024-25', stages: { regular: 182, championship: 30, relegation: 28 }, clubs: 14,
  evidence_label: 'external reference, not verified against the imported file',
  label: 'External reference: Pythia research note checked 2 December 2026 (item 4) on the OpenFootball Cyprus First Division 2024/25 page: 14 clubs, 240 fixtures (182 regular, 30 championship, 28 relegation). Verify against the real file when it is imported.',
  url: 'https://openfootball.github.io/europe/cyprus_2024-25_cy1.html',
}];

// ---------- pure reconciliation ----------
// rows: fixture rows { round, match_date, home, away, status, home_goals, away_goals, source_id }.
// expectation: { stages: {regular: 182, ...} } or null. parseDuplicates: { stage: n } lines dropped while reading the file (same date, home, away twice).
function reconcile(rows, expectation, { parseDuplicates = {}, declared = null } = {}) {
  const exp = expectation && expectation.stages ? expectation.stages : null;
  const seen = new Set(), by = {};
  const slot = (s) => (by[s] = by[s] || { stage: s, imported: 0, duplicate: 0, awarded: 0, played: 0, scheduled: 0, postponed: 0, other_status: 0, with_result: 0 });
  for (const r of rows) {
    const st = slot(stageOf(r.round)), k = dupKey(r);
    if (seen.has(k)) { st.duplicate++; continue; }
    seen.add(k); st.imported++;
    if (r.status === 'awarded') st.awarded++; else if (r.status === 'played') st.played++; else if (r.status === 'scheduled') st.scheduled++; else if (r.status === 'postponed') st.postponed++; else st.other_status++;
    if (r.home_goals != null && r.away_goals != null) st.with_result++;
  }
  for (const [s, n] of Object.entries(parseDuplicates || {})) if (n) slot(s).duplicate += n;
  if (exp) for (const s of Object.keys(exp)) slot(s);
  const order = [...STAGES, ...Object.keys(by).filter(s => !STAGES.includes(s)).sort()];
  const flags = [];
  const stages = order.filter(s => by[s]).map(s => {
    const b = by[s], e = exp && Number.isInteger(exp[s]) ? exp[s] : null, f = [];
    const missing = e == null ? null : Math.max(0, e - b.imported), surplus = e == null ? null : Math.max(0, b.imported - e);
    if (e != null && b.imported !== e) f.push({ code: e > b.imported ? 'fewer_than_reference' : 'more_than_reference', detail: `${b.imported} imported against ${e} expected` });
    if (e == null && exp) f.push({ code: 'no_reference_for_stage', detail: 'the reference has no expected count for this stage' });
    if (b.duplicate) f.push({ code: 'duplicates', detail: `${b.duplicate} duplicate fixture line(s) with the same date, home and away` });
    if (s === 'unclassified' && b.imported + b.duplicate) f.push({ code: 'stage_unclassified', detail: 'the round label does not name a stage; it was not guessed' });
    if (b.other_status) f.push({ code: 'status_unknown', detail: `${b.other_status} fixture(s) with a status the source does not state clearly` });
    for (const x of f) flags.push({ stage: s, ...x });
    return { ...b, expected: e, missing, surplus, flags: f };
  });
  const sum = (k) => stages.reduce((a, s) => a + s[k], 0);
  const expectedTotal = exp ? stages.reduce((a, s) => (s.expected == null ? a : a + s.expected), 0) : null;
  const total = { expected: expectedTotal, imported: sum('imported'), duplicate: sum('duplicate'), awarded: sum('awarded'), played: sum('played'), scheduled: sum('scheduled'), postponed: sum('postponed'), missing: exp ? stages.reduce((a, s) => a + (s.missing || 0), 0) : null };
  if (declared != null && declared !== total.imported + total.duplicate) flags.push({ stage: null, code: 'header_mismatch', detail: `the file header declares ${declared} matches; ${total.imported} distinct and ${total.duplicate} duplicate lines were read` });
  return { stages, total, expectation_present: !!exp, header_declared: declared, parse_duplicates: { ...parseDuplicates }, flags, review_required: flags.length > 0, no_reference_note: exp ? null : 'No expected count is stored for this source, season and stage, so missing fixtures are unknown (not zero).' };
}

// ---------- availability: five separate fields ----------
const FIELDS = ['result', 'lineup', 'minutes', 'event', 'film'];
// What a source CAN provide (capability, not evidence that it has been imported). Film is never provided by a fixture connector.
const CAPABILITY = {
  openfootball_txt: { result: true }, openfootball: { result: true }, football_data: { result: true }, official_upload: { result: true },
  statsbomb: { result: true, lineup: true, minutes: true, event: true }, wikidata: {},
};
const FILM_USE = 'Not established. No connector, supplier listing or fixture import gives permission to show or store footage. A permission is a dated grant for the stated use recorded per source (Tagged Playback); none is recorded here.';
// Permitted use per field for one adapter. Text only restates the licence field already on the adapter; it is not a legal opinion.
function permittedUse(adapter, field) {
  const cap = (CAPABILITY[adapter.id] || {})[field];
  if (field === 'film') return FILM_USE;
  if (!cap) return 'Not provided by this source, so there is no use to permit.';
  if (adapter.id === 'official_upload') return 'Depends on the uploader\'s rights, which Pythia does not verify.';
  if (adapter.commercialUse && /^no/i.test(adapter.commercialUse)) return 'Not permitted for a commercial product (' + adapter.commercialUse + ').';
  if (adapter.commercialUse && /unknown/i.test(adapter.commercialUse)) return 'Unknown: the terms have not been confirmed. Treat as not permitted for commercial use until read.';
  return 'Per the source licence: ' + String(adapter.commercialUse || 'unknown') + '. Attribution must be shown. Not a legal opinion; confirm before commercial use.';
}
// cov: coverageFor() rows with a stage. Counts per field: known / unknown / not_available. "result" is known when a scoreline is held.
function availability(covRows) {
  const empty = () => ({ known: 0, unknown: 0, not_available: 0 });
  const out = Object.fromEntries(FIELDS.map(f => [f, empty()]));
  for (const c of covRows) {
    out.result[c.score && c.score.state === 'unknown' ? 'unknown' : 'known']++;
    out.lineup[c.lineups.state]++; out.minutes[c.minutes.state]++; out.event[c.events.state]++;
    out.film[c.video_rights.state === 'known' ? 'known' : c.video_rights.state]++;
  }
  return out;
}
const fieldLabel = (n, known) => (known === 0 ? 'none imported' : known === n ? 'all imported' : 'partly imported');

// ---------- persistence ----------
migrate('recon_001', `
CREATE TABLE fixture_expectations (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, source TEXT NOT NULL, dataset TEXT NOT NULL, season TEXT NOT NULL, stage TEXT NOT NULL, expected INTEGER NOT NULL,
  reference_label TEXT NOT NULL, reference_url TEXT, evidence_label TEXT NOT NULL, set_by TEXT NOT NULL, set_at TEXT NOT NULL);
CREATE INDEX fixture_expectations_t ON fixture_expectations(tenant_id, source, dataset, season);
CREATE TRIGGER fixture_expectations_no_update BEFORE UPDATE ON fixture_expectations BEGIN SELECT RAISE(ABORT, 'fixture_expectations is append-only'); END;
CREATE TRIGGER fixture_expectations_no_delete BEFORE DELETE ON fixture_expectations BEGIN SELECT RAISE(ABORT, 'fixture_expectations is append-only'); END;
CREATE TABLE fixture_recon_snapshots (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, source TEXT NOT NULL, dataset TEXT NOT NULL, season TEXT, taken_at TEXT NOT NULL, feed_run_id TEXT NOT NULL,
  run_finished_at TEXT, result_json TEXT NOT NULL, fixture_ids_json TEXT NOT NULL, ids_digest TEXT NOT NULL, review_required INTEGER NOT NULL, stable_vs_previous INTEGER, ids_added INTEGER, ids_removed INTEGER, expectation_basis TEXT NOT NULL);
CREATE INDEX fixture_recon_snapshots_t ON fixture_recon_snapshots(tenant_id, source, dataset, taken_at);
CREATE TRIGGER fixture_recon_snapshots_no_update BEFORE UPDATE ON fixture_recon_snapshots BEGIN SELECT RAISE(ABORT, 'fixture_recon_snapshots is append-only'); END;
CREATE TRIGGER fixture_recon_snapshots_no_delete BEFORE DELETE ON fixture_recon_snapshots BEGIN SELECT RAISE(ABORT, 'fixture_recon_snapshots is append-only'); END;
`);

// Newest typed value per stage wins; otherwise the built-in external reference; otherwise no expectation.
function expectationFor(tenant, source, dataset, season) {
  const typed = q.all('SELECT * FROM fixture_expectations WHERE tenant_id=? AND source=? AND dataset=? AND season=? ORDER BY set_at, rowid', tenant, source, dataset, season);
  if (typed.length) {
    const stages = {}; for (const r of typed) stages[r.stage] = r.expected;
    const last = typed[typed.length - 1];
    return { stages, basis: 'typed', label: last.reference_label, url: last.reference_url, evidence_label: last.evidence_label, set_by: last.set_by, set_at: last.set_at };
  }
  const k = KNOWN_REFERENCES.find(x => x.source === source && x.dataset === dataset && x.season === season);
  return k ? { stages: { ...k.stages }, basis: 'built_in_reference', label: k.label, url: k.url, evidence_label: k.evidence_label, set_by: null, set_at: null } : null;
}
function setExpectation(tenant, user, body) {
  body = body || {};
  const feeds = require('./feeds'), a = feeds.byId(body.source); if (!a) throw new HttpError(422, 'Unknown source');
  const dataset = String(body.dataset || '').trim(), season = String(body.season || '').trim(), label = String(body.reference_label || '').trim(), url = body.reference_url ? String(body.reference_url).trim() : null;
  if (!dataset || dataset.length > 200) throw new HttpError(422, 'dataset is required');
  if (!/^\d{4}(-\d{2})?$/.test(season)) throw new HttpError(422, 'season must look like 2024-25');
  if (label.length < 10 || label.length > 400) throw new HttpError(422, 'reference_label is required (10 to 400 characters): where the expected counts come from');
  if (url && !/^https:\/\//.test(url)) throw new HttpError(422, 'reference_url must be https');
  const st = body.stages; if (!st || typeof st !== 'object' || Array.isArray(st)) throw new HttpError(422, 'stages must be an object of stage: count');
  const entries = Object.entries(st); if (!entries.length || entries.length > 10) throw new HttpError(422, 'give 1 to 10 stages');
  for (const [k, v] of entries) { if (!/^[a-z_]{3,30}$/.test(k)) throw new HttpError(422, `bad stage name ${k}`); if (!Number.isInteger(v) || v < 0 || v > 5000) throw new HttpError(422, `expected count for ${k} must be a whole number 0 to 5000`); }
  const ts = now();
  const capRows = Number(process.env.PYTHIA_CAP_EXPECTATIONS_ROWS) || 500, capDay = Number(process.env.PYTHIA_CAP_EXPECTATIONS_USER_DAY) || 30;
  q.tx(() => {
    if (q.get('SELECT COUNT(*) AS n FROM fixture_expectations WHERE tenant_id=?', tenant).n >= capRows) throw new HttpError(429, 'Expectation limit reached for this workspace');
    if (q.get('SELECT COUNT(*) AS n FROM fixture_expectations WHERE tenant_id=? AND set_by=? AND set_at>=?', tenant, user.id, ts.slice(0, 10) + 'T00:00:00.000Z').n >= capDay) throw new HttpError(429, 'Daily expectation limit reached');
    for (const [k, v] of entries) q.run('INSERT INTO fixture_expectations(id,tenant_id,source,dataset,season,stage,expected,reference_label,reference_url,evidence_label,set_by,set_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', uid('fe'), tenant, a.id, dataset, season, k, v, label, url, 'typed by a person; external reference to verify', user.id, ts);
    audit.log(tenant, user.id, 'fixtures.expectation_set', 'dataset', dataset, { source: a.id, season, stages: st, reference_label: label });
  });
  return { ok: true, expectation: expectationFor(tenant, a.id, dataset, season) };
}

const digest = (ids) => crypto.createHash('sha256').update(ids.join('\n')).digest('hex');
function liveRows(tenant, source, dataset) {
  return q.all('SELECT id,source_id,round,match_date,home,away,status,home_goals,away_goals,season,dataset FROM open_fixtures WHERE tenant_id=? AND source=? AND dataset=? ORDER BY id', tenant, source, dataset);
}
// Called by runFeed after a SUCCESSFUL run. Appends one snapshot per dataset the run touched. Compares the fixture-id list with the previous snapshot.
function recordSnapshots(tenant, source, runId, startedAt, finishedAt, parseDuplicates) {
  const ds = q.all('SELECT DISTINCT dataset, season FROM open_fixtures WHERE tenant_id=? AND source=? AND ingested_at>=?', tenant, source, startedAt), out = [];
  for (const d of ds) {
    const rows = liveRows(tenant, source, d.dataset), exp = expectationFor(tenant, source, d.dataset, d.season);
    const decl = q.get('SELECT declared_matches FROM open_datasets WHERE tenant_id=? AND source=? AND dataset=?', tenant, source, d.dataset);
    const res = reconcile(rows, exp, { parseDuplicates: parseDuplicates || {}, declared: decl ? decl.declared_matches : null });
    const ids = rows.map(r => r.source_id).sort(), prev = q.get('SELECT fixture_ids_json FROM fixture_recon_snapshots WHERE tenant_id=? AND source=? AND dataset=? ORDER BY taken_at DESC, rowid DESC LIMIT 1', tenant, source, d.dataset);
    let stable = null, added = null, removed = null;
    if (prev) { const p = new Set(JSON.parse(prev.fixture_ids_json)), c = new Set(ids); added = ids.filter(x => !p.has(x)).length; removed = [...p].filter(x => !c.has(x)).length; stable = added === 0 && removed === 0 ? 1 : 0; }
    const id = uid('frs');
    q.run('INSERT INTO fixture_recon_snapshots(id,tenant_id,source,dataset,season,taken_at,feed_run_id,run_finished_at,result_json,fixture_ids_json,ids_digest,review_required,stable_vs_previous,ids_added,ids_removed,expectation_basis) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      id, tenant, source, d.dataset, d.season, now(), runId, finishedAt, JSON.stringify(res), JSON.stringify(ids), digest(ids), res.review_required ? 1 : 0, stable, added, removed, exp ? exp.basis : 'none');
    out.push({ id, dataset: d.dataset, review_required: res.review_required, stable_vs_previous: stable });
  }
  return out;
}

// Read model: for every source and dataset (optionally filtered) the live reconciliation, the field availability with permitted use, the connector state and the persisted last successful run.
function report(tenant, { source, dataset, season } = {}) {
  const feeds = require('./feeds');
  const w = ['tenant_id=?'], a = [tenant]; for (const [k, v] of Object.entries({ source, dataset, season })) if (v) { w.push(`${k}=?`); a.push(v); }
  const groups = q.all(`SELECT DISTINCT source, dataset, season FROM open_fixtures WHERE ${w.join(' AND ')} ORDER BY source, dataset`, ...a);
  const playerRows = Object.fromEntries(q.all('SELECT source, match_source_id, COUNT(*) AS n FROM open_player_matches WHERE tenant_id=? GROUP BY source, match_source_id', tenant).map(r => [r.source + '\u0000' + r.match_source_id, r.n]));
  const sources = {};
  for (const g of groups) {
    const ad = feeds.byId(g.source); if (!ad) continue;
    const full = q.all('SELECT * FROM open_fixtures WHERE tenant_id=? AND source=? AND dataset=? ORDER BY match_date, id', tenant, g.source, g.dataset);
    const exp = expectationFor(tenant, g.source, g.dataset, g.season);
    const last = q.get('SELECT * FROM fixture_recon_snapshots WHERE tenant_id=? AND source=? AND dataset=? ORDER BY taken_at DESC, rowid DESC LIMIT 1', tenant, g.source, g.dataset);
    let parseDup = {}; if (last) { try { parseDup = (JSON.parse(last.result_json).parse_duplicates) || {}; } catch { parseDup = {}; } }
    const decl = q.get('SELECT declared_matches, last_ok_at FROM open_datasets WHERE tenant_id=? AND source=? AND dataset=?', tenant, g.source, g.dataset);
    const res = reconcile(full, exp, { parseDuplicates: parseDup, declared: decl ? decl.declared_matches : null });
    const cov = full.map(r => ({ ...feeds.coverageFor(r, { player_rows: playerRows[r.source + '\u0000' + r.source_id] || 0 }), stage: stageOf(r.round) }));
    const avail = availability(cov), n = cov.length;
    const byStage = {}; for (const c of cov) (byStage[c.stage] = byStage[c.stage] || []).push(c);
    const fields = Object.fromEntries(FIELDS.map(f => [f, { ...avail[f], total: n, import_state: fieldLabel(n, avail[f].known), source_can_provide: !!(CAPABILITY[g.source] || {})[f] && f !== 'film', permitted_use: permittedUse(ad, f), verified: false }]));
    for (const st of res.stages) st.availability = byStage[st.stage] ? availability(byStage[st.stage]) : null;
    const run = q.get("SELECT id, started, finished, rows, rows_new, rows_updated, actor FROM feed_runs WHERE tenant_id=? AND feed_id=? AND status='ok' ORDER BY started DESC, rowid DESC LIMIT 1", tenant, g.source);
    const key = g.source; sources[key] = sources[key] || { source: g.source, name: ad.name, licence: ad.licence, attribution: ad.attribution, connector: { enabled: feeds.isEnabled(ad), commercial_use: ad.commercialUse, last_successful_run: run || null }, datasets: [] };
    sources[key].datasets.push({ dataset: g.dataset, season: g.season, fixtures_stored: n, last_ok_at: decl ? decl.last_ok_at : null, expectation: exp && { basis: exp.basis, label: exp.label, url: exp.url, evidence_label: exp.evidence_label, set_by: exp.set_by, set_at: exp.set_at },
      reconciliation: res, fields, last_snapshot: last ? { id: last.id, taken_at: last.taken_at, feed_run_id: last.feed_run_id, run_finished_at: last.run_finished_at, ids_digest: last.ids_digest, stable_vs_previous: last.stable_vs_previous == null ? null : !!last.stable_vs_previous, ids_added: last.ids_added, ids_removed: last.ids_removed, review_required: !!last.review_required, expectation_basis: last.expectation_basis } : null,
      snapshots: q.get('SELECT COUNT(*) AS n FROM fixture_recon_snapshots WHERE tenant_id=? AND source=? AND dataset=?', tenant, g.source, g.dataset).n });
  }
  // Connectors with no fixtures are listed too, so an enabled connector with nothing imported is visible as exactly that.
  const idle = feeds.ADAPTERS.filter(x => !sources[x.id] && (!source || source === x.id)).map(x => ({ source: x.id, name: x.name, connector: { enabled: feeds.isEnabled(x), commercial_use: x.commercialUse, last_successful_run: q.get("SELECT id, started, finished, rows FROM feed_runs WHERE tenant_id=? AND feed_id=? AND status='ok' ORDER BY started DESC, rowid DESC LIMIT 1", tenant, x.id) || null }, datasets: [], coverage_state: 'nothing imported' }));
  return { is_synthetic: false, tenant, notes: NOTES, sources: [...Object.values(sources), ...idle] };
}
const NOTES = [
  'An enabled connector or a listed supplier is not verified coverage. Coverage here means fixtures actually imported, counted per field. Imported is not verified against the original.',
  'Neither a connector nor a supplier listing gives permission to show or store footage. Film stays unknown until a dated grant is recorded for the source.',
  'An awarded result keeps its scoreline and is counted as awarded. It does not mean any player played 90 minutes; lineup, minutes and events are not available for it.',
  'Expected counts are inputs: the built-in one is an external reference from the research note of 2 December 2026, to be verified when the real file is imported. Without an expected count, missing is unknown, not zero.',
  'Any difference from the reference, any duplicate, any unclassified stage and any header mismatch is flagged for a person to review. Nothing is corrected automatically.',
  'The real 2024/25 file has not been imported in this build (the app has no network access in tests). Run the import from a machine with network access and read the flags.',
];

module.exports = { STAGES, FIELDS, KNOWN_REFERENCES, stageOf, reconcile, availability, permittedUse, expectationFor, setExpectation, recordSnapshots, report, digest, NOTES, FILM_USE };
