'use strict';
// Data feeds: open real football data in tenant t_open (never mixed with synthetic t_demo).
const { q } = require('../lib/db');
const { HttpError } = require('../lib/util');
const feeds = require('../lib/feeds'); const recon = require('../lib/reconcile');
const T = feeds.OPEN_TENANT;
const LABEL = { is_synthetic: false, tenant: T, notice: 'Real open data from external sources, kept separate from the synthetic demo workspace. Each row names its source, licence and attribution.' };
function register(router) {
  router.get('/feeds', 'feeds.view', () => ({ ...LABEL, feeds: feeds.listFeeds(T) }));
  router.post('/feeds/:id/run', 'feeds.run', async ({ user, params, body }) => {
    if (!feeds.byId(params.id)) throw new HttpError(404, 'Unknown feed');
    const r = await feeds.runFeed(params.id, { actor: user.id, params: (body && body.params) || {} });
    if (r.status === 'error') throw new HttpError(502, `Feed run failed: ${r.error}`, { run_id: r.id });
    return { ...LABEL, ...r };
  });
  router.get('/feeds/runs', 'feeds.view', ({ query }) => ({ ...LABEL, runs: feeds.listRuns(T, +query.limit || 50) }));
  router.get('/open/fixtures', 'feeds.view', ({ query }) => {
    const w = ['tenant_id=?'], a = [T];
    for (const k of ['source', 'competition', 'season', 'status']) if (query[k]) { w.push(`${k}=?`); a.push(query[k]); }
    if (query.team) { w.push('(home LIKE ? OR away LIKE ?)'); a.push(`%${query.team}%`, `%${query.team}%`); }
    const limit = Math.min(500, Math.max(1, +query.limit || 100));
    const rows = q.all(`SELECT source,source_id,dataset,competition,season,round,match_date,kickoff,home,away,home_goals,away_goals,status,status_note,has_events,licence,attribution FROM open_fixtures WHERE ${w.join(' AND ')} ORDER BY match_date DESC, id DESC LIMIT ?`, ...a, limit);
    return { ...LABEL, count: rows.length, rows };
  });
  router.get('/open/coverage', 'feeds.view', ({ query }) => ({ ...LABEL, note: 'One row per fixture. Each field is marked on its own: known, unknown or not_available. Unknown is never shown as zero.', ...feeds.fixtureCoverage(T, { source: query.source, dataset: query.dataset, season: query.season, limit: query.limit }) }));
  // Per-source, per-season, per-stage reconciliation and per-field availability with permitted use (P5). Read-only.
  router.get('/open/reconciliation', 'feeds.view', ({ query }) => recon.report(T, { source: query.source, dataset: query.dataset, season: query.season }));
  // An expected count is typed in by a person with its reference; it never changes imported rows. Newest per stage wins; older entries stay.
  router.post('/open/expectations', 'feeds.run', ({ user, body }) => recon.setExpectation(T, user, body));
  router.get('/open/people', 'feeds.view', ({ query }) => {
    const limit = Math.min(500, Math.max(1, +query.limit || 100));
    const rows = q.all('SELECT source,qid,label,birth_date,birth_precision,positions,citizenship,source_url,licence,attribution FROM open_people WHERE tenant_id=? ORDER BY qid LIMIT ?', T, limit).map(r => ({ ...r, positions: JSON.parse(r.positions) }));
    return { ...LABEL, note: 'Identity records only (Wikidata, CC0). Birth dates with precision below 11 are not exact days.', count: rows.length, rows };
  });
  router.get('/open/players', 'feeds.view', ({ query }) => {
    const w = ['tenant_id=?'], a = [T]; if (query.source) { w.push('source=?'); a.push(query.source); }
    const limit = Math.min(500, Math.max(1, +query.limit || 100));
    const rows = q.all(`SELECT source,player_ref,MAX(player_name) AS name,MAX(team) AS team,COUNT(*) AS matches,SUM(minutes) AS minutes,SUM(goals) AS goals,SUM(shots) AS shots,SUM(passes) AS passes,SUM(passes_completed) AS passes_completed,SUM(tackles) AS tackles,SUM(interceptions) AS interceptions,SUM(pressures) AS pressures,MAX(licence) AS licence,MAX(attribution) AS attribution FROM open_player_matches WHERE ${w.join(' AND ')} GROUP BY source,player_ref ORDER BY minutes DESC LIMIT ?`, ...a, limit);
    const p90 = (v, m) => m > 0 ? Math.round(v * 90 / m * 100) / 100 : null;
    return { ...LABEL, note: 'Descriptive counts derived from event data. Per-90 is null with zero minutes; rows under 180 minutes are flagged low_sample. Not model outputs.', count: rows.length,
      rows: rows.map(r => ({ ...r, minutes: Math.round(r.minutes * 10) / 10, low_sample: r.minutes < 180, per90: { goals: p90(r.goals, r.minutes), shots: p90(r.shots, r.minutes), passes: p90(r.passes, r.minutes), tackles: p90(r.tackles, r.minutes), interceptions: p90(r.interceptions, r.minutes), pressures: p90(r.pressures, r.minutes) }, pass_completion: r.passes ? Math.round(r.passes_completed / r.passes * 1000) / 1000 : null })) };
  });
}
module.exports = { register };
